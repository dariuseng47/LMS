import axios from 'axios';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system';
import { AppState, Platform } from 'react-native';

import { getAccessToken } from '../api/tokenStore';
import buildInfo from '../update/buildInfo.json';

// บันทึกปัญหาที่เกิดบนเครื่อง handheld — เดิมไม่มีเลย error ขึ้นจอแป๊บเดียวแล้วหาย ปิดแอปก็หายหมด
// ไล่สาเหตุ "แอปค้าง / login ไม่ได้" ได้แค่จาก log ฝั่ง server ซึ่งไม่เห็น request ที่มาไม่ถึง server
//
//  - เก็บลงไฟล์ในเครื่อง (ปิดแอปแล้วยังอยู่) ล่าสุด MAX_ENTRIES รายการ
//  - ทยอยส่งขึ้น POST /client-logs เมื่อเน็ตใช้ได้ → server พิมพ์ลง log Node.js ใน Plesk
//    เรียงเวลากับ log ฝั่ง server ได้ (ส่งด้วย axios ตัวแยก ไม่ผ่าน interceptor ของแอป กัน log วนตัวเอง)
//  - หน้า /diagnostics ในแอปเปิดดูได้แม้ยังไม่ได้ login หรือเน็ตใช้ไม่ได้
//
// ห้ามบันทึก PIN / รหัสผ่าน / token / body ของ request — เก็บแค่ path, status, error code, เวลา, จำนวนชิ้น

const STORE_FILE = `${FileSystem.documentDirectory}client-log.json`;
// หมายเหตุ: expo-file-system มีอยู่ใน APK เดิมแล้ว (dependency ของ expo) — ไม่ได้เพิ่ม native ใหม่
const MAX_ENTRIES = 300;
const SEND_BATCH = 100;
const SEND_DEBOUNCE_MS = 5000;
const SEND_RETRY_THROTTLE_MS = 30_000;
const DEDUPE_WINDOW_MS = 10_000;
const MAX_TEXT = 300;

const baseURL = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
const sender = axios.create({ baseURL, timeout: 15_000 });

let entries = [];
let installId = null;
let loaded = false;
let loadPromise = null;
let persistTimer = null;
let sendTimer = null;
let sending = false;
let lastSendAttemptAt = 0;
let lastNet = { type: 'UNKNOWN', reachable: null };
const subscribers = new Set();
const context = { screen: null, userId: null, username: null, role: null, hospitalId: null };
const sessionStartedAt = Date.now();

const truncate = (value, max = MAX_TEXT) => {
  if (value == null) return value;
  const text = String(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

const randomId = () =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.toUpperCase();

export const deviceInfo = {
  // ต่อท้ายด้วยเลข build — ทุก APK เป็น 1.0.0 เหมือนกันหมด ดูจาก log ไม่ออกว่าเครื่องอัปเดตแล้วหรือยัง
  // (server ตัดที่ 20 ตัวอักษร: "1.0.0+202612271327" = 18)
  appVersion: `${Constants.expoConfig?.version || '-'}${buildInfo.build ? `+${buildInfo.build}` : ''}`,
  os: `${Platform.OS} ${Platform.Version}`,
  brand: Platform.constants?.Brand || '-',
  model: Platform.constants?.Model || '-',
};

function notify() {
  const snapshot = entries;
  subscribers.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {
      // เพิกเฉย
    }
  });
}

function load() {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const info = await FileSystem.getInfoAsync(STORE_FILE);
      if (info.exists) {
        const parsed = JSON.parse(await FileSystem.readAsStringAsync(STORE_FILE));
        installId = parsed.installId || null;
        // รายการที่จดไว้ระหว่างรออ่านไฟล์ (ตอนบูต) ต่อท้ายของเก่า
        entries = [...(Array.isArray(parsed.entries) ? parsed.entries : []), ...entries].slice(-MAX_ENTRIES);
      }
    } catch {
      // ไฟล์เสีย/อ่านไม่ได้ — เริ่มใหม่
    }
    if (!installId) installId = randomId();
    loaded = true;
    schedulePersist(0);
    notify();
  })();
  return loadPromise;
}

