import { z } from 'zod';

// เพิ่มเข้ามาเพื่อรองรับ nativeapp/ (มือถือ operator) — ดู docs/api-spec.md
// weight-gate/bundle-check (device token, ดู middleware/authenticateDevice.js) อยู่ท้ายไฟล์นี้

export const wardIssueSchema = z.object({
  body: z.object({
    epcCode: z.string().min(1).max(64),
    cabinetId: z.coerce.number().int().positive(),
    // ไม่บังคับ — ใส่มาก็ต่อเมื่อสแกนต่อจากขั้นตรวจนับตู้ผ้า (cabinet-audit) เพื่อผูกเข้า "รอบ" เดียวกัน
    // ให้หน้าประวัติการจ่ายผ้าสรุปได้ว่ารอบนี้จ่ายอะไรไปบ้าง
    roundId: z.coerce.number().int().positive().optional(),
  }),
});

export const wardReceiveSchema = z.object({
  body: z.object({
    epcCode: z.string().min(1).max(64),
  }),
});

// "สแกนรับ-ส่งผ้า" บนเว็บ — สแกนผ้าทั้งชุดผ่านเครื่องอ่าน RFID แล้วยืนยันทีเดียว (ดู wardScan.controller.js)
export const wardIssueBatchSchema = z.object({
  body: z.object({
    cabinetId: z.coerce.number().int().positive(),
    epcCodes: z.array(z.string().min(1).max(64)).min(1).max(500),
  }),
});

// แอป handheld ยืนยันจ่ายผ้าทั้งกอง — ผูกรอบตรวจนับตู้เสมอ (ดู wardScan.controller.js#wardIssueRoundBatch)
export const wardIssueRoundBatchSchema = z.object({
  body: z.object({
    cabinetId: z.coerce.number().int().positive(),
    roundId: z.coerce.number().int().positive(),
    epcCodes: z.array(z.string().min(1).max(64)).min(1).max(500),
  }),
});

// hospitalId ต้องอยู่ใน schema — ดูคอมเมนต์ listWardIssueRoundsSchema
export const wardReceiveBatchSchema = z.object({
  query: z.object({
    hospitalId: z.coerce.number().int().positive().optional(),
  }),
  body: z.object({
    epcCodes: z.array(z.string().min(1).max(64)).min(1).max(500),
  }),
});

export const cabinetAuditSchema = z.object({
  body: z.object({
    cabinetId: z.coerce.number().int().positive(),
    // อนุญาต [] ได้ — เคส "เติมผ้าครั้งแรก" ตู้เปล่าไม่มีผ้าเดิมคงเหลือให้สแกน ถือเป็นการตรวจนับที่ผลลัพธ์
    // คือ "ไม่เจอผ้าเลย" (reconciliation จะโชว์ขาดเต็ม par level) แล้วปลดล็อกขั้นจ่ายผ้าเข้าตู้ต่อได้
    epcCodes: z.array(z.string().min(1).max(64)).max(500),
  }),
});

// hospitalId ต้องอยู่ใน schema ด้วย — validateRequest แทนที่ req.query ด้วยผลของ zod ซึ่งตัดคีย์ที่ไม่รู้จัก
// ทิ้ง ถ้าไม่ระบุไว้ ?hospitalId= จะหายไปก่อนถึง resolveTenantId -> superadmin โดน 400 ทุกครั้ง
export const listWardIssueRoundsSchema = z.object({
  query: z.object({
    hospitalId: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
  }),
});

export const washReceiveBatchSchema = z.object({
  body: z.object({
    epcCodes: z.array(z.string().min(1).max(64)).min(1).max(500),
    weightKg: z.coerce.number().nonnegative(),
  }),
});

