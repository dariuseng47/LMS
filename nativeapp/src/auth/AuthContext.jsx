import { createContext, useContext, useEffect, useMemo, useState } from 'react';

import {
  fetchMe,
  login as loginRequest,
  loginWithPin as loginWithPinRequest,
  logout as logoutRequest,
} from '../api/auth.api';
import { fetchMyPermissions } from '../api/permissions.api';
import {
  clearAuthHeader,
  setAuthHeader,
  setSessionExpiredHandler,
  setPermStaleHandler,
} from '../api/client';
import { connectSocket, disconnectSocket } from '../api/socket';
import { logEvent, setLogContext } from '../diagnostics/clientLog';
import { clearRegisteredTagCache } from '../rfid/registeredTagFilter';
import {
  setTokens,
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setSessionExpiresAt,
} from '../api/tokenStore';
import { SessionTimeoutModal } from './SessionTimeoutModal';

const AuthContext = createContext(null);

// ผูกผู้ใช้ปัจจุบันเข้ากับ log ปัญหา (src/diagnostics/clientLog.js) — รู้ว่าเครื่องไหน ใครใช้อยู่ตอนเกิดเรื่อง
function setLogUser(user) {
  setLogContext({
    userId: user?.id ?? null,
    username: user?.username ?? null,
    role: user?.role ?? null,
  });
}

// status: 'booting' | 'signedOut' | 'signedIn'
export function AuthProvider({ children }) {
  const [status, setStatus] = useState('booting');
  const [user, setUser] = useState(null);
  const [permVersion, setPermVersion] = useState(null);
  // null = ยังไม่โหลด/โหลดไม่สำเร็จ -> can() คืน true ไว้ก่อน (backend เป็นตัวกันจริงอยู่แล้ว)
  const [permissions, setPermissions] = useState(null);

  useEffect(() => {
    setSessionExpiredHandler(() => {
      setLogUser(null);
      disconnectSocket();
      clearRegisteredTagCache();
      setUser(null);
      setPermVersion(null);
      setPermissions(null);
      setStatus('signedOut');
    });
  }, []);

  const loadPermissions = async () => {
    try {
      setPermissions(await fetchMyPermissions());
    } catch {
      setPermissions(null);
    }
  };

  // interceptor เรียกหลัง refresh ที่มาจาก 401 PERM_STALE — ดึงสิทธิ์ใหม่มา gate เมนู
  useEffect(() => {
    setPermStaleHandler(() => {
      loadPermissions();
    });
  }, []);

  useEffect(() => {
    (async () => {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        setStatus('signedOut');
        return;
      }

      setAuthHeader(accessToken);
      try {
        const me = await fetchMe();
        await setSessionExpiresAt(me.sessionExpiresAt);
        setLogUser(me.user);
        setUser(me.user);
        setPermVersion(me.permVersion);
        await loadPermissions();
        setStatus('signedIn');
        // ต่อ socket ให้ presence.js เห็นว่า handheld นี้ "ออนไลน์" ทันทีที่ยืนยันตัวตนสำเร็จ
        // (ไม่ใช่แค่ตอน signIn สด — เปิดแอปแล้ว token เดิมยัง valid ก็ต้องนับออนไลน์ด้วย)
        connectSocket();
      } catch (error) {
        // Expired/invalid tokens are handled by the client's 401 refresh flow;
        // if we land here, refresh itself failed and already cleared storage.
        logEvent('warn', 'auth', 'เปิดแอปแล้วยืนยันตัวตนเดิมไม่ได้ — ไปหน้า login', {
          code: error?.error ?? null,
          message: error?.message ?? null,
        });
        setStatus('signedOut');
      }
    })();
  }, []);

  // ทั้ง signIn (username/password) และ signInWithPin (PIN 6 หลัก) ทำสิ่งเดียวกันหลังจากนั้น —
  // ต่างกันแค่ request แรกที่ใช้แลก token คู่แรกมา
  const finishSignIn = async (result) => {
    await setTokens({ accessToken: result.accessToken, refreshToken: result.refreshToken });
    await setSessionExpiresAt(result.sessionExpiresAt);
    setAuthHeader(result.accessToken);

    let me;
    try {
      me = await fetchMe();
    } catch (error) {
      // login ผ่านแล้วแต่ /auth/me ล้ม (เช่น เน็ตหลุด/timeout) — ล้าง token ครึ่งๆ กลางๆ ทิ้ง
      // ให้ผู้ใช้กด login ใหม่ได้สะอาดๆ แล้วส่ง error ต่อให้หน้า login โชว์ข้อความ
      await clearTokens();
      clearAuthHeader();
      throw error;
    }
    setLogUser(me.user);
    logEvent('info', 'auth', 'เข้าสู่ระบบสำเร็จ', { method: result.method });
    setUser(me.user);
    setPermVersion(me.permVersion);
    await loadPermissions();
    setStatus('signedIn');
    connectSocket();
  };

  // จดเหตุที่ login ไม่ผ่าน (code/ข้อความจาก server) — ห้ามจด PIN/รหัสผ่าน
  const logSignInFailure = (method, error) => {
    logEvent('warn', 'auth', `เข้าสู่ระบบไม่สำเร็จ (${method}): ${error?.message || error?.error || '-'}`, {
      method,
      code: error?.error ?? null,
    });
  };

  const signIn = async ({ username, password }) => {
    try {
      const result = await loginRequest({ username, password });
      await finishSignIn({ ...result, method: 'password' });
    } catch (error) {
      logSignInFailure('password', error);
      throw error;
    }
  };

  const signInWithPin = async (pin) => {
    try {
      const result = await loginWithPinRequest({ pin });
      await finishSignIn({ ...result, method: 'pin' });
    } catch (error) {
      logSignInFailure('pin', error);
      throw error;
    }
  };

  const signOut = async () => {
    const refreshToken = await getRefreshToken();
    await logoutRequest({ refreshToken });
    logEvent('info', 'auth', 'ออกจากระบบ (ผู้ใช้กดเอง หรือครบเวลาเซสชัน)');
    setLogUser(null);
    disconnectSocket();
    await clearTokens();
    clearAuthHeader();
    clearRegisteredTagCache(); // ผลตรวจแท็กเป็นของโรงพยาบาลผู้ใช้เดิม — คนต่อไปอาจคนละที่
    setUser(null);
    setPermVersion(null);
    setPermissions(null);
    setStatus('signedOut');
  };

  // can('handheld.ward.view') -> true/false ; superadmin หรือยังโหลดสิทธิ์ไม่เสร็จ = true
  const can = useMemo(() => {
    const isSuperadmin = user?.role === 'SUPERADMIN';
    const granted = new Set((permissions || []).filter((p) => p.effective).map((p) => p.key));
    return (permKey) => {
      if (!permKey) return true;
      if (isSuperadmin || permissions == null) return true;
      return granted.has(permKey);
    };
  }, [user, permissions]);

  const value = useMemo(
    () => ({ status, user, permVersion, permissions, can, signIn, signInWithPin, signOut }),
    [status, user, permVersion, permissions, can]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {status === 'signedIn' && <SessionTimeoutModal onForceLogout={signOut} />}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
