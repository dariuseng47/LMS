import { apiClient } from './client';
import { endpoints } from './endpoints';

export async function wardIssueScan(payload) {
  const { data } = await apiClient.post(endpoints.operations.wardIssue, payload);
  return data;
}

// จ่ายผ้าทั้งกองของรอบเดียว — server กันบันทึกซ้ำให้ ส่งซ้ำได้ (ใช้ผ่าน api/wardIssueRound.js)
export async function wardIssueRoundBatchScan(payload, { timeout } = {}) {
  const { data } = await apiClient.post(endpoints.operations.wardIssueRoundBatch, payload, {
    retryOnNetworkError: true,
    timeout,
  });
  return data;
}

export async function wardReceiveScan(payload) {
  const { data } = await apiClient.post(endpoints.operations.wardReceive, payload);
  return data;
}

export async function cabinetAuditScan(payload) {
  const { data } = await apiClient.post(endpoints.operations.cabinetAudit, payload);
  return data;
}

// confirm=false -> preview (จัดกลุ่ม ready/mismatched/blocked/alreadyDone/notFound)
// confirm=true  -> เปลี่ยนสถานะจริง (ready + mismatched) + log ทุกชิ้น
export async function statusChangeScan(payload) {
  const { data } = await apiClient.post(endpoints.operations.statusChange, payload);
  return data;
}

export async function fetchLocationByEpc(epc) {
  const { data } = await apiClient.get(endpoints.operations.location(epc));
  return data;
}

// ค้นผ้าหลายชิ้นในครั้งเดียว (หน้าสแกนค้นหาผ้าแบบ bulk) — คืน { items: [{ epcCode, status,
// categoryName, locationName, lastEventType, lastScannedAt }], notFound: [epc] }
//
// ปกติตอบใน < 1 วิ — เดิมใช้ timeout รวม 60 วิ และไม่ลองใหม่ พอ request เดียวสะดุดบน 4G จอหมุน "กำลังตรวจสอบ
// แท็กกับระบบ..." ค้างเต็มนาที แท็กที่สแกนเพิ่มก็ต่อคิวรอด้วย (แจ้ง 27 ธ.ค. 15:22) ตอนนี้ตัดแล้วยิงใหม่เอง
//
// ห้ามตั้งรอบแรกสั้นกว่านี้: log 27 ธ.ค. 15:06–15:27 เน็ต 4G หยุดเป็นช่วง ๆ แล้วคำตอบมาเองที่ 8–18 วิ เกือบทุกครั้ง
// (12 ครั้ง เกิน 20 วิแค่ 2 ครั้ง) ตัดที่ 10 วิ = ทิ้งคำตอบที่กำลังจะมาถึง
const LOOKUP_TIMEOUTS_MS = [20_000, 40_000];

export async function lookupFabricByEpcs(epcCodes) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const { data } = await apiClient.post(
        endpoints.operations.lookup,
        { epcCodes },
        // อ่านอย่างเดียว ลองซ้ำได้ — ดู api/client.js
        { retryOnNetworkError: true, timeout: LOOKUP_TIMEOUTS_MS[attempt] }
      );
      return data;
    } catch (err) {
      if (err?.error !== 'TIMEOUT' || attempt >= LOOKUP_TIMEOUTS_MS.length - 1) throw err;
    }
  }
}

export async function fetchWardIssueRounds(params) {
  const { data } = await apiClient.get(endpoints.operations.wardIssueRounds, { params });
  return data;
}