// "เปลี่ยนสถานะผ้า" — สถานะในกลุ่ม flow ปกติ + REWASH (ส่งซักใหม่) ไม่รวม HOLD/แทงชำรุดที่มี flow
// อนุมัติแยก สแกนเป็นชุด confirm=false = ดูผลตรวจสอบก่อน, confirm=true = เปลี่ยนจริง
// ระบุสถานะต้นทางได้ 2 แบบ (ต้องมีอย่างใดอย่างหนึ่ง):
//   fromStatuses — แอปเวอร์ชันใหม่ "สแกนก่อน จัดกลุ่มตามสถานะที่เจอ แล้วเลือกกลุ่ม": เปลี่ยนเฉพาะชิ้นที่
//                  สถานะตอนนี้ยังอยู่ในกลุ่มที่เลือก (กันผ้าที่ถูกสแกนผ่านจุดอื่นไประหว่างนั้น)
//   fromStatus   — แบบเดิม (แอปเวอร์ชันเก่า / popup หน้าคลังผ้า): สถานะไม่ตรงก็เตือนแล้วเปลี่ยนให้ด้วย
export const STATUS_CHANGE_STATUSES = [
  'WASH',
  'CENTRAL_STOCK',
  'CENTRAL_SUPPLY',
  'WARD_CABINET',
  'IN_USE_WARD',
  'REWASH',
];

export const statusChangeSchema = z.object({
  body: z
    .object({
      epcCodes: z.array(z.string().min(1).max(64)).min(1).max(500),
      fromStatus: z.enum(STATUS_CHANGE_STATUSES).optional(),
      fromStatuses: z.array(z.enum(STATUS_CHANGE_STATUSES)).min(1).max(10).optional(),
      toStatus: z.enum(STATUS_CHANGE_STATUSES),
      // เหตุผลส่งซักใหม่ (เฉพาะ toStatus = REWASH, ไม่บังคับ) — รหัสจาก REWASH_REASON_OPTIONS หรือ OTHER:<ข้อความ>
      reasonCode: z.string().trim().min(1).max(100).optional(),
      confirm: z.boolean().optional().default(false),
    })
    .refine((data) => data.fromStatus || data.fromStatuses, {
      message: 'ต้องระบุสถานะต้นทาง',
      path: ['fromStatuses'],
    })
    .refine((data) => data.fromStatus !== data.toStatus, {
      message: 'สถานะก่อนและหลังต้องไม่เหมือนกัน',
      path: ['toStatus'],
    }),
});

// สต๊อคปลายทางที่เลือกได้ตอน "สแกนเข้าสต๊อค" (= สถานะผ้าหลังยืนยัน) — ไม่ส่งมา = สต๊อกกลาง (เว็บเวอร์ชันเก่า)
export const STOCK_TYPES = ['CENTRAL_STOCK', 'CENTRAL_SUPPLY'];

export const stockScanSchema = z.object({
  body: z.object({
    stockType: z.enum(STOCK_TYPES).optional().default('CENTRAL_STOCK'),
    epcCodes: z.array(z.string().min(1).max(64)).min(1).max(500),
    deviceId: z.coerce.number().int().positive().optional(),
  }),
});

export const listStockScanRoundsSchema = z.object({
  query: z.object({
    hospitalId: z.coerce.number().int().positive().optional(), // ดูคอมเมนต์ listWardIssueRoundsSchema
    limit: z.coerce.number().int().positive().max(100).optional(),
  }),
});

export const weightGateSchema = z.object({
  body: z
    .object({
      epcCodes: z.array(z.string().min(1).max(64)).min(1).max(200),
      weightKg: z.coerce.number().nonnegative().optional(),
      sensorError: z.boolean().optional().default(false),
    })
    .refine((data) => data.sensorError || data.weightKg !== undefined, {
      message: 'ต้องระบุ weightKg เว้นแต่ sensorError = true',
      path: ['weightKg'],
    }),
});

export const bundleCheckSchema = z.object({
  body: z.object({
    epcCodes: z.array(z.string().min(1).max(64)).min(1).max(200),
    rssiDbm: z.coerce.number().optional(),
  }),
});
