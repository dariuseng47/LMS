import { pool } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { assertTenantWritable, resolveWritableTenantId } from '../utils/tenant.js';
import { applySpecialParAdditions, SPECIAL_PAR_SOURCES } from '../utils/specialPar.js';
import { emitToHospital } from './scans.controller.js';

// "สแกนรับ-ส่งผ้า" บนเว็บ (หน้า รับ-ส่งผ้าประจำวอร์ด) — สแกนผ้าทั้งกองผ่านเครื่องอ่าน RFID แล้วยืนยันทีเดียว
// กติกาเดียวกับ ward-issue / ward-receive ทีละชิ้นใน scans.controller.js แต่ทำทั้งชุดด้วย query แบบก้อน
// ใน transaction เดียว (สแกนรถเข็นทีละหลายสิบ-หลายร้อยชิ้น ถ้ายิงทีละชิ้นจะช้าและค้างครึ่งทางได้)
//
// ชิ้นที่ทำไม่ได้ไม่ทำให้ทั้งชุดล้ม — คืนใน skipped พร้อมเหตุผลให้หน้าจอแจ้ง

// จ่ายออกไม่ได้ — ตรงกับเงื่อนไขใน scans.controller.js#wardIssue
const ISSUE_BLOCKED_STATUSES = new Set(['HOLD', 'DECOMMISSIONED', 'PENDING_DECOMMISSION', 'REWASH']);
// รับคืนได้เฉพาะผ้าที่อยู่ที่วอร์ด — ตรงกับ scans.controller.js#wardReceive
const RECEIVE_SOURCE_STATUSES = new Set(['WARD_CABINET', 'IN_USE_WARD']);

async function loadItemsByEpc(tenantId, epcCodes) {
  const [rows] = await pool.query(
    `SELECT id, epc_code, status, fabric_category_id, current_location_type, current_location_id
     FROM fabric_items
     WHERE hospital_id = ? AND epc_code IN (?)`,
    [tenantId, epcCodes]
  );
  return new Map(rows.map((row) => [row.epc_code, row]));
}

const uniqueCodes = (codes) => [...new Set(codes.map((code) => code.trim()).filter(Boolean))];

