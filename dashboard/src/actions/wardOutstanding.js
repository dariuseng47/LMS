import { useMemo } from 'react';
import useSWR, { mutate as globalMutate } from 'swr';

import { fetcher, endpoints } from 'src/utils/axios';

// ----------------------------------------------------------------------

// revalidateOnMount: เปิดหน้านี้ใหม่ทุกครั้งต้องดึงสด — เดิมใช้ cache เก่าของ SWR (revalidateIfStale: false)
// ทำให้ Par ที่เพิ่งยืนยัน/แก้ในหน้าโครงสร้างโรงพยาบาล (เช่น ผ้าเพิ่มพิเศษ) ยังโชว์ค่าเดิม
const swrOptions = {
  revalidateOnMount: true,
  revalidateIfStale: false,
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
};

// "สรุปจำนวนผ้าจ่ายใช้งาน" — ผ้าที่ยังค้างอยู่ในตู้ + แผนก (ดู server/src/controllers/wardOutstanding.controller.js)
export function useGetWardOutstanding(hospitalId) {
  const url = hospitalId ? [endpoints.wardOutstanding.get, { params: { hospitalId } }] : null;

  const { data, isLoading, isValidating, error, mutate } = useSWR(url, fetcher, swrOptions);

  return useMemo(
    () => ({
      generatedAt: data?.generatedAt,
      departments: data?.departments ?? [],
      cabinets: data?.cabinets ?? [],
      categories: data?.categories ?? [],
      lines: data?.lines ?? [],
      unlocatedQty: data?.unlocatedQty ?? 0,
      outstandingLoading: isLoading,
      outstandingValidating: isValidating,
      outstandingError: error,
      refreshOutstanding: mutate,
    }),
    [data, error, isLoading, isValidating, mutate]
  );
}

// ผ้ารายชิ้นที่ค้างอยู่ของตู้ / แผนก(รวมทุกระดับใต้ลงไป) / ทั้งโรงพยาบาล — scope: { cabinetId } | { departmentId } | {}
export function useGetWardOutstandingItems(hospitalId, scope, enabled = true) {
  const params = { hospitalId, ...(scope ?? {}) };
  const url = hospitalId && enabled ? [endpoints.wardOutstanding.items, { params }] : null;

  const { data, isLoading, isValidating, error, mutate } = useSWR(url, fetcher, swrOptions);

  return useMemo(
    () => ({
      items: data?.items ?? [],
      truncated: !!data?.truncated,
      itemsLoading: isLoading,
      itemsValidating: isValidating,
      itemsError: error,
      refreshItems: mutate,
    }),
    [data, error, isLoading, isValidating, mutate]
  );
}

// "ประวัติการสแกนก่อนเติมผ้า" — รอบตรวจนับตู้ (เจอกี่ชิ้น / เติมกี่ชิ้น)
export function useGetAuditRounds(hospitalId, { startDate, endDate, cabinetId } = {}) {
  const url = hospitalId
    ? [
        endpoints.wardOutstanding.auditRounds,
        { params: { hospitalId, startDate, endDate, ...(cabinetId ? { cabinetId } : {}) } },
      ]
    : null;

  const { data, isLoading, isValidating, error, mutate } = useSWR(url, fetcher, swrOptions);

  return useMemo(
    () => ({
      rounds: data?.rounds ?? [],
      departments: data?.departments ?? [],
      cabinets: data?.cabinets ?? [],
      categories: data?.categories ?? [],
      truncated: !!data?.truncated,
      roundsLoading: isLoading,
      roundsValidating: isValidating,
      roundsError: error,
      refreshRounds: mutate,
    }),
    [data, error, isLoading, isValidating, mutate]
  );
}

export function useGetAuditRoundItems(hospitalId, roundId) {
  const url =
    hospitalId && roundId
      ? [endpoints.wardOutstanding.auditRoundItems(roundId), { params: { hospitalId } }]
      : null;
  const { data, isLoading, error } = useSWR(url, fetcher, swrOptions);
  return useMemo(
    () => ({ items: data?.items ?? [], itemsLoading: isLoading, itemsError: error }),
    [data, error, isLoading]
  );
}

// ผังประวัติการเติมผ้า (หน้า รับ-ส่งผ้าประจำวอร์ด) — ผ้าที่เติมเข้าตู้รายชิ้นในช่วงวันที่เลือก
export function useGetFillMap(hospitalId, { startDate, endDate }) {
  const url = hospitalId
    ? [endpoints.wardOutstanding.fillMap, { params: { hospitalId, startDate, endDate } }]
    : null;

  const { data, isLoading, isValidating, error, mutate } = useSWR(url, fetcher, swrOptions);

  return useMemo(
    () => ({
      generatedAt: data?.generatedAt,
      departments: data?.departments ?? [],
      cabinets: data?.cabinets ?? [],
      categories: data?.categories ?? [],
      items: data?.items ?? [],
      truncated: !!data?.truncated,
      fillLoading: isLoading,
      fillValidating: isValidating,
      fillError: error,
      refreshFill: mutate,
    }),
    [data, error, isLoading, isValidating, mutate]
  );
}

// ----------------------------------------------------------------------

// Par เปลี่ยน (กล่องจำนวนผ้าที่ต้องมี / ยืนยันผ้าเพิ่มพิเศษ / อัปโหลดไฟล์ / ย้อนเวอร์ชัน) -> ล้าง cache ของหน้าที่ใช้ Par
// ให้เปิดมาเห็นค่าใหม่ทันที (หน้าที่เปิดค้างอยู่ฟัง socket "par:updated" อีกทาง)
const PAR_DEPENDENT_URLS = [
  endpoints.wardOutstanding.get,
  endpoints.restockCartPlan.get,
  endpoints.parVersions.current,
  endpoints.parVersions.root,
];

export function invalidateParDependents() {
  // ไม่ส่ง data = แค่สั่งดึงใหม่ (คงข้อมูลเดิมไว้ระหว่างโหลด ไม่กระพริบ)
  return globalMutate((key) => Array.isArray(key) && PAR_DEPENDENT_URLS.includes(key[0]));
}
