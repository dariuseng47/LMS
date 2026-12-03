import { Router } from 'express';

import { authenticate, requirePermission } from '../middleware/authenticate.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { getWardOutstanding } from '../controllers/wardOutstanding.controller.js';
import { getWardOutstandingSchema } from '../schemas/wardOutstanding.schema.js';

const router = Router();

router.use(authenticate);

// หน้า "สรุปจำนวนผ้าจ่ายใช้งาน" — ผ้าที่ยังค้างอยู่ในตู้ + แผนก
router.get(
  '/',
  requirePermission('web.operations.ward_outstanding.view'),
  validateRequest(getWardOutstandingSchema),
  getWardOutstanding
);

export default router;
