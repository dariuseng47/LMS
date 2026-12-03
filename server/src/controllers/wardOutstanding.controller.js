import { pool } from '../db/pool.js';
import { resolveTenantId } from '../utils/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';

// ============================================================================
// "สรุปจำนวนผ้าจ่ายใช้งาน" — ผ้าที่คาดว่ายังคงเหลืออยู่ในตู้ + แผนก
//
// = ผ้าที่ถูกเติมเข้าตู้แล้ว (WARD_ISSUE / ตรวจนับตู้ CABINET_AUDIT) แต่ยังไม่ถูกคืนกลับมาที่
//   "รับผ้าหลังซัก" หรือ "สแกนเข้าสต๊อค" — ระบบเก็บไว้เป็น fabric_items ที่
//   current_location_type='CABINET' + status ∈ {WARD_CABINET, IN_USE_WARD}
//   พอผ้ากลับเข้าโรงซัก/สต๊อค/ส่งซักใหม่ status กับ current_location จะถูกเปลี่ยนออก
//   (ดู scans.controller.js#wardReceive / washReceiveBatch / statusChange) จึงหลุดจากยอดเอง
//
// WARD_CABINET = อยู่ในตู้ / IN_USE_WARD = ตรวจนับตู้แล้วสแกนไม่เจอ (ถูกหยิบไปใช้ แต่ยังไม่ลงมาซัก/สต๊อค)
//   ดู scans.controller.js#cabinetAudit — ยังผูก current_location กับตู้เดิม จึงรู้ว่าค้างที่แผนกไหน
//
// "อยู่ที่แผนกมาตั้งแต่" (since) = เวลาสแกนเติมเข้าตู้ครั้งล่าสุดของชิ้นนั้น (scan_logs WARD_ISSUE)
//   ถ้าไม่มี log (เช่น เข้าตู้ด้วยการตรวจนับตู้) ใช้ fabric_items.updated_at แทน
//
// ส่งข้อมูลแบบแบน (departments / cabinets / lines) ให้หน้าเว็บประกอบเป็นต้นไม้ ตึก › ชั้น › แผนก › ตู้
// เอง — ต้องรวมยอดได้ทุกระดับ (ทั้งโรงพยาบาล / ตึก / ชั้น / แผนก / ตู้) จากข้อมูลชุดเดียว
// ============================================================================

const WARD_STATUSES = ['WARD_CABINET', 'IN_USE_WARD'];

/**
 * GET /api/v1/ward-outstanding — ต้องมีสิทธิ์เมนู web.operations.ward_outstanding.view
 * ?hospitalId= (superadmin บังคับ)
 *
 * lines[] = ยอดราย ตู้ × ประเภทผ้า:
 *   qty / inCabinetQty (WARD_CABINET) / inUseQty (IN_USE_WARD) / parLevelQty
 *   age: { d1 (<24 ชม.), d3 (1-3 วัน), d7 (3-7 วัน), over7 (>7 วัน) } / oldestAt / newestAt
 */
