import { pool } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { logAudit } from '../utils/auditLog.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { resolveTenantId, resolveWritableTenantId } from '../utils/tenant.js';
import { emitToHospital } from './scans.controller.js';

// ============================================================================
// "รับผ้ารีเฟอร์" (เว็บ: ปฏิบัติการ & ติดตามผ้า › รับผ้ารีเฟอร์ + handheld) — migration 044
//
// ปัญหาหน้างาน: ผ้าหลุดไปโรงพยาบาลอื่นที่อยู่นอกการควบคุม (ติดไปกับผู้ป่วยส่งต่อ / รถรับ-ส่ง ฯลฯ)
// พอได้คืนมา สแกนตรวจสอบแล้วระบบบอกว่า ก่อนหลุดไปผ้าแต่ละชิ้นอยู่สถานะอะไร อยู่แผนก/ตู้ไหนล่าสุด
// แล้วบันทึกเป็นชุด (มาจากที่ไหน — พิมพ์กรอก / สาเหตุ / หมายเหตุ) ผูกกับผ้ารายชิ้นเป็นประวัติ
//
// บันทึกอย่างเดียว ไม่เปลี่ยนสถานะผ้า — ผ้าที่ได้คืนส่งเข้า "รับผ้าหลังซัก" ตามปกติต่อได้เลย
//
// "แผนก/ตู้สุดท้าย ก่อนสแกน":
//   ผ้ายังผูกตู้อยู่ (current_location_type = CABINET) -> ตู้นั้น
//   ไม่งั้น -> ตู้ของการสแกนเติมเข้าตู้ (WARD_ISSUE) ครั้งล่าสุด (scan_logs.metadata.cabinetId)
// เก็บเป็น snapshot ชื่อ ตึก/ชั้น/แผนก/ตู้ ไว้ในแถวประวัติ — ตู้ถูกลบ/ย้ายทีหลังประวัติก็ไม่เพี้ยน
// ============================================================================

const MAX_LOOKUP = 1000;

// ตู้ทั้งหมดของ tenant (รวมที่ถูกลบ — ผ้าอาจเคยอยู่ตู้ที่ลบไปแล้ว) + ชื่อแผนก/ชั้น/ตึกต้นสังกัด
async function loadCabinetPaths(tenantId, cabinetIds) {
  if (cabinetIds.length === 0) return new Map();
  const [rows] = await pool.query(
    `SELECT c.id, c.name, c.deleted_at,
            w.id AS ward_id, w.name AS ward_name, w.level_type AS ward_level,
            f.id AS floor_id, f.name AS floor_name, f.level_type AS floor_level,
            b.id AS building_id, b.name AS building_name, b.level_type AS building_level
     FROM cabinets c
     LEFT JOIN departments w ON w.id = c.department_id
     LEFT JOIN departments f ON f.id = w.parent_id
     LEFT JOIN departments b ON b.id = f.parent_id
     WHERE c.hospital_id = ? AND c.id IN (?)`,
    [tenantId, cabinetIds]
  );
  return new Map(
    rows.map((r) => {
      // ลำดับชั้นปกติ ตึก › ชั้น › แผนก — แผนกที่ผูกตรงใต้ตึก (ไม่มีชั้น) ก็ยังหาตึกเจอ
      const building =
        r.floor_level === 'BUILDING' ? r.floor_name : r.building_level === 'BUILDING' ? r.building_name : null;
      const floor = r.floor_level === 'FLOOR' ? r.floor_name : null;
      return [
        Number(r.id),
        {
          cabinetId: Number(r.id),
          cabinetName: r.name,
          cabinetDeleted: !!r.deleted_at,
          wardId: r.ward_id == null ? null : Number(r.ward_id),
          wardName: r.ward_name ?? null,
          floorName: floor,
          buildingName: building,
        },
      ];
    })
  );
}

/**
 * ข้อมูลผ้า + ตำแหน่งสุดท้ายก่อนสแกน ราย EPC (ใช้ทั้งหน้าจอสแกน และตอนบันทึก — snapshot ค่าเดียวกัน)
 */
