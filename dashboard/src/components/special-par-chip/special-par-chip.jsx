import Tooltip from '@mui/material/Tooltip';

import { fDateTime } from 'src/utils/format-time';

import { Label } from 'src/components/label';
import { Iconify } from 'src/components/iconify';

// ----------------------------------------------------------------------

// ป้าย "เพิ่มพิเศษ" — Par ของ (ตู้ x ประเภทผ้า) นี้ระบบตั้งให้อัตโนมัติตอนเติมผ้าประเภทที่ตู้ไม่ได้ตั้งไว้
// (แผนกขอผ้ามาใช้เป็นครั้งคราว) ยังรอแอดมินยืนยัน — ดู server/src/utils/specialPar.js
// ใช้สีเดียวกันทุกหน้า (secondary) ให้จำได้ว่าเป็นกรณีพิเศษ
export const SPECIAL_PAR_TOOLTIP =
  'ตู้นี้ไม่ได้ตั้งจำนวนผ้าประเภทนี้ไว้ — ระบบตั้งจำนวนที่ต้องมี (Par) ให้อัตโนมัติตามจำนวนที่เติมครั้งแรก ' +
  'รอแอดมินยืนยัน / แก้จำนวนในกล่อง "จำนวนผ้าที่ต้องมี" (ระหว่างนี้ไม่แจ้งเตือน Par ต่ำ)';

export function SpecialParChip({ addedAt, addedBy, addedQty, label = 'เพิ่มพิเศษ', sx }) {
  const details = [
    addedQty != null ? `เติมครั้งแรก ${addedQty} ชิ้น` : null,
    addedBy ? `โดย ${addedBy}` : null,
    addedAt ? fDateTime(addedAt) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Tooltip title={details ? `${SPECIAL_PAR_TOOLTIP} (${details})` : SPECIAL_PAR_TOOLTIP} arrow>
      <Label
        color="secondary"
        variant="soft"
        startIcon={<Iconify icon="solar:star-shine-bold-duotone" />}
        sx={{ flexShrink: 0, cursor: 'help', ...sx }}
      >
        {label}
      </Label>
    </Tooltip>
  );
}
