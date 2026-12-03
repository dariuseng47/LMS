import { pool } from '../db/pool.js';
import { resolveTenantId } from '../utils/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';

import { fetchWardDirectory, resolveScopeWards } from './restockFillHistory.controller.js';

// แท็บ "ผ้าเพิ่มพิเศษ" (หน้า ประวัติ & วิเคราะห์การเติมผ้า) — ประวัติการเติมผ้าประเภทที่ตู้ไม่ได้ตั้ง Par ไว้
// แล้วระบบตั้ง Par ให้อัตโนมัติ (cabinet_par_special_additions — ดู utils/specialPar.js / migration 043)
//
// สถานะ: PENDING รอยืนยัน (ยังติดป้าย) | CONFIRMED ยืนยันเป็น Par ปกติ | EDITED แอดมินแก้จำนวน | REMOVED ลบ Par ออก
// ไม่กรองช่วงวันที่ = ทุกรายการ (รายการที่รอยืนยันต้องเห็นเสมอแม้เพิ่มไว้นานแล้ว)

const LIMIT = 1000;

/**
 * GET /api/v1/restock-report/special-additions
 * ?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&buildingId=&wardIds=1,2&status=PENDING
 */
export const getSpecialParAdditions = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const { startDate, endDate, buildingId, wardIds, status } = req.query;

  const wardDirectory = await fetchWardDirectory(tenantId);
  const wardById = new Map(wardDirectory.map((w) => [w.wardId, w]));
  const scoped = Boolean(buildingId) || (wardIds && wardIds.length > 0);
  const scopeWardIds = scoped
    ? new Set(resolveScopeWards(wardDirectory, buildingId, wardIds).map((w) => w.wardId))
    : null;

  const where = ['sa.hospital_id = ?'];
  const params = [tenantId];
  if (startDate) {
    where.push('sa.created_at >= ?');
    params.push(`${startDate} 00:00:00`);
  }
  if (endDate) {
    where.push('sa.created_at <= ?');
    params.push(`${endDate} 23:59:59`);
  }
  if (status) {
    where.push('sa.status = ?');
    params.push(status);
  }

  const [rows] = await pool.query(
    `SELECT sa.id, sa.cabinet_id, c.name AS cabinet_name, c.department_id AS ward_id,
            c.deleted_at AS cabinet_deleted_at,
            sa.fabric_category_id, fc.name AS category_name,
            sa.round_id, sa.source, sa.added_qty, sa.created_at,
            u.full_name AS user_name,
            sa.status, sa.final_par_qty, sa.resolved_at, ru.full_name AS resolved_by_name,
            cpl.par_level_qty AS current_par_qty
     FROM cabinet_par_special_additions sa
     JOIN cabinets c ON c.id = sa.cabinet_id
     JOIN fabric_categories fc ON fc.id = sa.fabric_category_id
     LEFT JOIN users u ON u.id = sa.user_id
     LEFT JOIN users ru ON ru.id = sa.resolved_by
     LEFT JOIN cabinet_par_levels cpl
       ON cpl.cabinet_id = sa.cabinet_id AND cpl.fabric_category_id = sa.fabric_category_id
     WHERE ${where.join(' AND ')}
     ORDER BY sa.status = 'PENDING' DESC, sa.created_at DESC
     LIMIT ${LIMIT}`,
    params
  );

  const items = rows
    .filter((r) => !scopeWardIds || scopeWardIds.has(Number(r.ward_id)))
    .map((r) => {
      const ward = wardById.get(Number(r.ward_id));
      return {
        id: Number(r.id),
        cabinetId: Number(r.cabinet_id),
        cabinetName: r.cabinet_name,
        cabinetDeleted: r.cabinet_deleted_at != null,
        wardId: Number(r.ward_id),
        wardName: ward?.wardName ?? null,
        buildingName: ward?.buildingName ?? null,
        fabricCategoryId: Number(r.fabric_category_id),
        categoryName: r.category_name,
        roundId: r.round_id == null ? null : Number(r.round_id),
        source: r.source,
        addedQty: Number(r.added_qty),
        createdAt: r.created_at,
        userName: r.user_name,
        status: r.status,
        finalParQty: r.final_par_qty == null ? null : Number(r.final_par_qty),
        currentParQty: r.current_par_qty == null ? null : Number(r.current_par_qty),
        resolvedAt: r.resolved_at,
        resolvedByName: r.resolved_by_name,
      };
    });

  const counts = { PENDING: 0, CONFIRMED: 0, EDITED: 0, REMOVED: 0 };
  items.forEach((item) => {
    counts[item.status] = (counts[item.status] || 0) + 1;
  });

  return res.json({ items, counts, truncated: rows.length >= LIMIT });
});
