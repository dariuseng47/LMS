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
// โครงสร้าง ตึก/ชั้น/แผนก + ตู้ + ประเภทผ้า ของ tenant — ใช้ร่วมกันหลาย endpoint ในไฟล์นี้
async function loadStructure(tenantId) {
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

  return { departmentRows, cabinetRows, categoryRows };
}

const mapStructure = ({ departmentRows, cabinetRows, categoryRows }) => ({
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
});

const parseJson = (v) => {
  if (v == null) return null;
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

// ward_issue_rounds + audit_summary (migration 044) — ยังไม่ได้รัน migration ก็ยังทำงานได้ (ไม่มีสรุป)
async function queryRounds(sqlWithSummary) {
  try {
    const [rows] = await pool.query(sqlWithSummary.sql, sqlWithSummary.params);
    return rows;
  } catch (err) {
    if (err?.code !== 'ER_BAD_FIELD_ERROR') throw err;
    const [rows] = await pool.query(
      sqlWithSummary.sql.replace('r.audit_summary', 'NULL AS audit_summary'),
      sqlWithSummary.params
    );
    return rows;
  }
}

// ยอด "สแกนเจอตอนตรวจนับ" / "เติมเข้าตู้" / "โอนเข้า" ราย รอบ × ประเภทผ้า จาก scan_logs ของรอบ
async function countRoundLogs(roundIds) {
  if (roundIds.length === 0) return new Map();
  const [rows] = await pool.query(
    `SELECT sl.round_id, sl.event_type, fi.fabric_category_id,
            (COALESCE(JSON_UNQUOTE(JSON_EXTRACT(sl.metadata, '$.isTransfer')), 'false') = 'true') AS is_transfer,
            COUNT(*) AS qty
     FROM scan_logs sl
     JOIN fabric_items fi ON fi.id = sl.fabric_item_id
     WHERE sl.round_id IN (?) AND sl.event_type IN ('CABINET_AUDIT', 'WARD_ISSUE')
     GROUP BY sl.round_id, sl.event_type, fi.fabric_category_id, is_transfer`,
    [roundIds]
  );
  const byRound = new Map(); // roundId -> Map(categoryId -> {foundQty, filledQty, transferQty})
  rows.forEach((r) => {
    if (!byRound.has(r.round_id)) byRound.set(r.round_id, new Map());
    const cats = byRound.get(r.round_id);
    const catId = r.fabric_category_id == null ? 0 : Number(r.fabric_category_id);
    if (!cats.has(catId)) cats.set(catId, { foundQty: 0, filledQty: 0, transferQty: 0 });
    const cell = cats.get(catId);
    const qty = Number(r.qty);
    if (r.event_type === 'CABINET_AUDIT') cell.foundQty += qty;
    else if (Number(r.is_transfer)) cell.transferQty += qty;
    else cell.filledQty += qty;
  });
  return byRound;
}

const sumCells = (cats) => {
  const total = { foundQty: 0, filledQty: 0, transferQty: 0 };
  cats?.forEach((c) => {
    total.foundQty += c.foundQty;
    total.filledQty += c.filledQty;
    total.transferQty += c.transferQty;
  });
  return total;
};

// ตรวจนับตู้ (สแกนก่อนเติม) ครั้งล่าสุดของทุกตู้ — ใช้ในหน้าสรุปจำนวนผ้าจ่ายใช้งาน (ตู้ละ 1 รอบ)
export async function fetchLastAudits(tenantId) {
  const rows = await queryRounds({
    sql: `SELECT r.id, r.cabinet_id, r.created_at, r.audit_summary, u.full_name AS user_name
          FROM ward_issue_rounds r
          JOIN (SELECT cabinet_id, MAX(id) AS id FROM ward_issue_rounds
                WHERE hospital_id = ? GROUP BY cabinet_id) m ON m.id = r.id
          LEFT JOIN users u ON u.id = r.user_id`,
    params: [tenantId],
  });
  const counts = await countRoundLogs(rows.map((r) => r.id));
  return new Map(
    rows.map((r) => {
      const summary = parseJson(r.audit_summary);
      const total = sumCells(counts.get(r.id));
      return [
        Number(r.cabinet_id),
        {
          roundId: Number(r.id),
          at: r.created_at,
          userName: r.user_name ?? null,
          foundQty: summary?.scannedQty ?? total.foundQty,
          filledQty: total.filledQty,
          transferQty: total.transferQty,
          expectedQty: summary?.expectedQty ?? null,
          markedInUseQty: summary?.markedInUseQty ?? null,
        },
      ];
    })
  );
}

export const getWardOutstanding = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);

  const structure = await loadStructure(tenantId);
  const { cabinetRows } = structure;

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

  const lastAudits = await fetchLastAudits(tenantId);
  const mapped = mapStructure(structure);

  return res.json({
    generatedAt: new Date(),
    ...mapped,
    // ตรวจนับตู้ก่อนเติมครั้งล่าสุดของแต่ละตู้ (เจอในตู้กี่ชิ้น / เติมไปกี่ชิ้น)
    cabinets: mapped.cabinets.map((c) => ({ ...c, lastAudit: lastAudits.get(c.id) ?? null })),
    lines: [...lineMap.values()],
    unlocatedQty: Number(unlocatedRow?.qty ?? 0),
  });
});

