-- ============================================================
-- LMS Database Schema — รวมจาก docs/data-model.md, docs/rbac-permissions.md,
-- docs/offline-sync-conflict-resolution.md, docs/device-network-failure-handling.md
-- รันไฟล์นี้กับ database ที่ตั้งชื่อไว้ใน server/.env (DB_NAME) เช่น:
--   mysql -u root -p laundry_db < server/db/schema.sql
-- ============================================================

-- ===== Tenancy =====
CREATE TABLE IF NOT EXISTS organizations (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(150) NOT NULL,
  region        VARCHAR(100),
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at    DATETIME NULL
);

CREATE TABLE IF NOT EXISTS hospitals (                      -- = TENANT
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NOT NULL,
  name            VARCHAR(150) NOT NULL,
  quota_config    JSON,
  created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at      DATETIME NULL,
  FOREIGN KEY (organization_id) REFERENCES organizations(id)
);

-- ===== Ward structure: รพ. -> ตึก -> ชั้น -> แผนก -> ตู้ =====
CREATE TABLE IF NOT EXISTS departments (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id   BIGINT UNSIGNED NOT NULL,
  parent_id     BIGINT UNSIGNED NULL,
  level_type    ENUM('BUILDING','FLOOR','WARD') NOT NULL,
  name          VARCHAR(150) NOT NULL,
  deleted_at    DATETIME NULL,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (parent_id) REFERENCES departments(id)
);

CREATE TABLE IF NOT EXISTS cabinets (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id   BIGINT UNSIGNED NOT NULL,
  department_id BIGINT UNSIGNED NOT NULL,
  name          VARCHAR(150) NOT NULL,
  deleted_at    DATETIME NULL,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (department_id) REFERENCES departments(id)
);

-- หมวดหมู่ผ้า (เช่น ผ้าเสตอไลส์ / ผ้าสามัญ) — ชั้นบนสุด ประเภทผ้าสังกัดอยู่ใต้หมวดหมู่นี้
CREATE TABLE IF NOT EXISTS fabric_groups (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  description VARCHAR(500) NULL,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  UNIQUE KEY uq_fabric_groups_hospital_name (hospital_id, name)
);

-- ประเภทผ้า (เช่น ชุดผ่าตัด / ผ้าปูเตียง / ผ้าปลอกหมอน) — ผ้าแต่ละชิ้นผูกกับตารางนี้ (fabric_category_id)
CREATE TABLE IF NOT EXISTS fabric_categories (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id     BIGINT UNSIGNED NOT NULL,
  group_id        BIGINT UNSIGNED NULL,
  name            VARCHAR(150) NOT NULL,
  description     VARCHAR(500) NULL,
  max_wash_cycles INT UNSIGNED,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (group_id) REFERENCES fabric_groups(id)
);

CREATE TABLE IF NOT EXISTS cabinet_par_levels (
  id                  BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  cabinet_id          BIGINT UNSIGNED NOT NULL,
  fabric_category_id  BIGINT UNSIGNED NOT NULL,
  par_level_qty       INT UNSIGNED NOT NULL,
  warning_pct         TINYINT UNSIGNED NOT NULL DEFAULT 20,
  -- ผ้าเพิ่มพิเศษ (ตั้ง Par ให้อัตโนมัติตอนเติม) ยังรอแอดมินยืนยัน — ดู migrations/043_special_par_additions.sql
  is_special_pending  BOOLEAN NOT NULL DEFAULT FALSE,
  special_addition_id BIGINT UNSIGNED NULL,
  FOREIGN KEY (cabinet_id) REFERENCES cabinets(id),
  FOREIGN KEY (fabric_category_id) REFERENCES fabric_categories(id)
);

