import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";

import { isAllowedOrigin } from "../config/env.js";

export const helmetMiddleware = helmet();

export const corsMiddleware = cors({
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) return callback(null, true);
    return callback(new Error(`CORS: origin ไม่ได้รับอนุญาต — ${origin}`));
  },
  credentials: true,
});

// Global rate limit — เอาออกแล้ว (24 ธ.ค. 2569) โดนบล็อกการใช้งานจริงซ้ำหลายรอบ เพราะทั้งโรงพยาบาล
// ออกเน็ต IP เดียว (NAT) + request ที่ token หมดอายุ/device heartbeat ถูกนับเป็น "ไม่ระบุตัวตน" ต่อ IP
// และตอนโดนก็ไม่มี log ให้เห็น — ไล่ไม่ได้ว่าเป็นสาเหตุ login ไม่ได้หรือเปล่า
// API ทุกตัวต้องมี JWT อยู่แล้ว ตัวที่เสี่ยงโดนเดารหัสจริงคือ login / login-pin / refresh จึงคุมเฉพาะตรงนั้น
// (limiter ด้านล่าง) และ log ทุกครั้งที่มีคนโดน limit

// log ทุกครั้งที่มีคนโดน limit — เดิมตอบ 429 เงียบ ๆ ไม่มีร่องรอยใน log ของ Plesk
function limitHandler(name) {
  return (req, res, next, options) => {
    console.warn(
      `[${new Date().toISOString()}] rate-limit ${name}: ip=${req.ip} ${req.method} ${req.originalUrl} ` +
        `(เกิน ${options.limit} ครั้ง/${Math.round(options.windowMs / 60000)} นาที)`
    );
    res.status(options.statusCode).json(options.message);
  };
}

// กันโจมตีแบบ brute-force เฉพาะ /auth/login — นับเฉพาะครั้งที่ล็อกอิน "ไม่สำเร็จ"
// (skipSuccessfulRequests) ไม่งั้นผู้ใช้ที่พิมพ์รหัสผิดครั้งเดียวแล้วเข้าได้ปกติ
// จะโดนนับโควตาทิ้งไปโดยเปล่าประโยชน์
// โควตานับต่อ IP — ทั้งโรงพยาบาลออกเน็ต IP เดียว (NAT) จึงเผื่อให้หลายคนพิมพ์ผิดพร้อมกันได้
export const authRateLimiter = rateLimit({
  handler: limitHandler("authRateLimiter"),
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: {
    error: "TOO_MANY_REQUESTS",
    message: "พยายามเข้าสู่ระบบบ่อยเกินไป กรุณาลองใหม่ภายหลัง",
  },
});

// /auth/login-pin — keyspace มีแค่ 1 ล้านแบบ (เลขล้วน 6 หลัก) ต่างจาก password ที่ยาวและหลากตัวอักษร
// กว่ามาก จึงต้อง lock เข้มกว่า authRateLimiter ปกติ: ผิด 6 ครั้งล็อก 5 นาที (นับเฉพาะครั้งที่ไม่สำเร็จ
// เหมือนกัน) ล็อกตาม IP/อุปกรณ์ ไม่ใช่ตาม PIN เพราะขั้นตอนนี้ยังไม่รู้ว่าใครคือเจ้าของ PIN จนกว่าจะแมตช์เจอ
// เดิม 6 ครั้ง — แต่ทั้งโรงพยาบาลใช้ IP เดียว (NAT) คนหนึ่งกดผิดไม่กี่ครั้งเครื่องอื่นโดนล็อกตาม
// จึงขยับเป็น 30 (ยังคุม brute-force ได้: 30 ครั้ง/5 นาที = ~8,600 ครั้ง/วัน ไล่ครบ 1 ล้าน PIN ต้องใช้ ~4 เดือนต่อ IP)
export const pinLoginRateLimiter = rateLimit({
  handler: limitHandler("pinLoginRateLimiter"),
  windowMs: 5 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: {
    error: "TOO_MANY_REQUESTS",
    message: "กรอก PIN ผิดบ่อยเกินไป กรุณาลองใหม่ใน 5 นาที",
  },
});

// ตั้ง PIN ใหม่ให้ผู้ใช้ (PATCH /users/:id) — คำตอบ "PIN นี้ถูกใช้แล้ว" บอกเป็นนัยว่ามีคนใช้ PIN นั้นอยู่
// จึงจำกัดจำนวนครั้งต่อแอดมินที่สั่งเปลี่ยน (นับทั้งสำเร็จ/ไม่สำเร็จ) กันไล่เดา PIN ของคนอื่นทั้งระบบ
// ต้องวางหลัง authenticate (ใช้ req.auth)
export const pinChangeRateLimiter = rateLimit({
  handler: limitHandler("pinChangeRateLimiter"),
  windowMs: 15 * 60 * 1000,
  max: 120,
  skip: (req) => req.body?.pin === undefined || req.auth.role === "SUPERADMIN",
  keyGenerator: (req) => `user:${req.auth.userId}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "TOO_MANY_REQUESTS",
    message: "เปลี่ยน PIN บ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่",
  },
});

// /auth/refresh ถูกเรียกอัตโนมัติเบื้องหลังตอน access token หมดอายุ (ทุกแท็บ/ทุกครั้งที่เปิดหน้าใหม่)
// ไม่ใช่ช่องทาง brute-force เดารหัสผ่าน (ต้องมี refresh token cookie ที่ถูกต้องอยู่แล้ว)
// จึงให้โควตาสูงกว่า login มาก เพื่อไม่ให้การใช้งานปกติหลายแท็บโดนบล็อก
// นับต่อ IP — handheld/คอมทุกเครื่องในโรงพยาบาลแชร์ IP เดียว (NAT) และ refresh ตามอายุ access token (ACCESS_TOKEN_TTL)
export const refreshRateLimiter = rateLimit({
  handler: limitHandler("refreshRateLimiter"),
  windowMs: 15 * 60 * 1000,
  max: 1200,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "TOO_MANY_REQUESTS",
    message: "พยายามเข้าสู่ระบบบ่อยเกินไป กรุณาลองใหม่ภายหลัง",
  },
});

// POST /client-logs — แอป handheld ส่ง log ปัญหาของเครื่องขึ้นมา (ไม่บังคับ login เพราะต้องส่งได้แม้ login
// ไม่ผ่าน) จึงกันยิงถล่มด้วย limit ต่อ IP — ทั้งโรงพยาบาลแชร์ IP เดียว แต่ละเครื่องส่งห่างกันอย่างน้อย ~30 วิ
export const clientLogRateLimiter = rateLimit({
  handler: limitHandler("clientLogRateLimiter"),
  windowMs: 5 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "TOO_MANY_REQUESTS",
    message: "ส่ง log บ่อยเกินไป กรุณารอสักครู่",
  },
});
