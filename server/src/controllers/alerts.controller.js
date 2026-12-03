import { pool } from '../db/pool.js';
import { getStuckItems } from '../utils/alerts.js';
import { resolveTenantId } from '../utils/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';

// ข้ามขั้นตอน: อ่านย้อนหลังได้สูงสุดเท่านี้แถว (ไว้สรุปเป็นรูปแบบ) แสดงรายชิ้นแค่ล่าสุด DETAIL_LIMIT แถว
const STEP_SKIPPED_SCAN_LIMIT = 5000;
const STEP_SKIPPED_DETAIL_LIMIT = 100;
const REGISTERED_INITIAL_STATUS = 'CENTRAL_STOCK';

const parseJson = (value) => {
  if (!value || typeof value === 'object') return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

// สถานะของผ้าหลังเกิด scan log หนึ่งแถว — ใช้อนุมานสถานะก่อนสแกนให้ log เก่าที่ยังไม่มี metadata.fromStatus
function statusAfterLog(log) {
  const meta = parseJson(log.metadata);
  if (meta?.toStatus) return meta.toStatus;
  switch (log.event_type) {
    case 'WASH_RECEIVE':
    case 'WEIGHT_COUNT':
    case 'BUNDLE_CHECK':
    case 'WARD_RECEIVE':
      return 'WASH';
    case 'STOCK_SCAN':
      return log.stock_type ?? 'CENTRAL_STOCK';
    case 'WARD_ISSUE':
      return 'WARD_CABINET';
    case 'HOLD':
      return 'HOLD';
    default:
      return null;
  }
}

/**
 * GET /api/v1/alerts — ทุก role (ดู docs/api-spec.md)
 * รวมแจ้งเตือน 5 ประเภทตาม Advanced_Feature_Details&Rules.md หัวข้อ A/C/E:
 * par level ต่ำ, ผ้าค้างสถานะเกินเวลา, สัญญาณอ่อนกว่าเกณฑ์, ข้ามขั้นตอน, อุปกรณ์ offline
 */
export const listAlerts = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);

  const statusTimeout = await getStuckItems(tenantId);

  const [parLevel] = await pool.query(
    `SELECT cpl.cabinet_id, c.name AS cabinet_name, dept.name AS department_name,
            cpl.fabric_category_id, fc.name AS category_name,
            cpl.par_level_qty, cpl.warning_pct, COALESCE(cur.qty, 0) AS current_qty
     FROM cabinet_par_levels cpl
     JOIN cabinets c ON c.id = cpl.cabinet_id AND c.deleted_at IS NULL
     JOIN departments dept ON dept.id = c.department_id
     JOIN fabric_categories fc ON fc.id = cpl.fabric_category_id
     LEFT JOIN (
       SELECT current_location_id, fabric_category_id, COUNT(*) AS qty
       FROM fabric_items
       WHERE hospital_id = ? AND deleted_at IS NULL AND current_location_type = 'CABINET'
       GROUP BY current_location_id, fabric_category_id
     ) cur ON cur.current_location_id = cpl.cabinet_id AND cur.fabric_category_id = cpl.fabric_category_id
     WHERE c.hospital_id = ?
       -- ผ้าเพิ่มพิเศษที่ยังรอแอดมินยืนยัน (ใช้เป็นครั้งคราว) ไม่แจ้งเตือน Par ต่ำ ดู utils/specialPar.js
       AND cpl.is_special_pending = FALSE
       AND COALESCE(cur.qty, 0) <= cpl.par_level_qty * cpl.warning_pct / 100
     ORDER BY current_qty ASC`,
    [tenantId, tenantId]
  );

  const [deviceOffline] = await pool.query(
    `SELECT id, device_type, caretaker_name, caretaker_phone, last_heartbeat_at
     FROM devices WHERE hospital_id = ? AND status = 'OFFLINE'`,
    [tenantId]
  );

  const [weakSignal] = await pool.query(
    `SELECT sl.id, sl.fabric_item_id, fi.epc_code, sl.device_id, d.device_type,
            sl.rssi_dbm, d.rssi_threshold_dbm, sl.scanned_at
     FROM scan_logs sl
     JOIN devices d ON d.id = sl.device_id
     JOIN fabric_items fi ON fi.id = sl.fabric_item_id
     WHERE sl.hospital_id = ? AND sl.rssi_dbm IS NOT NULL AND sl.rssi_dbm < d.rssi_threshold_dbm
       AND sl.scanned_at >= NOW() - INTERVAL 24 HOUR
     ORDER BY sl.scanned_at DESC
     LIMIT 50`,
    [tenantId]
  );

  // ข้ามขั้นตอน — แนบข้อมูลให้หน้าเว็บบอกได้ว่า "ข้ามจากสถานะไหน มาเจอที่ขั้นตอนไหน":
  // from_status = สถานะก่อนสแกน (metadata.fromStatus ที่บันทึกตั้งแต่รอบนี้ — log เก่าไม่มี ใช้อนุมานจาก
  // log ก่อนหน้าแทน) + log ล่าสุดก่อนหน้าของผ้าชิ้นนั้น (ขั้นตอนที่ผ่านมาล่าสุดจริง ๆ)
  const [stepSkippedRows] = await pool.query(
    `SELECT sl.id, sl.fabric_item_id, sl.event_type, sl.scanned_at, sl.metadata, sl.device_id,
            sl.user_id, ssr.stock_type,
            (SELECT p.id FROM scan_logs p
              WHERE p.fabric_item_id = sl.fabric_item_id
                AND (p.scanned_at < sl.scanned_at OR (p.scanned_at = sl.scanned_at AND p.id < sl.id))
              ORDER BY p.scanned_at DESC, p.id DESC LIMIT 1) AS prev_log_id
     FROM scan_logs sl
     LEFT JOIN stock_scan_rounds ssr ON ssr.id = sl.stock_round_id
     WHERE sl.hospital_id = ? AND sl.is_step_skipped = TRUE
       AND sl.scanned_at >= NOW() - INTERVAL 7 DAY
     ORDER BY sl.scanned_at DESC, sl.id DESC
     LIMIT ${STEP_SKIPPED_SCAN_LIMIT}`,
    [tenantId]
  );

  const prevIds = [...new Set(stepSkippedRows.map((r) => r.prev_log_id).filter(Boolean))];
  const prevById = new Map();
  if (prevIds.length) {
    const [prevRows] = await pool.query(
      `SELECT p.id, p.event_type, p.scanned_at, p.metadata, ssr.stock_type
       FROM scan_logs p
       LEFT JOIN stock_scan_rounds ssr ON ssr.id = p.stock_round_id
       WHERE p.hospital_id = ? AND p.id IN (?)`,
      [tenantId, prevIds]
    );
    prevRows.forEach((r) => prevById.set(r.id, r));
  }

  const skippedAll = stepSkippedRows.map((row) => {
    const meta = parseJson(row.metadata);
    const prev = prevById.get(row.prev_log_id);
    // ไม่มี log ก่อนหน้าเลย = ผ้าใหม่ที่เพิ่งลงทะเบียน (เริ่มที่สต๊อกกลางเสมอ — ดู services/fabricRegistration.js)
    const fromRegistration = !prev;
    const fromStatus =
      meta?.fromStatus ?? (prev ? statusAfterLog(prev) : REGISTERED_INITIAL_STATUS);
    return {
      id: row.id,
      fabric_item_id: row.fabric_item_id,
      event_type: row.event_type,
      stock_type: row.stock_type,
      scanned_at: row.scanned_at,
      device_id: row.device_id,
      user_id: row.user_id,
      to_status: meta?.toStatus ?? statusAfterLog(row),
      from_status: fromStatus,
      from_status_inferred: !meta?.fromStatus && !!fromStatus,
      from_registration: fromRegistration,
      prev_event_type: prev?.event_type ?? null,
      prev_stock_type: prev?.stock_type ?? null,
      prev_scanned_at: prev?.scanned_at ?? null,
    };
  });

  // สรุปเป็น "รูปแบบ" สถานะเดิม -> ขั้นตอนที่สแกน ทั้ง 7 วัน (ผ้าที่ข้ามมักมาเป็นชุดใหญ่จากสาเหตุเดียวกัน)
  const patternMap = new Map();
  skippedAll.forEach((r) => {
    const key = `${r.from_status ?? '-'}|${r.from_registration}|${r.event_type}|${r.to_status ?? '-'}`;
    const p = patternMap.get(key) ?? {
      from_status: r.from_status,
      from_registration: r.from_registration,
      event_type: r.event_type,
      to_status: r.to_status,
      count: 0,
      last_at: r.scanned_at,
    };
    p.count += 1;
    patternMap.set(key, p);
  });
  const stepSkippedPatterns = [...patternMap.values()].sort((x, y) => y.count - x.count);

  // รายการรายชิ้นล่าสุด — เติมชื่อประเภทผ้า / ผู้สแกน / สถานะปัจจุบัน
  const latest = skippedAll.slice(0, STEP_SKIPPED_DETAIL_LIMIT);
  const itemIds = [...new Set(latest.map((r) => r.fabric_item_id))];
  const userIds = [...new Set(latest.map((r) => r.user_id).filter(Boolean))];
  const deviceIds = [...new Set(latest.map((r) => r.device_id).filter(Boolean))];
  const [[itemRows], [userRows], [deviceRows]] = await Promise.all([
    itemIds.length
      ? pool.query(
          `SELECT fi.id, fi.epc_code, fi.status, fc.name AS category_name, fg.name AS group_name
           FROM fabric_items fi
           LEFT JOIN fabric_categories fc ON fc.id = fi.fabric_category_id
           LEFT JOIN fabric_groups fg ON fg.id = fc.group_id
           WHERE fi.hospital_id = ? AND fi.id IN (?)`,
          [tenantId, itemIds]
        )
      : [[]],
    userIds.length ? pool.query('SELECT id, full_name FROM users WHERE id IN (?)', [userIds]) : [[]],
    deviceIds.length
      ? pool.query('SELECT id, device_type FROM devices WHERE id IN (?)', [deviceIds])
      : [[]],
  ]);
  const itemById = new Map(itemRows.map((r) => [r.id, r]));
  const userById = new Map(userRows.map((r) => [r.id, r.full_name]));
  const deviceById = new Map(deviceRows.map((r) => [r.id, r.device_type]));
  const stepSkipped = latest.map(({ user_id: userId, ...r }) => {
    const item = itemById.get(r.fabric_item_id);
    return {
      ...r,
      epc_code: item?.epc_code ?? null,
      current_status: item?.status ?? null,
      category_name: item?.category_name ?? null,
      group_name: item?.group_name ?? null,
      user_name: userById.get(userId) ?? null,
      device_type: deviceById.get(r.device_id) ?? null,
    };
  });

  return res.json({
    statusTimeout,
    parLevel,
    deviceOffline,
    weakSignal,
    stepSkipped,
    stepSkippedTotal: skippedAll.length,
    stepSkippedPatterns,
  });
});
