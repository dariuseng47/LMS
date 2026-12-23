import { z } from 'zod';

const hospitalQuery = z.object({
  hospitalId: z.coerce.number().int().positive().optional(),
});

export const parCurrentSchema = z.object({ query: hospitalQuery });

export const listParVersionsSchema = z.object({ query: hospitalQuery });

export const parVersionParamsSchema = z.object({
  params: z.object({ id: z.coerce.number().int().positive() }),
  query: hospitalQuery,
});

export const uploadParVersionSchema = z.object({
  body: z.object({
    rows: z
      .array(
        z.object({
          rowNo: z.coerce.number().int().positive().optional(),
          cabinetId: z.coerce.number().int().positive(),
          fabricCategoryId: z.coerce.number().int().positive(),
          parLevelQty: z.coerce.number().int().min(0).max(100000),
        })
      )
      .min(1, 'ไม่มีแถวที่กรอก Par ใหม่')
      .max(20000),
    fileName: z.string().max(255).optional().nullable(),
    note: z.string().max(500).optional().nullable(),
    dryRun: z.boolean().default(true),
  }),
  query: hospitalQuery,
});

export const rollbackParVersionSchema = z.object({
  params: z.object({ id: z.coerce.number().int().positive() }),
  body: z.object({
    note: z.string().max(500).optional().nullable(),
    dryRun: z.boolean().default(true),
  }),
  query: hospitalQuery,
});