// ตู้ทั้งหมดใต้แผนก/ชั้น/ตึกนั้น (เดินลงทุกระดับ)
function cabinetIdsUnder(departmentId, departmentRows, cabinetRows) {
  const childrenOf = new Map();
  departmentRows.forEach((d) => {
    const list = childrenOf.get(d.parent_id) ?? [];
    list.push(d.id);
    childrenOf.set(d.parent_id, list);
  });
  const deptIds = new Set();
  const stack = [departmentId];
  while (stack.length) {
    const id = stack.pop();
    if (deptIds.has(id)) continue; // eslint-disable-line no-continue
    deptIds.add(id);
    (childrenOf.get(id) ?? []).forEach((c) => stack.push(c));
  }
  return cabinetRows.filter((c) => deptIds.has(c.department_id)).map((c) => c.id);
}

const MAX_ITEMS = 20000;

/**
 * GET /api/v1/ward-outstanding/items?cabinetId=|departmentId= — ผ้ารายชิ้นที่ค้างอยู่ (เจาะดูแท็ก/ประวัติ)
 * ไม่ระบุทั้งคู่ = ทั้งโรงพยาบาล | หน้าเว็บกรองประเภท/สถานะ/ช่วงอายุการค้างเอง
 */
export const getWardOutstandingItems = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const { cabinetId, departmentId } = req.query;

  let cabinetIds = null;
  if (cabinetId) cabinetIds = [cabinetId];
  else if (departmentId) {
    const { departmentRows, cabinetRows } = await loadStructure(tenantId);
    cabinetIds = cabinetIdsUnder(Number(departmentId), departmentRows, cabinetRows);
    if (cabinetIds.length === 0) return res.json({ items: [], truncated: false });
  }

  // อายุการค้างคิดด้วยเวลา DB (TIMESTAMPDIFF กับ NOW()) — ตรงกับช่วงอายุใน getWardOutstanding
  const [rows] = await pool.query(
    `SELECT t.*, TIMESTAMPDIFF(HOUR, t.since, NOW()) AS age_hours FROM (
     SELECT fi.id, fi.epc_code, fi.fabric_category_id, fi.status, fi.wash_count,
            fi.current_location_id AS cabinet_id,
            COALESCE(
              (SELECT MAX(sl.scanned_at) FROM scan_logs sl
               WHERE sl.fabric_item_id = fi.id AND sl.event_type = 'WARD_ISSUE'),
              fi.updated_at
            ) AS since,
            (SELECT sl.scanned_at FROM scan_logs sl
             WHERE sl.fabric_item_id = fi.id ORDER BY sl.scanned_at DESC, sl.id DESC LIMIT 1) AS last_scan_at,
            (SELECT sl.event_type FROM scan_logs sl
             WHERE sl.fabric_item_id = fi.id ORDER BY sl.scanned_at DESC, sl.id DESC LIMIT 1) AS last_event_type
     FROM fabric_items fi
     JOIN cabinets c
       ON c.id = fi.current_location_id AND c.hospital_id = fi.hospital_id AND c.deleted_at IS NULL
     WHERE fi.hospital_id = ?
       AND fi.deleted_at IS NULL
       AND fi.current_location_type = 'CABINET'
       AND fi.status IN (?)
       ${cabinetIds ? 'AND fi.current_location_id IN (?)' : ''}
     ) t
     ORDER BY t.since ASC
     LIMIT ${MAX_ITEMS + 1}`,
    cabinetIds ? [tenantId, WARD_STATUSES, cabinetIds] : [tenantId, WARD_STATUSES]
  );

  const truncated = rows.length > MAX_ITEMS;
  return res.json({
    generatedAt: new Date(),
    truncated,
    items: rows.slice(0, MAX_ITEMS).map((r) => ({
      id: Number(r.id),
      epcCode: r.epc_code,
      fabricCategoryId: r.fabric_category_id == null ? null : Number(r.fabric_category_id),
      status: r.status,
      washCount: r.wash_count,
      cabinetId: Number(r.cabinet_id),
      since: r.since,
      ageHours: r.age_hours == null ? null : Math.max(Number(r.age_hours), 0),
      lastScanAt: r.last_scan_at,
      lastEventType: r.last_event_type,
    })),
  });
});