async function persistNow() {
  clearTimeout(persistTimer);
  persistTimer = null;
  if (!loaded) return;
  try {
    await FileSystem.writeAsStringAsync(STORE_FILE, JSON.stringify({ installId, entries }));
  } catch {
    // เพิกเฉย — เขียนไม่ได้ก็ยังมีในหน่วยความจำ
  }
}

function schedulePersist(delay = 1000) {
  if (persistTimer) return;
  persistTimer = setTimeout(persistNow, delay);
}

// ชนิดเน็ต (4G/Wi-Fi) — ยังไม่ใส่ (ต้องเพิ่ม native module expo-network ซึ่งตั้งใจไม่แตะ native ใน build นี้)
async function refreshNetwork() {
  return lastNet;
}

export function setLogContext(partial) {
  Object.assign(context, partial);
}

export function getInstallId() {
  return installId;
}

export function getEntries() {
  return entries;
}

export function subscribe(cb) {
  subscribers.add(cb);
  return () => subscribers.delete(cb);
}

/**
 * จดหนึ่งเหตุการณ์
 * level: 'error' | 'warn' | 'info'
 * kind:  ชนิดเหตุการณ์ เช่น 'api_error', 'auth', 'app', 'socket', 'rfid', 'flow'
 * msg:   ข้อความสั้นอ่านง่าย
 * data:  object รายละเอียด (ห้ามใส่ข้อมูลลับ)
 */
export function logEvent(level, kind, msg, data = {}) {
  const now = Date.now();
  const text = truncate(msg);
  const last = entries[entries.length - 1];
  // เหตุการณ์เดิมซ้ำ ๆ ติดกัน (เช่น socket ต่อไม่ติดทุก 2 วิ) — นับรวมแทนที่จะจดใหม่จนล้นที่เก็บ
  if (last && last.kind === kind && last.msg === text && now - last.lastAt < DEDUPE_WINDOW_MS && !last.sent) {
    last.repeat = (last.repeat || 1) + 1;
    last.lastAt = now;
    schedulePersist();
    notify();
    return;
  }

  const entry = {
    id: randomId(),
    ts: new Date(now).toISOString(),
    lastAt: now,
    level,
    kind,
    msg: text,
    data,
    ctx: {
      screen: context.screen,
      userId: context.userId,
      username: context.username,
      hospitalId: context.hospitalId,
      net: lastNet.type,
      reachable: lastNet.reachable,
      sessionSec: Math.round((now - sessionStartedAt) / 1000),
    },
    sent: false,
  };
  entries = [...entries, entry].slice(-MAX_ENTRIES);

  // ชนิดเน็ต ณ ตอนนั้น — อ่านแบบ async แล้วแปะทับ (ส่วนใหญ่ได้ภายในไม่กี่ ms ก่อนส่งขึ้น server)
  refreshNetwork().then((net) => {
    entry.ctx.net = net.type;
    entry.ctx.reachable = net.reachable;
  });

  schedulePersist();
  notify();
  if (level !== 'info') scheduleSend(SEND_DEBOUNCE_MS);
}

function scheduleSend(delay) {
  if (sendTimer) return;
  sendTimer = setTimeout(() => {
    sendTimer = null;
    sendPending();
  }, delay);
}

