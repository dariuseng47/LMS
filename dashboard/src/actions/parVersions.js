import useSWR from 'swr';
import { useMemo } from 'react';

import axios, { fetcher, endpoints } from 'src/utils/axios';

import { invalidateParDependents } from './wardOutstanding';

// ----------------------------------------------------------------------
// อัปเดต Par (maximum) ทั้งโรงพยาบาลด้วยไฟล์ Excel + ย้อนเวอร์ชัน (ดู server parVersions.controller.js)

const swrOptions = {
  revalidateOnMount: true,
  revalidateIfStale: false,
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
};

export function useGetParVersions(hospitalId) {
  const url = hospitalId ? [endpoints.parVersions.root, { params: { hospitalId } }] : null;
  const { data, isLoading, isValidating, error, mutate } = useSWR(url, fetcher, swrOptions);
  return useMemo(
    () => ({
      versions: data?.versions ?? [],
      versionsLoading: isLoading,
      versionsValidating: isValidating,
      versionsError: error,
      refreshVersions: mutate,
    }),
    [data, error, isLoading, isValidating, mutate]
  );
}

export function useGetParVersionDetail(hospitalId, versionId) {
  const url =
    hospitalId && versionId ? [endpoints.parVersions.details(versionId), { params: { hospitalId } }] : null;
  const { data, isLoading, error } = useSWR(url, fetcher, swrOptions);
  return useMemo(
    () => ({ version: data?.version ?? null, versionLoading: isLoading, versionError: error }),
    [data, error, isLoading]
  );
}

// ข้อมูลทำเทมเพลต (ตู้ + ประเภทผ้า + Par ปัจจุบัน) — ดึงสดทุกครั้งที่กดดาวน์โหลด
export async function fetchCurrentPar(hospitalId) {
  const { data } = await axios.get(endpoints.parVersions.current, { params: { hospitalId } });
  return data;
}

// dryRun = true -> ตรวจ + ดูว่าจะเปลี่ยนอะไร (ยังไม่บันทึก)
export async function uploadParVersion(hospitalId, { rows, fileName, note, dryRun }) {
  const { data } = await axios.post(
    endpoints.parVersions.upload,
    { rows, fileName, note, dryRun },
    { params: { hospitalId } }
  );
  if (!dryRun) invalidateParDependents();
  return data;
}

export async function rollbackParVersion(hospitalId, versionId, { note, dryRun }) {
  const { data } = await axios.post(
    endpoints.parVersions.rollback(versionId),
    { note, dryRun },
    { params: { hospitalId } }
  );
  if (!dryRun) invalidateParDependents();
  return data;
}