function buildDateRange(startDate, endDate) {
  const today = new Date().toISOString().slice(0, 10);
  return { from: `${startDate || today} 00:00:00`, to: `${endDate || today} 23:59:59` };
}

/**
 * GET /api/v1/ward-outstanding/audit-rounds?startDate=&endDate=&cabinetId= — ประวัติการสแกนก่อนเติมผ้า
 * 1 รอบ = ตรวจนับตู้ 1 ครั้ง (handheld: สแกนตู้ก่อนเติม) + ผ้าที่เติมเข้าตู้ในรอบนั้น
 *   foundQty   = สแกนเจอในตู้ตอนตรวจนับ (ผ้าคงเหลือก่อนเติม)
 *   filledQty  = เติมเข้าตู้ในรอบนั้น (จากสต๊อก ไม่นับโอนข้ามตู้) / transferQty = โอนเข้าจากตู้อื่น
 *   afterQty   = foundQty + filledQty + transferQty
 *   expectedQty / markedInUseQty = ระบบคิดว่าอยู่ในตู้ก่อนตรวจนับ / ไม่เจอ -> ใช้งานที่วอร์ด (เฉพาะรอบหลัง migration 044)
 */
export const getAuditRounds = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const { from, to } = buildDateRange(req.query.startDate, req.query.endDate);
  const { cabinetId } = req.query;

  const rows = await queryRounds({
    sql: `SELECT r.id, r.cabinet_id, r.created_at, r.par_snapshot, r.audit_summary,
                 u.full_name AS user_name
          FROM ward_issue_rounds r
          LEFT JOIN users u ON u.id = r.user_id
          WHERE r.hospital_id = ? AND r.created_at BETWEEN ? AND ?
                ${cabinetId ? 'AND r.cabinet_id = ?' : ''}
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT 3000`,
    params: cabinetId ? [tenantId, from, to, cabinetId] : [tenantId, from, to],
  });

  const counts = await countRoundLogs(rows.map((r) => r.id));
  const mapped = mapStructure(await loadStructure(tenantId));

  const rounds = rows.map((r) => {
    const summary = parseJson(r.audit_summary);
    const par = parseJson(r.par_snapshot) ?? {};
    const cats = counts.get(r.id) ?? new Map();
    const categoryIds = new Set([...cats.keys(), ...Object.keys(par).map(Number)]);
    const byCategory = [...categoryIds]
      .map((catId) => {
        const cell = cats.get(catId) ?? { foundQty: 0, filledQty: 0, transferQty: 0 };
        return {
          fabricCategoryId: catId || null,
          parQty: par[String(catId)] ?? null,
          ...cell,
          afterQty: cell.foundQty + cell.filledQty + cell.transferQty,
        };
      })
      .filter((c) => c.foundQty || c.filledQty || c.transferQty || c.parQty);
    const total = sumCells(cats);
    const parTotal = Object.values(par).reduce((sum, q) => sum + Number(q || 0), 0);
    return {
      roundId: Number(r.id),
      cabinetId: Number(r.cabinet_id),
      createdAt: r.created_at,
      userName: r.user_name ?? '—',
      foundQty: summary?.scannedQty ?? total.foundQty,
      filledQty: total.filledQty,
      transferQty: total.transferQty,
      afterQty: (summary?.scannedQty ?? total.foundQty) + total.filledQty + total.transferQty,
      parQty: parTotal || null,
      expectedQty: summary?.expectedQty ?? null,
      markedInUseQty: summary?.markedInUseQty ?? null,
      backInCabinetQty: summary?.backInCabinetQty ?? null,
      unknownQty: summary?.unknownQty ?? null,
      anomalyQty: summary?.anomalyQty ?? null,
      byCategory,
    };
  });

  return res.json({ range: { from, to }, ...mapped, rounds, truncated: rows.length >= 3000 });
});

