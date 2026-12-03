import useSWR from 'swr';
import { useMemo } from 'react';

import { fetcher, endpoints } from 'src/utils/axios';

// ----------------------------------------------------------------------

const swrOptions = {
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
