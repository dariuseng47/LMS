import { pool } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { logAudit } from '../utils/auditLog.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getGlobalSettings } from '../utils/globalSettings.js';
import { resolveTenantId, resolveWritableTenantId } from '../utils/tenant.js';
import { emitToHospital } from './scans.controller.js';

// ============================================================================
// อัปเดต Par (จำนวนผ้าที่ต้องมี / maximum) ทั้งโรงพยาบาลผ่านไฟล์ Excel + version control — migration 044
// (เว็บ: โครงสร้างโรงพยาบาล › ผังโครงสร้าง › แท็บ "อัปเดต Par ด้วยไฟล์")
//
//   1. ดาวน์โหลดเทมเพลต — หน้าเว็บสร้างไฟล์ .xlsx เองจาก GET /par-versions/current (Par เดิมทุกตู้)
//   2. แก้คอลัมน์ "Par ใหม่" แล้วอัปโหลดกลับ — หน้าเว็บอ่านไฟล์แล้วส่งเฉพาะแถวที่กรอก Par ใหม่มา
//      POST /par-versions/upload  (dryRun = ตรวจ + ดูว่าจะเปลี่ยนอะไรบ้าง ก่อนกดยืนยันจริง)
//      ว่าง = ไม่เปลี่ยน | ตัวเลข = ตั้ง Par ใหม่ | 0 = เอา Par ของประเภทนั้นออกจากตู้
//   3. ทุกครั้งที่ใช้งานจริง = 1 เวอร์ชัน เก็บ snapshot ของ Par ทั้งโรงพยาบาล "หลัง" เปลี่ยน
//      ย้อนกลับไปเวอร์ชันไหนก็ได้ POST /par-versions/:id/rollback (การย้อนก็เป็นเวอร์ชันใหม่ ย้อนกลับได้อีก)
//      ใช้ครั้งแรก -> เก็บ BASELINE (Par ก่อนอัปโหลดครั้งแรก) ให้ก่อนเสมอ จะได้ย้อนกลับไปค่าเดิมได้
//
// การย้อนเวอร์ชันแตะเฉพาะตู้ที่มีอยู่ตอนเวอร์ชันนั้น (snapshot.cabinetIds) — ตู้ที่สร้างทีหลังไม่ถูกล้าง Par
// ผ้าเพิ่มพิเศษ (is_special_pending) ที่ถูกแก้จำนวน/ลบ -> ปิดประวัติเป็น EDITED/REMOVED แบบเดียวกับ
// กล่องจำนวนผ้าที่ต้องมี (cabinets.controller.js#upsertParLevels)
// ============================================================================

const keyOf = (cabinetId, categoryId) => `${cabinetId}:${categoryId}`;

async function loadStructure(db, tenantId) {
  const [cabinetRows] = await db.query(
    `SELECT c.id, c.name,
            w.name AS ward_name, w.level_type AS ward_level,
            f.name AS floor_name, f.level_type AS floor_level,
            b.name AS building_name, b.level_type AS building_level,
            w.sort_order AS ward_sort, f.sort_order AS floor_sort, b.sort_order AS building_sort
     FROM cabinets c
     LEFT JOIN departments w ON w.id = c.department_id
     LEFT JOIN departments f ON f.id = w.parent_id
     LEFT JOIN departments b ON b.id = f.parent_id
     WHERE c.hospital_id = ? AND c.deleted_at IS NULL`,
    [tenantId]
  );
  const [categoryRows] = await db.query(
    `SELECT fc.id, fc.name, fg.name AS group_name
     FROM fabric_categories fc LEFT JOIN fabric_groups fg ON fg.id = fc.group_id
     WHERE fc.hospital_id = ? ORDER BY fg.name, fc.name`,
    [tenantId]
  );
  const cabinets = cabinetRows
    .map((r) => {
      const building =
        r.floor_level === 'BUILDING' ? r.floor_name : r.building_level === 'BUILDING' ? r.building_name : null;
      return {
        id: Number(r.id),
        name: r.name,
        wardName: r.ward_name ?? null,
        floorName: r.floor_level === 'FLOOR' ? r.floor_name : null,
        buildingName: building,
        sort: [
          r.floor_level === 'BUILDING' ? r.floor_sort ?? 0 : r.building_sort ?? 0,
          r.floor_level === 'FLOOR' ? r.floor_sort ?? 0 : 0,
          r.ward_sort ?? 0,
        ],
      };
    })
    .sort(
      (a, b) =>
        (a.buildingName ?? '').localeCompare(b.buildingName ?? '', 'th') ||
        a.sort[0] - b.sort[0] ||
        a.sort[1] - b.sort[1] ||
        a.sort[2] - b.sort[2] ||
        (a.wardName ?? '').localeCompare(b.wardName ?? '', 'th') ||
        a.name.localeCompare(b.name, 'th', { numeric: true })
    )
    .map(({ sort, ...c }) => c);
  const categories = categoryRows.map((r) => ({ id: Number(r.id), name: r.name, groupName: r.group_name ?? null }));
  return { cabinets, categories };
}

