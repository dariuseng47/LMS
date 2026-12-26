import axios from 'axios';

import {
  logEvent,
  notifyServerReachable,
  setLogContext,
  trackRequestEnd,
  trackRequestStart,
} from '../diagnostics/clientLog';
import { endpoints } from './endpoints';
import { clearTokens, getRefreshToken, setTokens, setSessionExpiresAt } from './tokenStore';

// Same base pattern as dashboard/src/utils/axios.js: EXPO_PUBLIC_* is Expo's
// build-time inlined env var convention (equivalent to Next's NEXT_PUBLIC_*).
const baseURL = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

// เดิมไม่มี timeout — เน็ตหลุด/สัญญาณ 4G แย่ระหว่างทาง request จะค้างไม่มีวันจบ แอปหมุนค้าง
// (หน้า boot / หน้ารอโรงพยาบาล / ปุ่ม login) จนต้องปิดแอปเอง ตอนนี้ตัดทิ้งเมื่อครบเวลาแล้วโชว์ error
// ค่า default เผื่อ request ใหญ่ (ส่งผลสแกนเป็น batch หลายร้อยแท็ก) — request ใน flow เข้าสู่ระบบ
// ใช้ AUTH_TIMEOUT_MS ที่สั้นกว่า (auth.api.js, permissions.api.js, hospitals.api.js)
export const DEFAULT_TIMEOUT_MS = 60_000;
export const AUTH_TIMEOUT_MS = 15_000;

const NETWORK_RETRY_DELAYS_MS = [1500, 3000];
const GATEWAY_STATUSES = new Set([502, 503, 504]);
// error code ที่ server ใช้ตอบ /auth/refresh เมื่อ token ใช้ไม่ได้จริง (ถูกเพิกถอน/หมดอายุ/ครบเพดานเซสชัน)
// — server/src/controllers/auth.controller.js
const SESSION_DEAD_CODES = new Set(['UNAUTHORIZED', 'SESSION_EXPIRED']);
// request ที่สำเร็จแต่ใช้เวลานานกว่านี้ จดลง log ปัญหา (src/diagnostics/clientLog.js)
const SLOW_REQUEST_MS = 5000;
let requestSeq = 0;
const requestLogMeta = new Map(); // id -> { startedAt, items }

export const apiClient = axios.create({ baseURL, timeout: DEFAULT_TIMEOUT_MS });
// Server uses this to gate certain actions behind approval when they originate from the
// mobile app — e.g. decommission requests need admin sign-off on the dashboard first
// (server/src/controllers/fabricItems.controller.js). Not a security boundary — just a
// workflow hint the server trusts, same trust level as the rest of this client's JWT-only auth.
apiClient.defaults.headers.common['X-Client-Type'] = 'mobile';

export function setAuthHeader(accessToken) {
  apiClient.defaults.headers.common.Authorization = `Bearer ${accessToken}`;
}

export function clearAuthHeader() {
  delete apiClient.defaults.headers.common.Authorization;
}

// superadmin ไม่มี tenant ของตัวเองใน JWT — ต้องบอก server ทุกครั้งว่ากำลังจัดการโรงพยาบาลไหน
// โดยแนบ ?hospitalId= ไปกับทุก request (แพทเทิร์นเดียวกับ dashboard/src/hooks/use-effective-hospital.js)
// ค่าที่ผู้ใช้เลือกไว้ถูกจำผ่าน SecureStore และ set กลับเข้ามาที่นี่ตอนบูตแอป —
// ดู src/hospital/HospitalWorkspaceContext.jsx
let hospitalScopeId = null;
export function setHospitalScope(hospitalId) {
  hospitalScopeId = hospitalId || null;
  setLogContext({ hospitalId: hospitalScopeId });
}
export function getHospitalScope() {
  return hospitalScopeId;
}

