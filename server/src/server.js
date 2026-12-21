import http from 'node:http';

import { createApp } from './app.js';
import { env } from './config/env.js';
import { setIO } from './sockets/ioInstance.js';
import { initSocket } from './sockets/index.js';
import { startHeartbeatMonitor } from './jobs/deviceHeartbeatMonitor.js';

// เดิมไม่มี handler — promise ที่ reject แล้วไม่มีใคร catch ทำให้ Node ปิด process ทั้งตัว (Passenger
// เปิดใหม่ให้ แต่ระหว่างนั้นทุกเครื่องขึ้น "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้") และไม่มี log บอกสาเหตุ
// unhandledRejection: log ไว้ ไม่ปิด process (request นั้นพังไปตัวเดียว คนอื่นใช้ต่อได้)
// uncaughtException: state อาจเพี้ยนแล้ว log แล้วปิดให้ Passenger เปิดใหม่ตามปกติ
process.on('unhandledRejection', (reason) => {
  console.error(`[${new Date().toISOString()}] unhandledRejection:`, reason);
});
process.on('uncaughtException', (error) => {
  console.error(`[${new Date().toISOString()}] uncaughtException — ปิด process:`, error);
  process.exit(1);
});

const app = createApp();
const httpServer = http.createServer(app);

setIO(initSocket(httpServer));
startHeartbeatMonitor();

httpServer.listen(env.PORT, () => {
  console.log(`🧺 LMS server กำลังทำงานที่ http://localhost:${env.PORT} (env: ${env.NODE_ENV})`);
});
