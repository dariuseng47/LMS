-- =====================================================================================
-- 044 — รับผ้ารีเฟอร์ / version control ของ Par (maximum) / สรุปผลตรวจนับตู้ก่อนเติม
-- =====================================================================================
-- ต้องรัน "ก่อน" อัปโหลด server เวอร์ชันใหม่ — ไม่แก้/ไม่ลบข้อมูลเดิม รันซ้ำได้ทั้งไฟล์
-- รันกับ database เดิม: mysql -u <user> -p <db> < 044_refer_receive_par_versions.sql
--
--   1) fabric_refer_batches / fabric_refer_items — เมนู "รับผ้ารีเฟอร์" (เว็บ + handheld)
--      ผ้าที่หลุดไปโรงพยาบาลอื่นแล้วได้คืนกลับมา: สแกนตรวจสอบ -> บันทึกว่ามาจากที่ไหน / สาเหตุ
--      เก็บ snapshot "สถานะ + แผนก/ตู้สุดท้าย ก่อนสแกน" ของแต่ละชิ้นไว้ (ประวัติไม่เพี้ยนแม้ตู้ถูกลบ/ย้าย)
--      ผูกกับผ้ารายชิ้น (fabric_item_id) — โปรไฟล์ผ้าแสดงเป็นแท็บ "ประวัติรีเฟอร์"
--      ไม่เปลี่ยนสถานะผ้า (บันทึกอย่างเดียว) ดู server/src/controllers/referReceive.controller.js
--
--   2) par_level_versions — อัปเดต Par (maximum) ทั้งโรงพยาบาลผ่านไฟล์ Excel + ย้อนเวอร์ชันได้
--      ทุกครั้งที่อัปโหลด/ย้อนเวอร์ชัน = 1 เวอร์ชัน เก็บ snapshot ของ Par ทั้งโรงพยาบาล "หลัง" ใช้งาน
--      ครั้งแรกที่ใช้ระบบนี้จะเก็บเวอร์ชันตั้งต้น (BASELINE = Par ก่อนอัปโหลดครั้งแรก) ให้อัตโนมัติ
--      ดู server/src/controllers/parVersions.controller.js
--
--   3) ward_issue_rounds.audit_summary — ผลการตรวจนับตู้ก่อนเติมของแต่ละรอบ
--      { expectedQty, scannedQty, unknownQty, anomalyQty, markedInUseQty, backInCabinetQty }
--      (รอบเก่าที่ไม่มีค่านี้ หน้าเว็บนับ "เจอ/เติม" จาก scan_logs ของรอบแทน)
--
--   4) สิทธิ์เมนูใหม่: web.operations.refer_receive.(view|edit), handheld.refer_receive.(view|edit)
-- =====================================================================================

SET NAMES utf8mb4;

