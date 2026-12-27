import { wardIssueRoundBatchScan, wardIssueScan } from './operations.api';

// ยืนยันจ่ายผ้าทั้งกองเข้าตู้ — request เดียวต่อ BATCH_SIZE ชิ้น (เดิมยิง ward-issue ทีละชิ้น รอชิ้นแรกเสร็จก่อนยิง
// ชิ้นถัดไป เน็ต 4G สะดุดชิ้นไหนที่เหลือรอหมด)
//
// ส่งซ้ำได้ปลอดภัย: server จำจาก log ของรอบว่าชิ้นไหนบันทึกไปแล้ว ไม่บันทึกซ้ำ — จึงลองใหม่เองได้ทั้งเมื่อ timeout
// และเน็ตหลุด ต่างจาก ward-issue ทีละชิ้นที่ห้ามลองซ้ำ (server อาจบันทึกไปแล้วแต่คำตอบมาไม่ถึง)
const BATCH_SIZE = 500; // เพดานของ server ต่อ request
const TIMEOUTS_MS = [20_000, 30_000, 40_000];
const RETRY_DELAY_MS = 3000;

const isNetworkError = (err) => err?.error === 'TIMEOUT' || err?.error === 'NETWORK_ERROR';
// server รุ่นก่อนยังไม่มี endpoint นี้: 404 รวมของ app.js ไม่มี message (404 ของ controller มี message เสมอ)
const isMissingEndpoint = (err) => err?.error === 'NOT_FOUND' && !err.message;

const SKIP_MESSAGE = {
  NOT_FOUND: 'ไม่พบผ้ารหัสนี้',
  INVALID_STATE: 'ผ้าถูกพัก/แทงชำรุด/รอส่งซักใหม่ จ่ายออกไม่ได้',
};

async function sendWithRetry(payload, onRetry) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await wardIssueRoundBatchScan(payload, { timeout: TIMEOUTS_MS[attempt] });
    } catch (err) {
      if (!isNetworkError(err) || attempt >= TIMEOUTS_MS.length - 1) throw err;
      onRetry?.(attempt + 1);
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}

// server รุ่นก่อน — ทีละชิ้นแบบเดิมทุกอย่าง
async function issueOneByOne({ cabinetId, roundId, codes }, result) {
  for (const code of codes) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const r = await wardIssueScan({ epcCode: code, cabinetId, roundId });
      result.issued.push({ epcCode: code });
      if (r.specialPar?.created) result.specialCategoryIds.push(Number(r.specialPar.fabricCategoryId));
    } catch (err) {
      result.rejected.push({ code, message: err?.message || 'จ่ายไม่สำเร็จ' });
    }
  }
}

/**
 * @returns {Promise<{
 *   issued: Array<{ epcCode, fabricCategoryId?, isTransfer? }>,  บันทึกแล้ว (รวมที่ส่งรอบก่อนแต่ไม่ได้คำตอบ)
 *   alreadyInCabinet: string[],   อยู่ในตู้นี้อยู่แล้วจากทางอื่น — ไม่ต้องจ่าย
 *   rejected: Array<{ code, message }>,
 *   specialCategoryIds: number[], ประเภทที่ server ตั้ง Par พิเศษให้ใหม่
 *   error: { message, unknown } | null   ส่งไม่จบ — unknown = ไม่รู้ว่าบันทึกแล้วหรือยัง (ส่งซ้ำได้)
 * }>}
 */
export async function issueWardRound({ cabinetId, roundId, codes, onRetry }) {
  const result = { issued: [], alreadyInCabinet: [], rejected: [], specialCategoryIds: [], error: null };

  for (let i = 0; i < codes.length; i += BATCH_SIZE) {
    const epcCodes = codes.slice(i, i + BATCH_SIZE);
    try {
      // eslint-disable-next-line no-await-in-loop
      const data = await sendWithRetry({ cabinetId, roundId, epcCodes }, onRetry);
      result.issued.push(...(data.processed ?? []));
      (data.skipped ?? []).forEach((s) => {
        if (s.reason === 'ALREADY_IN_CABINET') result.alreadyInCabinet.push(s.epcCode);
        else result.rejected.push({ code: s.epcCode, message: SKIP_MESSAGE[s.reason] || 'จ่ายไม่สำเร็จ' });
      });
      (data.specialPars ?? [])
        .filter((p) => p.created)
        .forEach((p) => result.specialCategoryIds.push(Number(p.fabricCategoryId)));
    } catch (err) {
      if (isMissingEndpoint(err)) {
        // eslint-disable-next-line no-await-in-loop
        await issueOneByOne({ cabinetId, roundId, codes: codes.slice(i) }, result);
        return result;
      }
      result.error = { message: err?.message || 'จ่ายไม่สำเร็จ', unknown: isNetworkError(err) };
      return result;
    }
  }
  return result;
}
