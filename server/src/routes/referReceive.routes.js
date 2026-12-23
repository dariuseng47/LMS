import { Router } from 'express';

import { authenticate, requireAnyPermission } from '../middleware/authenticate.js';
import { validateRequest } from '../middleware/validateRequest.js';
import * as controller from '../controllers/referReceive.controller.js';
import {
  referLookupSchema,
  createReferSchema,
  listReferSchema,
  referDetailSchema,
  referSourcesSchema,
} from '../schemas/referReceive.schema.js';

// "รับผ้ารีเฟอร์" — ใช้ร่วมกันทั้งเว็บและ handheld (สิทธิ์ช่องทางใดช่องทางหนึ่งก็พอ)
const VIEW = ['web.operations.refer_receive.view', 'handheld.refer_receive.view'];
const EDIT = ['web.operations.refer_receive.edit', 'handheld.refer_receive.edit'];

const router = Router();

router.use(authenticate);

router.post('/lookup', requireAnyPermission(...VIEW), validateRequest(referLookupSchema), controller.lookupRefer);
router.get('/sources', requireAnyPermission(...VIEW), validateRequest(referSourcesSchema), controller.listReferSources);
router.get('/', requireAnyPermission(...VIEW), validateRequest(listReferSchema), controller.listReferBatches);
router.get('/:id', requireAnyPermission(...VIEW), validateRequest(referDetailSchema), controller.getReferBatch);
router.post('/', requireAnyPermission(...EDIT), validateRequest(createReferSchema), controller.createReferBatch);

export default router;