-- ===== Users & RBAC =====
CREATE TABLE IF NOT EXISTS users (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id   BIGINT UNSIGNED NULL,          -- NULL เฉพาะ superadmin
  role          ENUM('SUPERADMIN','ADMIN','OPERATOR') NOT NULL,
  managed_by    BIGINT UNSIGNED NULL,
  username      VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  pin_hash      CHAR(64) NULL UNIQUE, -- HMAC-SHA256(pin, PIN_PEPPER) — login PIN 6 หลักจาก handheld
  full_name     VARCHAR(150) NOT NULL,
  phone         VARCHAR(30),
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at    DATETIME NULL,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (managed_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id       BIGINT UNSIGNED NOT NULL,
  token_hash    VARCHAR(255) NOT NULL,
  expires_at    DATETIME NOT NULL,
  revoked_at    DATETIME NULL,
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_token_hash (token_hash)
);

CREATE TABLE IF NOT EXISTS permissions (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  perm_key      VARCHAR(100) NOT NULL UNIQUE,
  category      VARCHAR(100) NOT NULL,
  description   VARCHAR(255)
);

CREATE TABLE IF NOT EXISTS role_default_permissions (
  role          ENUM('ADMIN','OPERATOR') NOT NULL,
  perm_key      VARCHAR(100) NOT NULL,
  PRIMARY KEY (role, perm_key)
);

CREATE TABLE IF NOT EXISTS user_permission_overrides (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id       BIGINT UNSIGNED NOT NULL,
  perm_key      VARCHAR(100) NOT NULL,
  effect        ENUM('GRANT','DENY') NOT NULL,
  granted_by    BIGINT UNSIGNED NOT NULL,
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (granted_by) REFERENCES users(id),
  UNIQUE KEY uq_user_perm (user_id, perm_key)
);

-- ===== Fabric & Lot =====
CREATE TABLE IF NOT EXISTS fabric_lots (
  id                  BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id         BIGINT UNSIGNED NOT NULL,
  fabric_category_id  BIGINT UNSIGNED NULL,
  lot_code            VARCHAR(100) NOT NULL,
  purchased_at        DATE,
  quantity            INT UNSIGNED NOT NULL,
  max_wash_cycles     INT UNSIGNED NULL COMMENT 'override ค่า default ของหมวดหมู่ ถ้ามี',
  max_usage_months    INT UNSIGNED NULL COMMENT 'อายุการใช้งานสูงสุดนับจากวันจัดซื้อ (เดือน)',
  created_by          BIGINT UNSIGNED NOT NULL,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (fabric_category_id) REFERENCES fabric_categories(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

-- ประเภทผ้าในล็อต + จำนวนสั่งซื้อ (1 ล็อตมีได้หลายประเภท) — ดู migrations/041_fabric_lot_lines.sql
CREATE TABLE IF NOT EXISTS fabric_lot_lines (
  id                 BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  fabric_lot_id      BIGINT UNSIGNED NOT NULL,
  fabric_category_id BIGINT UNSIGNED NOT NULL,
  quantity           INT UNSIGNED NOT NULL,
  UNIQUE KEY uq_fll_lot_category (fabric_lot_id, fabric_category_id),
  FOREIGN KEY (fabric_lot_id) REFERENCES fabric_lots(id),
  FOREIGN KEY (fabric_category_id) REFERENCES fabric_categories(id)
);

CREATE TABLE IF NOT EXISTS fabric_items (
  id                    BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  epc_code              VARCHAR(64) NOT NULL UNIQUE,
  hospital_id           BIGINT UNSIGNED NOT NULL,
  fabric_category_id    BIGINT UNSIGNED NOT NULL,
  fabric_lot_id         BIGINT UNSIGNED NULL,
  status                ENUM('WASH','CENTRAL_STOCK','WARD_CABINET','IN_USE_WARD',
                              'HOLD','DECOMMISSIONED','PENDING_DECOMMISSION','REWASH',
                              'CENTRAL_SUPPLY') NOT NULL,
  current_location_type VARCHAR(50),
  current_location_id   BIGINT UNSIGNED NULL,
  wash_count            INT UNSIGNED NOT NULL DEFAULT 0,
  photo_url             VARCHAR(500),
  created_at            DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at            DATETIME NULL,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (fabric_category_id) REFERENCES fabric_categories(id),
  FOREIGN KEY (fabric_lot_id) REFERENCES fabric_lots(id),
  INDEX idx_hospital_status (hospital_id, status),
  INDEX idx_fi_hospital_created (hospital_id, created_at),
  INDEX idx_fi_hospital_status_updated (hospital_id, status, updated_at)
);

CREATE TABLE IF NOT EXISTS hold_decommission_records (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  fabric_item_id BIGINT UNSIGNED NOT NULL,
  action_type    ENUM('HOLD','DECOMMISSION') NOT NULL,
  reason_code    VARCHAR(100) NOT NULL,
  photo_url      VARCHAR(500),
  created_by     BIGINT UNSIGNED NOT NULL,
  created_at     DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (fabric_item_id) REFERENCES fabric_items(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS transfer_records (
  id                BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  fabric_item_id    BIGINT UNSIGNED NOT NULL,
  from_hospital_id  BIGINT UNSIGNED NOT NULL,
  to_hospital_id    BIGINT UNSIGNED NOT NULL,
  approved_by       BIGINT UNSIGNED NOT NULL,
  transferred_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (fabric_item_id) REFERENCES fabric_items(id),
  FOREIGN KEY (from_hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (to_hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (approved_by) REFERENCES users(id)
);

-- ===== Devices & Scanning =====
CREATE TABLE IF NOT EXISTS devices (
  id                     BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id            BIGINT UNSIGNED NOT NULL,
  device_type            ENUM('WEIGHT_GATE','FOLDING_TABLE','WARD_KIOSK','HANDHELD') NOT NULL,
  install_location_type  VARCHAR(50),
  install_location_id    BIGINT UNSIGNED NULL,
  rssi_threshold_dbm     INT NOT NULL DEFAULT -65,
  caretaker_name         VARCHAR(150),
  caretaker_phone        VARCHAR(30),
  last_heartbeat_at      DATETIME NULL,
  status                 ENUM('ONLINE','OFFLINE') NOT NULL DEFAULT 'OFFLINE',
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id)
);

-- Flow "สแกนเพิ่มผ้าด้วย Handheld": สร้าง lot -> trigger อุปกรณ์ handheld ที่ผูกไว้ให้เข้าโหมดสแกน
-- -> อุปกรณ์ส่งรายการ EPC ที่เจอกลับมา -> แอดมินตรวจสอบแล้วกดยืนยัน ค่อย commit เป็น fabric_items จริง
CREATE TABLE IF NOT EXISTS registration_scan_sessions (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id     BIGINT UNSIGNED NOT NULL,
  fabric_lot_id   BIGINT UNSIGNED NOT NULL,
  device_id       BIGINT UNSIGNED NOT NULL,       -- ต้องเป็น devices.device_type = 'HANDHELD'
  status          ENUM('PENDING','SCANNING','REPORTED','CONFIRMED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  scanned_epcs    JSON NULL,
  triggered_by    BIGINT UNSIGNED NOT NULL,
  confirmed_by    BIGINT UNSIGNED NULL,
  confirmed_at    DATETIME NULL,
  created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (fabric_lot_id) REFERENCES fabric_lots(id),
  FOREIGN KEY (device_id) REFERENCES devices(id),
  FOREIGN KEY (triggered_by) REFERENCES users(id),
  FOREIGN KEY (confirmed_by) REFERENCES users(id)
);

-- อัปเดตทุกครั้งที่ device เปลี่ยนสถานะ online/offline — ใช้คำนวณ uptime % ย้อนหลัง
CREATE TABLE IF NOT EXISTS device_status_log (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  device_id     BIGINT UNSIGNED NOT NULL,
  status        ENUM('ONLINE','OFFLINE') NOT NULL,
  changed_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (device_id) REFERENCES devices(id)
);

-- "รอบ" จ่ายผ้าไปวอร์ด — เริ่มนับตอนตรวจนับตู้ผ้า (cabinet-audit) สำเร็จ 1 ครั้ง แล้วผ้าที่จ่ายออก
-- ทุกชิ้นในรอบนั้นผูก round_id เดียวกัน ใช้ทำหน้า "ประวัติการจ่ายผ้า" บนมือถือ
CREATE TABLE IF NOT EXISTS ward_issue_rounds (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id   BIGINT UNSIGNED NOT NULL,
  cabinet_id    BIGINT UNSIGNED NOT NULL,
  user_id       BIGINT UNSIGNED NOT NULL,
  -- Par ณ ตอนตรวจนับรอบนี้ {"<fabric_category_id>": qty} ดู migrations/037_ward_issue_round_par_snapshot.sql
  par_snapshot  JSON NULL,
  -- ผลตรวจนับตู้ก่อนเติมของรอบ {expectedQty, scannedQty, markedInUseQty, ...} ดู migrations/044
  audit_summary JSON NULL,
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_wir_hospital_created (hospital_id, created_at),
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (cabinet_id) REFERENCES cabinets(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- ประวัติ "ผ้าเพิ่มพิเศษ" — เติมผ้าประเภทที่ตู้ไม่ได้ตั้ง Par ไว้ ระบบตั้ง Par ให้อัตโนมัติ ดู migrations/043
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

-- "รับผ้าหลังซัก & ชั่งน้ำหนักผ้า" — จุดอ่าน RFID ที่ประตูชั่งน้ำหนัก: สแกนหลาย EPC พร้อมกันเป็นชุด
-- ใช้น้ำหนักเดียวกันทั้งชุด ดู server/db/migrations/018_wash_receive_batches.sql
CREATE TABLE IF NOT EXISTS wash_receive_batches (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id   BIGINT UNSIGNED NOT NULL,
  weight_kg     DECIMAL(8,3) NOT NULL,
  item_count    INT UNSIGNED NOT NULL DEFAULT 0,
  user_id       BIGINT UNSIGNED NOT NULL,
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- "สแกนเข้าสต๊อค" — สแกนผ้าที่ซัก/อบ/พับเสร็จผ่านเครื่องอ่าน RFID จุดตรวจสอบเป็นชุด (~4-5 ชิ้น/รอบ)
-- ดู server/db/migrations/020_stock_scan_rounds.sql
-- stock_type = สต๊อคปลายทางของรอบ (CENTRAL_STOCK สต๊อกกลาง | CENTRAL_SUPPLY จ่ายกลาง) ดู 039
CREATE TABLE IF NOT EXISTS stock_scan_rounds (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id   BIGINT UNSIGNED NOT NULL,
  device_id     BIGINT UNSIGNED NULL,
  stock_type    VARCHAR(30) NOT NULL DEFAULT 'CENTRAL_STOCK',
  item_count    INT UNSIGNED NOT NULL DEFAULT 0,
  user_id       BIGINT UNSIGNED NOT NULL,
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (device_id) REFERENCES devices(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS scan_logs (
  id                  BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id         BIGINT UNSIGNED NOT NULL,
  fabric_item_id      BIGINT UNSIGNED NOT NULL,
  device_id           BIGINT UNSIGNED NULL,
  user_id             BIGINT UNSIGNED NULL,
  event_type          ENUM('WEIGHT_COUNT','BUNDLE_CHECK','WARD_ISSUE','WARD_RECEIVE',
                            'HOLD','DECOMMISSION','TRANSFER','CABINET_AUDIT','WASH_RECEIVE',
                            'STOCK_SCAN','STATUS_CHANGE') NOT NULL,
  round_id            BIGINT UNSIGNED NULL,
  batch_id            BIGINT UNSIGNED NULL,
  stock_round_id      BIGINT UNSIGNED NULL,
  weight_kg           DECIMAL(6,3) NULL,
  sensor_error        BOOLEAN NOT NULL DEFAULT FALSE,
  rssi_dbm            INT NULL,
  is_step_skipped     BOOLEAN NOT NULL DEFAULT FALSE,
  latitude            DECIMAL(10,7) NULL,
  longitude           DECIMAL(10,7) NULL,
  synced_from_offline BOOLEAN NOT NULL DEFAULT FALSE,
  scanned_at          DATETIME NOT NULL,
  created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (fabric_item_id) REFERENCES fabric_items(id),
  FOREIGN KEY (device_id) REFERENCES devices(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (round_id) REFERENCES ward_issue_rounds(id),
  FOREIGN KEY (batch_id) REFERENCES wash_receive_batches(id),
  FOREIGN KEY (stock_round_id) REFERENCES stock_scan_rounds(id),
  INDEX idx_fabric_scanned (fabric_item_id, scanned_at)
);

-- ประวัติ "ส่งซักใหม่" (REWASH) — snapshot สถานะเดิม/ตู้/แผนก ณ ตอนส่ง ดู migrations/038_rewash_status.sql
CREATE TABLE IF NOT EXISTS rewash_records (
  id                 BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id        BIGINT UNSIGNED NOT NULL,
  fabric_item_id     BIGINT UNSIGNED NOT NULL,
  fabric_category_id BIGINT UNSIGNED NOT NULL,
  prev_status        VARCHAR(30) NOT NULL,
  prev_location_type VARCHAR(50) NULL,
  cabinet_id         BIGINT UNSIGNED NULL,
  department_id      BIGINT UNSIGNED NULL,
  reason_code        VARCHAR(100) NULL,
  user_id            BIGINT UNSIGNED NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at          DATETIME NULL,
  close_type         VARCHAR(20) NULL,
  wash_batch_id      BIGINT UNSIGNED NULL,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (fabric_item_id) REFERENCES fabric_items(id),
  FOREIGN KEY (fabric_category_id) REFERENCES fabric_categories(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_rr_hospital_created (hospital_id, created_at),
  INDEX idx_rr_item_open (hospital_id, fabric_item_id, closed_at)
);

-- ประวัติการลงทะเบียนผ้า: 1 รอบ = กดยืนยัน 1 ครั้ง — ดู migrations/040_fabric_registration_history.sql
CREATE TABLE IF NOT EXISTS fabric_registration_batches (
  id                 BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id        BIGINT UNSIGNED NOT NULL,
  source             ENUM('READER','HANDHELD','MANUAL','LEGACY') NOT NULL,
  device_id          BIGINT UNSIGNED NULL,
  session_id         BIGINT UNSIGNED NULL,
  fabric_category_id BIGINT UNSIGNED NULL,
  category_name      VARCHAR(150) NULL,
  fabric_lot_id      BIGINT UNSIGNED NULL,
  item_count         INT UNSIGNED NOT NULL DEFAULT 0,
  skipped_count      INT UNSIGNED NOT NULL DEFAULT 0,
  created_by         BIGINT UNSIGNED NULL,
  created_at         DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_frb_hospital_created (hospital_id, created_at),
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (device_id) REFERENCES devices(id),
  FOREIGN KEY (session_id) REFERENCES registration_scan_sessions(id),
  FOREIGN KEY (fabric_category_id) REFERENCES fabric_categories(id) ON DELETE SET NULL,
  FOREIGN KEY (fabric_lot_id) REFERENCES fabric_lots(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS fabric_registration_items (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  batch_id       BIGINT UNSIGNED NOT NULL,
  fabric_item_id BIGINT UNSIGNED NOT NULL,
  epc_code       VARCHAR(64) NOT NULL,
  UNIQUE KEY uq_fri_item (fabric_item_id),
  INDEX idx_fri_batch (batch_id),
  FOREIGN KEY (batch_id) REFERENCES fabric_registration_batches(id),
  FOREIGN KEY (fabric_item_id) REFERENCES fabric_items(id)
);

-- "รับผ้ารีเฟอร์" — ผ้าที่หลุดไปโรงพยาบาลอื่นแล้วได้คืน (snapshot แผนก/ตู้สุดท้ายก่อนสแกน) ดู migrations/044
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

-- version control ของ Par (อัปเดตผ่านไฟล์ Excel / ย้อนเวอร์ชัน) ดู migrations/044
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

-- ===== Offline Sync Conflict Resolution =====
CREATE TABLE IF NOT EXISTS sync_conflicts (
  id                        BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id               BIGINT UNSIGNED NOT NULL,
  fabric_item_id            BIGINT UNSIGNED NOT NULL,
  candidate_a_scan_log_id   BIGINT UNSIGNED NOT NULL,
  candidate_b_scan_log_id   BIGINT UNSIGNED NOT NULL,
  status                    ENUM('PENDING','RESOLVED') NOT NULL DEFAULT 'PENDING',
  resolved_scan_log_id      BIGINT UNSIGNED NULL,
  resolved_by               BIGINT UNSIGNED NULL,
  resolved_at               DATETIME NULL,
  created_at                DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  FOREIGN KEY (fabric_item_id) REFERENCES fabric_items(id),
  FOREIGN KEY (candidate_a_scan_log_id) REFERENCES scan_logs(id),
  FOREIGN KEY (candidate_b_scan_log_id) REFERENCES scan_logs(id),
  FOREIGN KEY (resolved_scan_log_id) REFERENCES scan_logs(id),
  FOREIGN KEY (resolved_by) REFERENCES users(id)
);

-- ===== Audit (append-only — ห้าม UPDATE/DELETE จาก app user) =====
CREATE TABLE IF NOT EXISTS audit_logs (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id   BIGINT UNSIGNED NULL,
  user_id       BIGINT UNSIGNED NOT NULL,
  action        VARCHAR(150) NOT NULL,
  entity_type   VARCHAR(100) NOT NULL,
  entity_id     BIGINT UNSIGNED NULL,
  metadata      JSON,
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);
