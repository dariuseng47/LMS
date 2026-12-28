import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  unstable_batchedUpdates,
  useWindowDimensions,
} from 'react-native';
import { Menu, Modal, Portal, TextInput } from 'react-native-paper';

import { fetchCabinets } from '../../src/api/cabinets.api';
import { cabinetAuditScan, wardReceiveScan } from '../../src/api/operations.api';
import { issueWardRound } from '../../src/api/wardIssueRound';
import { AppButton } from '../../src/components/AppButton';
import { AppCard } from '../../src/components/AppCard';
import {
  buildParFillRows,
  isTransferInfo,
  PAR_STATUS_META,
  ParFillProgress,
  SpecialParTag,
} from '../../src/components/ParFillProgress';
import { ScannedTagChip } from '../../src/components/ScannedTagChip';
import { loadFabricInfos } from '../../src/api/fabricInfoBatch';
import { ScannerInput } from '../../src/components/ScannerInput';
import { ScreenContainer } from '../../src/components/ScreenContainer';
import { StatusChip } from '../../src/components/StatusChip';
import { TriggerScanStatus } from '../../src/components/TriggerScanStatus';
import { STATUS_COLOR, STATUS_LABEL } from '../../src/constants/fabric';
import { useTriggerScan } from '../../src/rfid/useTriggerScan';
import { alpha, brand, sage, surface } from '../../src/theme/colors';
import { shadow } from '../../src/theme/shadows';
import { radius } from '../../src/theme/theme';
import { type } from '../../src/theme/typography';

const modes = [
  { key: 'issue', label: 'จ่ายผ้าไปวอร์ด' },
  { key: 'receive', label: 'รับผ้าคืน' },
];

// พักแท็กที่ไหลเข้ามาแล้วใส่รายการทีเดียวเป็นก้อน (แบบเดียวกับหน้าค้นหาผ้า/ลงทะเบียน/เปลี่ยนสถานะ)
// แอปใช้ architecture เดิมของ RN — setState นอก event ของ React ไม่ถูกรวมให้ เดิมสแกน 50 ชิ้น = วาดทั้งหน้า 50 รอบ
const TAG_FLUSH_MS = 100;

// ต่อท้ายเฉพาะที่ยังไม่มี — ไม่มีของใหม่คืน array เดิม (React ไม่ต้องวาดซ้ำ)
function appendNew(prev, codes) {
  const known = new Set(prev);
  const fresh = [...new Set(codes)].filter((code) => !known.has(code));
  return fresh.length > 0 ? [...prev, ...fresh] : prev;
}

function parseEpcCodes(raw) {
  return [...new Set(raw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))];
}