apiClient.interceptors.request.use((config) => {
  // ไม่ทับค่า hospitalId ที่ผู้เรียกส่งมาเองอยู่แล้ว (เช่น flow ที่ผูก tenant จาก deviceId)
  if (hospitalScopeId != null && config.params?.hospitalId == null) {
    config.params = { ...config.params, hospitalId: hospitalScopeId };
  }
  // ข้อมูลไว้จด log ปัญหา — ตั้งครั้งเดียวตอนยิงรอบแรก (รอบลองซ้ำใช้ id เดิม เวลาเลยนับรวมทุกรอบ)
  // เก็บแค่ id (ตัวเลข) ใน config — axios clone object ใน config ทุกครั้งที่ยิงซ้ำ ถ้าเก็บ object ตรง ๆ
  // flag "จดแล้ว" จะไม่ถึงกัน ได้ log ซ้ำ / นับแค่ "จำนวนชิ้น" ใน body ห้ามเก็บ body จริง (มี PIN ได้)
  if (config._logId == null) {
    const body = config.data && typeof config.data === 'object' ? config.data : null;
    const id = ++requestSeq;
    requestLogMeta.set(id, {
      startedAt: Date.now(),
      items: Array.isArray(body?.epcCodes) ? body.epcCodes.length : body?.epcCode ? 1 : undefined,
    });
    config._logId = id;
    trackRequestStart(id, (config.method || 'get').toUpperCase(), config.url);
  }
  return config;
});

function finishRequestLog(config, { error, finalError } = {}) {
  const id = config?._logId;
  const meta = requestLogMeta.get(id);
  if (!meta) return; // จดไปแล้ว (เช่น รอบลองซ้ำจดผลไปก่อน)
  requestLogMeta.delete(id);
  trackRequestEnd(id);
  const ms = Date.now() - meta.startedAt;
  const method = (config.method || 'get').toUpperCase();
  const path = config.url;

  if (!error) {
    notifyServerReachable();
    if (ms >= SLOW_REQUEST_MS) {
      logEvent('warn', 'api_slow', `${method} ${path} ช้า ${(ms / 1000).toFixed(1)} วิ`, {
        method,
        path,
        ms,
        items: meta.items,
      });
    }
    return;
  }

  const status = error.response?.status;
  if (status) notifyServerReachable(); // server ตอบกลับมา (แม้เป็น error) = เน็ตยังถึง server
  const data = {
    method,
    path,
    status: status ?? null,
    code: finalError?.error ?? error.code ?? null,
    message: finalError?.message ?? error.message ?? null,
    axiosCode: error.code ?? null,
    ms,
    timeoutMs: config.timeout,
    retries: config._networkRetry ?? 0,
    items: meta.items,
  };
  const serious = !status || status >= 500 || status === 429 || status === 408;
  const label = status ? `${status}` : data.code;
  logEvent(
    serious ? 'error' : 'info',
    serious ? 'api_error' : 'api_reject',
    `${method} ${path} → ${label}`,
    data,
  );
}

// AuthContext registers this so the interceptor can hand control back to it
// (clear session state, route to login) when a refresh ultimately fails —
// keeps this module free of any React/navigation dependency.
let onSessionExpired = () => {};
export function setSessionExpiredHandler(handler) {
  onSessionExpired = handler;
}

// AuthContext registers this — เรียกหลัง refresh สำเร็จที่ถูก trigger ด้วย 401 PERM_STALE
// (server/src/middleware/authenticate.js) เพื่อให้ดึง permission set ใหม่มา gate เมนู
let onPermStale = () => {};
export function setPermStaleHandler(handler) {
  onPermStale = handler;
}

// Queue concurrent 401s while a single refresh is in flight, same as the web
// client's `pendingQueue` — avoids firing /auth/refresh once per failed request.
let isRefreshing = false;
let pendingQueue = [];

function resolvePendingQueue(error, accessToken) {
  pendingQueue.forEach(({ resolve, reject }) => {
    if (error) reject(error);
    else resolve(accessToken);
  });
  pendingQueue = [];
}

