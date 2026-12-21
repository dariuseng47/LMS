import { apiClient } from './client';
import { endpoints } from './endpoints';

export async function fetchFabricItems(params) {
  const { data } = await apiClient.get(endpoints.fabricItems.list, { params });
  return data; // { fabricItems }
}

// ภาพรวมผ้าทั้งโรงพยาบาล (มินิ dashboard) — { generatedAt, totals, statusCounts, categories }
export async function fetchFabricOverview() {
  const { data } = await apiClient.get(endpoints.fabricItems.overview);
  return data;
}

export async function fetchFabricItemByEpc(epc) {
  const { data } = await apiClient.get(endpoints.fabricItems.details(epc));
  return data; // { fabricItem, scanHistory }
}

// เช็คว่า EPC ไหนมีในระบบแล้วบ้าง (ก่อนลงทะเบียน) — คืน { duplicates: [{ epcCode, categoryName, otherHospital }] }
export async function checkDuplicateEpcs(epcCodes) {
  const { data } = await apiClient.post(
    endpoints.fabricItems.checkEpcs,
    { epcCodes },
    { retryOnNetworkError: true } // อ่านอย่างเดียว ลองซ้ำได้ — ดู api/client.js
  );
  return data;
}

// เปลี่ยนประเภทผ้า (รายชิ้น/เป็นชุด) — confirm=false = preview { ready, same, blocked, notFound, toCategory },
// confirm=true = เปลี่ยนจริง { batchId, applied, ... } บันทึกเป็น batch (version) + log ฝั่ง server
export async function changeFabricCategory(payload) {
  const { data } = await apiClient.post(endpoints.fabricItems.changeCategory, {
    ...payload,
    source: 'HANDHELD',
  });
  return data;
}

// ย้อนกลับทั้ง batch — คืน { reverted, conflicts } (conflicts = ชิ้นที่ถูกเปลี่ยนประเภทต่อไปแล้ว จึงไม่ถูกย้อน)
export async function revertFabricCategoryChange(batchId, payload = {}) {
  const { data } = await apiClient.post(endpoints.fabricItems.categoryChangeRevert(batchId), {
    ...payload,
    source: 'HANDHELD',
  });
  return data;
}

// `photo` is an expo-image-picker asset ({ uri, mimeType?, fileName? }) or undefined.
// Server expects multipart/form-data with a `photo` file field when a photo is attached
// (server/src/middleware/upload.js — multer .single('photo')); plain JSON otherwise.
function buildActionPayload({ reasonCode, photo }) {
  if (!photo) return { reasonCode };

  const formData = new FormData();
  formData.append('reasonCode', reasonCode);
  formData.append('photo', {
    uri: photo.uri,
    name: photo.fileName || 'damage-photo.jpg',
    type: photo.mimeType || 'image/jpeg',
  });
  return formData;
}

export async function holdFabricItem(id, { reasonCode, photo }) {
  const { data } = await apiClient.post(endpoints.fabricItems.hold(id), buildActionPayload({ reasonCode, photo }));
  return data;
}

export async function decommissionFabricItem(id, { reasonCode, photo }) {
  const { data } = await apiClient.post(
    endpoints.fabricItems.decommission(id),
    buildActionPayload({ reasonCode, photo })
  );
  return data;
}
