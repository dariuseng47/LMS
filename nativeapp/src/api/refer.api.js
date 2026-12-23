import { apiClient } from './client';
import { endpoints } from './endpoints';

// "รับผ้ารีเฟอร์" — endpoint เดียวกับหน้าเว็บ (ปฏิบัติการ & ติดตามผ้า › รับผ้ารีเฟอร์)

// ค้นผ้าหลายชิ้น + แผนก/ตู้สุดท้ายก่อนสแกน — คืน { items: [...], notFound: [epc] }
export async function lookupReferByEpcs(epcCodes) {
  const { data } = await apiClient.post(
    endpoints.referReceive.lookup,
    { epcCodes },
    { retryOnNetworkError: true } // อ่านอย่างเดียว ลองซ้ำได้ — ดู api/client.js
  );
  return data;
}

// บันทึกรับผ้ารีเฟอร์ 1 ชุด — { epcCodes, referFrom, reason, note } -> { batchId, itemCount, notFound }
export async function createReferBatch(payload) {
  const { data } = await apiClient.post(endpoints.referReceive.root, { ...payload, source: 'HANDHELD' });
  return data;
}

// ชื่อที่เคยกรอก "รับคืนมาจาก" + สาเหตุที่เคยใช้ (ช่วยพิมพ์)
export async function fetchReferSources() {
  const { data } = await apiClient.get(endpoints.referReceive.sources, { retryOnNetworkError: true });
  return data;
}

// ประวัติรับผ้ารีเฟอร์ (รายชุด) ช่วงวันที่ — { batches: [...] }
export async function fetchReferBatches(params) {
  const { data } = await apiClient.get(endpoints.referReceive.root, { params, retryOnNetworkError: true });
  return data;
}
