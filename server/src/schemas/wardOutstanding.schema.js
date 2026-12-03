import { z } from 'zod';

export const getWardOutstandingSchema = z.object({
  query: z.object({
    hospitalId: z.coerce.number().int().positive().optional(),
  }),
});
