import { z } from 'zod';

const hospitalQuery = z.object({
  hospitalId: z.coerce.number().int().positive().optional(),
});
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();

export const getWardOutstandingSchema = z.object({
  query: hospitalQuery,
});

export const getWardOutstandingItemsSchema = z.object({
  query: hospitalQuery.extend({
    cabinetId: z.coerce.number().int().positive().optional(),
    departmentId: z.coerce.number().int().positive().optional(),
  }),
});

export const getAuditRoundsSchema = z.object({
  query: hospitalQuery.extend({
    startDate: date,
    endDate: date,
    cabinetId: z.coerce.number().int().positive().optional(),
  }),
});

export const getAuditRoundItemsSchema = z.object({
  params: z.object({ id: z.coerce.number().int().positive() }),
  query: hospitalQuery,
});

export const getFillMapSchema = z.object({
  query: hospitalQuery.extend({ startDate: date, endDate: date }),
});