async function loadLevels(db, tenantId) {
  const [rows] = await db.query(
    `SELECT cpl.cabinet_id, cpl.fabric_category_id, cpl.par_level_qty, cpl.warning_pct,
            cpl.is_special_pending, cpl.special_addition_id
     FROM cabinet_par_levels cpl
     JOIN cabinets c ON c.id = cpl.cabinet_id
     WHERE c.hospital_id = ? AND c.deleted_at IS NULL`,
    [tenantId]
  );
  const map = new Map();
  rows.forEach((r) => {
    map.set(keyOf(r.cabinet_id, r.fabric_category_id), {
      c: Number(r.cabinet_id),
      f: Number(r.fabric_category_id),
      q: Number(r.par_level_qty),
      w: Number(r.warning_pct),
      special: !!r.is_special_pending,
      specialAdditionId: r.special_addition_id,
    });
  });
  return map;
}

const snapshotOf = (cabinets, levels) => ({
  cabinetIds: cabinets.map((c) => c.id),
  levels: [...levels.values()].map(({ c, f, q, w }) => ({ c, f, q, w })),
});

function describe(change, cabinetById, categoryById) {
  const cab = cabinetById.get(change.cabinetId);
  const cat = categoryById.get(change.fabricCategoryId);
  return {
    ...change,
    cabinetName: cab?.name ?? `ตู้ #${change.cabinetId}`,
    wardName: cab?.wardName ?? null,
    buildingName: cab?.buildingName ?? null,
    categoryName: cat?.name ?? `ประเภท #${change.fabricCategoryId}`,
  };
}

// current/target: Map key -> {c,f,q,w}
function diffLevels(current, target, cabinetById, categoryById) {
  const changes = [];
  target.forEach((t, key) => {
    const cur = current.get(key);
    if (!cur) changes.push({ type: 'ADD', cabinetId: t.c, fabricCategoryId: t.f, fromQty: null, toQty: t.q });
    else if (cur.q !== t.q)
      changes.push({ type: 'UPDATE', cabinetId: t.c, fabricCategoryId: t.f, fromQty: cur.q, toQty: t.q });
  });
  current.forEach((cur, key) => {
    if (!target.has(key))
      changes.push({ type: 'REMOVE', cabinetId: cur.c, fabricCategoryId: cur.f, fromQty: cur.q, toQty: null });
  });
  return changes.map((c) => describe(c, cabinetById, categoryById));
}

function summarize(changes) {
  return {
    added: changes.filter((c) => c.type === 'ADD').length,
    updated: changes.filter((c) => c.type === 'UPDATE').length,
    removed: changes.filter((c) => c.type === 'REMOVE').length,
  };
}

async function resolveSpecial(conn, items, status, userId) {
  for (const { additionId, finalQty } of items) {
    if (additionId == null) continue; // eslint-disable-line no-continue
    // eslint-disable-next-line no-await-in-loop
    await conn.query(
      `UPDATE cabinet_par_special_additions
       SET status = ?, final_par_qty = ?, resolved_at = NOW(), resolved_by = ?
       WHERE id = ? AND status = 'PENDING'`,
      [status, finalQty ?? null, userId, additionId]
    );
  }
}

async function nextVersionNo(conn, tenantId) {
  const [[row]] = await conn.query(
    'SELECT COALESCE(MAX(version_no), 0) AS v FROM par_level_versions WHERE hospital_id = ? FOR UPDATE',
    [tenantId]
  );
  return Number(row.v) + 1;
}

