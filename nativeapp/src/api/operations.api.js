import { apiClient } from './client';
import { endpoints } from './endpoints';

// ทีละชิ้น — หน้าวอร์ดยิงต่อกันเป็นลูป ใช้ timeout สั้นกว่า default (60 วิ) ไม่งั้นชิ้นที่ค้างชิ้นเดียว
// ทำให้ทั้งลูปหยุดรอนานจนดูเหมือนแอปค้าง
export async function wardIssueScan(payload) {
  const { data } = await apiClient.post(endpoints.operations.wardIssue, payload, { timeout: 20_000 });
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
export async function lookupFabricByEpcs(epcCodes) {
  const { data } = await apiClient.post(
    endpoints.operations.lookup,
    { epcCodes },
    { retryOnNetworkError: true } // อ่านอย่างเดียว ลองซ้ำได้ — ดู api/client.js
  );
  return data;
}

export async function fetchWardIssueRounds(params) {
  const { data } = await apiClient.get(endpoints.operations.wardIssueRounds, { params });
  return data;
}
