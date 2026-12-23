import useSWR from 'swr';
import { useMemo } from 'react';

import axios, { fetcher, endpoints } from 'src/utils/axios';

// ----------------------------------------------------------------------
// "รับผ้ารีเฟอร์" — ผ้าที่หลุดไปโรงพยาบาลอื่นแล้วได้คืน (ดู server referReceive.controller.js)

const swrOptions = {
  revalidateOnMount: true,
  revalidateIfStale: false,
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
};

// ใช้กับ useEpcLookup(epcs, hospitalId, fetchReferItems) — ต้องเป็นฟังก์ชันระดับ module (อ้างอิงคงที่)
// คืน { [epc]: item } — item มี แผนก/ตู้สุดท้ายก่อนสแกน + สถานะ + สแกนล่าสุด
export async function fetchReferItems(codes, hospitalId) {
  const { data } = await axios.post(
    endpoints.referReceive.lookup,
    { epcCodes: codes },
    { params: { hospitalId } }
  );
  const byEpc = {};
  (data?.items || []).forEach((item) => {
    byEpc[item.epcCode] = item;
  });
  return byEpc;
}

export async function createReferBatch(hospitalId, payload) {
  const { data } = await axios.post(endpoints.referReceive.root, payload, { params: { hospitalId } });
  return data;
}

export async function fetchReferBatch(hospitalId, id) {
  const { data } = await axios.get(endpoints.referReceive.details(id), { params: { hospitalId } });
  return data;
}

export function useGetReferSources(hospitalId) {
  const url = hospitalId ? [endpoints.referReceive.sources, { params: { hospitalId } }] : null;
  const { data, mutate } = useSWR(url, fetcher, swrOptions);
  return useMemo(
    () => ({
      referFromOptions: data?.referFrom ?? [],
      reasonOptions: data?.reasons ?? [],
      refreshSources: mutate,
    }),
    [data, mutate]
  );
}

export function useGetReferBatches(hospitalId, { startDate, endDate, search }) {
  const url = hospitalId
    ? [endpoints.referReceive.root, { params: { hospitalId, startDate, endDate, search: search || undefined } }]
    : null;
  const { data, isLoading, isValidating, error, mutate } = useSWR(url, fetcher, {
    ...swrOptions,
    keepPreviousData: true,
  });
  return useMemo(
    () => ({
      batches: data?.batches ?? [],
      batchesLoading: isLoading,
      batchesValidating: isValidating,
      batchesError: error,
      refreshBatches: mutate,
    }),
    [data, error, isLoading, isValidating, mutate]
  );
}

export function useGetReferBatch(hospitalId, id) {
  const url = hospitalId && id ? [endpoints.referReceive.details(id), { params: { hospitalId } }] : null;
  const { data, isLoading, error } = useSWR(url, fetcher, swrOptions);
  return useMemo(
    () => ({ batch: data?.batch ?? null, items: data?.items ?? [], batchLoading: isLoading, batchError: error }),
    [data, error, isLoading]
  );
}