async function insertVersion(conn, { tenantId, versionNo, action, fileName, note, rollbackTo, changes, snapshot, userId }) {
  const s = summarize(changes);
  const [result] = await conn.query(
    `INSERT INTO par_level_versions
       (hospital_id, version_no, action, file_name, note, rollback_to_version_id,
        added_count, updated_count, removed_count, changes, snapshot, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      versionNo,
      action,
      fileName ?? null,
      note ?? null,
      rollbackTo ?? null,
      s.added,
      s.updated,
      s.removed,
      JSON.stringify(changes),
      JSON.stringify(snapshot),
      userId,
    ]
  );
  return result.insertId;
}

/**
 * คำนวณ + (ถ้าไม่ใช่ dryRun) ใช้ Par ชุดใหม่ใน transaction เดียว
 * buildTarget(current, structure) -> { target: Map, errors: [] }
 */
async function applyTarget(req, tenantId, { buildTarget, action, fileName, note, rollbackTo, dryRun }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const structure = await loadStructure(conn, tenantId);
    const cabinetById = new Map(structure.cabinets.map((c) => [c.id, c]));
    const categoryById = new Map(structure.categories.map((c) => [c.id, c]));
    const current = await loadLevels(conn, tenantId);

    const { target, errors = [], skipped = 0 } = buildTarget(current, structure);
    const changes = diffLevels(current, target, cabinetById, categoryById);
    const summary = summarize(changes);

    if (dryRun || errors.length > 0 || changes.length === 0) {
      await conn.rollback();
      if (!dryRun && errors.length > 0) {
        throw new AppError(400, 'VALIDATION_ERROR', `ไฟล์มีข้อผิดพลาด ${errors.length} แถว — แก้ไขแล้วอัปโหลดใหม่`);
      }
      if (!dryRun && changes.length === 0) {
        throw new AppError(400, 'NO_CHANGES', 'ไม่มี Par ที่เปลี่ยนแปลง');
      }
      return { dryRun: true, summary, changes, errors, skipped };
    }

    // ใช้ระบบนี้ครั้งแรก -> เก็บ Par เดิมเป็นเวอร์ชันตั้งต้นก่อน (ย้อนกลับไปค่าก่อนอัปโหลดได้)
    let versionNo = await nextVersionNo(conn, tenantId);
    if (versionNo === 1) {
      await insertVersion(conn, {
        tenantId,
        versionNo,
        action: 'BASELINE',
        note: 'Par เดิมก่อนอัปโหลดไฟล์ครั้งแรก (ระบบเก็บให้อัตโนมัติ)',
        changes: [],
        snapshot: snapshotOf(structure.cabinets, current),
        userId: req.auth.userId,
      });
      versionNo += 1;
    }

    const { default_par_level_warning_pct: defaultWarning } = await getGlobalSettings();
    const edited = [];
    const removed = [];

    for (const change of changes) {
      const key = keyOf(change.cabinetId, change.fabricCategoryId);
      const cur = current.get(key);
      const t = target.get(key);
      if (change.type === 'REMOVE') {
        if (cur.special) removed.push({ additionId: cur.specialAdditionId, finalQty: null });
        // eslint-disable-next-line no-await-in-loop
        await conn.query('DELETE FROM cabinet_par_levels WHERE cabinet_id = ? AND fabric_category_id = ?', [
          change.cabinetId,
          change.fabricCategoryId,
        ]);
      } else if (change.type === 'UPDATE') {
        if (cur.special) edited.push({ additionId: cur.specialAdditionId, finalQty: t.q });
        // eslint-disable-next-line no-await-in-loop
        await conn.query(
          `UPDATE cabinet_par_levels SET par_level_qty = ?, warning_pct = ?, is_special_pending = FALSE
           WHERE cabinet_id = ? AND fabric_category_id = ?`,
          [t.q, t.w ?? cur.w, change.cabinetId, change.fabricCategoryId]
        );
      } else {
        // eslint-disable-next-line no-await-in-loop
        await conn.query(
          `INSERT INTO cabinet_par_levels
             (cabinet_id, fabric_category_id, par_level_qty, warning_pct, is_special_pending, special_addition_id)
           VALUES (?, ?, ?, ?, FALSE, NULL)`,
          [change.cabinetId, change.fabricCategoryId, t.q, t.w ?? defaultWarning]
        );
      }
    }
    await resolveSpecial(conn, edited, 'EDITED', req.auth.userId);
    await resolveSpecial(conn, removed, 'REMOVED', req.auth.userId);

    const after = await loadLevels(conn, tenantId);
    const versionId = await insertVersion(conn, {
      tenantId,
      versionNo,
      action,
      fileName,
      note,
      rollbackTo,
      changes,
      snapshot: snapshotOf(structure.cabinets, after),
      userId: req.auth.userId,
    });
    await conn.commit();

    await logAudit({
      hospitalId: tenantId,
      userId: req.auth.userId,
      action: action === 'ROLLBACK' ? 'PAR_VERSION_ROLLBACK' : 'PAR_VERSION_UPLOAD',
      entityType: 'par_level_version',
      entityId: versionId,
      metadata: { versionNo, fileName, rollbackTo, ...summary },
    }).catch(() => {});
    emitToHospital(tenantId, 'par:updated', { source: 'par-version', versionNo });

    return { dryRun: false, versionId, versionNo, summary, changes, errors: [], skipped };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * GET /api/v1/par-versions/current — ข้อมูลทำเทมเพลต: ตู้ (พร้อมตึก/ชั้น/แผนก) + ประเภทผ้า + Par ปัจจุบัน
 */
export const getCurrentPar = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const structure = await loadStructure(pool, tenantId);
  const levels = await loadLevels(pool, tenantId);
  const [[latest]] = await pool.query(
    'SELECT MAX(version_no) AS v FROM par_level_versions WHERE hospital_id = ?',
    [tenantId]
  );
  return res.json({
    ...structure,
    levels: [...levels.values()].map((l) => ({
      cabinetId: l.c,
      fabricCategoryId: l.f,
      parLevelQty: l.q,
      warningPct: l.w,
      isSpecialPending: l.special,
    })),
    latestVersionNo: latest?.v == null ? null : Number(latest.v),
  });
});

/**
 * GET /api/v1/par-versions — รายการเวอร์ชัน (ไม่รวม snapshot/changes)
 */
export const listParVersions = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const [rows] = await pool.query(
    `SELECT v.id, v.version_no, v.action, v.file_name, v.note, v.rollback_to_version_id,
            v.added_count, v.updated_count, v.removed_count, v.created_at,
            u.full_name AS user_name, rv.version_no AS rollback_to_version_no,
            JSON_LENGTH(v.snapshot, '$.levels') AS level_count
     FROM par_level_versions v
     LEFT JOIN users u ON u.id = v.created_by
     LEFT JOIN par_level_versions rv ON rv.id = v.rollback_to_version_id
     WHERE v.hospital_id = ?
     ORDER BY v.version_no DESC
     LIMIT 200`,
    [tenantId]
  );
  return res.json({
    versions: rows.map((r, idx) => ({
      id: Number(r.id),
      versionNo: Number(r.version_no),
      action: r.action,
      fileName: r.file_name,
      note: r.note,
      rollbackToVersionNo: r.rollback_to_version_no == null ? null : Number(r.rollback_to_version_no),
      addedCount: Number(r.added_count),
      updatedCount: Number(r.updated_count),
      removedCount: Number(r.removed_count),
      levelCount: Number(r.level_count ?? 0),
      createdAt: r.created_at,
      userName: r.user_name ?? '—',
      isCurrent: idx === 0,
    })),
  });
});

/**
 * GET /api/v1/par-versions/:id — รายละเอียด (รายการที่เปลี่ยน)
 */
export const getParVersion = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const [rows] = await pool.query(
    `SELECT v.*, u.full_name AS user_name FROM par_level_versions v
     LEFT JOIN users u ON u.id = v.created_by
     WHERE v.hospital_id = ? AND v.id = ?`,
    [tenantId, req.params.id]
  );
  const v = rows[0];
  if (!v) throw new AppError(404, 'NOT_FOUND', 'ไม่พบเวอร์ชันนี้');
  const parse = (x) => (typeof x === 'string' ? JSON.parse(x) : x);
  return res.json({
    version: {
      id: Number(v.id),
      versionNo: Number(v.version_no),
      action: v.action,
      fileName: v.file_name,
      note: v.note,
      createdAt: v.created_at,
      userName: v.user_name ?? '—',
      changes: parse(v.changes) ?? [],
      levelCount: parse(v.snapshot)?.levels?.length ?? 0,
    },
  });
});

/**
 * POST /api/v1/par-versions/upload — body: { rows: [{ rowNo, cabinetId, fabricCategoryId, parLevelQty }],
 *   fileName, note, dryRun }
 */
export const uploadParVersion = asyncHandler(async (req, res) => {
  const tenantId = await resolveWritableTenantId(req);
  const { rows, fileName, note, dryRun } = req.body;

  const result = await applyTarget(req, tenantId, {
    action: 'UPLOAD',
    fileName,
    note,
    dryRun,
    buildTarget: (current, structure) => {
      const cabinetIds = new Set(structure.cabinets.map((c) => c.id));
      const categoryIds = new Set(structure.categories.map((c) => c.id));
      const target = new Map([...current].map(([k, v]) => [k, { ...v }]));
      const errors = [];
      const seen = new Map();
      rows.forEach((row) => {
        const where = row.rowNo ? `แถว ${row.rowNo}` : `ตู้ #${row.cabinetId}`;
        if (!cabinetIds.has(row.cabinetId)) {
          errors.push({ rowNo: row.rowNo, message: `${where}: ไม่พบตู้รหัส ${row.cabinetId} (ถูกลบไปแล้ว หรือเป็นของโรงพยาบาลอื่น)` });
          return;
        }
        if (!categoryIds.has(row.fabricCategoryId)) {
          errors.push({ rowNo: row.rowNo, message: `${where}: ไม่พบประเภทผ้ารหัส ${row.fabricCategoryId}` });
          return;
        }
        const key = keyOf(row.cabinetId, row.fabricCategoryId);
        if (seen.has(key)) {
          errors.push({ rowNo: row.rowNo, message: `${where}: ตู้/ประเภทผ้าซ้ำกับแถว ${seen.get(key)}` });
          return;
        }
        seen.set(key, row.rowNo ?? '-');
        if (row.parLevelQty === 0) target.delete(key);
        else {
          const cur = target.get(key);
          target.set(key, { c: row.cabinetId, f: row.fabricCategoryId, q: row.parLevelQty, w: cur?.w ?? null });
        }
      });
      return { target, errors };
    },
  });

  return res.status(result.dryRun ? 200 : 201).json(result);
});

