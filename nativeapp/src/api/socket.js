import { io } from 'socket.io-client';

import { logEvent } from '../diagnostics/clientLog';
import { getAccessToken } from './tokenStore';

// Mirrors dashboard/src/utils/socket.js — same auth handshake (JWT in `auth.token`), same
// server-side room-join-by-hospital_id. This is also what makes the app show up as "online"
// on the dashboard's user list (server/src/sockets/presence.js): connected while the app is
// in the foreground, disconnected the moment it backgrounds or the JWT is cleared — which is
// the right meaning of "is this handheld actually in use right now".
const SOCKET_ORIGIN = (process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000/api/v1').replace(
  /\/api\/v1\/?$/,
  ''
);

let socket = null;

export function connectSocket() {
  if (socket) {
    socket.disconnect();
  }
  socket = io(SOCKET_ORIGIN, {
    // ฟังก์ชันแทน object ตรงๆ — reconnect ทุกครั้ง (เช่นหลุดเน็ตแล้วกลับมา) จะอ่าน access token
    // ล่าสุดจาก SecureStore สดๆ ใหม่เสมอ กัน reconnect fail เงียบๆ ถ้า token เดิมหมดอายุไปแล้ว
    auth: (cb) => {
      getAccessToken().then((token) => cb({ token }));
    },
    // เดิม ['websocket'] อย่างเดียว — บน Plesk (production) websocket upgrade ผ่าน proxy ไม่สำเร็จ
    // (access log ขึ้นแดงทุกครั้ง) client เลยต่อ real-time ไม่ติดเลยและวน retry ยิงซ้ำทุกไม่กี่วิไม่หยุด
    // เริ่มด้วย polling (HTTP ธรรมดา ผ่าน proxy ได้แน่) แล้วค่อยลอง upgrade เป็น websocket ถ้าทำได้
    // แบบเดียวกับ reader-agent ที่ใช้งานได้อยู่ — server ต้องรัน 1 process (ดู server/README.md)
    transports: ['polling', 'websocket'],
  });
  // จดลง log ปัญหา — ต่อ real-time ไม่ติด / หลุด (ยกเว้นตอนแอปตัดเอง เช่น logout/ต่อใหม่)
  // ข้อความซ้ำติดกันถูกนับรวมใน clientLog เอง ไม่ท่วม
  socket.on('connect_error', (err) => {
    logEvent('warn', 'socket', `ต่อ real-time ไม่ติด: ${err?.message || '-'}`);
  });
  socket.on('disconnect', (reason) => {
    if (reason === 'io client disconnect') return;
    logEvent('info', 'socket', `real-time หลุด: ${reason}`);
  });
  return socket;
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
