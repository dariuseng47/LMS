import { pool } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { resolveTenantId, assertTenantWritable } from '../utils/tenant.js';
import { scopedQuery } from '../db/scopedQuery.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getGlobalSettings } from '../utils/globalSettings.js';
import { emitToHospital } from './scans.controller.js';

async function findTenantScopedCabinet(tenantId, id) {
  const rows = await scopedQuery(pool, tenantId).select('cabinets', { id, deleted_at: null });
  return rows[0];
}

// หา department/cabinet แบบไม่ผูก tenant — ใช้หา hospital_id เจ้าของจริงตอน superadmin แก้ไข
// (ซึ่งไม่มี hospital_id ของตัวเอง) เหมือนแพทเทิร์นใน departments.controller.js
async function findDepartmentAnyTenant(id) {
  const [rows] = await pool.query('SELECT * FROM departments WHERE id = ? AND deleted_at IS NULL', [
    id,
  ]);
  return rows[0];
}

async function findCabinetAnyTenant(id) {
  const [rows] = await pool.query('SELECT * FROM cabinets WHERE id = ? AND deleted_at IS NULL', [id]);
  return rows[0];
}

/**
 * GET /api/v1/cabinets
 */
export const listCabinets = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const where = { deleted_at: null };
  if (req.query.departmentId) where.department_id = req.query.departmentId;

  const cabinets = await scopedQuery(pool, tenantId).select('cabinets', where);

  // จำนวนประเภทผ้าเพิ่มพิเศษที่ยังรอแอดมินยืนยัน ต่อตู้ — หน้าโครงสร้างองค์กรติดป้ายที่การ์ดตู้
  if (cabinets.length > 0) {
    const [pendingRows] = await pool.query(
      `SELECT cabinet_id, COUNT(*) AS cnt FROM cabinet_par_levels
       WHERE is_special_pending = TRUE AND cabinet_id IN (?)
       GROUP BY cabinet_id`,
      [cabinets.map((c) => c.id)]
    );
    const pendingByCabinet = new Map(pendingRows.map((r) => [Number(r.cabinet_id), Number(r.cnt)]));
    cabinets.forEach((c) => {
      c.special_pending_count = pendingByCabinet.get(Number(c.id)) ?? 0;
    });
  }
  return res.json({ cabinets });
});

/**
 * POST /api/v1/cabinets — ผู้มีสิทธิ์ web.organization.edit ตู้ต้องผูกกับแผนกระดับ WARD เท่านั้น
 */
export const createCabinet = asyncHandler(async (req, res) => {
  const { name, departmentId } = req.body;

  // ผูก tenant ตามเจ้าของ departmentId ที่ระบุมาเลย (ไม่ต้องให้ superadmin ส่ง hospitalId แยกซ้ำ)
  const department = await findDepartmentAnyTenant(departmentId);
  if (!department) throw new AppError(404, 'NOT_FOUND', 'ไม่พบแผนกนี้');
  await assertTenantWritable(req, department.hospital_id);
  const tenantId = department.hospital_id;
  if (department.level_type !== 'WARD') {
    throw new AppError(400, 'VALIDATION_ERROR', 'ตู้เก็บผ้าผูกได้เฉพาะกับแผนกระดับ WARD เท่านั้น');
  }

  const result = await scopedQuery(pool, tenantId).insert('cabinets', {
    name,
    department_id: departmentId,
  });

  return res.status(201).json({ id: result.insertId, name, departmentId });
});

/**
 * PATCH /api/v1/cabinets/:id
 */
export const updateCabinet = asyncHandler(async (req, res) => {
  const cabinet = await findCabinetAnyTenant(req.params.id);
  if (!cabinet) throw new AppError(404, 'NOT_FOUND', 'ไม่พบตู้นี้');
  await assertTenantWritable(req, cabinet.hospital_id);
  const tenantId = cabinet.hospital_id;

  const { name } = req.body;
  if (!name) throw new AppError(400, 'VALIDATION_ERROR', 'ไม่มีข้อมูลให้อัปเดต');

  await scopedQuery(pool, tenantId).update('cabinets', { id: cabinet.id }, { name });
  return res.status(204).send();
});

