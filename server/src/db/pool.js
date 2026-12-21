import mysql from 'mysql2/promise';

import { env } from '../config/env.js';

export const pool = mysql.createPool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  waitForConnections: true,
  connectionLimit: env.DB_CONNECTION_LIMIT,
  namedPlaceholders: true,
  dateStrings: true,
  // กัน connection ที่ว่างนาน ๆ โดน MySQL/firewall ตัดเงียบ ๆ แล้ว pool หยิบมาใช้ต่อ → query แรกพัง
  // (ECONNRESET / PROTOCOL_CONNECTION_LOST) — ปิด connection ว่างเกิน 60 วิทิ้งเอง + ส่ง TCP keepalive
  enableKeepAlive: true,
  keepAliveInitialDelay: 10_000,
  maxIdle: env.DB_CONNECTION_LIMIT,
  idleTimeout: 60_000,
  ssl: env.DB_SSL ? { rejectUnauthorized: true } : undefined,
});