export const getWardOutstanding = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);

  const [departmentRows] = await pool.query(
    `SELECT id, parent_id, level_type, name, sort_order
     FROM departments
     WHERE hospital_id = ? AND deleted_at IS NULL
     ORDER BY sort_order, id`,
    [tenantId]
  );

  const [cabinetRows] = await pool.query(
    `SELECT id, department_id, name
     FROM cabinets
     WHERE hospital_id = ? AND deleted_at IS NULL
     ORDER BY name, id`,
    [tenantId]
  );

  const [categoryRows] = await pool.query(
    `SELECT fc.id, fc.name, fg.name AS group_name
     FROM fabric_categories fc
     LEFT JOIN fabric_groups fg ON fg.id = fc.group_id
     WHERE fc.hospital_id = ?
     ORDER BY fc.name`,
    [tenantId]
  );

  // ยอดผ้าที่ค้างอยู่ราย ตู้/ประเภท/สถานะ + กระจายอายุการค้าง (คิดใน SQL ไม่ดึงรายชิ้นมาที่ node)
  const [itemRows] = await pool.query(
    `SELECT t.cabinet_id, t.fabric_category_id, t.status,
            COUNT(*) AS qty,
            SUM(TIMESTAMPDIFF(HOUR, t.since, NOW()) < 24) AS d1,
            SUM(TIMESTAMPDIFF(HOUR, t.since, NOW()) >= 24 AND TIMESTAMPDIFF(HOUR, t.since, NOW()) < 72) AS d3,
            SUM(TIMESTAMPDIFF(HOUR, t.since, NOW()) >= 72 AND TIMESTAMPDIFF(HOUR, t.since, NOW()) < 168) AS d7,
            SUM(TIMESTAMPDIFF(HOUR, t.since, NOW()) >= 168) AS over7,
            MIN(t.since) AS oldest_at,
            MAX(t.since) AS newest_at
     FROM (
       SELECT fi.current_location_id AS cabinet_id, fi.fabric_category_id, fi.status,
              COALESCE(
                (SELECT MAX(sl.scanned_at) FROM scan_logs sl
                 WHERE sl.fabric_item_id = fi.id AND sl.event_type = 'WARD_ISSUE'),
                fi.updated_at
              ) AS since
       FROM fabric_items fi
       JOIN cabinets c
         ON c.id = fi.current_location_id AND c.hospital_id = fi.hospital_id AND c.deleted_at IS NULL
       WHERE fi.hospital_id = ?
         AND fi.deleted_at IS NULL
         AND fi.current_location_type = 'CABINET'
         AND fi.status IN (?)
     ) t
     GROUP BY t.cabinet_id, t.fabric_category_id, t.status`,
    [tenantId, WARD_STATUSES]
  );

  const cabinetIds = cabinetRows.map((c) => c.id);
  const [parRows] = cabinetIds.length
    ? await pool.query(
        `SELECT cabinet_id, fabric_category_id, par_level_qty, is_special_pending
         FROM cabinet_par_levels
         WHERE cabinet_id IN (?)`,
        [cabinetIds]
      )
    : [[]];

  // ผ้าสถานะอยู่ที่วอร์ดแต่ไม่ได้ผูกกับตู้ที่ยังใช้งาน (ตู้ถูกลบ / ข้อมูลเก่า) — แจ้งเป็นยอดแยก
  const [[unlocatedRow]] = await pool.query(
    `SELECT COUNT(*) AS qty
     FROM fabric_items fi
     LEFT JOIN cabinets c
       ON fi.current_location_type = 'CABINET' AND c.id = fi.current_location_id
      AND c.hospital_id = fi.hospital_id AND c.deleted_at IS NULL
     WHERE fi.hospital_id = ? AND fi.deleted_at IS NULL AND fi.status IN (?) AND c.id IS NULL`,
    [tenantId, WARD_STATUSES]
  );

  // รวม 2 สถานะเป็นบรรทัดเดียวต่อ ตู้ × ประเภท
  const lineMap = new Map(); // `${cabinetId}::${categoryId}` -> line
  const lineFor = (cabinetId, categoryId) => {
    const key = `${cabinetId}::${categoryId}`;
    if (!lineMap.has(key)) {
      lineMap.set(key, {
        cabinetId: Number(cabinetId),
        fabricCategoryId: Number(categoryId),
        qty: 0,
        inCabinetQty: 0,
        inUseQty: 0,
        parLevelQty: null,
        isSpecialPending: false,
        age: { d1: 0, d3: 0, d7: 0, over7: 0 },
        oldestAt: null,
        newestAt: null,
      });
    }
    return lineMap.get(key);
  };

  for (const row of itemRows) {
    const line = lineFor(row.cabinet_id, row.fabric_category_id);
    const qty = Number(row.qty);
    line.qty += qty;
    if (row.status === 'IN_USE_WARD') line.inUseQty += qty;
    else line.inCabinetQty += qty;
    line.age.d1 += Number(row.d1 ?? 0);
    line.age.d3 += Number(row.d3 ?? 0);
    line.age.d7 += Number(row.d7 ?? 0);
    line.age.over7 += Number(row.over7 ?? 0);
    if (row.oldest_at && (!line.oldestAt || row.oldest_at < line.oldestAt)) line.oldestAt = row.oldest_at;
    if (row.newest_at && (!line.newestAt || row.newest_at > line.newestAt)) line.newestAt = row.newest_at;
  }

  // ประเภทที่ตั้ง Par ไว้แต่ไม่มีผ้าค้างเลย ก็ต้องมีบรรทัด (qty 0) — ให้เห็นว่าตู้นั้นว่าง
  for (const row of parRows) {
    const line = lineFor(row.cabinet_id, row.fabric_category_id);
    line.parLevelQty = Number(row.par_level_qty);
    line.isSpecialPending = !!row.is_special_pending;
  }

  return res.json({
    generatedAt: new Date(),
    departments: departmentRows.map((d) => ({
      id: Number(d.id),
      parentId: d.parent_id == null ? null : Number(d.parent_id),
      levelType: d.level_type,
      name: d.name,
      sortOrder: d.sort_order,
    })),
    cabinets: cabinetRows.map((c) => ({
      id: Number(c.id),
      departmentId: Number(c.department_id),
      name: c.name,
    })),
    categories: categoryRows.map((c) => ({
      id: Number(c.id),
      name: c.name,
      groupName: c.group_name ?? null,
    })),
    lines: [...lineMap.values()],
    unlocatedQty: Number(unlocatedRow?.qty ?? 0),
  });
});