// จ่ายผ้าไปวอร์ดแบ่งเป็น 2 ขั้นตามที่ผู้ใช้กำหนด: (1) สแกนหน้าตู้ตรวจนับของคงเหลือจริง เทียบกับ
// par level ที่ตั้งไว้ (POST /scans/cabinet-audit) — เจอผ้าที่ระบบไม่ได้บันทึกว่าอยู่ตู้นี้ก็เตือน + ปุ่ม
// โอนเข้าแผนกนี้ (2) หยิบผ้าจากรถมาจัดเข้าจริง สแกนทีละชิ้น (ward-issue เดิม) — ล็อกขั้น 2 ไว้จนกว่าจะ
// ตรวจนับตู้เสร็จก่อน สลับตู้ปลายทางใหม่ต้องตรวจนับใหม่เสมอ
export default function WardScreen() {
  const router = useRouter();
  const [mode, setMode] = useState('issue');
  const [cabinets, setCabinets] = useState([]);
  const [cabinetId, setCabinetId] = useState(null);
  const [cabinetMenuVisible, setCabinetMenuVisible] = useState(false);

  const [manualEntryVisible, setManualEntryVisible] = useState(false);
  const [emptyAuditVisible, setEmptyAuditVisible] = useState(false);
  const [auditEpcCodes, setAuditEpcCodes] = useState([]);
  const [auditBulkEpc, setAuditBulkEpc] = useState('');
  const [auditSubmitting, setAuditSubmitting] = useState(false);
  const [auditError, setAuditError] = useState('');
  const [auditResult, setAuditResult] = useState(null);
  const [transferring, setTransferring] = useState(null); // null | 'all' | EPC ที่กำลังโอนเข้าแผนกนี้
  const [transferFeedback, setTransferFeedback] = useState(null); // { type, message }
  const [transferAllVisible, setTransferAllVisible] = useState(false);
  const transferringRef = useRef(false); // กันแตะซ้ำก่อนปุ่มเปลี่ยนเป็นกำลังทำงาน

  const [epc, setEpc] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null); // { type: 'success'|'error', message }
  const [recent, setRecent] = useState([]);

  // ขั้นที่ 2 (หยิบผ้าจากรถเข้าตู้) รอสแกนผ่าน handheld เหมือนขั้นตรวจนับ — สะสมรายการไว้ก่อน
  // แล้วค่อยส่งทั้งกองทีเดียวตอนกดยืนยัน ดู handleIssueConfirm
  const [issueEpcCodes, setIssueEpcCodes] = useState([]);
  const [issueBulkEpc, setIssueBulkEpc] = useState('');
  const [issueManualVisible, setIssueManualVisible] = useState(false);
  const [issueRetrying, setIssueRetrying] = useState(false); // เน็ตสะดุด กำลังส่งซ้ำให้เอง

  // เทียบ Par ระหว่างเติม (ขั้นที่ 2): ชนิดผ้าของแต่ละ EPC (lookup เป็นก้อน), ยอดที่จ่ายสำเร็จแล้วในรอบนี้
  // ต่อชนิดผ้า, EPC ที่สแกนเจอตอนตรวจนับ (อยู่ในตู้แล้ว — ข้าม ไม่นับเป็นของเติม กันเครื่องอ่านกวาดโดน
  // ผ้าในตู้ตอนยืนเติมหน้าตู้)
  const [issueInfoByEpc, setIssueInfoByEpc] = useState({});
  const [issuedByCategory, setIssuedByCategory] = useState({});
  // เฉพาะที่เติมจากสต๊อกกลาง (ไม่นับผ้าโอนข้ามตู้) — ใช้คาดจำนวน Par ที่ระบบจะตั้งให้ผ้าเพิ่มพิเศษ
  const [issuedFreshByCategory, setIssuedFreshByCategory] = useState({});
  const [auditedCodes, setAuditedCodes] = useState(() => new Set());
  const [skippedInCabinet, setSkippedInCabinet] = useState(() => new Set());
  // ถามยืนยันก่อนจ่าย: เติมเกิน Par และ/หรือ ผ้าเพิ่มพิเศษ (ประเภทที่ตู้ไม่ได้ตั้ง Par ไว้)
  const [overParConfirmVisible, setOverParConfirmVisible] = useState(false);
  const lookupInFlight = useRef(new Set());
  // กันกดยืนยันซ้ำ (แตะปุ่มในกล่องยืนยันสองครั้งระหว่าง animation ปิด) → ยิง ward-issue ซ้ำชุดเดิม
  const issueSubmittingRef = useRef(false);
  // รอบล่าสุดบนจอ — เปลี่ยนตู้ระหว่างรอผลส่ง ผลของตู้เดิมต้องไม่มาลงยอดของตู้ใหม่
  const currentRoundRef = useRef(null);
  currentRoundRef.current = auditResult?.roundId ?? null;
  const auditSubmittingRef = useRef(false);
  const incomingTagsRef = useRef([]); // [{ step: 'audit' | 'issue', code }] แท็กที่รอใส่รายการ
  const tagFlushTimerRef = useRef(null);
  const flushIncomingRef = useRef(null);
  const { height: windowHeight } = useWindowDimensions();

  useEffect(() => {
    fetchCabinets()
      .then((data) => setCabinets(data.cabinets || []))
      .catch(() => {});
  }, []);

  const clearIncomingTags = () => {
    clearTimeout(tagFlushTimerRef.current);
    tagFlushTimerRef.current = null;
    incomingTagsRef.current = [];
  };
  useEffect(() => clearIncomingTags, []);

  const reset = () => {
    clearIncomingTags();
    setEpc('');
    setFeedback(null);
    setIssueEpcCodes([]);
    setIssueBulkEpc('');
    setSkippedInCabinet(new Set());
  };

  const resetAudit = () => {
    setAuditEpcCodes([]);
    setAuditBulkEpc('');
    setAuditError('');
    setAuditResult(null);
    setEmptyAuditVisible(false);
    setTransferFeedback(null);
    setTransferAllVisible(false);
    setAuditedCodes(new Set());
    setIssuedByCategory({});
    setIssuedFreshByCategory({});
  };

  // ดึงชนิดผ้าของ EPC ที่เพิ่งสแกนเข้าลิสต์ขั้นที่ 2 เป็นก้อน (endpoint รับได้ 500 ต่อครั้ง)
  useEffect(() => {
    const missing = issueEpcCodes.filter(
      (code) => !issueInfoByEpc[code] && !lookupInFlight.current.has(code)
    );
    if (missing.length === 0) return;
    missing.forEach((code) => lookupInFlight.current.add(code));
    const batches = [];
    for (let i = 0; i < missing.length; i += 500) batches.push(missing.slice(i, i + 500));
    batches.forEach((batch) => {
      // loadFabricInfos รวมกับแท็กอื่นที่กำลังรอ (รวมป้ายแท็กบนจอ) เป็น request เดียว — เดิม lookup ทีละชิ้น
      // ทุกครั้งที่สแกนได้แท็กใหม่ ยิงพร้อมกันเป็นสิบ ๆ request ต่อคิวกันจนจอค้าง (ดู api/fabricInfoBatch.js)
      loadFabricInfos(batch)
        .then(({ items = [], notFound = [] }) => {
          const next = {};
          items.forEach((item) => {
            next[item.epcCode] = {
              categoryId: item.fabricCategoryId,
              categoryName: item.categoryName,
              // ตำแหน่งปัจจุบัน — แยกผ้าโอนข้ามตู้ออกจากการนับผ้าเพิ่มพิเศษ
              locationType: item.currentLocationType,
              locationId: item.currentLocationId,
            };
          });
          notFound.forEach((code) => {
            next[code] = { notFound: true };
          });
          setIssueInfoByEpc((prev) => ({ ...prev, ...next }));
        })
        .catch(() => {
          // ตรวจไม่ได้ (เน็ตหลุด ฯลฯ) — ไม่บล็อกการจ่าย แค่ไม่นับชิ้นนั้นในแผงเทียบ Par
          const next = {};
          batch.forEach((code) => {
            next[code] = { error: true };
          });
          setIssueInfoByEpc((prev) => ({ ...prev, ...next }));
        })
        .finally(() => {
          batch.forEach((code) => lookupInFlight.current.delete(code));
        });
    });
  }, [issueEpcCodes, issueInfoByEpc]);

  const parFill = useMemo(
    () =>
      buildParFillRows({
        reconciliation: auditResult?.reconciliation ?? [],
        savedByCategory: issuedByCategory,
        savedFreshByCategory: issuedFreshByCategory,
        pendingCodes: issueEpcCodes,
        infoByEpc: issueInfoByEpc,
        cabinetId,
      }),
    [auditResult, issuedByCategory, issuedFreshByCategory, issueEpcCodes, issueInfoByEpc, cabinetId]
  );

  const handleSelectCabinet = (id) => {
    setCabinetId(id);
    setCabinetMenuVisible(false);
    resetAudit();
    reset();
  };

  const addAuditBulkEpcs = () => {
    const codes = parseEpcCodes(auditBulkEpc);
    if (codes.length === 0) return;
    setAuditEpcCodes((prev) => [...new Set([...prev, ...codes])]);
    setAuditBulkEpc('');
  };

  const removeAuditEpc = useCallback((code) => {
    setAuditEpcCodes((prev) => prev.filter((c) => c !== code));
  }, []);

  // ตรวจนับจริง — codes อาจเป็น [] ได้ (เคสตู้เปล่า เติมผ้าครั้งแรก) ยืนยันผ่าน modal ก่อนแล้วค่อยเข้ามา
  const submitAudit = async (codes) => {
    if (auditSubmittingRef.current) return;
    auditSubmittingRef.current = true;
    setAuditSubmitting(true);
    setAuditError('');
    try {
      const result = await cabinetAuditScan({ cabinetId, epcCodes: codes });
      setAuditResult(result);
      setAuditedCodes(new Set(codes));
      setAuditEpcCodes([]);
    } catch (err) {
      setAuditError(err?.message || 'ตรวจนับไม่สำเร็จ');
    } finally {
      auditSubmittingRef.current = false;
      setAuditSubmitting(false);
    }
  };

  // รายการตรวจนับทั้งหมด รวมแท็กที่ยังพักรอใส่รายการ (ดู TAG_FLUSH_MS) — กดยืนยันทันทีหลังสแกนต้องไม่มีชิ้นไหนหล่น
  const takeAuditCodes = () => {
    const waiting = incomingTagsRef.current.filter((t) => t.step === 'audit').map((t) => t.code);
    clearIncomingTags();
    const codes = appendNew(auditEpcCodes, waiting);
    setAuditEpcCodes(codes); // ส่งไม่สำเร็จ รายการยังอยู่ครบ
    return codes;
  };

  const handleAuditSubmit = async () => {
    if (!cabinetId) {
      setAuditError('กรุณาเลือกตู้ปลายทางก่อน');
      return;
    }
    // ไม่มีรายการเลย = ยืนยันว่าตู้เปล่า (เติมผ้าครั้งแรก / ไม่มีผ้าเดิมคงเหลือ) — ถามยืนยันกันกดพลาด
    const codes = takeAuditCodes();
    if (codes.length === 0) {
      setAuditError('');
      setEmptyAuditVisible(true);
      return;
    }

    await submitAudit(codes);
  };

  const handleConfirmEmptyAudit = async () => {
    setEmptyAuditVisible(false);
    // สแกนเจอผ้าระหว่างที่กล่องถามเปิดอยู่ = ตู้ไม่เปล่าแล้ว — กลับไปที่รายการแทน
    if (verifying || takeAuditCodes().length > 0) return;
    await submitAudit([]);
  };

  // โอนผ้าที่สแกนเจอในตู้แต่ระบบไม่ได้บันทึกว่าอยู่ตู้นี้ — ชิ้นเดียวหรือทั้งหมด ส่งใน request เดียวและส่งซ้ำได้
  // ไม่บันทึกซ้ำ (เดิมต้องแตะ + ส่งทีละชิ้น: 28 ธ.ค. รอบ 315 โอน 74 ชิ้นใช้ราว 2.5 นาที และแตะซ้ำบันทึกซ้ำ 13 ครั้ง)
  const transferAnomalies = async (codes, key) => {
    if (transferringRef.current || codes.length === 0) return;
    transferringRef.current = true;
    const roundId = auditResult?.roundId ?? null;
    setTransferAllVisible(false);
    setTransferring(key);
    setTransferFeedback(null);
    const { issued, alreadyInCabinet, rejected, error } = await issueWardRound({ cabinetId, roundId, codes });
    transferringRef.current = false;
    setTransferring(null);
    if (currentRoundRef.current !== roundId) return;

    const done = new Set([...issued.map((r) => r.epcCode), ...alreadyInCabinet]);
    setAuditResult((prev) =>
      prev ? { ...prev, anomalies: prev.anomalies.filter((item) => !done.has(item.epcCode)) } : prev
    );
    const doneNote = done.size > 0 ? `โอนเข้าแผนกนี้แล้ว ${done.size} ชิ้น` : '';
    if (error) {
      const reason = error.unknown
        ? 'เน็ตมีปัญหา ยังไม่ทราบผลของรายการที่เหลือ — กดโอนอีกครั้งได้เลย ระบบไม่บันทึกซ้ำ'
        : error.message;
      setTransferFeedback({ type: 'error', message: [doneNote, reason].filter(Boolean).join(' · ') });
    } else if (rejected.length > 0) {
      const reason = `โอนไม่ได้ ${rejected.length} ชิ้น (${rejected[0].message})`;
      setTransferFeedback({ type: 'error', message: [doneNote, reason].filter(Boolean).join(' · ') });
    } else {
      setTransferFeedback({ type: 'success', message: doneNote });
    }
  };

  // โหมด "รับผ้าคืน" — ทีละชิ้น (ไม่ผูกตู้ปลายทาง) รับ code จากการสแกนตรงๆ ได้ ไม่งั้นใช้ค่าในช่องพิมพ์
  const submitReceive = async (codeArg) => {
    const code = (typeof codeArg === 'string' ? codeArg : epc).trim();
    if (!code) {
      setFeedback({ type: 'error', message: 'กรุณากรอกรหัส EPC' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const result = await wardReceiveScan({ epcCode: code });
      setFeedback({ type: 'success', message: `${result.epcCode} → ${result.status}` });
      setRecent((prev) => [{ ...result, mode: 'receive', at: Date.now() }, ...prev].slice(0, 10));
      setEpc('');
    } catch (err) {
      setFeedback({ type: 'error', message: err?.message || 'ดำเนินการไม่สำเร็จ' });
    } finally {
      setSubmitting(false);
    }
  };

  const markSkipped = (codes) => {
    if (codes.length === 0) return;
    setSkippedInCabinet((prev) => {
      if (codes.every((c) => prev.has(c))) return prev;
      const next = new Set(prev);
      codes.forEach((c) => next.add(c));
      return next;
    });
  };

  const addIssueEpcs = (codes) => {
    markSkipped(codes.filter((c) => auditedCodes.has(c)));
    setIssueEpcCodes((prev) => appendNew(prev, codes.filter((c) => !auditedCodes.has(c))));
  };

  // อ้างผ่าน ref — timer ตั้งไว้จาก render ก่อนหน้า แต่ต้องเห็น auditedCodes ล่าสุด
  flushIncomingRef.current = () => {
    const incoming = incomingTagsRef.current;
    clearIncomingTags();
    const codesOf = (step) => incoming.filter((t) => t.step === step).map((t) => t.code);
    const auditCodes = codesOf('audit');
    const issueCodes = codesOf('issue');
    unstable_batchedUpdates(() => {
      // ส่งผลตรวจนับไปแล้ว — ไม่รับแท็กของขั้น 1 เพิ่ม (ไม่ได้นับรวม)
      if (auditCodes.length > 0 && !auditResult && !auditSubmittingRef.current) {
        setAuditEpcCodes((prev) => appendNew(prev, auditCodes));
      }
      if (issueCodes.length > 0) addIssueEpcs(issueCodes);
    });
  };

  const queueTag = (step, code) => {
    incomingTagsRef.current.push({ step, code });
    if (!tagFlushTimerRef.current) {
      tagFlushTimerRef.current = setTimeout(() => flushIncomingRef.current(), TAG_FLUSH_MS);
    }
  };

  const addIssueBulkEpcs = () => {
    const parsed = parseEpcCodes(issueBulkEpc);
    if (parsed.length === 0) return;
    addIssueEpcs(parsed);
    setIssueBulkEpc('');
  };

  const removeIssueEpc = useCallback((code) => {
    setIssueEpcCodes((prev) => prev.filter((c) => c !== code));
  }, []);

  // กดยืนยันจ่าย — ถ้าหลังเติมจะเกิน Par ชนิดไหน ถามยืนยันก่อน (ไม่บล็อก: บางวอร์ดตั้งใจเติมเผื่อ
  // ส่วนที่เกินถูกเก็บเป็นสถิติให้แอดมินดูในแท็บ "วิเคราะห์ Par" บนเว็บอยู่แล้ว)
  // ผ้าเพิ่มพิเศษ (ประเภทที่ตู้ไม่ได้ตั้ง Par ไว้) ก็ถามยืนยันในกล่องเดียวกัน — server ตั้ง Par ให้อัตโนมัติ
  const handleIssueConfirm = () => {
    if (!cabinetId) {
      setFeedback({ type: 'error', message: 'กรุณาเลือกตู้ปลายทาง' });
      return;
    }
    if (issueEpcCodes.length === 0) {
      setFeedback({ type: 'error', message: 'ยังไม่มีรายการผ้าที่จะจ่าย — สแกนหรือกรอกรหัสก่อน' });
      return;
    }
    if (parFill.overRows.length > 0 || parFill.specialRows.length > 0) {
      setOverParConfirmVisible(true);
      return;
    }
    submitIssue();
  };

  // ส่งทั้งกองใน request เดียว (ดู api/wardIssueRound.js) — ที่จ่ายไม่ได้/ยังไม่รู้ผล เก็บไว้ในลิสต์ให้ลองใหม่ได้
  const submitIssue = async () => {
    setOverParConfirmVisible(false);
    if (issueSubmittingRef.current) return;
    issueSubmittingRef.current = true;
    const codes = issueEpcCodes;
    const roundId = auditResult?.roundId ?? null;
    setSubmitting(true);
    setFeedback(null);
    setIssueRetrying(false);
    const { issued, alreadyInCabinet, rejected, specialCategoryIds, error } = await issueWardRound({
      cabinetId,
      roundId,
      codes,
      onRetry: () => setIssueRetrying(true),
    });
    setSubmitting(false);
    setIssueRetrying(false);
    issueSubmittingRef.current = false;

    const at = Date.now();
    setRecent((prev) =>
      [
        ...issued.slice(-10).reverse().map((r) => ({ epcCode: r.epcCode, status: 'WARD_CABINET', mode: 'issue', at })),
        ...prev,
      ].slice(0, 10)
    );
    if (currentRoundRef.current !== roundId) return;
    // ประเภท/โอนข้ามตู้ ใช้ของ server ก่อน (server รุ่นก่อนไม่ส่งมา → ใช้ผล lookup ตอนสแกน)
    const countByCategory = (rows) => (prev) => {
      const next = { ...prev };
      rows.forEach((r) => {
        const categoryId = r.fabricCategoryId ?? issueInfoByEpc[r.epcCode]?.categoryId;
        if (categoryId != null) next[categoryId] = (next[categoryId] || 0) + 1;
      });
      return next;
    };
    setIssuedByCategory(countByCategory(issued));
    setIssuedFreshByCategory(
      countByCategory(issued.filter((r) => !(r.isTransfer ?? isTransferInfo(issueInfoByEpc[r.epcCode], cabinetId))))
    );
    // เอาออกเฉพาะที่อยู่ในตู้แล้ว — เก็บตัวที่จ่ายไม่ได้ + ผ้าที่สแกนเพิ่มระหว่างกำลังจ่ายไว้
    // และจำว่าอยู่ในตู้แล้ว: เครื่องอ่านกวาดโดนซ้ำหน้าตู้จะถูกข้าม ไม่กลับเข้ารายการ/นับซ้ำ
    const doneCodes = new Set([...issued.map((r) => r.epcCode), ...alreadyInCabinet]);
    setIssueEpcCodes((prev) => prev.filter((c) => !doneCodes.has(c)));
    setAuditedCodes((prev) => new Set([...prev, ...doneCodes]));

    if (error) {
      const done = issued.length > 0 ? `สำเร็จ ${issued.length} ชิ้น · ` : '';
      setFeedback({
        type: 'error',
        message: error.unknown
          ? `${done}เน็ตมีปัญหา ยังไม่ทราบผลของรายการที่เหลือ — กดยืนยันอีกครั้งได้เลย ระบบไม่บันทึกซ้ำ`
          : `${done}${error.message}`,
      });
      return;
    }
    // ประเภทที่ server ตั้ง Par พิเศษให้ใหม่ในครั้งนี้
    const nameByCategory = new Map(
      Object.values(issueInfoByEpc).map((info) => [Number(info?.categoryId), info?.categoryName])
    );
    const specialNames = [...new Set(specialCategoryIds.map((id) => nameByCategory.get(id)).filter(Boolean))];
    const specialNote =
      specialNames.length > 0 ? ` · เพิ่มพิเศษ (ตั้ง Par อัตโนมัติ): ${specialNames.join(', ')}` : '';
    const inCabinetNote = alreadyInCabinet.length > 0 ? ` · อยู่ในตู้แล้ว ${alreadyInCabinet.length} ชิ้น` : '';
    setFeedback(
      rejected.length === 0
        ? { type: 'success', message: `จ่ายผ้าเข้าตู้สำเร็จ ${issued.length} ชิ้น${inCabinetNote}${specialNote}` }
        : {
            type: 'error',
            message: `สำเร็จ ${issued.length} ชิ้น${inCabinetNote} · ไม่สำเร็จ ${rejected.length} ชิ้น (${rejected[0].message})`,
          }
    );
  };

  // เหนี่ยวปุ่มไกที่ตัวเครื่อง → route ตามโหมด/ขั้นตอนปัจจุบัน (onEpc อ่านผ่าน ref ค่าจึงสดเสมอ)
  //  - รับผ้าคืน: ยิง ward-receive ทันทีทีละชิ้น
  //  - จ่ายผ้า ขั้น 1 (ยังไม่ตรวจนับ): เก็บเข้า auditEpcCodes
  //  - จ่ายผ้า ขั้น 2 (ตรวจนับแล้ว): เก็บเข้า issueEpcCodes
  const handleScannedEpc = (code) => {
    if (mode === 'receive') {
      submitReceive(code);
    } else if (!cabinetId) {
      // ยังไม่เลือกตู้ปลายทาง — ยังไม่รับผลสแกน
    } else if (!auditResult) {
      // กำลังส่งผลตรวจนับ — ไม่รับแท็กเพิ่ม (ส่งไปแล้วจะถูกล้างทิ้ง ไม่ได้นับรวม)
      if (auditSubmittingRef.current) return;
      queueTag('audit', code);
    } else {
      queueTag('issue', code);
    }
  };

  const {
    hasRfidDevice,
    rfidStatus,
    rfidErrorMessage,
    triggerActive,
    verifying,
    verifyError,
  } = useTriggerScan({
    onEpc: handleScannedEpc,
  });

  const anomaliesElsewhere = (auditResult?.anomalies ?? []).filter(
    (item) => item.currentLocationType === 'CABINET'
  ).length;

  const restockLocked = mode === 'issue' && !auditResult;

  const feedbackBlock = feedback ? (
    <View
      style={[
        styles.feedback,
        { backgroundColor: feedback.type === 'success' ? sage.tint : alpha(brand.error.main, 0.12) },
      ]}
    >
      <MaterialCommunityIcons
        name={feedback.type === 'success' ? 'check-circle-outline' : 'alert-circle-outline'}
        size={18}
        color={feedback.type === 'success' ? sage.text : brand.error.dark}
      />
      <Text
        style={[
          type.body2,
          styles.feedbackText,
          { color: feedback.type === 'success' ? sage.text : brand.error.dark },
        ]}
      >
        {feedback.message}
      </Text>
    </View>
  ) : null;

  return (
    <ScreenContainer>
      <Pressable onPress={() => router.push('/ward-history')} style={styles.historyLink} hitSlop={8}>
        <MaterialCommunityIcons name="history" size={18} color={brand.primary.dark} />
        <Text style={[type.body2, styles.historyLinkText]}>ประวัติการจ่ายผ้า</Text>
      </Pressable>

      <View style={styles.segment}>
        {modes.map((item) => {
          const active = mode === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => {
                setMode(item.key);
                reset();
              }}
              style={[styles.segmentItem, active && styles.segmentItemActive]}
            >
              <Text
                style={[type.subtitle2, styles.segmentLabel, active && styles.segmentLabelActive]}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {mode === 'issue' ? (
        <>
          <AppCard style={styles.cabinetCard}>
            <Text style={[type.subtitle2, styles.sectionLabel]}>เลือกตู้ปลายทาง</Text>
            {cabinets.length === 0 ? (
              <Text style={[type.body2, styles.sectionLabel]}>ไม่พบตู้เก็บผ้าในระบบ</Text>
            ) : (
              <Menu
                visible={cabinetMenuVisible}
                onDismiss={() => setCabinetMenuVisible(false)}
                anchor={
                  <Pressable
                    onPress={() => setCabinetMenuVisible(true)}
                    style={styles.dropdown}
                  >
                    <Text
                      style={[
                        type.body1,
                        styles.dropdownText,
                        !cabinetId && styles.dropdownPlaceholder,
                      ]}
                      numberOfLines={1}
                    >
                      {cabinets.find((c) => c.id === cabinetId)?.name || 'เลือกตู้ปลายทาง'}
                    </Text>
                    <MaterialCommunityIcons name="chevron-down" size={22} color={brand.grey[500]} />
                  </Pressable>
                }
                anchorPosition="bottom"
                contentStyle={styles.dropdownMenu}
              >
                {cabinets.map((cabinet) => (
                  <Menu.Item
                    key={cabinet.id}
                    onPress={() => handleSelectCabinet(cabinet.id)}
                    title={cabinet.name}
                    titleStyle={type.body1}
                  />
                ))}
              </Menu>
            )}
          </AppCard>

          {cabinetId ? (
            <AppCard style={styles.auditCard}>
              <View style={styles.stepHeaderRow}>
                <View style={styles.stepBadge}>
                  <Text style={[type.subtitle2, styles.stepBadgeText]}>1</Text>
                </View>
                <Text style={[type.subtitle1, styles.stepTitle]}>ตรวจนับตู้ผ้า</Text>
                <Pressable
                  onPress={() => setManualEntryVisible(true)}
                  style={styles.cornerEntryButton}
                  hitSlop={8}
                >
                  <MaterialCommunityIcons name="keyboard-outline" size={18} color={brand.primary.dark} />
                </Pressable>
              </View>
              <Text style={[type.body2, styles.stepHint]}>
                สแกนผ้าทุกชิ้นที่เจอในตู้นี้ตอนนี้ ก่อนหยิบผ้าจากรถมาจัดเข้า — ถ้าตู้เปล่าไม่มีผ้าเดิม
                (เติมครั้งแรก) กดยืนยันตรวจนับได้เลยโดยไม่ต้องสแกน
              </Text>

              {hasRfidDevice ? (
                <TriggerScanStatus
                  status={rfidStatus}
                  errorMessage={rfidErrorMessage}
                  triggerActive={triggerActive}
                  verifying={verifying}
                  verifyError={verifyError}
                  idleLabel="เหนี่ยวปุ่มไกที่ตัวเครื่องเพื่อสแกนผ้าในตู้"
                />
              ) : null}

              <Text style={[type.subtitle2, styles.sectionLabel]}>
                รายการที่สแกนแล้ว ({auditEpcCodes.length})
              </Text>
              {auditEpcCodes.length === 0 ? (
                <Text style={[type.body2, styles.sectionLabel]}>ยังไม่มีรายการ</Text>
              ) : (
                <View style={styles.chipRow}>
                  {auditEpcCodes.map((code) => (
                    <ScannedTagChip key={code} epc={code} onRemove={removeAuditEpc} />
                  ))}
                </View>
              )}

              {auditError ? <Text style={[type.body2, styles.error]}>{auditError}</Text> : null}

              <AppButton
                variant="filled"
                onPress={handleAuditSubmit}
                loading={auditSubmitting}
                disabled={auditSubmitting || verifying}
              >
                {verifying
                  ? 'กำลังตรวจสอบแท็ก…'
                  : auditEpcCodes.length === 0
                    ? 'ยืนยันตรวจนับ (ตู้เปล่า)'
                    : 'ยืนยันตรวจนับ'}
              </AppButton>

              <Portal>
                <Modal
                  visible={manualEntryVisible}
                  onDismiss={() => setManualEntryVisible(false)}
                  contentContainerStyle={styles.modalWrap}
                >
                  <View style={styles.modalCard}>
                    <Text style={[type.subtitle1, styles.modalTitle]}>วางรหัส EPC หลายรายการ</Text>
                    <TextInput
                      mode="outlined"
                      value={auditBulkEpc}
                      onChangeText={setAuditBulkEpc}
                      placeholder={'เช่น\nEPC-0001\nEPC-0002'}
                      multiline
                      numberOfLines={5}
                      autoFocus
                      autoCapitalize="characters"
                      outlineColor={brand.grey[300]}
                      activeOutlineColor={brand.primary.main}
                      style={styles.modalBulkInput}
                    />
                    <View style={styles.modalActions}>
                      <AppButton
                        variant="text"
                        onPress={() => setManualEntryVisible(false)}
                        style={styles.modalActionButton}
                      >
                        ยกเลิก
                      </AppButton>
                      <AppButton
                        variant="filled"
                        onPress={() => {
                          addAuditBulkEpcs();
                          setManualEntryVisible(false);
                        }}
                        disabled={!auditBulkEpc.trim()}
                        style={styles.modalActionButton}
                      >
                        เพิ่ม
                      </AppButton>
                    </View>
                  </View>
                </Modal>

                <Modal
                  visible={emptyAuditVisible}
                  onDismiss={() => setEmptyAuditVisible(false)}
                  contentContainerStyle={styles.modalWrap}
                >
                  <View style={styles.modalCard}>
                    <Text style={[type.subtitle1, styles.modalTitle]}>ยืนยันว่าตู้เปล่า?</Text>
                    <Text style={[type.body2, styles.stepHint]}>
                      ยังไม่ได้สแกนผ้าเลย ระบบจะบันทึกว่าตู้นี้ไม่มีผ้าคงเหลือ (เติมผ้าครั้งแรก)
                      แล้วเปิดขั้นจ่ายผ้าเข้าตู้ให้ต่อ
                    </Text>
                    <View style={styles.modalActions}>
                      <AppButton
                        variant="text"
                        onPress={() => setEmptyAuditVisible(false)}
                        style={styles.modalActionButton}
                      >
                        กลับไปสแกน
                      </AppButton>
                      <AppButton
                        variant="filled"
                        onPress={handleConfirmEmptyAudit}
                        style={styles.modalActionButton}
                      >
                        ยืนยันตู้เปล่า
                      </AppButton>
                    </View>
                  </View>
                </Modal>
              </Portal>
            </AppCard>
          ) : null}

          {auditResult ? (
            <AppCard style={styles.resultCard}>
              <Text style={[type.subtitle1, styles.stepTitle]}>ผลตรวจนับ</Text>

              {auditResult.unknownEpcs?.length > 0 ? (
                <Text style={[type.body2, styles.error]}>
                  ไม่พบในระบบ: {auditResult.unknownEpcs.join(', ')}
                </Text>
              ) : null}

              {auditResult.reconciliation.length > 0 ? (
                <View style={styles.reconList}>
                  {auditResult.reconciliation.map((row) => (
                    <View key={row.fabricCategoryId} style={styles.reconRow}>
                      <View style={styles.reconCategoryWrap}>
                        <Text style={[type.body1, styles.reconCategoryName]} numberOfLines={1}>
                          {row.categoryName}
                        </Text>
                        {row.isSpecialPending ? <SpecialParTag /> : null}
                      </View>
                      <Text style={[type.subtitle1, styles.reconQty, row.lowStock && styles.reconQtyLow]}>
                        {row.parLevelQty == null ? row.actualQty : `${row.actualQty}/${row.parLevelQty}`}
                      </Text>
                      {row.parLevelQty == null ? (
                        <View style={[styles.lowStockBadge, { backgroundColor: PAR_STATUS_META.noPar.bg }]}>
                          <Text style={[type.caption, { color: PAR_STATUS_META.noPar.color }]}>ไม่มี Par</Text>
                        </View>
                      ) : null}
                      {row.lowStock ? (
                        <View style={styles.lowStockBadge}>
                          <MaterialCommunityIcons name="alert-outline" size={13} color={brand.warning.dark} />
                          <Text style={[type.caption, styles.lowStockText]}>ขาด {row.shortageQty}</Text>
                        </View>
                      ) : null}
                      {row.overQty > 0 ? (
                        <View style={[styles.lowStockBadge, { backgroundColor: PAR_STATUS_META.over.bg }]}>
                          <MaterialCommunityIcons name="arrow-up" size={13} color={PAR_STATUS_META.over.color} />
                          <Text style={[type.caption, { color: PAR_STATUS_META.over.color }]}>
                            เกิน {row.overQty}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={[type.body2, styles.sectionLabel]}>ยังไม่ได้ตั้งค่า par level ให้ตู้นี้</Text>
              )}

              {auditResult.anomalies?.length > 0 ? (
                <View style={styles.anomalySection}>
                  <View style={styles.anomalyHeaderRow}>
                    <MaterialCommunityIcons name="alert-circle-outline" size={18} color={brand.error.dark} />
                    <Text style={[type.subtitle2, styles.anomalyHeaderText]}>
                      พบผ้าที่ไม่ได้บันทึกว่าอยู่ตู้นี้ ({auditResult.anomalies.length})
                    </Text>
                  </View>
                  {auditResult.anomalies.length > 1 ? (
                    <AppButton
                      variant="filled"
                      onPress={() => setTransferAllVisible(true)}
                      loading={transferring === 'all'}
                      disabled={transferring !== null}
                    >
                      {`โอนทั้งหมดเข้าแผนกนี้ (${auditResult.anomalies.length})`}
                    </AppButton>
                  ) : null}
                  {auditResult.anomalies.map((item) => (
                    <View key={item.epcCode} style={styles.anomalyRow}>
                      <View style={styles.anomalyInfo}>
                        <Text style={[type.body2, styles.anomalyEpc]} numberOfLines={1}>
                          {item.epcCode}
                        </Text>
                        <View style={styles.anomalyMetaRow}>
                          <StatusChip
                            label={STATUS_LABEL[item.status] ?? item.status}
                            color={STATUS_COLOR[item.status] || 'default'}
                          />
                          {item.categoryName ? (
                            <Text style={[type.caption, styles.anomalyMeta]} numberOfLines={1}>
                              {item.categoryName}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                      <AppButton
                        variant="soft"
                        onPress={() => transferAnomalies([item.epcCode], item.epcCode)}
                        loading={transferring === item.epcCode}
                        disabled={transferring !== null}
                        contentStyle={styles.transferButtonContent}
                        labelStyle={styles.transferButtonLabel}
                        style={styles.transferButton}
                      >
                        โอนผ้าเข้าแผนกนี้
                      </AppButton>
                    </View>
                  ))}
                </View>
              ) : null}

              {transferFeedback ? (
                <Text style={[type.body2, transferFeedback.type === 'error' ? styles.error : { color: sage.text }]}>
                  {transferFeedback.message}
                </Text>
              ) : null}

              <Portal>
                <Modal
                  visible={transferAllVisible}
                  onDismiss={() => setTransferAllVisible(false)}
                  contentContainerStyle={styles.modalWrap}
                >
                  <View style={styles.modalCard}>
                    <Text style={[type.subtitle1, styles.modalTitle]}>
                      {`โอนผ้า ${auditResult.anomalies.length} ชิ้นเข้าแผนกนี้?`}
                    </Text>
                    <Text style={[type.body2, styles.stepHint]}>
                      ระบบจะบันทึกว่าผ้าทั้งหมดนี้อยู่ในตู้นี้ — ตรวจให้แน่ใจว่าไม่ได้สแกนโดนผ้าของตู้ข้าง ๆ
                    </Text>
                    {anomaliesElsewhere > 0 ? (
                      <Text style={[type.body2, styles.error]}>
                        {`ในนี้มี ${anomaliesElsewhere} ชิ้นที่ระบบบันทึกว่าอยู่ตู้อื่น`}
                      </Text>
                    ) : null}
                    <View style={styles.modalActions}>
                      <AppButton
                        variant="text"
                        onPress={() => setTransferAllVisible(false)}
                        style={styles.modalActionButton}
                      >
                        ยกเลิก
                      </AppButton>
                      <AppButton
                        variant="filled"
                        onPress={() => transferAnomalies(auditResult.anomalies.map((item) => item.epcCode), 'all')}
                        style={styles.modalActionButton}
                      >
                        โอนทั้งหมด
                      </AppButton>
                    </View>
                  </View>
                </Modal>
              </Portal>
            </AppCard>
          ) : null}
        </>
      ) : null}

      {mode === 'issue' && cabinetId ? (
        <AppCard style={[styles.scanCard, restockLocked && styles.scanCardLocked]}>
          <View style={styles.stepHeaderRow}>
            <View style={[styles.stepBadge, restockLocked && styles.stepBadgeLocked]}>
              <Text style={[type.subtitle2, styles.stepBadgeText]}>2</Text>
            </View>
            <Text style={[type.subtitle1, styles.stepTitle]}>หยิบผ้าจากรถมาจัดเข้าตู้</Text>
            <Pressable
              onPress={() => setIssueManualVisible(true)}
              style={styles.cornerEntryButton}
              hitSlop={8}
              disabled={restockLocked}
            >
              <MaterialCommunityIcons name="keyboard-outline" size={18} color={brand.primary.dark} />
            </Pressable>
          </View>

          {restockLocked ? (
            <Text style={[type.body2, styles.stepHint]}>ตรวจนับตู้ผ้าให้เสร็จก่อน (ขั้นที่ 1)</Text>
          ) : (
            <>
              <Text style={[type.body2, styles.stepHint]}>
                สแกนผ้าที่หยิบจากรถใส่เข้าตู้นี้ด้วยเครื่องอ่าน แล้วกดยืนยันจ่ายผ้า
              </Text>

              {hasRfidDevice ? (
                <TriggerScanStatus
                  status={rfidStatus}
                  errorMessage={rfidErrorMessage}
                  triggerActive={triggerActive}
                  verifying={verifying}
                  verifyError={verifyError}
                  idleLabel="เหนี่ยวปุ่มไกที่ตัวเครื่องเพื่อสแกนผ้าเข้าตู้"
                />
              ) : null}

              <ParFillProgress
                rows={parFill.rows}
                checking={parFill.checking}
                notFound={parFill.notFound}
                skippedInCabinet={skippedInCabinet.size}
              />

              <Text style={[type.subtitle2, styles.sectionLabel]}>
                รายการที่จะจ่ายเข้าตู้ ({issueEpcCodes.length})
              </Text>
              {issueEpcCodes.length === 0 ? (
                <Text style={[type.body2, styles.sectionLabel]}>ยังไม่มีรายการ</Text>
              ) : (
                <View style={styles.chipRow}>
                  {issueEpcCodes.map((code) => (
                    <ScannedTagChip key={code} epc={code} onRemove={removeIssueEpc} />
                  ))}
                </View>
              )}

              {feedbackBlock}

              {submitting && issueRetrying ? (
                <Text style={[type.body2, styles.sectionLabel]}>
                  เน็ตช้า กำลังส่งซ้ำให้เอง — รอสักครู่ ไม่ต้องกดใหม่
                </Text>
              ) : null}

              <AppButton
                variant="filled"
                onPress={handleIssueConfirm}
                loading={submitting}
                disabled={submitting || issueEpcCodes.length === 0 || parFill.checking > 0 || verifying}
              >
                {parFill.checking > 0 || verifying ? 'กำลังตรวจผ้า…' : 'ยืนยันจ่ายผ้า'}
              </AppButton>
            </>
          )}

          <Portal>
            <Modal
              visible={overParConfirmVisible}
              onDismiss={() => setOverParConfirmVisible(false)}
              contentContainerStyle={styles.modalWrap}
            >
              <View style={styles.modalCard}>
                {/* รายการยาวได้ (หลายประเภท) — ให้เลื่อนเฉพาะเนื้อหา ปุ่มยืนยันอยู่ล่างเสมอ ไม่ตกขอบจอ */}
                <ScrollView
                  style={{ maxHeight: windowHeight * 0.6 }}
                  contentContainerStyle={styles.modalScrollContent}
                  persistentScrollbar
                >
                  {parFill.specialRows.length > 0 ? (
                    <>
                      <View style={styles.overParTitleRow}>
                        <MaterialCommunityIcons
                          name="star-four-points-outline"
                          size={22}
                          color={PAR_STATUS_META.special.color}
                        />
                        <Text style={[type.subtitle1, styles.modalTitle]}>เพิ่มผ้าเป็นกรณีพิเศษ</Text>
                      </View>
                      <View style={styles.reconList}>
                        {parFill.specialRows.map((row) => (
                          <View key={row.categoryId} style={styles.reconRow}>
                            <Text style={[type.body2, styles.reconCategory]} numberOfLines={1}>
                              {row.categoryName}
                            </Text>
                            <View style={[styles.lowStockBadge, { backgroundColor: PAR_STATUS_META.special.bg }]}>
                              <Text style={[type.caption, { color: PAR_STATUS_META.special.color }]}>
                                ตั้ง Par = {row.autoPar}
                              </Text>
                            </View>
                          </View>
                        ))}
                      </View>
                      <Text style={[type.body2, styles.stepHint]}>
                        ตู้นี้ไม่ได้ตั้งจำนวนผ้าประเภทนี้ไว้ ระบบจะตั้งจำนวนที่ต้องมี (Par) ให้อัตโนมัติตามจำนวนที่เติม
                        ครั้งนี้ และบันทึกว่าเป็นการเพิ่มกรณีพิเศษ ให้แอดมินตรวจสอบ/ยืนยันบนเว็บ
                      </Text>
                    </>
                  ) : null}
                  {parFill.overRows.length > 0 ? (
                    <>
                      <View style={styles.overParTitleRow}>
                        <MaterialCommunityIcons name="arrow-up-circle-outline" size={22} color={PAR_STATUS_META.over.color} />
                        <Text style={[type.subtitle1, styles.modalTitle]}>เติมเกิน Par</Text>
                      </View>
                      <View style={styles.reconList}>
                        {parFill.overRows.map((row) => (
                          <View key={row.categoryId} style={styles.reconRow}>
                            <Text style={[type.body2, styles.reconCategory]} numberOfLines={1}>
                              {row.categoryName}
                            </Text>
                            <Text style={[type.caption, styles.stepHint]}>
                              {row.after}/{row.par}
                            </Text>
                            <View style={[styles.lowStockBadge, { backgroundColor: PAR_STATUS_META.over.bg }]}>
                              <Text style={[type.caption, { color: PAR_STATUS_META.over.color }]}>เกิน {row.diff}</Text>
                            </View>
                          </View>
                        ))}
                      </View>
                      <Text style={[type.body2, styles.stepHint]}>
                        ถ้าตั้งใจเติมเผื่อ กดยืนยันได้เลย ระบบจะเก็บยอดที่เกินเป็นสถิติให้แอดมินใช้ปรับ Par
                        — หรือกลับไปเอาผ้าส่วนที่เกินออกจากรายการก่อน
                      </Text>
                    </>
                  ) : null}
                </ScrollView>
                <View style={styles.modalActions}>
                  <AppButton
                    variant="text"
                    onPress={() => setOverParConfirmVisible(false)}
                    style={styles.modalActionButton}
                  >
                    กลับไปแก้ไข
                  </AppButton>
                  <AppButton variant="filled" onPress={submitIssue} style={styles.modalActionButton}>
                    {parFill.overRows.length > 0 && parFill.specialRows.length > 0
                      ? 'ยืนยันจ่ายผ้า'
                      : parFill.overRows.length > 0
                        ? 'ยืนยันเติมเกิน'
                        : 'ยืนยันเพิ่มพิเศษ'}
                  </AppButton>
                </View>
              </View>
            </Modal>

            <Modal
              visible={issueManualVisible}
              onDismiss={() => setIssueManualVisible(false)}
              contentContainerStyle={styles.modalWrap}
            >
              <View style={styles.modalCard}>
                <Text style={[type.subtitle1, styles.modalTitle]}>วางรหัส EPC หลายรายการ</Text>
                <TextInput
                  mode="outlined"
                  value={issueBulkEpc}
                  onChangeText={setIssueBulkEpc}
                  placeholder={'เช่น\nEPC-0001\nEPC-0002'}
                  multiline
                  numberOfLines={5}
                  autoFocus
                  autoCapitalize="characters"
                  outlineColor={brand.grey[300]}
                  activeOutlineColor={brand.primary.main}
                  style={styles.modalBulkInput}
                />
                <View style={styles.modalActions}>
                  <AppButton
                    variant="text"
                    onPress={() => setIssueManualVisible(false)}
                    style={styles.modalActionButton}
                  >
                    ยกเลิก
                  </AppButton>
                  <AppButton
                    variant="filled"
                    onPress={() => {
                      addIssueBulkEpcs();
                      setIssueManualVisible(false);
                    }}
                    disabled={!issueBulkEpc.trim()}
                    style={styles.modalActionButton}
                  >
                    เพิ่ม
                  </AppButton>
                </View>
              </View>
            </Modal>
          </Portal>
        </AppCard>
      ) : null}

      {mode === 'receive' ? (
        <AppCard style={styles.scanCard}>
          <View style={styles.stepHeaderRow}>
            <Text style={[type.subtitle2, styles.sectionLabel, styles.stepTitle]}>รหัส EPC</Text>
            <ScannerInput
              value={epc}
              onChangeText={setEpc}
              onSubmit={submitReceive}
              variant="button"
            />
          </View>

          {hasRfidDevice ? (
            <TriggerScanStatus
              status={rfidStatus}
              errorMessage={rfidErrorMessage}
              triggerActive={triggerActive}
              verifying={verifying}
              verifyError={verifyError}
              busy={submitting}
              busyLabel="กำลังบันทึกรับคืน..."
              idleLabel="เหนี่ยวปุ่มไกที่ตัวเครื่องเพื่อรับผ้าคืน"
            />
          ) : null}

          {feedbackBlock}

          <AppButton
            variant="filled"
            onPress={() => submitReceive()}
            loading={submitting}
            disabled={submitting}
          >
            ยืนยันรับผ้าคืน
          </AppButton>
        </AppCard>
      ) : null}

      {recent.length > 0 ? (
        <View style={styles.historySection}>
          <Text style={[type.subtitle2, styles.sectionLabel]}>รายการล่าสุด</Text>
          {recent.map((entry) => (
            <AppCard key={`${entry.epcCode}-${entry.at}`} style={styles.historyCard}>
              <Text style={[type.body2, styles.historyEpc]}>{entry.epcCode}</Text>
              <Text style={[type.caption, styles.sectionLabel]}>
                {entry.mode === 'issue' ? 'จ่ายไปวอร์ด' : 'รับคืน'} → {entry.status}
              </Text>
            </AppCard>
          ))}
        </View>
      ) : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  historyLink: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    gap: 6,
    paddingVertical: 4,
  },
  historyLinkText: {
    color: brand.primary.dark,
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: brand.grey[100],
    borderRadius: radius.sm,
    padding: 4,
    gap: 4,
  },
  segmentItem: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: radius.sm - 2,
    alignItems: 'center',
  },
  segmentItemActive: {
    backgroundColor: '#FFFFFF',
  },
  segmentLabel: {
    color: brand.grey[500],
  },
  segmentLabelActive: {
    color: brand.primary.dark,
  },
  cabinetCard: {
    gap: 10,
  },
  sectionLabel: {
    color: brand.grey[600],
  },
  dropdown: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 58,
    paddingHorizontal: 16,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: brand.grey[300],
    backgroundColor: '#FFFFFF',
  },
  dropdownText: {
    flex: 1,
    color: brand.grey[800],
  },
  dropdownPlaceholder: {
    color: brand.grey[400],
  },
  dropdownMenu: {
    marginTop: 4,
  },
  auditCard: {
    gap: 12,
  },
  stepHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: brand.primary.main,
  },
  stepBadgeLocked: {
    backgroundColor: brand.grey[400],
  },
  stepBadgeText: {
    color: '#FFFFFF',
  },
  stepTitle: {
    color: brand.grey[800],
    flex: 1,
  },
  stepHint: {
    color: brand.grey[500],
  },
  // "ไม่ค่อยได้ใช้งาน" ตามที่ผู้ใช้บอก — ทั้งช่องรหัส EPC เดี่ยว (ScannerInput variant="button")
  // และตัวกระตุ้นกรอกเองของขั้นตรวจนับตู้ผ้านี้ ใช้ปุ่มเล็กหลบมุมแบบเดียวกันตั้งใจให้คู่กัน
  cornerEntryButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: brand.grey[300],
    backgroundColor: brand.grey[100],
  },
  modalWrap: {
    paddingHorizontal: 24,
  },
  modalCard: {
    backgroundColor: surface.card,
    borderRadius: radius.card,
    padding: 20,
    gap: 16,
    ...shadow.raised,
  },
  modalScrollContent: {
    gap: 16,
  },
  modalTitle: {
    color: brand.grey[800],
  },
  overParTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modalBulkInput: {
    backgroundColor: '#FFFFFF',
    minHeight: 110,
    // วาง EPC ยาว ๆ แล้วช่องไม่ยืดจนดันปุ่ม "เพิ่ม" ตกขอบจอ — เลื่อนในช่องแทน
    maxHeight: 200,
    borderRadius: radius.sm,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
  },
  modalActionButton: {
    flex: 1,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  error: {
    color: brand.error.main,
  },
  resultCard: {
    gap: 12,
  },
  reconList: {
    gap: 8,
  },
  reconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: radius.sm,
    backgroundColor: brand.grey[100],
  },
  reconCategory: {
    flex: 1,
    color: brand.grey[800],
  },
  reconCategoryWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  reconCategoryName: {
    flexShrink: 1,
    color: brand.grey[800],
  },
  reconQty: {
    color: brand.grey[700],
  },
  reconQtyLow: {
    color: brand.warning.dark,
  },
  lowStockBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: alpha(brand.warning.main, 0.16),
  },
  lowStockText: {
    color: brand.warning.dark,
  },
  anomalySection: {
    gap: 8,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: brand.grey[200],
  },
  anomalyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  anomalyHeaderText: {
    color: brand.error.dark,
    flex: 1,
  },
  anomalyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: radius.sm,
    backgroundColor: alpha(brand.error.main, 0.06),
  },
  anomalyInfo: {
    flex: 1,
    gap: 4,
  },
  anomalyEpc: {
    color: brand.grey[800],
  },
  anomalyMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  anomalyMeta: {
    color: brand.grey[500],
    flexShrink: 1,
  },
  transferButton: {
    alignSelf: 'center',
  },
  transferButtonContent: {
    minHeight: 40,
    paddingHorizontal: 4,
  },
  transferButtonLabel: {
    fontSize: 13,
  },
  scanCard: {
    gap: 12,
  },
  scanCardLocked: {
    opacity: 0.5,
  },
  feedback: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: radius.sm,
  },
  feedbackText: {
    flex: 1,
  },
  historySection: {
    gap: 8,
  },
  historyCard: {
    padding: 12,
    gap: 2,
  },
  historyEpc: {
    color: brand.grey[800],
  },
});