/**
 * DELETE /api/v1/cabinets/:id
 */
export const deleteCabinet = asyncHandler(async (req, res) => {
  const cabinet = await findCabinetAnyTenant(req.params.id);
  if (!cabinet) throw new AppError(404, 'NOT_FOUND', 'ไม่พบตู้นี้');
  await assertTenantWritable(req, cabinet.hospital_id);
  const tenantId = cabinet.hospital_id;

  await scopedQuery(pool, tenantId).update(
    'cabinets',
    { id: cabinet.id },
    { deleted_at: new Date() }
  );
  return res.status(204).send();
});

/**
 * GET /api/v1/cabinets/:id/par-levels
 */
export const getParLevels = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const cabinet = await findTenantScopedCabinet(tenantId, req.params.id);
  if (!cabinet) throw new AppError(404, 'NOT_FOUND', 'ไม่พบตู้นี้');

  // cabinet_par_levels ไม่มี hospital_id ของตัวเอง (tenant-scope ผ่าน cabinet_id ที่เช็คแล้วข้างบน)
  // แนบรายละเอียด "ผ้าเพิ่มพิเศษ" (ใคร/เมื่อไร/เติมครั้งแรกกี่ชิ้น) ให้กล่องจำนวนผ้าที่ต้องมีโชว์ป้ายได้
  const [parLevels] = await pool.query(
    `SELECT cpl.*, sa.added_qty AS special_added_qty, sa.created_at AS special_added_at,
            sa.source AS special_source, u.full_name AS special_added_by_name
     FROM cabinet_par_levels cpl
     LEFT JOIN cabinet_par_special_additions sa ON sa.id = cpl.special_addition_id
     LEFT JOIN users u ON u.id = sa.user_id
     WHERE cpl.cabinet_id = ?`,
    [cabinet.id]
  );

  return res.json({ parLevels });
});

/**
 * POST /api/v1/cabinets/:id/par-levels/confirm-special — ผู้มีสิทธิ์ web.organization.edit
 * body: { fabricCategoryId } — ยืนยัน Par ที่ระบบตั้งให้อัตโนมัติ (ผ้าเพิ่มพิเศษ) เป็น Par ปกติ: เอาป้ายออก
 * + เริ่มนับแจ้งเตือน Par ต่ำ ประวัติยังอยู่ (status CONFIRMED)
 */
export const confirmSpecialParLevel = asyncHandler(async (req, res) => {
  const cabinet = await findCabinetAnyTenant(req.params.id);
  if (!cabinet) throw new AppError(404, 'NOT_FOUND', 'ไม่พบตู้นี้');
  await assertTenantWritable(req, cabinet.hospital_id);
  const { fabricCategoryId } = req.body;

  const [rows] = await pool.query(
    `SELECT id, par_level_qty, special_addition_id FROM cabinet_par_levels
     WHERE cabinet_id = ? AND fabric_category_id = ? AND is_special_pending = TRUE`,
    [cabinet.id, fabricCategoryId]
  );
  if (rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'ไม่พบผ้าเพิ่มพิเศษที่รอยืนยันของประเภทนี้');

  await pool.query('UPDATE cabinet_par_levels SET is_special_pending = FALSE WHERE id IN (?)', [
    rows.map((r) => r.id),
  ]);
  await resolveSpecialAdditions(
    rows.map((r) => ({ additionId: r.special_addition_id, finalQty: r.par_level_qty })),
    'CONFIRMED',
    req.auth.userId
  );

  // หน้าที่ใช้ Par (สรุปจำนวนผ้าจ่ายใช้งาน / จัดผ้าเข้ารถ) รีเฟรชตามทันที
  emitToHospital(cabinet.hospital_id, 'par:updated', { cabinetId: cabinet.id });
  return res.status(204).send();
});

// ปิดประวัติผ้าเพิ่มพิเศษ (ที่ยังรอยืนยัน) — CONFIRMED / EDITED / REMOVED
async function resolveSpecialAdditions(items, status, userId) {
  for (const { additionId, finalQty } of items) {
    if (additionId == null) continue; // eslint-disable-line no-continue
    // eslint-disable-next-line no-await-in-loop
    await pool.query(
      `UPDATE cabinet_par_special_additions
       SET status = ?, final_par_qty = ?, resolved_at = NOW(), resolved_by = ?
       WHERE id = ? AND status = 'PENDING'`,
      [status, finalQty ?? null, userId, additionId]
    );
  }
}

