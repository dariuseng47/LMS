import { pool } from '../db/pool.js';
import { getGlobalSettings } from './globalSettings.js';

// "ผ้าเพิ่มพิเศษ" — เติมผ้าประเภทที่ตู้ไม่ได้ตั้งจำนวนที่ต้องมี (Par) ไว้ (แผนกขอมาใช้เป็นครั้งคราว)
// ระบบตั้ง Par ของประเภทนั้นให้อัตโนมัติ = จำนวนที่เติมครั้งแรก + ติดป้าย "เพิ่มพิเศษ" (is_special_pending)
// ไว้จนแอดมินกดยืนยัน / แก้จำนวนเองในกล่องจำนวนผ้าที่ต้องมี — ประวัติเก็บใน cabinet_par_special_additions
// ดู server/db/migrations/043_special_par_additions.sql
//
// เรียกเฉพาะผ้าที่เติมจากสต๊อกกลาง (ไม่นับผ้าโอนข้ามตู้) — ผู้เรียกกรองเองก่อนส่ง countsByCategory
//
// "จำนวนที่เติมครั้งแรก":
//   แอป (APP_ROUND) จ่ายทีละชิ้นผูกรอบ — ชิ้นแรกสร้าง Par = 1 ชิ้นถัดไปในรอบเดียวกันบวกเพิ่มทีละ 1
//     (รู้ว่ารอบเดียวกันจาก round_id ของประวัติที่ผูกกับแถว Par ที่ยังรอยืนยันอยู่)
//   เว็บ (WEB_BATCH) จ่ายเป็นชุด — Par = จำนวนต่อประเภทในชุดนั้น (ชุดถัดไปไม่บวกเพิ่ม)
// แถว Par ใหม่ถูกใส่ลง par_snapshot ของรอบนั้นด้วย ให้หน้าวิเคราะห์ Par / ประวัติยอดการเติมเทียบได้ตั้งแต่รอบแรก

export const SPECIAL_PAR_SOURCES = { APP_ROUND: 'APP_ROUND', WEB_BATCH: 'WEB_BATCH' };

/**
 * @param {object} p
 * @param {number} p.tenantId
 * @param {number} p.cabinetId
 * @param {Map<number, number>} p.countsByCategory  ประเภทผ้า -> จำนวนที่เติม (จากสต๊อกกลาง) ครั้งนี้
 * @param {number|null} p.roundId  รอบจ่ายผ้า (แอป) — null สำหรับเว็บ
 * @param {number} p.userId
 * @param {'APP_ROUND'|'WEB_BATCH'} p.source
 * @returns {Promise<Array<{fabricCategoryId:number, parLevelQty:number, created:boolean}>>}
 *   ประเภทที่ถูกตั้ง Par พิเศษใหม่ / บวกเพิ่มในครั้งนี้
 */
export async function applySpecialParAdditions({ tenantId, cabinetId, countsByCategory, roundId, userId, source }) {
  const entries = [...countsByCategory.entries()].filter(([categoryId, qty]) => categoryId != null && qty > 0);
  if (entries.length === 0) return [];

  const conn = await pool.getConnection();
  const changed = [];
  try {
    await conn.beginTransaction();
    // ล็อกตู้ไว้ตลอด transaction — กันสองคำขอพร้อมกันสร้าง Par พิเศษซ้ำ (ตารางไม่มี unique key ตู้+ประเภท)
    await conn.query('SELECT id FROM cabinets WHERE id = ? FOR UPDATE', [cabinetId]);

    const categoryIds = entries.map(([categoryId]) => categoryId);
    const [parRows] = await conn.query(
      `SELECT cpl.id, cpl.fabric_category_id, cpl.par_level_qty, cpl.is_special_pending,
              cpl.special_addition_id, sa.round_id AS special_round_id
       FROM cabinet_par_levels cpl
       LEFT JOIN cabinet_par_special_additions sa ON sa.id = cpl.special_addition_id
       WHERE cpl.cabinet_id = ? AND cpl.fabric_category_id IN (?)`,
      [cabinetId, categoryIds]
    );
    const parByCategory = new Map(parRows.map((row) => [Number(row.fabric_category_id), row]));

    let warningPct = null;
    for (const [categoryId, qty] of entries) {
      const existing = parByCategory.get(Number(categoryId));

      if (!existing) {
        if (warningPct == null) {
          // eslint-disable-next-line no-await-in-loop
          const settings = await getGlobalSettings();
          warningPct = settings?.default_par_level_warning_pct ?? 20;
        }
        // eslint-disable-next-line no-await-in-loop
        const [addition] = await conn.query(
          `INSERT INTO cabinet_par_special_additions
             (hospital_id, cabinet_id, fabric_category_id, round_id, source, added_qty, user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [tenantId, cabinetId, categoryId, roundId ?? null, source, qty, userId]
        );
        // eslint-disable-next-line no-await-in-loop
        await conn.query(
          `INSERT INTO cabinet_par_levels
             (cabinet_id, fabric_category_id, par_level_qty, warning_pct, is_special_pending, special_addition_id)
           VALUES (?, ?, ?, ?, TRUE, ?)`,
          [cabinetId, categoryId, qty, warningPct, addition.insertId]
        );
        changed.push({ fabricCategoryId: Number(categoryId), parLevelQty: qty, created: true });
        continue; // eslint-disable-line no-continue
      }

      // มี Par อยู่แล้ว — บวกเพิ่มเฉพาะกรณียังเป็นการเติม "ครั้งแรก" (รอบเดียวกันกับที่สร้าง Par พิเศษ)
      const sameRound =
        roundId != null &&
        existing.is_special_pending &&
        existing.special_addition_id != null &&
        Number(existing.special_round_id) === Number(roundId);
      if (!sameRound) continue; // eslint-disable-line no-continue

      const nextQty = Number(existing.par_level_qty) + qty;
      // eslint-disable-next-line no-await-in-loop
      await conn.query('UPDATE cabinet_par_levels SET par_level_qty = ? WHERE id = ?', [nextQty, existing.id]);
      // eslint-disable-next-line no-await-in-loop
      await conn.query(
        'UPDATE cabinet_par_special_additions SET added_qty = added_qty + ? WHERE id = ?',
        [qty, existing.special_addition_id]
      );
      changed.push({ fabricCategoryId: Number(categoryId), parLevelQty: nextQty, created: false });
    }

    // Par ณ รอบนี้ — ใส่ค่าใหม่ลง snapshot ของรอบ (snapshot ถูกถ่ายไว้ตอนตรวจนับ ก่อน Par พิเศษเกิด)
    if (roundId != null && changed.length > 0) {
      const [[round]] = await conn.query('SELECT par_snapshot FROM ward_issue_rounds WHERE id = ?', [roundId]);
      if (round) {
        let snapshot = round.par_snapshot ?? {};
        if (typeof snapshot === 'string') {
          try {
            snapshot = JSON.parse(snapshot);
          } catch {
            snapshot = {};
          }
        }
        changed.forEach((c) => {
          snapshot[String(c.fabricCategoryId)] = c.parLevelQty;
        });
        await conn.query('UPDATE ward_issue_rounds SET par_snapshot = ? WHERE id = ?', [
          JSON.stringify(snapshot),
          roundId,
        ]);
      }
    }

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  return changed;
}
