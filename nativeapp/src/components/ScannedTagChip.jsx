import { MaterialCommunityIcons } from '@expo/vector-icons';
import { memo, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { loadFabricInfo, peekFreshFabricInfo } from '../api/fabricInfoBatch';
import { alpha, brand, sage } from '../theme/colors';
import { radius } from '../theme/theme';
import { type } from '../theme/typography';

function shortEpc(epc) {
  return epc.length > 6 ? epc.slice(-6) : epc;
}

// สถานะที่จ่ายผ้าออกไม่ได้จริง (server ปฏิเสธ 400 INVALID_STATE ดู scans.controller.js#wardIssue) —
// เจอสถานะพวกนี้ตอนสแกนถือว่า "ข้ามขั้นตอน" เตือนสีแดงไว้ก่อนกดยืนยัน กันสแกนไปแล้วเจอ error ทีหลัง
const STEP_SKIPPED_STATUSES = new Set(['HOLD', 'DECOMMISSIONED', 'PENDING_DECOMMISSION']);

// แสดง EPC แค่ 6 ตัวท้ายทันทีที่สแกนติด (เร็ว ไม่ต้องรอ query) ส่วนชนิดผ้า+สถานะ lazy-load ตามมาทีหลัง
// ผ่าน loadFabricInfo ซึ่งรวมทุกแท็กบนจอเป็น request เดียว (เดิม GET /fabric-items/:epc ทีละแท็ก — สแกน
// กองใหญ่ทีเดียวยิงเป็นร้อย request ต่อคิวกันจนจอค้าง ดู api/fabricInfoBatch.js) — โชว์สีปกติไปก่อน
// แล้วค่อยสลับเป็นแดงทีหลังถ้าข้ามขั้นตอนจริง
//
// memo: รายการยาว ๆ แท็กใหม่เข้ามาแล้วไม่ต้องวาดป้ายเดิมซ้ำทุกใบ (ผู้เรียกควรส่ง onRemove ตัวเดิมด้วย useCallback)
// แท็กที่เพิ่งผ่านตัวกรองมีข้อมูลอยู่แล้ว — ขึ้นชื่อประเภทตั้งแต่วาดครั้งแรก ไม่ต้องหมุนรอก่อน
export const ScannedTagChip = memo(function ScannedTagChip({ epc, onRemove }) {
  // { item } = ได้ผลแล้ว (item null = ไม่พบในระบบ/ถามไม่สำเร็จ → "?") | null = กำลังโหลด
  const [result, setResult] = useState(() => {
    const item = peekFreshFabricInfo(epc);
    return item ? { epc, item } : null;
  });
  const current = result?.epc === epc ? result : null;
  const resolved = current !== null;

  useEffect(() => {
    if (resolved) return undefined;
    let cancelled = false;
    loadFabricInfo(epc)
      .catch(() => null)
      .then((item) => {
        if (!cancelled) setResult({ epc, item: item ?? null });
      });
    return () => {
      cancelled = true;
    };
  }, [epc, resolved]);

  const loading = !resolved;
  const failed = resolved && !current.item;
  const categoryName = current?.item?.categoryName ?? null;
  const status = current?.item?.status ?? null;
  const isStepSkipped = !loading && !failed && STEP_SKIPPED_STATUSES.has(status);

  return (
    <View style={[styles.chip, isStepSkipped && styles.chipSkipped]}>
      <Text style={[type.caption, styles.label, isStepSkipped && styles.labelSkipped]}>
        {shortEpc(epc)}
        {loading ? '' : `-${failed ? '?' : categoryName || '?'}`}
      </Text>
      {loading ? <ActivityIndicator size="small" color={sage.text} /> : null}
      {onRemove ? (
        <Pressable onPress={() => onRemove(epc)} hitSlop={6}>
          <MaterialCommunityIcons
            name="close"
            size={14}
            color={isStepSkipped ? brand.error.dark : sage.text}
          />
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: alpha(brand.primary.main, 0.12),
  },
  chipSkipped: {
    backgroundColor: alpha(brand.error.main, 0.14),
  },
  label: {
    color: sage.text,
  },
  labelSkipped: {
    color: brand.error.dark,
  },
});
