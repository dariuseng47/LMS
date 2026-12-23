import { z } from 'zod';

const hospitalQuery = z.object({
  hospitalId: z.coerce.number().int().positive().optional(),
});

export const referLookupSchema = z.object({
  body: z.object({
    epcCodes: z.array(z.string().min(1).max(64)).min(1).max(1000),
  }),
  query: hospitalQuery,
});

export const createReferSchema = z.object({
  body: z.object({
    epcCodes: z.array(z.string().min(1).max(64)).min(1).max(5000),
    referFrom: z.string().trim().min(1, 'กรุณากรอกว่ารับคืนมาจากที่ไหน').max(255),
    reason: z.string().trim().min(1, 'กรุณาระบุสาเหตุ').max(255),
    note: z.string().max(1000).optional().nullable(),
    source: z.enum(['WEB', 'HANDHELD']).default('WEB'),
    deviceId: z.coerce.number().int().positive().optional().nullable(),
  }),
  query: hospitalQuery,
});

export const listReferSchema = z.object({
  query: hospitalQuery.extend({
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    search: z.string().max(100).optional(),
  }),
});

export const referDetailSchema = z.object({
  params: z.object({ id: z.coerce.number().int().positive() }),
  query: hospitalQuery,
});

export const referSourcesSchema = z.object({
  query: hospitalQuery,
});