// ---- เวลาของ server เทียบกับนาฬิกาเครื่อง ------------------------------------------------------
// handheld บางเครื่องนาฬิกาเพี้ยน (ไม่ได้เปิดตั้งเวลาอัตโนมัติ) — ตัวนับเวลาเซสชัน 12 ชม. (SessionTimeoutModal)
// เดิมเทียบกับนาฬิกาเครื่องตรง ๆ ถ้าเครื่องเดินเร็ว จะเด้งออกจากระบบก่อนเวลา (เร็วเกิน 12 ชม. = เด้งทันทีหลัง login)
// จึงจำส่วนต่างจาก header Date ของทุก response ไว้ แล้วให้ตัวนับใช้ getServerNow() แทน Date.now()
let serverOffsetMs = 0;
let clockSkewLogged = false;
const CLOCK_SKEW_WARN_MS = 2 * 60 * 1000;

function rememberServerTime(response) {
  const serverMs = Date.parse(response?.headers?.date);
  if (!Number.isFinite(serverMs)) return;
  serverOffsetMs = serverMs - Date.now();
  if (!clockSkewLogged && Math.abs(serverOffsetMs) > CLOCK_SKEW_WARN_MS) {
    clockSkewLogged = true;
    logEvent('warn', 'app', `นาฬิกาเครื่องเพี้ยนจาก server ${Math.round(serverOffsetMs / 60000)} นาที`, {
      offsetSec: Math.round(serverOffsetMs / 1000),
    });
  }
}

export function getServerNow() {
  return Date.now() + serverOffsetMs;
}

apiClient.interceptors.response.use(
  (response) => {
    rememberServerTime(response);
    finishRequestLog(response.config);
    return response;
  },
  async (error) => {
    try {
      return await handleResponseError(error);
    } catch (finalError) {
      finishRequestLog(error.config, { error, finalError });
      throw finalError;
    }
  },
);

