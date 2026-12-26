import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';

import { env } from '../config/env.js';
import { clientLogRateLimiter } from '../middleware/security.js';
import { validateRequest } from '../middleware/validateRequest.js';

// POST /api/v1/client-logs — log ปัญหาจากแอป handheld (nativeapp/src/diagnostics/clientLog.js)
// พิมพ์ลง stdout บรรทัดละรายการ → ไปโผล่ใน log Node.js ของ Plesk เรียงเวลากับ log ฝั่ง server
// ไม่เก็บลง DB (ใช้ไล่ปัญหาเฉพาะหน้า ไม่ใช่ข้อมูลธุรกิจ) และไม่บังคับ login — ต้องส่งได้แม้ login ไม่ผ่าน
// ถ้ามี access token แนบมาจะอ่าน user id ประกอบ (ยอมรับ token หมดอายุ — เครื่องมักส่งตอนเพิ่งหลุดเซสชัน)

const text = (max) => z.string().max(max * 4).transform((s) => s.slice(0, max));

const clientLogsSchema = z.object({
  body: z.object({
    device: z.object({
      installId: text(40).nullish(),
      appVersion: text(20).nullish(),
      os: text(40).nullish(),
      brand: text(40).nullish(),
      model: text(60).nullish(),
    }),
    entries: z
      .array(
        z.object({
          id: text(40).nullish(),
          ts: text(40),
          level: z.enum(['error', 'warn', 'info']),
          kind: text(30),
          msg: text(300),
          repeat: z.number().int().nonnegative().optional(),
          data: z.record(z.unknown()).optional(),
          ctx: z.record(z.unknown()).optional(),
        })
      )
      .min(1)
      .max(100),
  }),
});

function tokenUserId(req) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  try {
    return jwt.verify(header.slice(7), env.JWT_ACCESS_SECRET, { ignoreExpiration: true }).sub ?? null;
  } catch {
    return null;
  }
}

const short = (value, max = 400) => {
  if (value == null) return '';
  let out;
  try {
    out = typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    out = String(value);
  }
  return out.length > max ? `${out.slice(0, max)}…` : out;
};

const router = Router();

router.post('/', clientLogRateLimiter, validateRequest(clientLogsSchema), (req, res) => {
  const { device, entries } = req.body;
  const tokenUser = tokenUserId(req);
  const deviceTag =
    `install=${device.installId ?? '-'} ${device.brand ?? ''} ${device.model ?? ''}`.trim() +
    ` ${device.os ?? ''} app=${device.appVersion ?? '-'} ip=${req.ip}`;

  entries.forEach((entry) => {
    const ctx = entry.ctx ?? {};
    const line =
      `[handheld ${entry.level}] เครื่องเวลา=${entry.ts}` +
      (entry.repeat > 1 ? ` (ซ้ำ ${entry.repeat})` : '') +
      ` ${deviceTag} user=${ctx.userId ?? tokenUser ?? '-'}${ctx.username ? `(${short(ctx.username, 40)})` : ''}` +
      ` hosp=${ctx.hospitalId ?? '-'} net=${ctx.net ?? '-'} screen=${short(ctx.screen, 60) || '-'}` +
      ` | ${entry.kind}: ${entry.msg}` +
      (entry.data && Object.keys(entry.data).length ? ` | ${short(entry.data)}` : '');
    if (entry.level === 'error') console.error(line);
    else console.warn(line);
  });

  res.status(204).end();
});

export default router;
