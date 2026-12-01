import { pool } from '../db/pool.js';
import { STOCK_TYPES } from '../schemas/scans.schema.js';
import { resolveTenantId, resolveWritableTenantId } from '../utils/tenant.js';
import { scopedQuery } from '../db/scopedQuery.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { closeOpenRewashRecords, REWASH_CLOSE_TYPES } from '../utils/rewash.js';
import { emitToHospital, findTenantScopedFabricItemByEpc } from './scans.controller.js';

// "สแกนเข้าสต๊อค" — สแกนผ้าที่ซัก/อบ/พับเสร็จผ่านเครื่องอ่าน RFID ที่จุดตรวจสอบ (device_type =
// RFID_CHECKPOINT) เป็นชุด (ปกติ ~4-5 ชิ้น/รอบ) เปลี่ยนสถานะเป็นสต๊อคที่เลือก (stockType: CENTRAL_STOCK
// สต๊อกกลาง | CENTRAL_SUPPLY จ่ายกลาง) ทั้งชุด ใช้คู่กับ
// POST /rfid-reader/scan เป็น 2 ขั้น (สแกนอ่านแท็กก่อน แล้วยืนยันรายการที่เลือกมาที่ endpoint นี้)
// เหมือน checkpoint-scan-card.jsx ตอนลงทะเบียนผ้าใหม่ — ดู server/db/migrations/020_stock_scan_rounds.sql

// สถานะต้นทางปกติก่อนเข้าสต๊อค — "อยู่ระหว่างซัก/อบ/พับ" (WASH) หรืออยู่อีกสต๊อคหนึ่งอยู่แล้ว (ย้ายสต๊อกกลาง <->
// จ่ายกลาง ไม่ใช่การข้ามขั้นตอน) ผ้าที่ไม่ได้อยู่สถานะเหล่านี้ (เช่น สแกนซ้ำผ้าที่อยู่สต๊อคนี้แล้ว หรือผ้าที่ยังอยู่
// วอร์ด) จะถูก flag เป็น STEP_SKIPPED ไม่ block — ตรงกับ stockScanExpectedStatuses ฝั่ง dashboard
const expectedStatusesFor = (stockType) =>
  new Set(['WASH', ...STOCK_TYPES.filter((type) => type !== stockType)]);

/**
 * POST /api/v1/scans/stock-scan — สิทธิ์คุมด้วย requireAnyPermission('web.operations.stock_scan.edit')
 * ที่ชั้น route แล้ว (OPERATOR ได้ default) — ไม่ต้องเช็ค role ซ้ำในนี้
 * รับรายการ EPC ที่อ่านได้จากเครื่องอ่าน RFID จุดตรวจสอบมายืนยัน เปลี่ยนสถานะเป็นสต๊อคที่เลือก (stockType)
 * ทั้งชุด บันทึกเป็น "รอบการสแกน" (stock_scan_rounds) ไว้ตรวจสอบย้อนหลังได้ว่าสแกนกี่ชิ้น ตอนไหน ใครสแกน
 */
