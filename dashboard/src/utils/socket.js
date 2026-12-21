import { io } from 'socket.io-client';

import { CONFIG } from 'src/config-global';

import { STORAGE_KEY } from 'src/auth/context/jwt/constant';

// ----------------------------------------------------------------------

// Socket.io connects at the bare server origin, not under /api/v1 — CONFIG.serverUrl
// already has /api/v1 baked in (see src/utils/axios.js baseURL), so strip it here.
// Server auto-joins the socket into room `hospital:<id>` from the JWT — see
// server/src/sockets/index.js. No client-side room selection (multi-tenant isolation).
const SOCKET_ORIGIN = CONFIG.serverUrl.replace(/\/api\/v1\/?$/, '');

let socket = null;

// Lazy singleton — created on first use, reused after. `disconnectSocket` (called on
// sign-out) clears the singleton so the next getSocket() reconnects with the new session's
// token instead of silently keeping a stale connection.
export function getSocket() {
  if (socket) return socket;

  socket = io(SOCKET_ORIGIN, {
    // ฟังก์ชันแทน object — reconnect ทุกครั้งอ่าน access token ล่าสุด (หลัง refresh) ไม่ใช่ token
    // ตอนสร้าง socket ที่อาจหมดอายุไปแล้ว ไม่งั้น reconnect โดน UNAUTHORIZED แล้วเงียบไป
    auth: (cb) => cb({ token: sessionStorage.getItem(STORAGE_KEY) }),
    autoConnect: true,
    // เดิม ['websocket'] อย่างเดียว — บน Plesk (production) websocket upgrade ผ่าน proxy ไม่สำเร็จ
    // (access log ขึ้นแดงทุกครั้ง) client เลยต่อ real-time ไม่ติดเลยและวน retry ยิงซ้ำทุกไม่กี่วิไม่หยุด
    // เริ่มด้วย polling (HTTP ธรรมดา ผ่าน proxy ได้แน่) แล้วค่อยลอง upgrade เป็น websocket ถ้าทำได้
    // แบบเดียวกับ reader-agent ที่ใช้งานได้อยู่ — server ต้องรัน 1 process (ดู server/README.md)
    transports: ['polling', 'websocket'],
  });

  return socket;
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