async function lookupReferItems(tenantId, epcCodes) {
  if (epcCodes.length === 0) return [];
  const [rows] = await pool.query(
    `SELECT f.id, f.epc_code, f.status, f.current_location_type, f.current_location_id,
            f.fabric_category_id, f.wash_count, fc.name AS category_name, fg.name AS group_name,
            (SELECT sl.event_type FROM scan_logs sl
               WHERE sl.fabric_item_id = f.id AND sl.hospital_id = f.hospital_id
               ORDER BY sl.scanned_at DESC, sl.id DESC LIMIT 1) AS last_event_type,
            (SELECT MAX(sl.scanned_at) FROM scan_logs sl
               WHERE sl.fabric_item_id = f.id AND sl.hospital_id = f.hospital_id) AS last_scanned_at,
            (SELECT CONCAT(sl.scanned_at, '|', COALESCE(JSON_UNQUOTE(JSON_EXTRACT(sl.metadata, '$.cabinetId')), ''))
               FROM scan_logs sl
               WHERE sl.fabric_item_id = f.id AND sl.hospital_id = f.hospital_id AND sl.event_type = 'WARD_ISSUE'
               ORDER BY sl.scanned_at DESC, sl.id DESC LIMIT 1) AS last_issue,
            (SELECT COUNT(*) FROM fabric_refer_items ri
               WHERE ri.hospital_id = f.hospital_id AND ri.fabric_item_id = f.id) AS refer_count
     FROM fabric_items f
     LEFT JOIN fabric_categories fc ON fc.id = f.fabric_category_id
     LEFT JOIN fabric_groups fg ON fg.id = fc.group_id
     WHERE f.hospital_id = ? AND f.epc_code IN (?) AND f.deleted_at IS NULL`,
    [tenantId, epcCodes]
  );

  const parsed = rows.map((row) => {
    let issueAt = null;
    let issueCabinetId = null;
    if (row.last_issue) {
      const [at, cab] = String(row.last_issue).split('|');
      issueAt = at || null;
      issueCabinetId = cab ? Number(cab) : null;
    }
    const inCabinet = row.current_location_type === 'CABINET' && row.current_location_id != null;
    return {
      row,
      issueAt,
      lastCabinetId: inCabinet ? Number(row.current_location_id) : issueCabinetId,
    };
  });

  const cabinetIds = [...new Set(parsed.map((p) => p.lastCabinetId).filter((id) => Number.isInteger(id)))];
  const paths = await loadCabinetPaths(tenantId, cabinetIds);

  return parsed.map(({ row, issueAt, lastCabinetId }) => {
    const path = lastCabinetId != null ? paths.get(lastCabinetId) : null;
    return {
      id: Number(row.id),
      epcCode: row.epc_code,
      status: row.status,
      fabricCategoryId: row.fabric_category_id == null ? null : Number(row.fabric_category_id),
      categoryName: row.category_name ?? null,
      groupName: row.group_name ?? null,
      washCount: row.wash_count,
      currentLocationType: row.current_location_type,
      // ยังผูกตู้อยู่ = ระบบคิดว่ายังอยู่ที่แผนกนั้น (ผ้าหลุดไปโดยไม่ผ่านจุดรับคืน)
      stillAtWard: row.current_location_type === 'CABINET',
      lastCabinetId: path ? path.cabinetId : null,
      lastCabinetName: path?.cabinetName ?? null,
      lastWardName: path?.wardName ?? null,
      lastFloorName: path?.floorName ?? null,
      lastBuildingName: path?.buildingName ?? null,
      lastWardAt: issueAt,
      lastEventType: row.last_event_type ?? null,
      lastScannedAt: row.last_scanned_at ?? null,
      referCount: Number(row.refer_count ?? 0),
    };
  });
}

const uniqueCodes = (codes) => [...new Set(codes.map((c) => String(c).trim()).filter(Boolean))];

/**
 * POST /api/v1/refer-receive/lookup — { epcCodes[] } -> { items[], notFound[] }
 */
export const lookupRefer = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const codes = uniqueCodes(req.body.epcCodes).slice(0, MAX_LOOKUP);
  const items = await lookupReferItems(tenantId, codes);
  const found = new Set(items.map((i) => i.epcCode));
  return res.json({ items, notFound: codes.filter((c) => !found.has(c)) });
});

/**
 * POST /api/v1/refer-receive — บันทึกรับผ้ารีเฟอร์ 1 ชุด
 * body: { epcCodes[], referFrom, reason, note?, source: 'WEB'|'HANDHELD', deviceId? }
 * แท็กที่ไม่พบในระบบถูกข้าม (คืนใน notFound)
 */
