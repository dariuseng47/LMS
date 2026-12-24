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

// ---- log สำหรับไล่ว่าทำไม server "เปิดใหม่" บ่อย (log production 21 ธ.ค. เห็นบรรทัดเริ่มทำงาน
// 12 ครั้งใน 6 นาทีโดยไม่มี error เลย) — ติด pid ทุกบรรทัดเพื่อแยกว่า
//   (ก) pid เก่ายังอยู่ + pid ใหม่โผล่เพิ่ม → Passenger เปิดหลาย process พร้อมกัน (ต้องจำกัดเหลือ 1)
//   (ข) มีบรรทัด "process กำลังปิด" ก่อนเปิดใหม่ → ถูกสั่งปิดปกติ (Passenger/Plesk/คนกด restart)
//   (ค) ไม่มีบรรทัดปิดเลยแล้วเปิดใหม่ → โดน kill -9 จากข้างนอก (มักเป็นแรมเกินโควตา hosting)
const startedAt = Date.now();
const procTag = () => {
  const mem = process.memoryUsage();
  const mb = (n) => Math.round(n / 1024 / 1024);
  const uptime = Math.round((Date.now() - startedAt) / 1000);
  return `pid=${process.pid} uptime=${uptime}s rss=${mb(mem.rss)}MB heap=${mb(mem.heapUsed)}MB`;
};

['SIGTERM', 'SIGINT', 'SIGHUP'].forEach((signal) => {
  process.on(signal, () => {
    console.log(`[${new Date().toISOString()}] ได้รับ ${signal} — process กำลังปิด (${procTag()})`);
    process.exit(0);
  });
});
process.on('exit', (code) => {
  console.log(`[${new Date().toISOString()}] process ปิด code=${code} (${procTag()})`);
});
// log 24 ธ.ค. เห็น "process ปิด code=0" โดยไม่มีบรรทัด "ได้รับ SIG..." นำหน้า = มีโค้ดอื่นเรียก process.exit(0)
// (โค้ดเราเรียกแค่ใน signal handler) — สงสัย Passenger loader สั่งปิดผ่านการปิด stdin
// log stack ตอนเรียก exit ไว้ ถ้ามาจาก Passenger จะเห็น path ของ node-loader / passenger ใน stack
const originalExit = process.exit.bind(process);
process.exit = (code) => {
  const stack = new Error().stack.split('\n').slice(2, 8).join(' | ');
  console.log(`[${new Date().toISOString()}] process.exit(${code ?? ''}) ถูกเรียกจาก: ${stack}`);
  return originalExit(code);
};
process.stdin.on?.('end', () => {
  console.log(`[${new Date().toISOString()}] stdin ปิด (Passenger ขอให้ปิด?) (${procTag()})`);
});
console.log(
  `[${new Date().toISOString()}] เริ่ม process pid=${process.pid} ppid=${process.ppid} argv=${process.argv.slice(1).join(' ')}`
);
// ดูแนวโน้มแรมทุก 5 นาที — ถ้าโดนฆ่าเพราะแรมเกิน จะเห็น rss ไต่ขึ้นก่อนหายไป
setInterval(() => {
  console.log(`[${new Date().toISOString()}] สถานะ (${procTag()})`);
}, 5 * 60 * 1000).unref();

const app = createApp();
const httpServer = http.createServer(app);

setIO(initSocket(httpServer));
startHeartbeatMonitor();

httpServer.listen(env.PORT, () => {
  console.log(
    `🧺 LMS server กำลังทำงานที่ http://localhost:${env.PORT} (env: ${env.NODE_ENV}) pid=${process.pid}`
  );
});
