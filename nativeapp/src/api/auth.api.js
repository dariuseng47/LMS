import { AUTH_TIMEOUT_MS, apiClient } from './client';
import { endpoints } from './endpoints';

export async function login({ username, password }) {
  const { data } = await apiClient.post(
    endpoints.auth.signIn,
    { username, password },
    // login ซ้ำได้ปลอดภัย (ได้ token คู่ใหม่ ไม่เปลี่ยนข้อมูลอื่น) — ช่วง server restart ไม่กี่วิจะต่อติดเอง
    { timeout: AUTH_TIMEOUT_MS, retryOnNetworkError: true }
  );
  return data; // { accessToken, refreshToken, user }
}

export async function loginWithPin({ pin }) {
  const { data } = await apiClient.post(
    endpoints.auth.signInPin,
    { pin },
    { timeout: AUTH_TIMEOUT_MS, retryOnNetworkError: true }
  );
  return data; // { accessToken, refreshToken, user }
}

export async function fetchMe() {
  const { data } = await apiClient.get(endpoints.auth.me, { timeout: AUTH_TIMEOUT_MS });
  return data; // { user, permVersion }
}

export async function logout({ refreshToken }) {
  await apiClient.post(endpoints.auth.logout, { refreshToken }, { timeout: AUTH_TIMEOUT_MS }).catch(() => {});
}
