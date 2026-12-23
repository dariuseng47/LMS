import { Router } from 'express';

import { authenticate, requirePermission, requireAnyPermission } from '../middleware/authenticate.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  getWardOutstanding,
  getWardOutstandingItems,
  getAuditRounds,
  getAuditRoundItems,
  getFillMap,
} from '../controllers/wardOutstanding.controller.js';
import {
  getWardOutstandingSchema,
  getWardOutstandingItemsSchema,
  getAuditRoundsSchema,
  getAuditRoundItemsSchema,
  getFillMapSchema,
} from '../schemas/wardOutstanding.schema.js';

const router = Router();

router.use(authenticate);

// หน้า "สรุปจำนวนผ้าจ่ายใช้งาน" — ผ้าที่ยังค้างอยู่ในตู้ + แผนก
router.get(
  '/',
  requirePermission('web.operations.ward_outstanding.view'),
  validateRequest(getWardOutstandingSchema),
  getWardOutstanding
);

// เจาะดูผ้ารายชิ้น (แท็ก) ของตู้ / แผนก / ทั้งโรงพยาบาล
router.get(
  '/items',
  requirePermission('web.operations.ward_outstanding.view'),
  validateRequest(getWardOutstandingItemsSchema),
  getWardOutstandingItems
);

// แท็บ "ประวัติการสแกนก่อนเติมผ้า"
router.get(
  '/audit-rounds',
  requireAnyPermission('web.operations.ward_outstanding.view', 'web.operations.ward.view'),
  validateRequest(getAuditRoundsSchema),
  getAuditRounds
);
router.get(
  '/audit-rounds/:id/items',
  requireAnyPermission('web.operations.ward_outstanding.view', 'web.operations.ward.view'),
  validateRequest(getAuditRoundItemsSchema),
  getAuditRoundItems
);

// ผังประวัติการเติมผ้า (หน้า รับ-ส่งผ้าประจำวอร์ด › ประวัติการจ่ายผ้า)
router.get(
  '/fill-map',
  requireAnyPermission(
    'web.operations.ward.view',
    'web.operations.restock_report.view',
    'web.operations.ward_outstanding.view'
  ),
  validateRequest(getFillMapSchema),
  getFillMap
);

export default router;