-- ---------- 1) รับผ้ารีเฟอร์ ----------
CREATE TABLE IF NOT EXISTS fabric_refer_batches (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id   BIGINT UNSIGNED NOT NULL,
  source        ENUM('WEB','HANDHELD') NOT NULL,
  device_id     BIGINT UNSIGNED NULL,
  refer_from    VARCHAR(255) NOT NULL,   -- ได้คืนมาจากโรงพยาบาล/หน่วยงานไหน (พิมพ์กรอก)
  reason        VARCHAR(255) NOT NULL,   -- สาเหตุที่ผ้าหลุดไป
  note          VARCHAR(1000) NULL,
  item_count    INT UNSIGNED NOT NULL DEFAULT 0,
  user_id       BIGINT UNSIGNED NOT NULL,
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_frb_hospital_created (hospital_id, created_at),
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (device_id) REFERENCES devices(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS fabric_refer_items (
  id                 BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  batch_id           BIGINT UNSIGNED NOT NULL,
  hospital_id        BIGINT UNSIGNED NOT NULL,
  fabric_item_id     BIGINT UNSIGNED NOT NULL,
  epc_code           VARCHAR(64) NOT NULL,
  fabric_category_id BIGINT UNSIGNED NULL,
  category_name      VARCHAR(150) NULL,
  -- snapshot ก่อนสแกน
  prev_status        VARCHAR(30) NULL,
  prev_location_type VARCHAR(50) NULL,
  last_cabinet_id    BIGINT UNSIGNED NULL,
  last_cabinet_name  VARCHAR(150) NULL,
  last_ward_name     VARCHAR(150) NULL,
  last_floor_name    VARCHAR(150) NULL,
  last_building_name VARCHAR(150) NULL,
  last_ward_at       DATETIME NULL,       -- เข้าตู้/แผนกนั้นล่าสุดเมื่อไร (สแกนเติมเข้าตู้)
  last_scan_at       DATETIME NULL,
  last_event_type    VARCHAR(30) NULL,
  INDEX idx_fri2_batch (batch_id),
  INDEX idx_fri2_item (hospital_id, fabric_item_id),
  FOREIGN KEY (batch_id) REFERENCES fabric_refer_batches(id),
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (fabric_item_id) REFERENCES fabric_items(id)
);

-- ---------- 2) version control ของ Par ----------
CREATE TABLE IF NOT EXISTS par_level_versions (
  id                     BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id            BIGINT UNSIGNED NOT NULL,
  version_no             INT UNSIGNED NOT NULL,
  -- BASELINE = Par ก่อนอัปโหลดครั้งแรก (ระบบเก็บให้เอง) | UPLOAD = อัปโหลดไฟล์ | ROLLBACK = ย้อนเวอร์ชัน
  action                 ENUM('BASELINE','UPLOAD','ROLLBACK') NOT NULL,
  file_name              VARCHAR(255) NULL,
  note                   VARCHAR(500) NULL,
  rollback_to_version_id BIGINT UNSIGNED NULL,
  added_count            INT UNSIGNED NOT NULL DEFAULT 0,
  updated_count          INT UNSIGNED NOT NULL DEFAULT 0,
  removed_count          INT UNSIGNED NOT NULL DEFAULT 0,
  changes                JSON NULL,       -- [{cabinetId, fabricCategoryId, fromQty, toQty, ...ชื่อ}]
  snapshot               JSON NOT NULL,   -- {cabinetIds:[...], levels:[{c, f, q, w}]} Par ทั้งโรงพยาบาลหลังใช้งาน
  created_by             BIGINT UNSIGNED NOT NULL,
  created_at             DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_plv_hospital_version (hospital_id, version_no),
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

-- ---------- 3) ward_issue_rounds.audit_summary (เพิ่มคอลัมน์แบบรันซ้ำได้) ----------
SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ward_issue_rounds'
                   AND COLUMN_NAME = 'audit_summary');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE ward_issue_rounds ADD COLUMN audit_summary JSON NULL',
  'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- index ช่วยหน้า "ประวัติการสแกนก่อนเติมผ้า" (ค้นรอบตามช่วงเวลา) — สร้างเฉพาะถ้ายังไม่มี
SET @has_idx := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ward_issue_rounds'
                   AND INDEX_NAME = 'idx_wir_hospital_created');
SET @sql := IF(@has_idx = 0,
  'ALTER TABLE ward_issue_rounds ADD INDEX idx_wir_hospital_created (hospital_id, created_at)',
  'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------- 4) สิทธิ์เมนู ----------
INSERT INTO permissions (perm_key, category, description) VALUES
  ('web.operations.refer_receive.view', 'web:operations', 'ดู: รับผ้ารีเฟอร์'),
  ('web.operations.refer_receive.edit', 'web:operations', 'แก้ไข: รับผ้ารีเฟอร์'),
  ('handheld.refer_receive.view', 'handheld:operations', 'ดู: รับผ้ารีเฟอร์'),
  ('handheld.refer_receive.edit', 'handheld:operations', 'แก้ไข: รับผ้ารีเฟอร์')
ON DUPLICATE KEY UPDATE category = VALUES(category), description = VALUES(description);

-- ADMIN + OPERATOR ใช้งานได้เป็นค่าเริ่มต้น (งานหน้างาน แบบเดียวกับ รับ-ส่งผ้าประจำวอร์ด)
INSERT IGNORE INTO role_default_permissions (role, perm_key) VALUES
  ('ADMIN',    'web.operations.refer_receive.view'),
  ('ADMIN',    'web.operations.refer_receive.edit'),
  ('OPERATOR', 'web.operations.refer_receive.view'),
  ('OPERATOR', 'web.operations.refer_receive.edit'),
  ('ADMIN',    'handheld.refer_receive.view'),
  ('ADMIN',    'handheld.refer_receive.edit'),
  ('OPERATOR', 'handheld.refer_receive.view'),
  ('OPERATOR', 'handheld.refer_receive.edit');
