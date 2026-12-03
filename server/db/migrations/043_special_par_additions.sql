-- ผ้าเพิ่มพิเศษเข้าตู้แผนก — ตอนเติมผ้า ถ้าเติมผ้าประเภทที่ตู้นั้น "ไม่ได้ตั้งจำนวนที่ต้องมี (Par)" ไว้
-- (เช่น แผนกขอผ้าประเภทนี้มาใช้งานเป็นครั้งคราว) ระบบจะตั้ง Par ของประเภทนั้นให้อัตโนมัติ
-- = จำนวนที่เติมในครั้งแรก แล้วติดป้าย "เพิ่มพิเศษ" ไว้จนแอดมินกดยืนยัน / แก้จำนวนเอง
-- ดู server/src/utils/specialPar.js
--
--   cabinet_par_levels.is_special_pending  = ยังติดป้าย "เพิ่มพิเศษ" (รอแอดมินยืนยัน) — ไม่แจ้งเตือน Par ต่ำ
--   cabinet_par_levels.special_addition_id = ประวัติการเพิ่มพิเศษที่สร้างแถวนี้ (คงไว้แม้ยืนยันแล้ว — ไม่ใส่ FK
--     เพราะ schema.sql สร้าง cabinet_par_levels ก่อนตารางประวัติ)
--   cabinet_par_special_additions          = ประวัติการเพิ่มพิเศษ (ไม่ถูกลบ แม้แอดมินลบ Par ออกทีหลัง)
--
-- นับเฉพาะผ้าที่เติมจากสต๊อกกลาง — ผ้าที่โอนมาจากตู้อื่นไม่ทำให้เกิดการเพิ่มพิเศษ
--
-- รันกับ database เดิม: mysql -u <user> -p <db> < 043_special_par_additions.sql
-- ต้องรัน "ก่อน" อัปโหลด server เวอร์ชันใหม่ — รันซ้ำได้

CREATE TABLE IF NOT EXISTS cabinet_par_special_additions (
  id                  BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id         BIGINT UNSIGNED NOT NULL,
  cabinet_id          BIGINT UNSIGNED NOT NULL,
  fabric_category_id  BIGINT UNSIGNED NOT NULL,
  -- รอบจ่ายผ้า (แอป: ตรวจนับตู้ -> เติม) — NULL = เติมจากหน้าเว็บ "สแกนรับ-ส่งผ้า" (ไม่มีรอบ)
  round_id            BIGINT UNSIGNED NULL,
  source              ENUM('APP_ROUND','WEB_BATCH') NOT NULL,
  -- จำนวนที่เติมครั้งแรก = Par ที่ตั้งให้อัตโนมัติ
  added_qty           INT UNSIGNED NOT NULL,
  user_id             BIGINT UNSIGNED NOT NULL,
  created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
  -- PENDING รอยืนยัน | CONFIRMED แอดมินยืนยันเป็น Par ปกติ | EDITED แอดมินแก้จำนวน | REMOVED แอดมินลบ Par ออก
  status              ENUM('PENDING','CONFIRMED','EDITED','REMOVED') NOT NULL DEFAULT 'PENDING',
  final_par_qty       INT UNSIGNED NULL,
  resolved_at         DATETIME NULL,
  resolved_by         BIGINT UNSIGNED NULL,
  INDEX idx_cpsa_hospital_created (hospital_id, created_at),
  INDEX idx_cpsa_cabinet_category (cabinet_id, fabric_category_id),
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (cabinet_id) REFERENCES cabinets(id),
  FOREIGN KEY (fabric_category_id) REFERENCES fabric_categories(id),
  FOREIGN KEY (round_id) REFERENCES ward_issue_rounds(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (resolved_by) REFERENCES users(id)
);

-- เพิ่มคอลัมน์แบบรันซ้ำได้ (MySQL ไม่มี ADD COLUMN IF NOT EXISTS)
SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cabinet_par_levels'
                   AND COLUMN_NAME = 'is_special_pending');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE cabinet_par_levels
     ADD COLUMN is_special_pending BOOLEAN NOT NULL DEFAULT FALSE,
     ADD COLUMN special_addition_id BIGINT UNSIGNED NULL',
  'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