/**
 * PUT /api/v1/cabinets/:id/par-levels — ผู้มีสิทธิ์ web.organization.edit แทนที่ทั้งชุด (delete แล้ว insert ใหม่)
 */
export const upsertParLevels = asyncHandler(async (req, res) => {
  const cabinet = await findCabinetAnyTenant(req.params.id);
  if (!cabinet) throw new AppError(404, 'NOT_FOUND', 'ไม่พบตู้นี้');
  await assertTenantWritable(req, cabinet.hospital_id);
  const tenantId = cabinet.hospital_id;

  const { parLevels } = req.body;

  // ตรวจว่าทุกประเภทที่ระบุเป็นของ tenant นี้จริง กันแอบยัด fabric_category_id ข้าม tenant
  const categoryIds = parLevels.map((p) => p.fabricCategoryId);
  const ownedCategories = await scopedQuery(pool, tenantId).select('fabric_categories', {});
  const ownedIds = new Set(ownedCategories.map((c) => c.id));
  const invalidId = categoryIds.find((id) => !ownedIds.has(id));
  if (invalidId) {
    throw new AppError(400, 'VALIDATION_ERROR', `ไม่พบประเภทผ้า id ${invalidId} ในโรงพยาบาลนี้`);
  }

  // แทนที่ทั้งชุด แต่คงข้อมูล "ผ้าเพิ่มพิเศษ" ไว้: แถวที่ยังรอยืนยันและจำนวนไม่เปลี่ยน -> ยังติดป้ายต่อ
  // จำนวนเปลี่ยน -> ถือว่าแอดมินตั้งเองแล้ว (ป้ายหาย, ประวัติ EDITED) | ไม่อยู่ในชุดใหม่ -> ประวัติ REMOVED
  const [oldRows] = await pool.query(
    'SELECT fabric_category_id, par_level_qty, is_special_pending, special_addition_id FROM cabinet_par_levels WHERE cabinet_id = ?',
    [cabinet.id]
  );
  const oldByCategory = new Map(oldRows.map((r) => [Number(r.fabric_category_id), r]));

  await pool.query('DELETE FROM cabinet_par_levels WHERE cabinet_id = ?', [cabinet.id]);

  // ไม่ระบุ warningPct มา -> fallback ไปใช้ค่ามาตรฐานกลางที่ superadmin ตั้งไว้ (Global System Config)
  const globalSettings = await getGlobalSettings();

  const edited = [];
  for (const level of parLevels) {
    const old = oldByCategory.get(Number(level.fabricCategoryId));
    const wasPending = !!old?.is_special_pending;
    const stillPending = wasPending && Number(old.par_level_qty) === Number(level.parLevelQty);
    if (wasPending && !stillPending) {
      edited.push({ additionId: old.special_addition_id, finalQty: level.parLevelQty });
    }
    // eslint-disable-next-line no-await-in-loop
    await pool.query(
      `INSERT INTO cabinet_par_levels
         (cabinet_id, fabric_category_id, par_level_qty, warning_pct, is_special_pending, special_addition_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        cabinet.id,
        level.fabricCategoryId,
        level.parLevelQty,
        level.warningPct ?? globalSettings.default_par_level_warning_pct,
        stillPending,
        old?.special_addition_id ?? null,
      ]
    );
  }

  const keptIds = new Set(parLevels.map((l) => Number(l.fabricCategoryId)));
  const removed = oldRows
    .filter((r) => r.is_special_pending && !keptIds.has(Number(r.fabric_category_id)))
    .map((r) => ({ additionId: r.special_addition_id, finalQty: null }));

  await resolveSpecialAdditions(edited, 'EDITED', req.auth.userId);
  await resolveSpecialAdditions(removed, 'REMOVED', req.auth.userId);

  emitToHospital(tenantId, 'par:updated', { cabinetId: cabinet.id });
  return res.status(204).send();
});
