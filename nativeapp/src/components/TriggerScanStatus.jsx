import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { brand, sage } from '../theme/colors';
import { radius } from '../theme/theme';
import { type } from '../theme/typography';
import { StatusChip } from './StatusChip';

const RFID_STATUS_LABEL = {
  connecting: 'กำลังเชื่อมต่อเครื่องอ่าน...',
  connected: 'เครื่องอ่านพร้อมใช้งาน',
  error: 'เชื่อมต่อเครื่องอ่านไม่สำเร็จ',
};

// ตรวจแท็กนานเกินนี้ = เน็ตสะดุด — บอกผู้ใช้ว่ารอมากี่วิแล้ว ไม่ให้ดูเหมือนแอปค้าง
const SLOW_VERIFY_SEC = 4;

function useElapsedSec(active) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const startedAt = Date.now();
    const timer = setInterval(() => setSec(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => {
      clearInterval(timer);
      setSec(0);
    };
  }, [active]);
  return sec;
}

// แถบสถานะเครื่องอ่าน + ตัวบอกว่า "กำลังกดปุ่มสแกน" ใช้ร่วมกับ useTriggerScan ทุกหน้าให้เหมือนกัน
export function TriggerScanStatus({
  status,
  errorMessage,
  triggerActive,
  busy = false,
  busyLabel = 'กำลังทำรายการ...',
  idleLabel = 'เหนี่ยวปุ่มไกที่ตัวเครื่องเพื่อสแกน',
  activeLabel = 'กำลังกดปุ่มสแกน...',
  verifying = false, // useTriggerScan กำลังตรวจกับ server ว่าแท็กลงทะเบียนแล้วหรือยัง
  verifyError = '',
}) {
  const verifySec = useElapsedSec(verifying);
  let label = idleLabel;
  if (busy) label = busyLabel;
  else if (triggerActive) label = activeLabel;
  else if (verifying && verifySec >= SLOW_VERIFY_SEC) label = `เน็ตช้า กำลังตรวจสอบแท็ก... (${verifySec} วิ)`;
  else if (verifying) label = 'กำลังตรวจสอบแท็กกับระบบ...';

  return (
    <>
      <StatusChip
        label={
          status === 'error'
            ? errorMessage || RFID_STATUS_LABEL.error
            : RFID_STATUS_LABEL[status] || RFID_STATUS_LABEL.connecting
        }
        color={status === 'connected' ? 'success' : status === 'error' ? 'error' : 'info'}
      />

      {status === 'connected' ? (
        <View style={[styles.row, triggerActive && styles.rowActive]}>
          {triggerActive || busy || verifying ? (
            <ActivityIndicator size="small" color={brand.primary.dark} />
          ) : (
            <MaterialCommunityIcons name="gesture-tap-button" size={22} color={brand.grey[500]} />
          )}
          <Text style={[type.body2, styles.text, triggerActive && styles.textActive]}>
            {label}
          </Text>
        </View>
      ) : null}

      {status === 'connected' && verifyError ? (
        <Text style={[type.body2, styles.error]}>
          {verifying
            ? 'เน็ตมีปัญหา กำลังลองใหม่ให้เอง — แท็กที่สแกนไว้ไม่หาย ไม่ต้องสแกนซ้ำ'
            : `ตรวจสอบแท็กกับระบบไม่สำเร็จ (${verifyError}) — เหนี่ยวไกสแกนใหม่อีกครั้ง`}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: brand.grey[200],
    backgroundColor: brand.grey[100],
  },
  rowActive: {
    borderColor: brand.primary.main,
    backgroundColor: sage.tint,
  },
  text: {
    flex: 1,
    color: brand.grey[600],
  },
  error: {
    color: brand.error.dark,
  },
  textActive: {
    color: sage.text,
    fontWeight: '700',
  },
});
