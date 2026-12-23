import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Modal, Portal, TextInput } from 'react-native-paper';

import { createReferBatch, fetchReferBatches, fetchReferSources, lookupReferByEpcs } from '../../src/api/refer.api';
import { useAuth } from '../../src/auth/AuthContext';
import { AppButton } from '../../src/components/AppButton';
import { AppCard } from '../../src/components/AppCard';
import { PermissionGate } from '../../src/components/PermissionGate';
import { ScreenContainer } from '../../src/components/ScreenContainer';
import { StatusChip } from '../../src/components/StatusChip';
import { TriggerScanStatus } from '../../src/components/TriggerScanStatus';
import { STATUS_COLOR, STATUS_LABEL } from '../../src/constants/fabric';
import { useScanReady } from '../../src/context/ScanReadyContext';
import { useTriggerScan } from '../../src/rfid/useTriggerScan';
import { alpha, brand, sage } from '../../src/theme/colors';
import { radius } from '../../src/theme/theme';
import { type } from '../../src/theme/typography';

// เมนู "รับผ้ารีเฟอร์" — ผ้าที่หลุดไปโรงพยาบาลอื่น (นอกการควบคุม) แล้วได้คืนกลับมา
// สแกนเป็นชุด -> ระบบบอกสถานะ + แผนก/ตู้สุดท้ายก่อนหลุดไป -> กรอกว่ารับคืนมาจากไหน + สาเหตุ -> บันทึก
// ประวัติผูกกับผ้ารายชิ้น (ดูได้ที่เว็บ โปรไฟล์ผ้า › ประวัติรีเฟอร์) · export รายงานชุดได้ที่เว็บ › รับผ้ารีเฟอร์ › ประวัติ
// บันทึกอย่างเดียว ไม่เปลี่ยนสถานะผ้า — endpoint เดียวกับเว็บ (server referReceive.controller.js)

const LOOKUP_BATCH = 200;
const FLUSH_DELAY_MS = 250;

// สาเหตุที่ใช้บ่อย — ชุดเดียวกับเว็บ (dashboard/src/sections/operations/view/refer-utils.js)
const REASON_PRESETS = [
  'ติดไปกับผู้ป่วยที่ส่งต่อ (Refer)',
  'ติดไปกับรถรับ-ส่งผ้า / โรงซักภายนอก',
  'ปะปนกับผ้าของโรงพยาบาลอื่น',
  'ยืมใช้ระหว่างโรงพยาบาล',
  'ไม่ทราบสาเหตุ',
];

function parseEpcCodes(raw) {
  return [...new Set(raw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))];
}

const cabinetLabel = (name) => (String(name ?? '').trim().startsWith('ตู้') ? name : `ตู้ ${name}`);
const shortEpc = (epc) => (epc.length > 8 ? epc.slice(-8) : epc);
const placeOf = (item) =>
  [item.lastBuildingName, item.lastFloorName, item.lastWardName].filter(Boolean).join(' › ');