export const createReferBatch = asyncHandler(async (req, res) => {
  const tenantId = await resolveWritableTenantId(req);
  const { referFrom, reason, note, source, deviceId } = req.body;
  const codes = uniqueCodes(req.body.epcCodes);

  const items = await lookupReferItems(tenantId, codes);
  if (items.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'ไม่พบผ้าที่ลงทะเบียนในระบบในรายการที่สแกน');
  }

  let validDeviceId = null;
  if (deviceId) {
    const [devRows] = await pool.query('SELECT id FROM devices WHERE id = ? AND hospital_id = ?', [
      deviceId,
      tenantId,
    ]);
    validDeviceId = devRows[0]?.id ?? null;
  }

  const conn = await pool.getConnection();
  let batchId;
  try {
    await conn.beginTransaction();
    const [batchResult] = await conn.query(
      `INSERT INTO fabric_refer_batches
         (hospital_id, source, device_id, refer_from, reason, note, item_count, user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [tenantId, source, validDeviceId, referFrom.trim(), reason.trim(), note?.trim() || null, items.length, req.auth.userId]
    );
    batchId = batchResult.insertId;
    await conn.query(
      `INSERT INTO fabric_refer_items
         (batch_id, hospital_id, fabric_item_id, epc_code, fabric_category_id, category_name,
          prev_status, prev_location_type, last_cabinet_id, last_cabinet_name, last_ward_name,
          last_floor_name, last_building_name, last_ward_at, last_scan_at, last_event_type)
       VALUES ?`,
      [
        items.map((i) => [
          batchId,
          tenantId,
          i.id,
          i.epcCode,
          i.fabricCategoryId,
          i.categoryName,
          i.status,
          i.currentLocationType,
          i.lastCabinetId,
          i.lastCabinetName,
          i.lastWardName,
          i.lastFloorName,
          i.lastBuildingName,
          i.lastWardAt,
          i.lastScannedAt,
          i.lastEventType,
        ]),
      ]
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  await logAudit({
    hospitalId: tenantId,
    userId: req.auth.userId,
    action: 'REFER_RECEIVE',
    entityType: 'fabric_refer_batch',
    entityId: batchId,
    metadata: { referFrom, reason, itemCount: items.length, source },
  }).catch(() => {});

  emitToHospital(tenantId, 'refer:received', { batchId, itemCount: items.length });

  const found = new Set(items.map((i) => i.epcCode));
  return res.status(201).json({
    batchId,
    itemCount: items.length,
    notFound: codes.filter((c) => !found.has(c)),
  });
});

function buildDateRange(startDate, endDate) {
  const today = new Date().toISOString().slice(0, 10);
  return { from: `${startDate || today} 00:00:00`, to: `${endDate || today} 23:59:59` };
}

/**
 * GET /api/v1/refer-receive?startDate=&endDate=&search= — ประวัติรับผ้ารีเฟอร์ (รายชุด)
 */
export const listReferBatches = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const { from, to } = buildDateRange(req.query.startDate, req.query.endDate);
  const search = req.query.search?.trim();

  const params = [tenantId, from, to];
  let searchSql = '';
  if (search) {
    searchSql = `AND (b.refer_from LIKE ? OR b.reason LIKE ? OR b.note LIKE ?
                      OR EXISTS (SELECT 1 FROM fabric_refer_items ri WHERE ri.batch_id = b.id AND ri.epc_code LIKE ?))`;
    const like = `%${search}%`;
    params.push(like, like, like, like);
  }

  const [rows] = await pool.query(
    `SELECT b.id, b.source, b.refer_from, b.reason, b.note, b.item_count, b.created_at,
            u.full_name AS user_name, d.device_type
     FROM fabric_refer_batches b
     LEFT JOIN users u ON u.id = b.user_id
     LEFT JOIN devices d ON d.id = b.device_id
     WHERE b.hospital_id = ? AND b.created_at BETWEEN ? AND ? ${searchSql}
     ORDER BY b.created_at DESC, b.id DESC
     LIMIT 500`,
    params
  );

  // สรุปแผนกต้นทาง (แผนกสุดท้ายก่อนหลุดไป) ต่อชุด — โชว์ในตารางประวัติ
  const ids = rows.map((r) => r.id);
  const wardsByBatch = new Map();
  if (ids.length > 0) {
    const [wardRows] = await pool.query(
      `SELECT batch_id, COALESCE(last_ward_name, 'ไม่ทราบแผนก') AS ward_name, COUNT(*) AS qty
       FROM fabric_refer_items WHERE batch_id IN (?)
       GROUP BY batch_id, ward_name ORDER BY qty DESC`,
      [ids]
    );
    wardRows.forEach((w) => {
      const list = wardsByBatch.get(w.batch_id) ?? [];
      list.push({ wardName: w.ward_name, qty: Number(w.qty) });
      wardsByBatch.set(w.batch_id, list);
    });
  }

  return res.json({
    range: { from, to },
    batches: rows.map((r) => ({
      id: Number(r.id),
      source: r.source,
      referFrom: r.refer_from,
      reason: r.reason,
      note: r.note,
      itemCount: Number(r.item_count),
      createdAt: r.created_at,
      userName: r.user_name ?? '—',
      deviceType: r.device_type ?? null,
      wards: wardsByBatch.get(r.id) ?? [],
    })),
  });
});

const mapReferItem = (r) => ({
  id: Number(r.id),
  batchId: Number(r.batch_id),
  fabricItemId: Number(r.fabric_item_id),
  epcCode: r.epc_code,
  fabricCategoryId: r.fabric_category_id == null ? null : Number(r.fabric_category_id),
  categoryName: r.category_name,
  prevStatus: r.prev_status,
  prevLocationType: r.prev_location_type,
  lastCabinetId: r.last_cabinet_id == null ? null : Number(r.last_cabinet_id),
  lastCabinetName: r.last_cabinet_name,
  lastWardName: r.last_ward_name,
  lastFloorName: r.last_floor_name,
  lastBuildingName: r.last_building_name,
  lastWardAt: r.last_ward_at,
  lastScanAt: r.last_scan_at,
  lastEventType: r.last_event_type,
});

/**
 * GET /api/v1/refer-receive/:id — รายละเอียดชุด + ผ้ารายชิ้น (ใช้ export รายงาน)
 */
export const getReferBatch = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const [rows] = await pool.query(
    `SELECT b.*, u.full_name AS user_name
     FROM fabric_refer_batches b LEFT JOIN users u ON u.id = b.user_id
     WHERE b.hospital_id = ? AND b.id = ?`,
    [tenantId, req.params.id]
  );
  const batch = rows[0];
  if (!batch) throw new AppError(404, 'NOT_FOUND', 'ไม่พบประวัติรับผ้ารีเฟอร์นี้');

  const [items] = await pool.query(
    `SELECT * FROM fabric_refer_items WHERE batch_id = ? AND hospital_id = ? ORDER BY id`,
    [batch.id, tenantId]
  );

  return res.json({
    batch: {
      id: Number(batch.id),
      source: batch.source,
      referFrom: batch.refer_from,
      reason: batch.reason,
      note: batch.note,
      itemCount: Number(batch.item_count),
      createdAt: batch.created_at,
      userName: batch.user_name ?? '—',
    },
    items: items.map(mapReferItem),
  });
});

/**
 * GET /api/v1/refer-receive/sources — ชื่อที่เคยกรอกในช่อง "รับคืนมาจาก" + สาเหตุที่เคยใช้ (ช่วยพิมพ์)
 */
export const listReferSources = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const [fromRows] = await pool.query(
    `SELECT refer_from AS value, COUNT(*) AS uses, MAX(created_at) AS last_at
     FROM fabric_refer_batches WHERE hospital_id = ?
     GROUP BY refer_from ORDER BY last_at DESC LIMIT 50`,
    [tenantId]
  );
  const [reasonRows] = await pool.query(
    `SELECT reason AS value, COUNT(*) AS uses, MAX(created_at) AS last_at
     FROM fabric_refer_batches WHERE hospital_id = ?
     GROUP BY reason ORDER BY uses DESC LIMIT 30`,
    [tenantId]
  );
  return res.json({
    referFrom: fromRows.map((r) => r.value),
    reasons: reasonRows.map((r) => r.value),
  });
});

/**
 * ประวัติรีเฟอร์ของผ้า 1 ชิ้น — ใช้ใน GET /fabric-items/:epc (โปรไฟล์ผ้า)
 * คืน [] ถ้ายังไม่ได้รัน migration 044 (ตารางยังไม่มี) ไม่ให้หน้าโปรไฟล์ผ้าพัง
 */
export async function fetchReferHistoryForItem(tenantId, fabricItemId) {
  try {
    const [rows] = await pool.query(
      `SELECT ri.*, b.refer_from, b.reason, b.note, b.source, b.created_at AS received_at,
              u.full_name AS user_name
       FROM fabric_refer_items ri
       JOIN fabric_refer_batches b ON b.id = ri.batch_id
       LEFT JOIN users u ON u.id = b.user_id
       WHERE ri.hospital_id = ? AND ri.fabric_item_id = ?
       ORDER BY b.created_at DESC, ri.id DESC`,
      [tenantId, fabricItemId]
    );
    return rows.map((r) => ({
      ...mapReferItem(r),
      referFrom: r.refer_from,
      reason: r.reason,
      note: r.note,
      source: r.source,
      receivedAt: r.received_at,
      userName: r.user_name ?? '—',
    }));
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE') return [];
    throw err;
  }
}
