import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

// Centralized error handler — sanitize error output ตอน production เสมอ (ห้ามหลุด stack trace / raw MySQL error)
export function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ error: err.code, message: err.message });
  }

  const isProd = env.NODE_ENV === 'production';

  // log ฝั่ง server เสมอ (รวม production) — เดิม log เฉพาะ dev ทำให้ error จริงบน production (DB ช้า/
  // lock wait timeout/ต่อ DB ไม่ได้) ไม่มีร่องรอยใน log เลย ผู้ใช้เห็นแอปค้าง/login ไม่ได้แต่ไล่ไม่ได้
  // response ยังซ่อนรายละเอียดเหมือนเดิม — ที่ห้ามหลุดคือฝั่ง client ไม่ใช่ log ของเราเอง
  console.error(
    `[${new Date().toISOString()}] error ${req.method} ${req.originalUrl} user=${req.auth?.userId ?? '-'}` +
      ` code=${err?.code ?? '-'}:`,
    isProd ? err?.message : err
  );

  return res.status(500).json({
    error: 'INTERNAL_SERVER_ERROR',
    message: isProd ? 'เกิดข้อผิดพลาดที่เซิร์ฟเวอร์' : err.message,
  });
}