async function handleResponseError(error) {
  const originalRequest = error.config;
  const isAuthFlowEndpoint =
    originalRequest?.url === endpoints.auth.signIn ||
    originalRequest?.url === endpoints.auth.signInPin ||
    originalRequest?.url === endpoints.auth.refresh;

  const isPermStale = error.response?.data?.error === 'PERM_STALE';

  if (error.response?.status === 401 && !originalRequest?._retry && !isAuthFlowEndpoint) {
    if (isRefreshing) {
      return new Promise((resolve, reject) => {
        pendingQueue.push({ resolve, reject });
      }).then((accessToken) => {
        originalRequest.headers.Authorization = `Bearer ${accessToken}`;
        return apiClient(originalRequest);
      });
    }

    originalRequest._retry = true;
    isRefreshing = true;

    try {
      const refreshToken = await getRefreshToken();
      if (!refreshToken) throw { error: 'UNAUTHORIZED', message: 'ไม่พบ refresh token' };
      const { data } = await apiClient.post(
        endpoints.auth.refresh,
        { refreshToken },
        { timeout: AUTH_TIMEOUT_MS, retryOnNetworkError: true },
      );

      await setTokens({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
      });
      await setSessionExpiresAt(data.sessionExpiresAt);
      setAuthHeader(data.accessToken);
      originalRequest.headers.Authorization = `Bearer ${data.accessToken}`;

      resolvePendingQueue(null, data.accessToken);
      if (isPermStale) onPermStale();
      return apiClient(originalRequest);
    } catch (refreshError) {
      resolvePendingQueue(refreshError, null);
      // เดิมล้าง token + เด้งไปหน้า login ทุกกรณีที่ refresh ไม่ผ่าน — รวมถึงตอนเน็ตสะดุด / server กำลัง
      // restart (Passenger ปิด-เปิด process เองเป็นระยะ) ทั้งที่เซสชันยังดีอยู่ ผู้ใช้เลยหลุดกลางงานแล้ว
      // ต้อง login ใหม่ ตอนนี้ออกจากระบบเฉพาะตอน server ตอบชัด ๆ ว่า refresh token ใช้ไม่ได้แล้ว
      // นอกนั้นเก็บ token ไว้ request ถัดไปจะลอง refresh ใหม่เอง
      if (SESSION_DEAD_CODES.has(refreshError?.error)) {
        logEvent('warn', 'auth', 'ต่ออายุเซสชันไม่ผ่าน — ออกจากระบบ', {
          code: refreshError?.error ?? null,
          message: refreshError?.message ?? null,
        });
        await clearTokens();
        clearAuthHeader();
        onSessionExpired();
      }
      return Promise.reject(refreshError);
    } finally {
      isRefreshing = false;
    }
  }

  // ต่อ server ไม่ได้ (ไม่ใช่ timeout) — hosting ปิด/เปิด process Node ใหม่เองเป็นระยะ (โฮสยืนยันว่า
  // restart อัตโนมัติเมื่อไม่มีการใช้งานช่วงหนึ่ง) ช่วงที่ process ใหม่กำลังขึ้นมีไม่กี่วินาทีที่ต่อไม่ติด
  // ลองซ้ำให้เองสูงสุด 2 ครั้ง (รอ 1.5 / 3 วิ) แทนที่จะโยน error ให้ผู้ใช้เหนี่ยวไกใหม่
  // ลองซ้ำเฉพาะ request ที่ไม่เปลี่ยนข้อมูล (GET หรือ POST ที่ติด retryOnNetworkError เช่น lookup แท็ก)
  // — ห้ามลองซ้ำ request บันทึกข้อมูล (จ่ายผ้า/รับผ้า ฯลฯ) เพราะไม่รู้ว่ารอบแรกถึง server แล้วหรือยัง
  const isTimeoutError = error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT';
  // 502/503/504 = proxy หน้า server ตอบแทนเพราะ process Node ยังไม่ขึ้น (ช่วง restart) — ลองซ้ำได้เหมือนต่อไม่ติด
  const isServerStarting = GATEWAY_STATUSES.has(error.response?.status);
  const isRetrySafe =
    originalRequest && (originalRequest.method === 'get' || originalRequest.retryOnNetworkError);
  if ((!error.response || isServerStarting) && !isTimeoutError && isRetrySafe) {
    const attempt = originalRequest._networkRetry ?? 0;
    if (attempt < NETWORK_RETRY_DELAYS_MS.length) {
      originalRequest._networkRetry = attempt + 1;
      await new Promise((resolve) => setTimeout(resolve, NETWORK_RETRY_DELAYS_MS[attempt]));
      return apiClient(originalRequest);
    }
  }

  // ไม่มี response เลย = timeout / ต่อ server ไม่ได้ — ส่ง object ที่มี message ภาษาไทยกลับไป
  // ให้หน้าจอโชว์ได้ตรงๆ (เดิมเป็น string 'Something went wrong!' ที่ไม่มี .message หน้า login
  // เลยไปโชว์ "PIN ไม่ถูกต้อง" แทน ทำให้เข้าใจผิด)
  if (!error.response) {
    return Promise.reject({
      error: isTimeoutError ? 'TIMEOUT' : 'NETWORK_ERROR',
      message: isTimeoutError
        ? 'เซิร์ฟเวอร์ตอบกลับช้าเกินไป กรุณาตรวจสอบสัญญาณอินเทอร์เน็ตแล้วลองใหม่'
        : 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบสัญญาณอินเทอร์เน็ตแล้วลองใหม่',
    });
  }

  // proxy ตอบหน้า HTML (502/503) หรือ body ว่าง — ไม่มี .message ให้หน้าจอโชว์ ส่งข้อความไทยแทน
  if (isServerStarting || !error.response.data || typeof error.response.data !== 'object') {
    return Promise.reject({
      error: 'SERVER_UNAVAILABLE',
      message: 'เซิร์ฟเวอร์กำลังเริ่มระบบใหม่ กรุณารอสักครู่แล้วลองใหม่',
    });
  }

  return Promise.reject(error.response.data);
}