// อัปเดตสถานะ/ตำแหน่ง + บันทึก scan_logs ทั้งชุดใน transaction เดียว
async function applyBatch({ tenantId, itemIds, setSql, setParams, logRows }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(`UPDATE fabric_items SET ${setSql} WHERE hospital_id = ? AND id IN (?)`, [
      ...setParams,
      tenantId,
      itemIds,
    ]);
    await conn.query(
      `INSERT INTO scan_logs (hospital_id, fabric_item_id, device_id, user_id, event_type,
                              is_step_skipped, synced_from_offline, metadata, scanned_at)
       VALUES ?`,
      [logRows]
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * POST /api/v1/scans/ward-issue-batch — จ่ายผ้าทั้งชุดเข้าตู้ประจำวอร์ด
 * body: { cabinetId, epcCodes[] } — โรงพยาบาลมาจากตู้ (ไม่ต้องส่ง hospitalId)
 *
 * skipped.reason:
 *   NOT_FOUND          — ไม่พบผ้ารหัสนี้ในโรงพยาบาลของตู้
 *   INVALID_STATE      — พัก/แทงชำรุด/รออนุมัติแทงชำรุด/รอส่งซักใหม่ (จ่ายออกไม่ได้)
 *   ALREADY_IN_CABINET — อยู่ในตู้นี้แล้ว (สแกนติดผ้าที่อยู่ในตู้) ไม่บันทึกซ้ำ กันยอดเติมเพี้ยน
 * ผ้าที่อยู่ตู้อื่น = โอนข้ามตู้ (metadata.isTransfer) เหมือน ward-issue ทีละชิ้น
 */
export const wardIssueBatch = asyncHandler(async (req, res) => {
  const { cabinetId } = req.body;
  const epcCodes = uniqueCodes(req.body.epcCodes);

  const [cabinetRows] = await pool.query(
    'SELECT id, hospital_id, name FROM cabinets WHERE id = ? AND deleted_at IS NULL',
    [cabinetId]
  );
  const cabinet = cabinetRows[0];
  if (!cabinet) throw new AppError(404, 'NOT_FOUND', 'ไม่พบตู้เก็บผ้านี้');
  await assertTenantWritable(req, cabinet.hospital_id);
  const tenantId = cabinet.hospital_id;
  const targetId = Number(cabinet.id);

  const itemByEpc = await loadItemsByEpc(tenantId, epcCodes);
  const toIssue = [];
  const skipped = [];
  for (const epcCode of epcCodes) {
    const item = itemByEpc.get(epcCode);
    const inCabinet = item?.current_location_type === 'CABINET';
    if (!item) skipped.push({ epcCode, reason: 'NOT_FOUND' });
    else if (ISSUE_BLOCKED_STATUSES.has(item.status)) {
      skipped.push({ epcCode, reason: 'INVALID_STATE', status: item.status });
    } else if (
      item.status === 'WARD_CABINET' &&
      inCabinet &&
      Number(item.current_location_id) === targetId
    ) {
      skipped.push({ epcCode, reason: 'ALREADY_IN_CABINET', status: item.status });
    } else {
      const isTransfer = inCabinet && Number(item.current_location_id) !== targetId;
      toIssue.push({ item, isTransfer, fromCabinetId: isTransfer ? item.current_location_id : null });
    }
  }

  if (toIssue.length > 0) {
    const scannedAt = new Date();
    await applyBatch({
      tenantId,
      itemIds: toIssue.map(({ item }) => item.id),
      setSql: "status = 'WARD_CABINET', current_location_type = 'CABINET', current_location_id = ?",
      setParams: [targetId],
      logRows: toIssue.map(({ item, isTransfer, fromCabinetId }) => [
        tenantId,
        item.id,
        null,
        req.auth.userId,
        'WARD_ISSUE',
        false,
        false,
        JSON.stringify({ cabinetId: targetId, isTransfer, fromCabinetId, roundId: null, batch: true }),
        scannedAt,
      ]),
    });
  }

  const processed = toIssue.map(({ item, isTransfer }) => ({
    epcCode: item.epc_code,
    fabricItemId: item.id,
    fabricCategoryId: item.fabric_category_id,
    isTransfer,
  }));

  // ผ้าเพิ่มพิเศษ — ประเภทที่ตู้ไม่ได้ตั้ง Par ไว้ ตั้ง Par ให้อัตโนมัติ = จำนวนที่เติมในชุดนี้
  // (นับเฉพาะเติมจากสต๊อกกลาง ไม่นับผ้าโอนข้ามตู้) ดู utils/specialPar.js
  let specialPars = [];
  const freshByCategory = new Map();
  toIssue
    .filter(({ isTransfer, item }) => !isTransfer && item.fabric_category_id != null)
    .forEach(({ item }) => {
      const id = Number(item.fabric_category_id);
      freshByCategory.set(id, (freshByCategory.get(id) || 0) + 1);
    });
  if (freshByCategory.size > 0) {
    try {
      specialPars = await applySpecialParAdditions({
        tenantId,
        cabinetId: targetId,
        countsByCategory: freshByCategory,
        roundId: null,
        userId: req.auth.userId,
        source: SPECIAL_PAR_SOURCES.WEB_BATCH,
      });
    } catch (err) {
      // จ่ายผ้าบันทึกไปแล้ว — ตั้ง Par พิเศษไม่สำเร็จไม่ทำให้ทั้งชุดล้ม
      console.error('[ward-issue-batch] special par failed', err);
    }
  }

  // event เดิมของ ward-issue — ทุกหน้าที่ฟังอยู่แค่รีเฟรชข้อมูล (epcCodes ใช้ให้หน้าสแกนเครื่องอื่นตรวจซ้ำ)
  if (processed.length > 0) {
    emitToHospital(tenantId, 'scan:ward-issue', {
      cabinetId: targetId,
      count: processed.length,
      epcCodes: processed.map((p) => p.epcCode),
    });
  }

  return res.status(201).json({
    cabinetId: targetId,
    cabinetName: cabinet.name,
    processed,
    skipped,
    specialPars,
  });
});

/**
 * POST /api/v1/scans/ward-issue-round-batch — แอป handheld ยืนยันจ่ายผ้าทั้งกองของ "รอบ" เดียว
 * body: { cabinetId, roundId, epcCodes[] } — roundId จาก cabinet-audit (ขั้นตรวจนับตู้)
 *
 * ผลที่บันทึกเหมือนยิง ward-issue ทีละชิ้น (ผูกรอบ + Par พิเศษแบบ APP_ROUND) แต่รวมเป็น request เดียว —
 * เดิม 50 ชิ้น = 50 request ต่อกันบน 4G สะดุดชิ้นไหนที่เหลือรอหมด
 *
 * ส่งซ้ำชุดเดิมได้ ไม่บันทึกซ้ำ: เน็ตหลุดหลัง server บันทึกแล้ว แอปไม่ได้คำตอบจึงส่งใหม่ — ชิ้นที่มี log
 * WARD_ISSUE ของรอบนี้และยังอยู่ในตู้ ตอบใน processed (alreadyRecorded: true) / ล็อกแถวของรอบไว้ตลอด
 * transaction ให้คำขอที่ซ้อนกันรอคิว ไม่แข่งกันบันทึก
 *
 * skipped.reason เหมือน ward-issue-batch
 */
export const wardIssueRoundBatch = asyncHandler(async (req, res) => {
  const { cabinetId, roundId } = req.body;
  const epcCodes = uniqueCodes(req.body.epcCodes);

  const [cabinetRows] = await pool.query(
    'SELECT id, hospital_id, name FROM cabinets WHERE id = ? AND deleted_at IS NULL',
    [cabinetId]
  );
  const cabinet = cabinetRows[0];
  if (!cabinet) throw new AppError(404, 'NOT_FOUND', 'ไม่พบตู้เก็บผ้านี้');
  await assertTenantWritable(req, cabinet.hospital_id);
  const tenantId = cabinet.hospital_id;
  const targetId = Number(cabinet.id);

  const processed = [];
  const skipped = [];
  const toIssue = [];
  const freshByCategory = new Map(); // ประเภท -> จำนวนที่เติมจากสต๊อกกลาง (ใช้ตั้ง Par พิเศษ)

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [roundRows] = await conn.query(
      'SELECT id FROM ward_issue_rounds WHERE id = ? AND hospital_id = ? AND cabinet_id = ? FOR UPDATE',
      [roundId, tenantId, targetId]
    );
    if (!roundRows[0]) {
      throw new AppError(404, 'ROUND_NOT_FOUND', 'ไม่พบรอบตรวจนับของตู้นี้ กรุณาตรวจนับตู้ใหม่อีกครั้ง');
    }

    const [itemRows] = await conn.query(
      `SELECT id, epc_code, status, fabric_category_id, current_location_type, current_location_id
       FROM fabric_items
       WHERE hospital_id = ? AND epc_code IN (?)
       ORDER BY id FOR UPDATE`,
      [tenantId, epcCodes]
    );
    const itemByEpc = new Map(itemRows.map((row) => [row.epc_code, row]));

    const issuedInRound = new Set();
    const auditedInRound = new Set();
    if (itemRows.length > 0) {
      const [logRows] = await conn.query(
        `SELECT DISTINCT fabric_item_id, event_type FROM scan_logs
         WHERE round_id = ? AND event_type IN ('WARD_ISSUE', 'CABINET_AUDIT') AND fabric_item_id IN (?)`,
        [roundId, itemRows.map((row) => row.id)]
      );
      logRows.forEach((row) =>
        (row.event_type === 'WARD_ISSUE' ? issuedInRound : auditedInRound).add(Number(row.fabric_item_id))
      );
    }

    for (const epcCode of epcCodes) {
      const item = itemByEpc.get(epcCode);
      const inCabinet = item?.current_location_type === 'CABINET';
      const inTarget = inCabinet && Number(item.current_location_id) === targetId;
      if (!item) skipped.push({ epcCode, reason: 'NOT_FOUND' });
      else if (ISSUE_BLOCKED_STATUSES.has(item.status)) {
        skipped.push({ epcCode, reason: 'INVALID_STATE', status: item.status });
      } else if (item.status === 'WARD_CABINET' && inTarget) {
        if (issuedInRound.has(Number(item.id))) {
          processed.push({
            epcCode: item.epc_code,
            fabricItemId: item.id,
            fabricCategoryId: item.fabric_category_id,
            alreadyRecorded: true,
          });
        } else skipped.push({ epcCode, reason: 'ALREADY_IN_CABINET', status: item.status });
      } else {
        const isTransfer = inCabinet && !inTarget;
        toIssue.push({ item, isTransfer, fromCabinetId: isTransfer ? item.current_location_id : null });
      }
    }

    if (toIssue.length > 0) {
      const scannedAt = new Date();
      await conn.query(
        `UPDATE fabric_items
         SET status = 'WARD_CABINET', current_location_type = 'CABINET', current_location_id = ?
         WHERE hospital_id = ? AND id IN (?)`,
        [targetId, tenantId, toIssue.map(({ item }) => item.id)]
      );
      await conn.query(
        `INSERT INTO scan_logs (hospital_id, fabric_item_id, device_id, user_id, event_type, round_id,
                                is_step_skipped, synced_from_offline, metadata, scanned_at)
         VALUES ?`,
        [
          toIssue.map(({ item, isTransfer, fromCabinetId }) => [
            tenantId,
            item.id,
            null,
            req.auth.userId,
            'WARD_ISSUE',
            roundId,
            false,
            false,
            JSON.stringify({ cabinetId: targetId, isTransfer, fromCabinetId, roundId, batch: true }),
            scannedAt,
          ]),
        ]
      );
    }
    await conn.commit();

    toIssue.forEach(({ item, isTransfer }) => {
      processed.push({
        epcCode: item.epc_code,
        fabricItemId: item.id,
        fabricCategoryId: item.fabric_category_id,
        isTransfer,
        alreadyRecorded: false,
      });
      // ไม่นับผ้าโอนข้ามตู้ และชิ้นที่สแกนเจอในตู้ตอนตรวจนับรอบนี้ — กติกาเดียวกับ ward-issue
      if (!isTransfer && item.fabric_category_id != null && !auditedInRound.has(Number(item.id))) {
        const id = Number(item.fabric_category_id);
        freshByCategory.set(id, (freshByCategory.get(id) || 0) + 1);
      }
    });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  // หลัง commit — applySpecialParAdditions ใช้ connection ของตัวเองและแก้แถวของรอบ (จะรอล็อกตัวเองถ้าทำข้างใน)
  let specialPars = [];
  if (freshByCategory.size > 0) {
    try {
      specialPars = await applySpecialParAdditions({
        tenantId,
        cabinetId: targetId,
        countsByCategory: freshByCategory,
        roundId,
        userId: req.auth.userId,
        source: SPECIAL_PAR_SOURCES.APP_ROUND,
      });
    } catch (err) {
      // จ่ายผ้าบันทึกไปแล้ว — ตั้ง Par พิเศษไม่สำเร็จไม่ทำให้ทั้งชุดล้ม
      console.error('[ward-issue-round-batch] special par failed', err);
    }
  }

  if (toIssue.length > 0) {
    emitToHospital(tenantId, 'scan:ward-issue', {
      cabinetId: targetId,
      count: toIssue.length,
      epcCodes: toIssue.map(({ item }) => item.epc_code),
    });
  }

  return res.status(201).json({
    cabinetId: targetId,
    cabinetName: cabinet.name,
    roundId,
    processed,
    skipped,
    specialPars,
  });
});

/**
 * POST /api/v1/scans/ward-receive-batch?hospitalId= — รับผ้าใช้แล้วกลับจากวอร์ดทั้งชุด (superadmin ต้องส่ง hospitalId)
 * body: { epcCodes[] }
 *
 * skipped.reason: NOT_FOUND | INVALID_STATE (ไม่ได้อยู่ที่วอร์ด — ตู้แผนก / ใช้งานที่วอร์ด)
 */
export const wardReceiveBatch = asyncHandler(async (req, res) => {
  const tenantId = await resolveWritableTenantId(req);
  const epcCodes = uniqueCodes(req.body.epcCodes);

  const itemByEpc = await loadItemsByEpc(tenantId, epcCodes);
  const toReceive = [];
  const skipped = [];
  for (const epcCode of epcCodes) {
    const item = itemByEpc.get(epcCode);
    if (!item) skipped.push({ epcCode, reason: 'NOT_FOUND' });
    else if (!RECEIVE_SOURCE_STATUSES.has(item.status)) {
      skipped.push({ epcCode, reason: 'INVALID_STATE', status: item.status });
    } else toReceive.push(item);
  }

  if (toReceive.length > 0) {
    const scannedAt = new Date();
    await applyBatch({
      tenantId,
      itemIds: toReceive.map((item) => item.id),
      setSql: "status = 'WASH', current_location_type = 'CENTRAL_STOCK', current_location_id = NULL",
      setParams: [],
      logRows: toReceive.map((item) => [
        tenantId,
        item.id,
        null,
        req.auth.userId,
        'WARD_RECEIVE',
        false,
        false,
        JSON.stringify({
          batch: true,
          fromCabinetId: item.current_location_type === 'CABINET' ? item.current_location_id : null,
        }),
        scannedAt,
      ]),
    });
  }

  const processed = toReceive.map((item) => ({
    epcCode: item.epc_code,
    fabricItemId: item.id,
    fabricCategoryId: item.fabric_category_id,
  }));

  if (processed.length > 0) {
    emitToHospital(tenantId, 'scan:ward-receive', {
      count: processed.length,
      epcCodes: processed.map((p) => p.epcCode),
    });
  }

  return res.status(201).json({ processed, skipped });
});