// ส่งรายการที่ยังไม่ได้ส่งขึ้น server — คืนจำนวนที่ส่งสำเร็จ (throw ถ้าส่งไม่ได้ ให้หน้า diagnostics โชว์)
export async function sendPending({ force = false } = {}) {
  await load();
  if (sending) return 0;
  const pending = entries.filter((e) => !e.sent);
  if (pending.length === 0) return 0;
  if (!force && Date.now() - lastSendAttemptAt < SEND_RETRY_THROTTLE_MS) return 0;

  sending = true;
  lastSendAttemptAt = Date.now();
  let total = 0;
  try {
    const token = await getAccessToken().catch(() => null);
    for (let i = 0; i < pending.length; i += SEND_BATCH) {
      const batch = pending.slice(i, i + SEND_BATCH);
      // eslint-disable-next-line no-await-in-loop
      await sender.post(
        '/client-logs',
        {
          device: { installId, ...deviceInfo },
          entries: batch.map(({ sent, lastAt, ...rest }) => rest),
        },
        { headers: token ? { Authorization: `Bearer ${token}` } : {} }
      );
      batch.forEach((e) => {
        e.sent = true;
      });
      total += batch.length;
    }
    return total;
  } finally {
    sending = false;
    if (total > 0) {
      schedulePersist(0);
      notify();
    }
  }
}

// client.js เรียกทุกครั้งที่ request สำเร็จ — เน็ตกลับมาแล้ว ถ้ามีของค้างส่งก็ส่งเลย
export function notifyServerReachable() {
  if (sending || sendTimer) return;
  if (!entries.some((e) => !e.sent)) return;
  scheduleSend(500);
}

export async function clearEntries() {
  entries = [];
  await persistNow();
  notify();
}

// ---- request ที่กำลังรอ server — ใช้จับเคส "ค้างแล้วผู้ใช้กดออกจากแอป" -------------------------
const inFlight = new Map(); // id -> { method, path, startedAt }

export function trackRequestStart(id, method, path) {
  inFlight.set(id, { method, path, startedAt: Date.now() });
}

export function trackRequestEnd(id) {
  inFlight.delete(id);
}

// ---- ติดตั้งครั้งเดียวตอนเปิดแอป -------------------------------------------------------------
let installed = false;

export function installClientLog() {
  if (installed) return;
  installed = true;
  load();
  refreshNetwork();

  logEvent('info', 'app', 'เปิดแอป', { ...deviceInfo });

  AppState.addEventListener('change', (next) => {
    if (next === 'active') {
      refreshNetwork();
      notifyServerReachable();
      return;
    }
    if (next !== 'background') return;
    if (inFlight.size > 0) {
      const now = Date.now();
      const waiting = [...inFlight.values()].map((r) => ({
        method: r.method,
        path: r.path,
        waitedSec: Math.round((now - r.startedAt) / 1000),
      }));
      logEvent('warn', 'app', `ออกจากแอประหว่างรอ server (${waiting.length} request)`, { waiting });
    }
    persistNow();
  });

  // JS พังทั้งแอป (หน้าขาว/เด้งออก) — จด + เขียนไฟล์ทันทีก่อนส่งต่อให้ handler เดิมของ React Native
  const errorUtils = global.ErrorUtils;
  if (errorUtils?.getGlobalHandler) {
    const previous = errorUtils.getGlobalHandler();
    errorUtils.setGlobalHandler((error, isFatal) => {
      try {
        logEvent(isFatal ? 'error' : 'warn', 'js_error', error?.message || String(error), {
          fatal: !!isFatal,
          stack: truncate(error?.stack, 800),
        });
        persistNow();
      } catch {
        // เพิกเฉย
      }
      previous?.(error, isFatal);
    });
  }

  // promise ที่ reject แล้วไม่มีใคร catch (Hermes) — ปกติเงียบหายบน production
  const hermes = global.HermesInternal;
  if (hermes?.enablePromiseRejectionTracker) {
    hermes.enablePromiseRejectionTracker({
      allRejections: true,
      onUnhandled: (_id, rejection) => {
        let text = rejection?.message;
        if (!text) {
          try {
            text = truncate(JSON.stringify(rejection));
          } catch {
            text = String(rejection);
          }
        }
        logEvent('warn', 'js_error', `unhandled rejection: ${text}`, {
          stack: truncate(rejection?.stack, 800),
        });
      },
      onHandled: () => {},
    });
  }
}
