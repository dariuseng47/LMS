import { Router } from 'express';

import { authenticate, requirePermission } from '../middleware/authenticate.js';
import { validateRequest } from '../middleware/validateRequest.js';
import * as controller from '../controllers/parVersions.controller.js';
import {
  parCurrentSchema,
  listParVersionsSchema,
  parVersionParamsSchema,
  uploadParVersionSchema,
  rollbackParVersionSchema,
} from '../schemas/parVersions.schema.js';

// อัปเดต Par (maximum) ด้วยไฟล์ Excel + ย้อนเวอร์ชัน — เมนูโครงสร้างโรงพยาบาล
const router = Router();

router.use(authenticate);

router.get('/current', requirePermission('web.organization.view'), validateRequest(parCurrentSchema), controller.getCurrentPar);
router.get('/', requirePermission('web.organization.view'), validateRequest(listParVersionsSchema), controller.listParVersions);
router.get('/:id', requirePermission('web.organization.view'), validateRequest(parVersionParamsSchema), controller.getParVersion);
router.post(
  '/upload',
  requirePermission('web.organization.edit'),
  validateRequest(uploadParVersionSchema),
  controller.uploadParVersion
);
router.post(
  '/:id/rollback',
  requirePermission('web.organization.edit'),
  validateRequest(rollbackParVersionSchema),
  controller.rollbackParVersion
);

export default router;