/**
 * GET /api/v1/ward-outstanding/audit-rounds/:id/items — ผ้ารายชิ้นของรอบ (เจอในตู้ / เติมเข้า)
 */
export const getAuditRoundItems = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const [[round]] = await pool.query('SELECT id FROM ward_issue_rounds WHERE id = ? AND hospital_id = ?', [
    req.params.id,
    tenantId,
  ]);
  if (!round) return res.status(404).json({ error: 'NOT_FOUND', message: 'ไม่พบรอบตรวจนับนี้' });

  const [rows] = await pool.query(
    `SELECT sl.id, sl.event_type, sl.scanned_at, sl.metadata,
            fi.epc_code, fi.fabric_category_id, fi.status AS current_status, u.full_name AS user_name
     FROM scan_logs sl
     JOIN fabric_items fi ON fi.id = sl.fabric_item_id
     LEFT JOIN users u ON u.id = sl.user_id
     WHERE sl.round_id = ? AND sl.hospital_id = ? AND sl.event_type IN ('CABINET_AUDIT', 'WARD_ISSUE')
     ORDER BY sl.scanned_at, sl.id`,
    [round.id, tenantId]
  );

  return res.json({
    items: rows.map((r) => {
      const meta = parseJson(r.metadata);
      return {
        id: Number(r.id),
        kind: r.event_type === 'CABINET_AUDIT' ? 'FOUND' : meta?.isTransfer ? 'TRANSFER' : 'FILLED',
        scannedAt: r.scanned_at,
        epcCode: r.epc_code,
        fabricCategoryId: r.fabric_category_id == null ? null : Number(r.fabric_category_id),
        currentStatus: r.current_status,
        userName: r.user_name ?? '—',
      };
    }),
  });
});

/**
 * GET /api/v1/ward-outstanding/fill-map?startDate=&endDate= — ผังประวัติการเติมผ้า (หน้า รับ-ส่งผ้าประจำวอร์ด)
 * ผ้ารายชิ้นที่สแกนเติมเข้าตู้ (WARD_ISSUE) ในช่วงเวลา + โครงสร้าง ตึก/ชั้น/แผนก/ตู้ ให้หน้าเว็บประกอบผังเอง
 */
export const getFillMap = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const { from, to } = buildDateRange(req.query.startDate, req.query.endDate);

  const [rows] = await pool.query(
    `SELECT sl.id, sl.scanned_at, sl.round_id, sl.metadata,
            fi.epc_code, fi.fabric_category_id, fi.status AS current_status,
            u.full_name AS user_name
     FROM scan_logs sl
     JOIN fabric_items fi ON fi.id = sl.fabric_item_id
     LEFT JOIN users u ON u.id = sl.user_id
     WHERE sl.hospital_id = ? AND sl.event_type = 'WARD_ISSUE'
       AND sl.scanned_at BETWEEN ? AND ?
     ORDER BY sl.scanned_at DESC, sl.id DESC
     LIMIT ${MAX_ITEMS + 1}`,
    [tenantId, from, to]
  );

  const mapped = mapStructure(await loadStructure(tenantId));
  const truncated = rows.length > MAX_ITEMS;

  return res.json({
    range: { from, to },
    generatedAt: new Date(),
    ...mapped,
    truncated,
    items: rows.slice(0, MAX_ITEMS).map((r) => {
      const meta = parseJson(r.metadata);
      return {
        id: Number(r.id),
        scannedAt: r.scanned_at,
        epcCode: r.epc_code,
        fabricCategoryId: r.fabric_category_id == null ? null : Number(r.fabric_category_id),
        cabinetId: meta?.cabinetId == null ? null : Number(meta.cabinetId),
        isTransfer: !!meta?.isTransfer,
        fromCabinetId: meta?.fromCabinetId == null ? null : Number(meta.fromCabinetId),
        roundId: r.round_id == null ? null : Number(r.round_id),
        currentStatus: r.current_status,
        userName: r.user_name ?? '—',
      };
    }),
  });
});
