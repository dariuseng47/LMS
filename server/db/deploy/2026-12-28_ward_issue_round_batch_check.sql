-- ตรวจฐานข้อมูลก่อน/หลังอัป server ที่มี POST /scans/ward-issue-round-batch (แอปจ่ายผ้าทั้งกอง)
-- อ่านอย่างเดียวทั้งไฟล์ — งานนี้ไม่ต้องแก้โครงสร้างตาราง ไม่มี migration ใหม่
-- รันใน phpMyAdmin (เลือกฐานข้อมูลของ LMS ก่อน) ทีละข้อหรือทั้งไฟล์ก็ได้

-- 1) คอลัมน์ที่ API ใหม่ใช้ — ต้องได้ 5 แถว (ไม่ครบ = migration เก่ายังรันไม่ครบ อย่าเพิ่งอัป server)
SELECT TABLE_NAME, COLUMN_NAME
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND (TABLE_NAME, COLUMN_NAME) IN (
    ('scan_logs', 'round_id'),
    ('scan_logs', 'metadata'),
    ('ward_issue_rounds', 'par_snapshot'),
    ('cabinet_par_levels', 'special_addition_id'),
    ('cabinet_par_special_additions', 'round_id')
  );

-- 2) index ของ scan_logs.round_id — ต้องได้อย่างน้อย 1 แถว (ใช้ตรวจว่าชิ้นไหนบันทึกในรอบนี้แล้ว)
SELECT INDEX_NAME, COLUMN_NAME, SEQ_IN_INDEX
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'scan_logs' AND COLUMN_NAME = 'round_id' AND SEQ_IN_INDEX = 1;

-- 3) ผ้าที่ถูกบันทึก "จ่ายเข้าตู้" ซ้ำในรอบเดียวกัน 90 วันล่าสุด (บั๊กเดิม: คำตอบหายแล้วกดยืนยันใหม่)
--    หลังใช้ APK ใหม่ ไม่ควรมีแถวใหม่เพิ่ม
SELECT sl.round_id, c.name AS cabinet_name, f.epc_code, COUNT(*) AS issue_logs,
       MIN(sl.scanned_at) AS first_at, MAX(sl.scanned_at) AS last_at
FROM scan_logs sl
JOIN ward_issue_rounds r ON r.id = sl.round_id
JOIN cabinets c ON c.id = r.cabinet_id
JOIN fabric_items f ON f.id = sl.fabric_item_id
WHERE sl.event_type = 'WARD_ISSUE' AND sl.scanned_at >= NOW() - INTERVAL 90 DAY
GROUP BY sl.round_id, c.name, sl.fabric_item_id, f.epc_code
HAVING COUNT(*) > 1
ORDER BY last_at DESC;

-- 4) หลังลง APK ใหม่: รอบที่จ่ายผ่าน API ใหม่ (batch) — pieces = distinct_items แปลว่าไม่มีบันทึกซ้ำ
SELECT sl.round_id, c.name AS cabinet_name, COUNT(*) AS pieces,
       COUNT(DISTINCT sl.fabric_item_id) AS distinct_items, MAX(sl.scanned_at) AS issued_at
FROM scan_logs sl
JOIN ward_issue_rounds r ON r.id = sl.round_id
JOIN cabinets c ON c.id = r.cabinet_id
WHERE sl.event_type = 'WARD_ISSUE'
  AND JSON_UNQUOTE(JSON_EXTRACT(sl.metadata, '$.batch')) = 'true'
GROUP BY sl.round_id, c.name
ORDER BY issued_at DESC
LIMIT 50;