export const stockScan = asyncHandler(async (req, res) => {
  const tenantId = await resolveWritableTenantId(req);
  const { epcCodes, deviceId, stockType } = req.body;
  const expectedStatuses = expectedStatusesFor(stockType);

  const roundResult = await scopedQuery(pool, tenantId).insert('stock_scan_rounds', {
    device_id: deviceId ?? null,
    stock_type: stockType,
    item_count: 0,
    user_id: req.auth.userId,
  });
  const roundId = roundResult.insertId;
  const scannedAt = new Date();

  const processed = [];
  const skipped = [];
  const bypassedRewashIds = [];

  const uniqueEpcs = [...new Set(epcCodes)];
  for (const epcCode of uniqueEpcs) {
    // eslint-disable-next-line no-await-in-loop
    const item = await findTenantScopedFabricItemByEpc(tenantId, epcCode);
    if (!item) {
      skipped.push({ epcCode, reason: 'NOT_FOUND' });
      continue; // eslint-disable-line no-continue
    }
    if (item.status === 'HOLD' || item.status === 'DECOMMISSIONED' || item.status === 'PENDING_DECOMMISSION') {
      skipped.push({ epcCode, reason: 'INVALID_STATE' });
      continue; // eslint-disable-line no-continue
    }

    const isStepSkipped = !expectedStatuses.has(item.status);

    // eslint-disable-next-line no-await-in-loop
    await scopedQuery(pool, tenantId).update(
      'fabric_items',
      { id: item.id },
      // ตำแหน่งใช้ 'CENTRAL_STOCK' ทั้งสองสต๊อค (= ไม่ได้อยู่ตู้ไหน) ชื่อที่แสดงดูจาก status — ดู migration 039
      { status: stockType, current_location_type: 'CENTRAL_STOCK', current_location_id: null }
    );

    // eslint-disable-next-line no-await-in-loop
    await scopedQuery(pool, tenantId).insert('scan_logs', {
      fabric_item_id: item.id,
      device_id: deviceId ?? null,
      user_id: req.auth.userId,
      event_type: 'STOCK_SCAN',
      stock_round_id: roundId,
      is_step_skipped: isStepSkipped,
      synced_from_offline: false,
      // สถานะก่อน/หลังสแกน — หน้า "แจ้งเตือน" ใช้บอกว่าผ้าข้ามมาจากสถานะไหน
      metadata: JSON.stringify({ fromStatus: item.status, toStatus: stockType }),
      scanned_at: scannedAt,
    });

    processed.push({ epcCode, fabricItemId: item.id, stepSkipped: isStepSkipped });
    if (item.status === 'REWASH') bypassedRewashIds.push(item.id);
  }

  // ผ้าส่งซักใหม่ที่ถูกสแกนเข้าสต๊อคตรง ๆ โดยไม่ผ่านการรับผ้าหลังซัก (flag STEP_SKIPPED อยู่แล้ว)
  // ปิดประวัติส่งซักใหม่เป็น BYPASSED ให้แท็บวิเคราะห์นับว่า "ส่งซักใหม่แต่ไม่ได้ซักจริง"
  await closeOpenRewashRecords(pool, tenantId, bypassedRewashIds, {
    closeType: REWASH_CLOSE_TYPES.BYPASSED,
  });

  await scopedQuery(pool, tenantId).update(
    'stock_scan_rounds',
    { id: roundId },
    { item_count: processed.length }
  );

  emitToHospital(tenantId, 'scan:stock-scan', { roundId, stockType, processed });

  return res.status(201).json({ roundId, stockType, processed, skipped });
});

/**
 * GET /api/v1/scans/stock-scan-rounds — "ประวัติการสแกนเข้าสต๊อค" แต่ละ "รอบ" = 1 ครั้งที่กดยืนยัน
 * สแกนเข้าสต๊อค (ดู stockScan ด้านบน) พร้อมรายชิ้นที่อยู่ในรอบนั้น
 */
export const listStockScanRounds = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const limit = req.query.limit ?? 20;

  const [rounds] = await pool.query(
    `SELECT r.id AS round_id, r.created_at, r.item_count, r.stock_type, d.id AS device_id,
            u.full_name AS user_name
     FROM stock_scan_rounds r
     LEFT JOIN devices d ON d.id = r.device_id
     LEFT JOIN users u ON u.id = r.user_id
     WHERE r.hospital_id = ?
     ORDER BY r.created_at DESC
     LIMIT ?`,
    [tenantId, limit]
  );

  if (rounds.length === 0) return res.json({ rounds: [] });

  const roundIds = rounds.map((r) => r.round_id);
  const [items] = await pool.query(
    `SELECT sl.stock_round_id, fi.epc_code, fc.name AS category_name
     FROM scan_logs sl
     JOIN fabric_items fi ON fi.id = sl.fabric_item_id
     LEFT JOIN fabric_categories fc ON fc.id = fi.fabric_category_id
     WHERE sl.event_type = 'STOCK_SCAN' AND sl.stock_round_id IN (${roundIds.map(() => '?').join(',')})
     ORDER BY sl.scanned_at ASC`,
    roundIds
  );

  const itemsByRound = new Map();
  for (const item of items) {
    if (!itemsByRound.has(item.stock_round_id)) itemsByRound.set(item.stock_round_id, []);
    itemsByRound.get(item.stock_round_id).push({
      epcCode: item.epc_code,
      categoryName: item.category_name ?? 'ไม่ระบุประเภท',
    });
  }

  const payload = rounds.map((round) => ({
    roundId: round.round_id,
    createdAt: round.created_at,
    itemCount: round.item_count,
    stockType: round.stock_type,
    deviceId: round.device_id,
    userName: round.user_name ?? '—',
    items: itemsByRound.get(round.round_id) ?? [],
  }));

  return res.json({ rounds: payload });
});
