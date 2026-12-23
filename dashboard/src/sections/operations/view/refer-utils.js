import { fDateTime } from 'src/utils/format-time';
import { sanitizeFileName, exportSheetsToExcel } from 'src/utils/export-excel';

import { STATUS_LABEL, scanEventMeta } from 'src/sections/fabric/fabric-constants';

// ----------------------------------------------------------------------
// "รับผ้ารีเฟอร์" — ค่าคงที่ + export รายงานชุดที่สแกนได้ (ใช้ทั้งหน้าสแกน และประวัติ)

// สาเหตุที่ใช้บ่อย (เลือกได้ หรือพิมพ์เอง) — ชุดเดียวกับแอป handheld (nativeapp/app/(app)/refer-receive.jsx)
export const REFER_REASON_PRESETS = [
  'ติดไปกับผู้ป่วยที่ส่งต่อ (Refer)',
  'ติดไปกับรถรับ-ส่งผ้า / โรงซักภายนอก',
  'ปะปนกับผ้าของโรงพยาบาลอื่น',
  'ยืมใช้ระหว่างโรงพยาบาล',
  'ไม่ทราบสาเหตุ',
];

// ตำแหน่งสุดท้ายก่อนสแกน "ตึก › ชั้น › แผนก"
export function lastPlaceOf(item) {
  return [item.lastBuildingName, item.lastFloorName, item.lastWardName].filter(Boolean).join(' › ');
}

const groupCount = (items, keyOf) => {
  const map = new Map();
  items.forEach((it) => {
    const k = keyOf(it);
    map.set(k, (map.get(k) ?? 0) + 1);
  });
  return [...map.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
};

export function summarizeReferItems(items) {
  return {
    byWard: groupCount(items, (it) => lastPlaceOf(it) || 'ไม่ทราบแผนก'),
    byCategory: groupCount(items, (it) => it.categoryName || 'ไม่ระบุประเภท'),
    byStatus: groupCount(items, (it) => STATUS_LABEL[it.status ?? it.prevStatus] ?? it.status ?? it.prevStatus ?? '-'),
  };
}

/**
 * items = ผลจาก lookup (หน้าสแกน) หรือ fabric_refer_items (ประวัติ) — รองรับทั้ง 2 รูปแบบ
 * meta = { referFrom, reason, note, at, userName, batchId }
 */
export function exportReferReport({ items, meta = {} }) {
  const summary = summarizeReferItems(items);
  const subtitleParts = [
    meta.referFrom ? `รับคืนจาก: ${meta.referFrom}` : null,
    meta.reason ? `สาเหตุ: ${meta.reason}` : null,
    meta.at ? `เมื่อ ${fDateTime(meta.at)}` : `สแกนเมื่อ ${fDateTime(new Date())}`,
    meta.userName ? `โดย ${meta.userName}` : null,
    `${items.length.toLocaleString('th-TH')} ชิ้น`,
  ].filter(Boolean);

  const rows = items.map((it, i) => {
    const status = it.status ?? it.prevStatus;
    const lastScanAt = it.lastScannedAt ?? it.lastScanAt;
    return {
      no: i + 1,
      epcCode: it.epcCode,
      categoryName: it.categoryName ?? '',
      status: STATUS_LABEL[status] ?? status ?? '',
      building: it.lastBuildingName ?? '',
      floor: it.lastFloorName ?? '',
      ward: it.lastWardName ?? '',
      cabinet: it.lastCabinetName ?? '',
      wardAt: it.lastWardAt ? fDateTime(it.lastWardAt) : '',
      lastScan: lastScanAt ? `${scanEventMeta(it.lastEventType).label} ${fDateTime(lastScanAt)}` : '',
    };
  });

  exportSheetsToExcel({
    fileName: sanitizeFileName(
      `รับผ้ารีเฟอร์-${meta.referFrom || 'ชุดที่สแกน'}-${(meta.at ? new Date(String(meta.at).replace(' ', 'T')) : new Date())
        .toISOString()
        .slice(0, 10)}`
    ),
    sheets: [
      {
        sheetName: 'รายการผ้า',
        title: `รายงานรับผ้ารีเฟอร์${meta.batchId ? ` #${meta.batchId}` : ''}`,
        subtitle: subtitleParts.join(' · ') + (meta.note ? ` · หมายเหตุ: ${meta.note}` : ''),
        columns: [
          { key: 'no', label: 'ลำดับ', width: 50 },
          { key: 'epcCode', label: 'รหัส EPC', width: 200 },
          { key: 'categoryName', label: 'ประเภทผ้า', width: 170 },
          { key: 'status', label: 'สถานะตอนสแกน', width: 150 },
          { key: 'building', label: 'ตึก (สุดท้าย)', width: 130 },
          { key: 'floor', label: 'ชั้น', width: 90 },
          { key: 'ward', label: 'แผนกสุดท้ายก่อนสแกน', width: 170 },
          { key: 'cabinet', label: 'ตู้', width: 110 },
          { key: 'wardAt', label: 'เข้าแผนกล่าสุด', width: 140 },
          { key: 'lastScan', label: 'สแกนล่าสุดก่อนหลุด', width: 230 },
        ],
        rows,
      },
      {
        sheetName: 'สรุป',
        title: 'สรุปผ้ารีเฟอร์',
        subtitle: subtitleParts.join(' · '),
        columns: [
          { key: 'label', label: 'รายการ', width: 260 },
          { key: 'count', label: 'จำนวน (ชิ้น)', width: 100 },
        ],
        rows: [
          { sectionLabel: 'แยกตามแผนกสุดท้ายก่อนหลุดไป' },
          ...summary.byWard,
          { sectionLabel: 'แยกตามประเภทผ้า' },
          ...summary.byCategory,
          { sectionLabel: 'แยกตามสถานะตอนสแกน' },
          ...summary.byStatus,
        ],
        sectionRowIndexes: [
          0,
          summary.byWard.length + 1,
          summary.byWard.length + summary.byCategory.length + 2,
        ],
      },
    ],
  });
}