function fDateTime(value) {
  if (!value) return '';
  const d = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

const todayStr = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export default function ReferReceiveScreen() {
  const router = useRouter();
  const isFocused = useIsFocused();
  const { can } = useAuth();
  const { setScanReady } = useScanReady();
  const canEdit = can('handheld.refer_receive.edit');

  const [epcCodes, setEpcCodes] = useState([]); // ล่าสุดอยู่บน
  const [info, setInfo] = useState({}); // epc -> { state: 'loading'|'found'|'notFound'|'error', item? }
  const [manualVisible, setManualVisible] = useState(false);
  const [bulkEpc, setBulkEpc] = useState('');
  const [referFrom, setReferFrom] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [sources, setSources] = useState({ referFrom: [], reasons: [] });
  const [recent, setRecent] = useState([]);

  const seenRef = useRef(new Set());
  const queueRef = useRef([]);
  const flushTimerRef = useRef(null);
  const inFlightRef = useRef(false);
  const generationRef = useRef(0);

  useEffect(() => {
    setScanReady(isFocused);
    return () => setScanReady(false);
  }, [isFocused, setScanReady]);

  useEffect(() => () => clearTimeout(flushTimerRef.current), []);

  const loadSideData = useCallback(async () => {
    try {
      const [src, hist] = await Promise.all([
        fetchReferSources(),
        fetchReferBatches({ startDate: todayStr(), endDate: todayStr() }),
      ]);
      setSources({ referFrom: src?.referFrom ?? [], reasons: src?.reasons ?? [] });
      setRecent((hist?.batches ?? []).slice(0, 5));
    } catch {
      // ข้อมูลช่วยพิมพ์/ประวัติวันนี้โหลดไม่ได้ ไม่กระทบการสแกน
    }
  }, []);

  useEffect(() => {
    if (isFocused) loadSideData();
  }, [isFocused, loadSideData]);

  // ---------- ค้นข้อมูลผ้าเป็นก้อน (สถานะ + แผนกสุดท้าย) ----------
  const flush = async () => {
    flushTimerRef.current = null;
    if (inFlightRef.current || queueRef.current.length === 0) return;
    const generation = generationRef.current;
    const batch = queueRef.current.splice(0, LOOKUP_BATCH);
    inFlightRef.current = true;

    const next = {};
    try {
      const { items = [] } = await lookupReferByEpcs(batch);
      items.forEach((item) => {
        next[item.epcCode] = { state: 'found', item };
      });
      batch.forEach((code) => {
        if (!next[code]) next[code] = { state: 'notFound' };
      });
    } catch (err) {
      batch.forEach((code) => {
        next[code] = { state: 'error', message: err?.message };
      });
    }

    if (generation === generationRef.current) setInfo((prev) => ({ ...prev, ...next }));
    inFlightRef.current = false;
    if (queueRef.current.length > 0) scheduleFlush(0);
  };

  const scheduleFlush = (delay = FLUSH_DELAY_MS) => {
    if (flushTimerRef.current) return;
    flushTimerRef.current = setTimeout(flush, delay);
  };

  const addEpcs = (codes) => {
    const fresh = codes.map((c) => c.trim()).filter((c) => c && !seenRef.current.has(c));
    if (fresh.length === 0) return;
    fresh.forEach((c) => seenRef.current.add(c));
    setError('');
    setEpcCodes((prev) => [...[...fresh].reverse(), ...prev]);
    setInfo((prev) => {
      const next = { ...prev };
      fresh.forEach((c) => {
        next[c] = { state: 'loading' };
      });
      return next;
    });
    queueRef.current.push(...fresh);
    scheduleFlush();
  };

  const removeEpc = (code) => {
    seenRef.current.delete(code);
    queueRef.current = queueRef.current.filter((c) => c !== code);
    setEpcCodes((prev) => prev.filter((c) => c !== code));
  };

  const clearAll = () => {
    generationRef.current += 1;
    clearTimeout(flushTimerRef.current);
    flushTimerRef.current = null;
    queueRef.current = [];
    seenRef.current = new Set();
    setEpcCodes([]);
    setInfo({});
    setError('');
  };

  const retryLookup = () => {
    const failed = epcCodes.filter((c) => info[c]?.state === 'error');
    if (failed.length === 0) return;
    setInfo((prev) => {
      const next = { ...prev };
      failed.forEach((c) => {
        next[c] = { state: 'loading' };
      });
      return next;
    });
    queueRef.current.push(...failed);
    scheduleFlush(0);
  };

  const { hasRfidDevice, rfidStatus, rfidErrorMessage, triggerActive, verifying, verifyError } =
    useTriggerScan({
      enabled: !submitting,
      // ใช้ข้อมูลจาก /refer-receive/lookup เสมอ (ต้องการแผนก/ตู้สุดท้าย) — ไม่ใช้ item ที่ตัวกรองแท็กส่งมา
      onEpc: (code) => addEpcs([code]),
    });

  const summary = useMemo(() => {
    const found = [];
    let notFound = 0;
    let loading = 0;
    let failed = 0;
    const byWard = new Map();
    epcCodes.forEach((code) => {
      const entry = info[code];
      if (!entry || entry.state === 'loading') loading += 1;
      else if (entry.state === 'notFound') notFound += 1;
      else if (entry.state === 'error') failed += 1;
      else {
        found.push(entry.item);
        const ward = entry.item.lastWardName || 'ไม่ทราบแผนก';
        byWard.set(ward, (byWard.get(ward) ?? 0) + 1);
      }
    });
    const wards = [...byWard.entries()].sort((a, b) => b[1] - a[1]);
    return { found, notFound, loading, failed, wards };
  }, [epcCodes, info]);

  const reasonChoices = useMemo(
    () => [...new Set([...REASON_PRESETS, ...sources.reasons])].slice(0, 10),
    [sources.reasons]
  );

  const submit = async () => {
    setSubmitting(true);
    setError('');
    try {
      const result = await createReferBatch({
        epcCodes: summary.found.map((i) => i.epcCode),
        referFrom: referFrom.trim(),
        reason: reason.trim(),
        note: note.trim() || null,
      });
      Alert.alert(
        'บันทึกรับผ้ารีเฟอร์แล้ว',
        `บันทึก ${result.itemCount} ชิ้น (ชุด #${result.batchId}) — รับคืนจาก ${referFrom.trim()}\n\n` +
          'ดูประวัติ / export รายงานชุดนี้ได้ที่เว็บ › ปฏิบัติการ & ติดตามผ้า › รับผ้ารีเฟอร์'
      );
      clearAll();
      setNote('');
      loadSideData();
    } catch (err) {
      setError(err?.message || 'บันทึกไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = () => {
    if (summary.found.length === 0) {
      setError('ยังไม่มีผ้าที่พบในระบบ — สแกนผ้าก่อน');
      return;
    }
    if (summary.loading > 0) {
      setError('รอค้นข้อมูลผ้าให้ครบก่อน');
      return;
    }
    if (!referFrom.trim()) {
      setError('กรุณากรอกว่ารับคืนมาจากโรงพยาบาล/หน่วยงานไหน');
      return;
    }
    if (!reason.trim()) {
      setError('กรุณาเลือกหรือกรอกสาเหตุ');
      return;
    }
    setError('');
    const skipped = summary.notFound + summary.failed;
    Alert.alert(
      'ยืนยันบันทึกรับผ้ารีเฟอร์',
      `${summary.found.length} ชิ้น\nรับคืนจาก: ${referFrom.trim()}\nสาเหตุ: ${reason.trim()}` +
        `${skipped > 0 ? `\n\nข้าม ${skipped} ชิ้นที่ไม่พบ/ค้นไม่สำเร็จ` : ''}`,
      [
        { text: 'ยกเลิก', style: 'cancel' },
        { text: 'บันทึก', onPress: submit },
      ]
    );
  };

  return (
    <PermissionGate perm="handheld.refer_receive.view">
      <ScreenContainer>
        <Pressable onPress={() => router.back()} style={styles.backLink} hitSlop={8}>
          <MaterialCommunityIcons name="chevron-left" size={20} color={brand.grey[700]} />
          <Text style={[type.body2, styles.backText]}>กลับ</Text>
        </Pressable>

        <Text style={[type.h3, styles.title]}>รับผ้ารีเฟอร์</Text>
        <Text style={[type.body2, styles.subtitle]}>
          สแกนผ้าที่ได้คืนจากโรงพยาบาลอื่น — ระบบบอกสถานะและแผนกสุดท้ายก่อนหลุดไป แล้วบันทึกที่มา/สาเหตุ
        </Text>

        <AppCard style={styles.card}>
          <View style={styles.headerRow}>
            <Text style={[type.subtitle1, styles.sectionTitle, styles.flex]}>
              1. สแกนผ้า ({summary.found.length})
            </Text>
            {epcCodes.length > 0 ? (
              <Pressable onPress={clearAll} disabled={submitting} style={styles.clearButton} hitSlop={8}>
                <MaterialCommunityIcons name="close-circle-outline" size={18} color={brand.primary.dark} />
                <Text style={[type.subtitle2, styles.clearLabel]}>ล้าง</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => setManualVisible(true)} disabled={submitting} style={styles.cornerButton} hitSlop={8}>
              <MaterialCommunityIcons name="keyboard-outline" size={18} color={brand.primary.dark} />
            </Pressable>
          </View>

          {hasRfidDevice ? (
            <TriggerScanStatus
              status={rfidStatus}
              errorMessage={rfidErrorMessage}
              triggerActive={triggerActive}
              verifying={verifying}
              verifyError={verifyError}
              idleLabel="เหนี่ยวปุ่มไกที่ตัวเครื่องเพื่อสแกนผ้าที่ได้คืน"
            />
          ) : (
            <Text style={[type.body2, styles.muted]}>
              ยังไม่ได้เลือกเครื่องอ่าน RFID — กดปุ่มคีย์บอร์ดมุมขวาเพื่อกรอกรหัส EPC เอง
            </Text>
          )}

          {epcCodes.length === 0 ? (
            <Text style={[type.body2, styles.muted]}>ยังไม่มีรายการ</Text>
          ) : (
            <>
              <View style={styles.statRow}>
                <StatusChip label={`พบในระบบ ${summary.found.length}`} color="success" />
                {summary.notFound > 0 ? <StatusChip label={`ไม่พบในระบบ ${summary.notFound}`} color="error" /> : null}
                {summary.loading > 0 ? <StatusChip label={`กำลังค้นหา ${summary.loading}`} color="info" /> : null}
                {summary.failed > 0 ? <StatusChip label={`ค้นไม่สำเร็จ ${summary.failed}`} color="warning" /> : null}
              </View>
              {summary.failed > 0 ? (
                <AppButton variant="outlined" icon="refresh" onPress={retryLookup} contentStyle={styles.smallButton}>
                  ลองค้นอีกครั้ง ({summary.failed})
                </AppButton>
              ) : null}

              {summary.wards.length > 0 ? (
                <View style={styles.wardBox}>
                  <Text style={[type.caption, styles.muted]}>แผนกสุดท้ายก่อนหลุดไป</Text>
                  {summary.wards.slice(0, 5).map(([ward, count]) => (
                    <View key={ward} style={styles.wardRow}>
                      <Text style={[type.body2, styles.flex, styles.rowTitle]} numberOfLines={1}>
                        {ward}
                      </Text>
                      <Text style={[type.subtitle2, styles.rowTitle]}>{count} ชิ้น</Text>
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={styles.list}>
                {epcCodes.map((code) => (
                  <ItemRow key={code} epc={code} entry={info[code]} onRemove={submitting ? undefined : removeEpc} />
                ))}
              </View>
            </>
          )}
        </AppCard>

        <AppCard style={styles.card}>
          <Text style={[type.subtitle1, styles.sectionTitle]}>2. รับคืนมาจากที่ไหน</Text>
          <TextInput
            mode="outlined"
            label="โรงพยาบาล / หน่วยงาน *"
            value={referFrom}
            onChangeText={setReferFrom}
            maxLength={255}
            disabled={submitting}
            outlineColor={brand.grey[300]}
            activeOutlineColor={brand.primary.main}
            style={styles.input}
          />
          {sources.referFrom.length > 0 ? (
            <View style={styles.chipWrap}>
              {sources.referFrom.slice(0, 8).map((name) => (
                <Pressable key={name} onPress={() => setReferFrom(name)} style={[styles.choice, referFrom === name && styles.choiceActive]}>
                  <Text style={[type.caption, referFrom === name ? styles.choiceTextActive : styles.choiceText]} numberOfLines={1}>
                    {name}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          <Text style={[type.subtitle1, styles.sectionTitle]}>3. สาเหตุที่ผ้าหลุดไป</Text>
          <View style={styles.chipWrap}>
            {reasonChoices.map((r) => (
              <Pressable key={r} onPress={() => setReason(r)} style={[styles.choice, reason === r && styles.choiceActive]}>
                <Text style={[type.caption, reason === r ? styles.choiceTextActive : styles.choiceText]}>{r}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            mode="outlined"
            label="สาเหตุ * (เลือกด้านบน หรือพิมพ์เอง)"
            value={reason}
            onChangeText={setReason}
            maxLength={255}
            disabled={submitting}
            outlineColor={brand.grey[300]}
            activeOutlineColor={brand.primary.main}
            style={styles.input}
          />
          <TextInput
            mode="outlined"
            label="หมายเหตุ (ไม่บังคับ)"
            value={note}
            onChangeText={setNote}
            maxLength={1000}
            multiline
            disabled={submitting}
            outlineColor={brand.grey[300]}
            activeOutlineColor={brand.primary.main}
            style={styles.input}
          />
        </AppCard>

        {error ? <Text style={[type.body2, styles.error]}>{error}</Text> : null}

        {!canEdit ? (
          <Text style={[type.body2, styles.muted]}>
            บัญชีนี้ดูได้อย่างเดียว ไม่มีสิทธิ์บันทึกรับผ้ารีเฟอร์ — ติดต่อผู้ดูแลระบบให้เปิดสิทธิ์
          </Text>
        ) : null}

        <AppButton
          variant="filled"
          icon="content-save-outline"
          onPress={handleSubmit}
          loading={submitting}
          disabled={!canEdit || submitting || summary.found.length === 0}
          buttonColor={brand.warning.main}
        >
          {submitting ? 'กำลังบันทึก…' : `บันทึกรับผ้ารีเฟอร์ (${summary.found.length} ชิ้น)`}
        </AppButton>

        {recent.length > 0 ? (
          <View style={styles.historySection}>
            <Text style={[type.subtitle2, styles.muted]}>บันทึกวันนี้</Text>
            {recent.map((b) => (
              <AppCard key={b.id} style={styles.historyCard}>
                <Text style={[type.body2, styles.rowTitle]}>
                  {b.itemCount} ชิ้น · จาก {b.referFrom}
                </Text>
                <Text style={[type.caption, styles.muted]} numberOfLines={2}>
                  {fDateTime(b.createdAt)} · {b.reason} · โดย {b.userName}
                </Text>
              </AppCard>
            ))}
            <Text style={[type.caption, styles.muted]}>
              export รายงานได้ที่เว็บ › ปฏิบัติการ & ติดตามผ้า › รับผ้ารีเฟอร์ › ประวัติ
            </Text>
          </View>
        ) : null}

        <Portal>
          <Modal visible={manualVisible} onDismiss={() => setManualVisible(false)} contentContainerStyle={styles.modalWrap}>
            <View style={styles.modalCard}>
              <Text style={[type.subtitle1, styles.sectionTitle]}>กรอกรหัส EPC (วางได้หลายรายการ)</Text>
              <TextInput
                mode="outlined"
                value={bulkEpc}
                onChangeText={setBulkEpc}
                placeholder={'เช่น\nEPC-0001\nEPC-0002'}
                multiline
                numberOfLines={5}
                autoFocus
                autoCapitalize="characters"
                autoCorrect={false}
                outlineColor={brand.grey[300]}
                activeOutlineColor={brand.primary.main}
                style={styles.modalInput}
              />
              <View style={styles.modalActions}>
                <AppButton variant="text" onPress={() => setManualVisible(false)} style={styles.flex}>
                  ยกเลิก
                </AppButton>
                <AppButton
                  variant="filled"
                  onPress={() => {
                    addEpcs(parseEpcCodes(bulkEpc));
                    setBulkEpc('');
                    setManualVisible(false);
                  }}
                  disabled={!bulkEpc.trim()}
                  style={styles.flex}
                >
                  เพิ่ม
                </AppButton>
              </View>
            </View>
          </Modal>
        </Portal>
      </ScreenContainer>
    </PermissionGate>
  );
}

function ItemRow({ epc, entry, onRemove }) {
  const state = entry?.state ?? 'loading';
  const item = entry?.item;
  const bad = state === 'notFound' || state === 'error';

  let title = 'กำลังค้นหา...';
  let place = null;
  let detail = null;
  if (state === 'found') {
    title = item.categoryName || 'ไม่ระบุประเภทผ้า';
    place = `แผนกสุดท้าย: ${placeOf(item) || 'ไม่ทราบ'}${item.lastCabinetName ? ` · ${cabinetLabel(item.lastCabinetName)}` : ''}`;
    detail = [
      item.lastWardAt ? `เข้าแผนก ${fDateTime(item.lastWardAt)}` : null,
      item.referCount > 0 ? `เคยหลุด ${item.referCount} ครั้ง` : null,
    ]
      .filter(Boolean)
      .join(' · ');
  } else if (state === 'notFound') {
    title = 'ไม่พบผ้ารหัสนี้ในระบบ';
  } else if (state === 'error') {
    title = 'ค้นไม่สำเร็จ';
  }

  return (
    <View style={[styles.row, bad && styles.rowBad]}>
      <View style={styles.flex}>
        <View style={styles.rowHead}>
          <Text style={[type.body2, styles.rowTitle, bad && styles.rowTitleBad, styles.flex]} numberOfLines={1}>
            {title}
          </Text>
          {state === 'found' ? (
            <StatusChip label={STATUS_LABEL[item.status] ?? item.status} color={STATUS_COLOR[item.status] || 'default'} />
          ) : null}
        </View>
        {place ? (
          <Text style={[type.caption, styles.place]} numberOfLines={2}>
            {place}
          </Text>
        ) : null}
        <Text style={[type.caption, styles.muted]} numberOfLines={2}>
          {shortEpc(epc)}
          {detail ? ` · ${detail}` : ''}
        </Text>
      </View>
      {onRemove ? (
        <Pressable onPress={() => onRemove(epc)} hitSlop={8}>
          <MaterialCommunityIcons name="close" size={18} color={bad ? brand.error.dark : brand.grey[500]} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backLink: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' },
  backText: { color: brand.grey[700] },
  title: { color: brand.grey[800], marginTop: 4 },
  subtitle: { color: brand.grey[500], marginBottom: 4 },
  card: { gap: 12 },
  sectionTitle: { color: brand.grey[800] },
  muted: { color: brand.grey[500] },
  error: { color: brand.error.main },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  clearButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: sage.tint,
  },
  clearLabel: { color: brand.primary.dark },
  cornerButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: brand.grey[300],
    backgroundColor: brand.grey[100],
  },
  statRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  smallButton: { minHeight: 44, paddingVertical: 0 },
  wardBox: {
    gap: 4,
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: alpha(brand.primary.main, 0.06),
  },
  wardRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  list: { gap: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    backgroundColor: brand.grey[100],
  },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowBad: { backgroundColor: alpha(brand.error.main, 0.1) },
  rowTitle: { color: brand.grey[800], fontWeight: '700' },
  rowTitleBad: { color: brand.error.dark },
  place: { color: brand.primary.dark, fontWeight: '600', marginTop: 2 },
  input: { backgroundColor: '#FFFFFF' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: brand.grey[300],
    backgroundColor: '#FFFFFF',
    maxWidth: '100%',
  },
  choiceActive: { borderColor: brand.primary.main, backgroundColor: alpha(brand.primary.main, 0.12) },
  choiceText: { color: brand.grey[700] },
  choiceTextActive: { color: brand.primary.dark, fontWeight: '700' },
  historySection: { gap: 8 },
  historyCard: { gap: 2 },
  modalWrap: { padding: 20 },
  modalCard: { backgroundColor: '#FFFFFF', borderRadius: radius.card, padding: 20, gap: 12 },
  modalInput: { backgroundColor: '#FFFFFF', minHeight: 120, maxHeight: 200 },
  modalActions: { flexDirection: 'row', gap: 8 },
});