/**
 * POST /api/v1/par-versions/:id/rollback — body: { note, dryRun } ย้อน Par กลับเป็นของเวอร์ชันนั้น
 */
export const rollbackParVersion = asyncHandler(async (req, res) => {
  const tenantId = await resolveWritableTenantId(req);
  const [rows] = await pool.query(
    'SELECT id, version_no, snapshot FROM par_level_versions WHERE hospital_id = ? AND id = ?',
    [tenantId, req.params.id]
  );
  const version = rows[0];
  if (!version) throw new AppError(404, 'NOT_FOUND', 'ไม่พบเวอร์ชันนี้');
  const snapshot = typeof version.snapshot === 'string' ? JSON.parse(version.snapshot) : version.snapshot;

  const result = await applyTarget(req, tenantId, {
    action: 'ROLLBACK',
    rollbackTo: version.id,
    note: req.body.note || `ย้อนกลับเป็นเวอร์ชัน ${version.version_no}`,
    dryRun: req.body.dryRun,
    buildTarget: (current, structure) => {
      const existingCabinets = new Set(structure.cabinets.map((c) => c.id));
      const existingCategories = new Set(structure.categories.map((c) => c.id));
      const touched = new Set((snapshot.cabinetIds ?? []).filter((id) => existingCabinets.has(id)));
      const target = new Map();
      current.forEach((v, k) => {
        if (!touched.has(v.c)) target.set(k, { ...v });
      });
      let skipped = 0;
      (snapshot.levels ?? []).forEach((l) => {
        if (!touched.has(l.c) || !existingCategories.has(l.f)) {
          skipped += 1;
          return;
        }
        target.set(keyOf(l.c, l.f), { c: l.c, f: l.f, q: l.q, w: l.w });
      });
      return { target, errors: [], skipped };
    },
  });

  return res.status(result.dryRun ? 200 : 201).json(result);
});
