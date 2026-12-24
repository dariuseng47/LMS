import express from 'express';
import cookieParser from 'cookie-parser';

import { env } from './config/env.js';
import routes from './routes/index.js';
import downloadRoutes from './routes/download.routes.js';
import { UPLOAD_ROOT } from './middleware/upload.js';
import { errorHandler } from './middleware/errorHandler.js';
import { corsMiddleware, helmetMiddleware } from './middleware/security.js';

const SLOW_REQUEST_MS = 3000;

export function createApp() {
  const app = express();

  app.disable('x-powered-by');

  // production (welcleankhoka.com) รันหลัง reverse proxy ของ Plesk (nginx terminate TLS แล้วส่งต่อ
  // เป็น HTTP ธรรมดามาที่ Node บน port ภายใน) — ถ้าไม่ตั้งค่านี้ req.ip ของทุก request จะกลายเป็น
  // IP ของ proxy เดียวกันหมด (ไม่ใช่ IP ผู้ใช้จริง) ทำให้ authRateLimiter/
  // pinLoginRateLimiter (ผูก key กับ req.ip) นับรวมผู้ใช้ทุกคนเป็นโควตาเดียวกัน — คนหนึ่งโดนบล็อก
  // จะทำให้คนอื่นโดนบล็อกไปด้วย ตั้งเป็น 1 (เชื่อ proxy hop แรกสุด) พอสำหรับ layout แบบนี้
  if (env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
  }

  // log request ที่ช้า / พัง / ผู้ใช้ตัดทิ้งก่อนได้คำตอบ — ไม่ log ทุก request (log ของ Plesk จะท่วม)
  // ใช้ไล่เคส "แอปหมุนค้าง" ที่ไม่มี error ขึ้น: เห็นว่า request ไหนช้า กี่วิ หรือมาไม่ถึง Node เลย
  app.use((req, res, next) => {
    const startedAt = Date.now();
    const report = (label) => {
      const ms = Date.now() - startedAt;
      if (label === 'finish' && ms < SLOW_REQUEST_MS && res.statusCode < 500) return;
      console.warn(
        `[${new Date().toISOString()}] ${label === 'finish' ? 'ช้า/พัง' : 'client ตัดก่อนตอบ'} ` +
          `${req.method} ${req.originalUrl} status=${res.statusCode} ${ms}ms user=${req.auth?.userId ?? '-'}`
      );
    };
    res.on('finish', () => report('finish'));
    res.on('close', () => {
      if (!res.writableFinished) report('close');
    });
    next();
  });

  app.use(helmetMiddleware);
  app.use(corsMiddleware);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  // เสิร์ฟไฟล์ที่อัปโหลด (เช่น รูปพัก/ชำรุด, รูป popup หลัง login) — ชื่อไฟล์เป็น UUID สุ่มเสมอ
  // (ดู middleware/upload.js) จึงเดาชื่อไฟล์คนอื่นไม่ได้ ไม่ต้องผ่าน authenticate เพื่อให้ <img src>
  // ฝั่ง dashboard โหลดตรงได้เลย — express.static กัน path traversal (../) ให้อัตโนมัติอยู่แล้ว
  //
  // helmetMiddleware (ด้านบน) ตั้ง Cross-Origin-Resource-Policy: same-origin เป็นค่า default ซึ่ง
  // บล็อกเบราว์เซอร์ไม่ให้โหลดรูปข้าม origin (เช่น dashboard localhost:3033 โหลดรูปจาก backend
  // localhost:4000 ตอน dev หรือคนละ subdomain ตอน production) ทั้งที่ endpoint นี้ตั้งใจให้เข้าถึง
  // แบบ public/cross-origin อยู่แล้วตามคอมเมนต์ด้านบน — ผ่อนเฉพาะ route นี้ให้เป็น cross-origin
  // โดยไม่กระทบ CORP ของ endpoint อื่นที่เหลือ (ยังคง same-origin ตามปกติ)
  app.use('/uploads', (req, res, next) => {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    next();
  });
  app.use('/uploads', express.static(UPLOAD_ROOT, { index: false, dotfiles: 'deny' }));

  // ดาวน์โหลดแอป handheld (.apk) — public ดู routes/download.routes.js
  app.use('/download', downloadRoutes);

  // pid/uptime ช่วยเช็คว่า Passenger รันกี่ process — เปิด /health ซ้ำหลายครั้ง ถ้า pid สลับไปมา = หลาย process
  // yourIp = IP ของผู้เปิดตามที่ server เห็น (ผ่าน trust proxy) — เปิดจากเครื่องในโรงพยาบาลเพื่อดู IP
  // สาธารณะของโรงพยาบาล (ใช้แจ้งโฮสให้ whitelist / เช็คว่าโดนแบน) บอกแค่ IP ของคนเปิดเอง ไม่รั่วของคนอื่น
  app.get('/health', (req, res) =>
    res.json({ status: 'ok', pid: process.pid, uptimeSec: Math.round(process.uptime()), yourIp: req.ip })
  );

  app.use('/api/v1', routes);

  app.use((req, res) => res.status(404).json({ error: 'NOT_FOUND' }));
  app.use(errorHandler);

  return app;
}
