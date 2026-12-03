-- เมนู "สรุปจำนวนผ้าจ่ายใช้งาน" (เว็บ: ปฏิบัติการ & ติดตามผ้า › สรุปจำนวนผ้าจ่ายใช้งาน)
--   ผ้าที่คาดว่ายังคงเหลืออยู่ในตู้ + แผนก = ผ้าที่ถูกเติมเข้าตู้แล้ว แต่ยังไม่ถูกคืนกลับมาที่
--   จุดรับผ้าหลังซัก หรือสแกนเข้าสต๊อค — รายงานอ่านอย่างเดียว จึงมีแค่สิทธิ์ view
--   (ดู server/src/config/menuCatalog.js + server/src/controllers/wardOutstanding.controller.js)
--
-- ไม่แก้ตาราง — เพิ่มแค่แถวสิทธิ์ รันซ้ำได้
-- รันกับ database เดิม: mysql -u <user> -p <db> < 042_ward_outstanding_permission.sql

INSERT INTO permissions (perm_key, category, description) VALUES
  ('web.operations.ward_outstanding.view', 'web:operations', 'ดู: สรุปจำนวนผ้าจ่ายใช้งาน')
ON DUPLICATE KEY UPDATE category = VALUES(category), description = VALUES(description);

-- ADMIN + OPERATOR เห็นเมนูเป็นค่าเริ่มต้น (เหมือน "ประวัติ & วิเคราะห์การเติมผ้า")
INSERT IGNORE INTO role_default_permissions (role, perm_key) VALUES
  ('ADMIN',    'web.operations.ward_outstanding.view'),
  ('OPERATOR', 'web.operations.ward_outstanding.view');
