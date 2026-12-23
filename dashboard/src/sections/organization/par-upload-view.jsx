'use client';

import { useRef, useMemo, useState } from 'react';

import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Alert from '@mui/material/Alert';
import Table from '@mui/material/Table';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import Avatar from '@mui/material/Avatar';
import Tooltip from '@mui/material/Tooltip';
import Checkbox from '@mui/material/Checkbox';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import { useTheme } from '@mui/material/styles';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import CardHeader from '@mui/material/CardHeader';
import LoadingButton from '@mui/lab/LoadingButton';
import DialogTitle from '@mui/material/DialogTitle';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import TableContainer from '@mui/material/TableContainer';
import LinearProgress from '@mui/material/LinearProgress';
import FormControlLabel from '@mui/material/FormControlLabel';

import { useClientPagination } from 'src/hooks/use-client-pagination';

import { fDateTime } from 'src/utils/format-time';
import { sanitizeFileName } from 'src/utils/export-excel';
import { XLSX_STYLE, downloadXlsx, readSpreadsheet } from 'src/utils/xlsx';

import { varAlpha } from 'src/theme/styles';
import {
  fetchCurrentPar,
  uploadParVersion,
  useGetParVersions,
  rollbackParVersion,
  useGetParVersionDetail,
} from 'src/actions/parVersions';

import { Label } from 'src/components/label';
import { toast } from 'src/components/snackbar';
import { Iconify } from 'src/components/iconify';
import { Scrollbar } from 'src/components/scrollbar';
import { TablePaginationBar } from 'src/components/table';
import { EmptyContent } from 'src/components/empty-content';

import { cabinetLabel } from 'src/sections/ward-outstanding/ward-outstanding-utils';

// ----------------------------------------------------------------------
// แท็บ "อัปเดต Par ด้วยไฟล์ Excel" (หน้าโครงสร้างโรงพยาบาล)
//   1) ดาวน์โหลดเทมเพลต — ทุกตู้ × ประเภทผ้า พร้อม "Par เดิม" (+ เลือกได้ว่าจะรวมประเภทที่ยังไม่ตั้ง Par)
//   2) แก้คอลัมน์ "Par ใหม่ (maximum)" -> อัปโหลดกลับ -> ดูตัวอย่างการเปลี่ยนแปลง -> ยืนยัน = 1 เวอร์ชัน
//   3) ประวัติเวอร์ชัน — ดูรายละเอียด / ย้อนกลับเป็นเวอร์ชันไหนก็ได้ (การย้อนก็เป็นเวอร์ชันใหม่ ย้อนกลับได้อีก)
// ----------------------------------------------------------------------

// หัวคอลัมน์ในเทมเพลต — ตอนอ่านไฟล์หาคอลัมน์จากชื่อหัว (ผู้ใช้สลับ/เพิ่มคอลัมน์เองได้)
const COL = {
  cabinetId: 'รหัสตู้',
  categoryId: 'รหัสประเภทผ้า',
  building: 'ตึก',
  floor: 'ชั้น',
  ward: 'แผนก',
  cabinet: 'ตู้',
  group: 'หมวดหมู่',
  category: 'ประเภทผ้า',
  oldPar: 'Par เดิม',
  newPar: 'Par ใหม่ (maximum)',
  note: 'หมายเหตุ',
};

const ACTION_META = {
  BASELINE: { label: 'ค่าตั้งต้น', color: 'default', icon: 'solar:flag-bold-duotone' },
  UPLOAD: { label: 'อัปโหลดไฟล์', color: 'primary', icon: 'solar:upload-bold-duotone' },
  ROLLBACK: { label: 'ย้อนเวอร์ชัน', color: 'warning', icon: 'solar:history-bold-duotone' },
};

const CHANGE_META = {
  ADD: { label: 'เพิ่ม', color: 'success' },
  UPDATE: { label: 'แก้', color: 'info' },
  REMOVE: { label: 'ลบ', color: 'error' },
};

const fNum = (n) => Number(n ?? 0).toLocaleString('th-TH');
const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

// ---------- อ่านไฟล์ที่อัปโหลด -> แถวที่กรอก Par ใหม่ ----------
function parseParSheets(sheets) {
  const isHeader = (row) =>
    (row ?? []).some((c) => norm(c) === COL.cabinetId) &&
    (row ?? []).some((c) => norm(c).startsWith('Par ใหม่'));
  const located = sheets
    .map((sheet) => ({ sheet, headerIdx: sheet.rows.findIndex(isHeader) }))
    .find((x) => x.headerIdx >= 0);
  if (!located) {
    throw new Error(
      `ไม่พบตารางเทมเพลตในไฟล์ — ต้องมีคอลัมน์ "${COL.cabinetId}" และ "${COL.newPar}" (ดาวน์โหลดเทมเพลตจากระบบก่อน)`
    );
  }
  const { sheet, headerIdx } = located;
  const header = sheet.rows[headerIdx].map(norm);
  const idx = {
    cabinetId: header.indexOf(COL.cabinetId),
    categoryId: header.indexOf(COL.categoryId),
    newPar: header.findIndex((h) => h.startsWith('Par ใหม่')),
  };
  if (idx.categoryId < 0) throw new Error(`ไม่พบคอลัมน์ "${COL.categoryId}" ในไฟล์`);

  const rows = [];
  const errors = [];
  let blank = 0;
  sheet.rows.slice(headerIdx + 1).forEach((row, i) => {
    const rowNo = headerIdx + 2 + i; // เลขแถวจริงใน Excel
    const rawCab = row?.[idx.cabinetId];
    const rawCat = row?.[idx.categoryId];
    const parText = norm(row?.[idx.newPar]);
    if (parText === '') {
      if (norm(rawCab) || norm(rawCat)) blank += 1;
      return;
    }
    const cabinetId = Number(rawCab);
    const fabricCategoryId = Number(rawCat);
    const parLevelQty = Number(parText.replace(/,/g, ''));
    if (
      !Number.isInteger(cabinetId) ||
      cabinetId <= 0 ||
      !Number.isInteger(fabricCategoryId) ||
      fabricCategoryId <= 0
    ) {
      errors.push({ rowNo, message: `แถว ${rowNo}: ไม่มีรหัสตู้ / รหัสประเภทผ้า ที่ถูกต้อง` });
      return;
    }
    if (!Number.isInteger(parLevelQty) || parLevelQty < 0) {
      errors.push({
        rowNo,
        message: `แถว ${rowNo}: Par ใหม่ "${parText}" ต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป`,
      });
      return;
    }
    rows.push({ rowNo, cabinetId, fabricCategoryId, parLevelQty });
  });
  return { sheetName: sheet.name, rows, errors, blank };
}

// ---------- สร้างไฟล์เทมเพลต ----------
function buildTemplate(data, { includeAll }) {
  const levelByKey = new Map(data.levels.map((l) => [`${l.cabinetId}:${l.fabricCategoryId}`, l]));
  const categories = [...data.categories].sort(
    (a, b) => (a.groupName ?? '').localeCompare(b.groupName ?? '', 'th') || a.name.localeCompare(b.name, 'th')
  );

  const rows = [];
  data.cabinets.forEach((cab) => {
    categories.forEach((cat) => {
      const level = levelByKey.get(`${cab.id}:${cat.id}`);
      if (!level && !includeAll) return;
      rows.push([
        cab.id,
        cat.id,
        cab.buildingName ?? '',
        cab.floorName ?? '',
        cab.wardName ?? '',
        cab.name,
        cat.groupName ?? '',
        cat.name,
        level ? level.parLevelQty : '',
        '',
        level?.isSpecialPending ? 'ผ้าเพิ่มพิเศษ (รอยืนยัน)' : '',
      ]);
    });
  });

  const lockedHeader = (header, width) => ({ header, width, style: XLSX_STYLE.locked });
  const versionText = data.latestVersionNo ? `อ้างอิง Par เวอร์ชัน ${data.latestVersionNo}` : 'ยังไม่เคยอัปโหลดไฟล์ Par';

  return [
    {
      name: 'Par',
      preRows: [
        { values: ['เทมเพลตอัปเดต Par (จำนวนผ้าที่ต้องมี / maximum) รายตู้'], style: XLSX_STYLE.title, height: 26 },
        {
          values: [
            `ดาวน์โหลดเมื่อ ${fDateTime(new Date())} · ${versionText} — กรอกเฉพาะช่องสีเหลือง "${COL.newPar}" ที่ต้องการเปลี่ยน · เว้นว่าง = ไม่เปลี่ยน · 0 = เอาประเภทนี้ออกจากตู้ · ห้ามแก้คอลัมน์สีเทา`,
          ],
          style: XLSX_STYLE.note,
          height: 36,
        },
      ],
      columns: [
        lockedHeader(COL.cabinetId, 10),
        lockedHeader(COL.categoryId, 13),
        { header: COL.building, width: 18 },
        { header: COL.floor, width: 12 },
        { header: COL.ward, width: 22 },
        { header: COL.cabinet, width: 18 },
        { header: COL.group, width: 16 },
        { header: COL.category, width: 26 },
        lockedHeader(COL.oldPar, 11),
        { header: COL.newPar, width: 18, style: XLSX_STYLE.input },
        { header: COL.note, width: 24 },
      ],
      rows,
    },
    {
      name: 'วิธีใช้',
      freezeHeader: false,
      columns: [{ header: 'วิธีอัปเดต Par ด้วยไฟล์นี้', width: 110 }],
      rows: [
        ['1. แก้เฉพาะคอลัมน์ "Par ใหม่ (maximum)" (สีเหลือง) ของแถวที่ต้องการเปลี่ยน — แถวที่เว้นว่างไว้ ระบบจะไม่แตะ'],
        ['2. ใส่ 0 = เอา Par ของประเภทผ้านั้นออกจากตู้ (ตู้จะไม่ต้องมีผ้าประเภทนี้อีก)'],
        ['3. ต้องการเพิ่มประเภทผ้าให้ตู้ที่ยังไม่ได้ตั้ง: เพิ่มแถวใหม่ ใส่ "รหัสตู้" + "รหัสประเภทผ้า" (ดูจากชีต รายชื่อตู้ / รายชื่อประเภทผ้า) แล้วกรอก Par ใหม่'],
        ['   หรือตอนดาวน์โหลดเทมเพลต ให้ติ๊ก "รวมประเภทผ้าที่ยังไม่ได้ตั้ง Par" เพื่อให้มีแถวครบทุกตู้ × ทุกประเภท'],
        ['4. ห้ามแก้ "รหัสตู้" / "รหัสประเภทผ้า" ของแถวเดิม (ระบบใช้รหัสจับคู่ ไม่ได้ใช้ชื่อ)'],
        ['5. บันทึกไฟล์เป็น .xlsx แล้วอัปโหลดกลับที่หน้า โครงสร้างโรงพยาบาล › อัปเดต Par ด้วยไฟล์ — ระบบแสดงรายการที่จะเปลี่ยนให้ตรวจก่อนกดยืนยัน'],
        ['6. ทุกครั้งที่ยืนยัน ระบบเก็บเป็นเวอร์ชันใหม่ ย้อนกลับไปเวอร์ชันก่อนหน้าได้ที่ "ประวัติเวอร์ชัน Par"'],
      ],
    },
    {
      name: 'รายชื่อตู้',
      columns: [
        { header: COL.cabinetId, width: 10 },
        { header: COL.building, width: 18 },
        { header: COL.floor, width: 12 },
        { header: COL.ward, width: 22 },
        { header: COL.cabinet, width: 18 },
      ],
      rows: data.cabinets.map((c) => [c.id, c.buildingName ?? '', c.floorName ?? '', c.wardName ?? '', c.name]),
    },
    {
      name: 'รายชื่อประเภทผ้า',
      columns: [
        { header: COL.categoryId, width: 13 },
        { header: COL.group, width: 18 },
        { header: COL.category, width: 30 },
      ],
      rows: categories.map((c) => [c.id, c.groupName ?? '', c.name]),
    },
  ];
}

// ---------- ตารางรายการเปลี่ยนแปลง ----------
function ChangesTable({ changes, maxHeight = 420 }) {
  const { pageRows, pagination } = useClientPagination(changes, { defaultRowsPerPage: 50 });
  if (changes.length === 0) {
    return <EmptyContent title="ไม่มี Par ที่เปลี่ยนแปลง" sx={{ py: 4 }} slotProps={{ img: { maxWidth: 80 } }} />;
  }
  return (
    <>
      <Scrollbar sx={{ maxHeight }}>
        <TableContainer sx={{ minWidth: 640 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell>รายการ</TableCell>
                <TableCell>ตึก › แผนก › ตู้</TableCell>
                <TableCell>ประเภทผ้า</TableCell>
                <TableCell align="right">Par เดิม</TableCell>
                <TableCell />
                <TableCell align="right">Par ใหม่</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pageRows.map((c) => (
                <TableRow key={`${c.cabinetId}:${c.fabricCategoryId}`} hover>
                  <TableCell>
                    <Label color={CHANGE_META[c.type].color}>{CHANGE_META[c.type].label}</Label>
                  </TableCell>
                  <TableCell>
                    {[c.buildingName, c.wardName, cabinetLabel(c.cabinetName)].filter(Boolean).join(' › ')}
                  </TableCell>
                  <TableCell>{c.categoryName}</TableCell>
                  <TableCell align="right" sx={{ color: 'text.secondary' }}>
                    {c.fromQty == null ? '—' : fNum(c.fromQty)}
                  </TableCell>
                  <TableCell align="center" sx={{ color: 'text.disabled', px: 0 }}>
                    →
                  </TableCell>
                  <TableCell align="right">
                    <Typography variant="subtitle2" sx={{ color: c.toQty == null ? 'error.main' : 'text.primary' }}>
                      {c.toQty == null ? 'เอาออก' : fNum(c.toQty)}
                    </Typography>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Scrollbar>
      <TablePaginationBar {...pagination} rowsPerPageOptions={[50, 100, 200]} />
    </>
  );
}

function SummaryChips({ summary }) {
  return (
    <Stack direction="row" flexWrap="wrap" gap={1}>
      <Chip color="success" variant="soft" label={`เพิ่ม ${fNum(summary.added)}`} />
      <Chip color="info" variant="soft" label={`แก้จำนวน ${fNum(summary.updated)}`} />
      <Chip color="error" variant="soft" label={`เอาออก ${fNum(summary.removed)}`} />
    </Stack>
  );
}

// ---------- dialog ตรวจก่อนยืนยัน (ทั้งอัปโหลด / ย้อนเวอร์ชัน) ----------
function PreviewDialog({ preview, onClose, onConfirm, confirming }) {
  const theme = useTheme();
  const [note, setNote] = useState('');
  if (!preview) return null;
  const { title, result, parseErrors = [], blank = 0, mode } = preview;
  const errors = [...parseErrors, ...(result?.errors ?? [])];
  const canConfirm = errors.length === 0 && (result?.changes?.length ?? 0) > 0;

  return (
    <Dialog open onClose={confirming ? undefined : onClose} fullWidth maxWidth="md">
      <DialogTitle>{title}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {result && <SummaryChips summary={result.summary} />}
          {blank > 0 && mode === 'upload' && (
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              แถวที่เว้นว่าง Par ใหม่ (ไม่เปลี่ยน) {fNum(blank)} แถว
            </Typography>
          )}
          {mode === 'rollback' && result?.skipped > 0 && (
            <Alert severity="info">
              ข้าม {fNum(result.skipped)} รายการของเวอร์ชันนั้นที่ตู้/ประเภทผ้าถูกลบไปแล้ว — ตู้ที่สร้างหลังเวอร์ชันนั้นไม่ถูกแตะ
            </Alert>
          )}
          {errors.length > 0 && (
            <Alert severity="error">
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                ไฟล์มีข้อผิดพลาด {fNum(errors.length)} แถว — แก้ไขแล้วอัปโหลดใหม่ (ยังไม่มีอะไรถูกบันทึก)
              </Typography>
              <Box component="ul" sx={{ m: 0, pl: 2.5, maxHeight: 160, overflow: 'auto' }}>
                {errors.slice(0, 100).map((e, i) => (
                  <li key={i}>{e.message}</li>
                ))}
              </Box>
            </Alert>
          )}
          {result && result.changes.length === 0 && errors.length === 0 && (
            <Alert severity="info">ไม่มี Par ที่เปลี่ยนจากค่าปัจจุบัน — ไม่ต้องบันทึกเวอร์ชันใหม่</Alert>
          )}
          {result && result.changes.length > 0 && (
            <Box sx={{ border: `1px solid ${theme.vars.palette.divider}`, borderRadius: 1.5, overflow: 'hidden' }}>
              <ChangesTable changes={result.changes} maxHeight={360} />
            </Box>
          )}
          {canConfirm && (
            <TextField
              size="small"
              label="หมายเหตุเวอร์ชัน (ไม่บังคับ)"
              placeholder="เช่น ปรับ Par ตามยอดใช้ไตรมาส 4"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              inputProps={{ maxLength: 500 }}
            />
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button color="inherit" onClick={onClose} disabled={confirming}>
          ยกเลิก
        </Button>
        <LoadingButton
          variant="contained"
          color={mode === 'rollback' ? 'warning' : 'primary'}
          loading={confirming}
          disabled={!canConfirm}
          onClick={() => onConfirm(note)}
        >
          {mode === 'rollback' ? 'ยืนยันย้อนเวอร์ชัน' : `ยืนยันอัปเดต Par (${fNum(result?.changes?.length)} รายการ)`}
        </LoadingButton>
      </DialogActions>
    </Dialog>
  );
}

function VersionDetailDialog({ hospitalId, versionId, onClose }) {
  const { version, versionLoading } = useGetParVersionDetail(hospitalId, versionId);
  const summary = useMemo(() => {
    const changes = version?.changes ?? [];
    return {
      added: changes.filter((c) => c.type === 'ADD').length,
      updated: changes.filter((c) => c.type === 'UPDATE').length,
      removed: changes.filter((c) => c.type === 'REMOVE').length,
    };
  }, [version]);

  return (
    <Dialog open={!!versionId} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ pr: 6 }}>
        Par เวอร์ชัน {version?.versionNo ?? ''}
        <IconButton onClick={onClose} sx={{ position: 'absolute', top: 12, right: 12 }}>
          <Iconify icon="mingcute:close-line" />
        </IconButton>
      </DialogTitle>
      {versionLoading && <LinearProgress sx={{ height: 2 }} />}
      {version && (
        <DialogContent dividers>
          <Stack spacing={1.5}>
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              {ACTION_META[version.action]?.label} · {fDateTime(version.createdAt)} · โดย {version.userName}
              {version.fileName ? ` · ไฟล์ ${version.fileName}` : ''}
            </Typography>
            {version.note && <Typography variant="body2">หมายเหตุ: {version.note}</Typography>}
            <Typography variant="body2">
              Par ทั้งโรงพยาบาลหลังเวอร์ชันนี้: <b>{fNum(version.levelCount)}</b> รายการ (ตู้ × ประเภทผ้า)
            </Typography>
            {version.action === 'BASELINE' ? (
              <Alert severity="info">
                ค่าตั้งต้น = Par ก่อนอัปโหลดไฟล์ครั้งแรก ระบบเก็บให้อัตโนมัติ เพื่อย้อนกลับไปค่าเดิมได้
              </Alert>
            ) : (
              <>
                <SummaryChips summary={summary} />
                <ChangesTable changes={version.changes} />
              </>
            )}
          </Stack>
        </DialogContent>
      )}
    </Dialog>
  );
}

// ----------------------------------------------------------------------

export function ParUploadView({ hospitalId, hospitalName, canEdit }) {
  const theme = useTheme();
  const fileRef = useRef(null);
  const [includeAll, setIncludeAll] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [preview, setPreview] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [dragOver, setDragOver] = useState(false);

  const { versions, versionsLoading, refreshVersions } = useGetParVersions(hospitalId);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const data = await fetchCurrentPar(hospitalId);
      if (!data.cabinets.length) {
        toast.error('ยังไม่มีตู้ผ้าในโรงพยาบาลนี้');
        return;
      }
      const sheets = buildTemplate(data, { includeAll });
      const rowCount = sheets[0].rows.length;
      downloadXlsx(
        sanitizeFileName(`เทมเพลต-Par-${hospitalName || 'โรงพยาบาล'}-${new Date().toISOString().slice(0, 10)}`),
        sheets
      );
      toast.success(`ดาวน์โหลดเทมเพลตแล้ว (${fNum(rowCount)} แถว)`);
    } catch (error) {
      toast.error(error?.message || 'ดาวน์โหลดเทมเพลตไม่สำเร็จ');
    } finally {
      setDownloading(false);
    }
  };

  const handleFile = async (file) => {
    if (!file) return;
    setChecking(true);
    try {
      const sheets = await readSpreadsheet(file);
      const parsed = parseParSheets(sheets);
      if (parsed.rows.length === 0 && parsed.errors.length === 0) {
        toast.info('ไฟล์นี้ไม่มีแถวที่กรอก "Par ใหม่" — ไม่มีอะไรต้องอัปเดต');
        return;
      }
      let result = null;
      if (parsed.rows.length > 0) {
        result = await uploadParVersion(hospitalId, { rows: parsed.rows, fileName: file.name, dryRun: true });
      }
      setPreview({
        mode: 'upload',
        title: `ตรวจไฟล์ "${file.name}" ก่อนอัปเดต Par`,
        fileName: file.name,
        rows: parsed.rows,
        parseErrors: parsed.errors,
        blank: parsed.blank,
        result: result ?? { summary: { added: 0, updated: 0, removed: 0 }, changes: [], errors: [] },
      });
    } catch (error) {
      toast.error(error?.message || 'อ่านไฟล์ไม่สำเร็จ');
    } finally {
      setChecking(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleRollbackPreview = async (version) => {
    setChecking(true);
    try {
      const result = await rollbackParVersion(hospitalId, version.id, { dryRun: true });
      setPreview({
        mode: 'rollback',
        versionId: version.id,
        title: `ย้อน Par กลับเป็นเวอร์ชัน ${version.versionNo} — รายการที่จะเปลี่ยนจากค่าปัจจุบัน`,
        result,
      });
    } catch (error) {
      toast.error(error?.message || 'ตรวจการย้อนเวอร์ชันไม่สำเร็จ');
    } finally {
      setChecking(false);
    }
  };

  const handleConfirm = async (note) => {
    setConfirming(true);
    try {
      const result =
        preview.mode === 'upload'
          ? await uploadParVersion(hospitalId, {
              rows: preview.rows,
              fileName: preview.fileName,
              note: note || null,
              dryRun: false,
            })
          : await rollbackParVersion(hospitalId, preview.versionId, { note: note || null, dryRun: false });
      toast.success(`อัปเดต Par แล้ว — บันทึกเป็นเวอร์ชัน ${result.versionNo} (${fNum(result.changes.length)} รายการ)`);
      setPreview(null);
      refreshVersions();
    } catch (error) {
      toast.error(error?.message || 'บันทึกไม่สำเร็จ');
    } finally {
      setConfirming(false);
    }
  };

  return (
    <Stack spacing={3}>
      <Box sx={{ gap: 3, display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)' } }}>
        <Card sx={{ p: 3 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
            <Avatar sx={{ bgcolor: 'primary.lighter', color: 'primary.darker' }}>
              <Iconify icon="solar:download-minimalistic-bold-duotone" />
            </Avatar>
            <Box>
              <Typography variant="overline" sx={{ color: 'text.disabled' }}>
                ขั้นตอนที่ 1
              </Typography>
              <Typography variant="h6">ดาวน์โหลดเทมเพลต (Par เดิม)</Typography>
            </Box>
          </Stack>
          <Typography variant="body2" sx={{ color: 'text.secondary', mb: 2 }}>
            ไฟล์ Excel (.xlsx) แถวละ 1 ตู้ × 1 ประเภทผ้า พร้อม <b>Par เดิม</b> ของทุกตู้ — แก้เฉพาะคอลัมน์สีเหลือง{' '}
            <b>&quot;Par ใหม่ (maximum)&quot;</b> เว้นว่าง = ไม่เปลี่ยน, 0 = เอาประเภทนั้นออกจากตู้
          </Typography>
          <FormControlLabel
            control={<Checkbox checked={includeAll} onChange={(e) => setIncludeAll(e.target.checked)} />}
            label={
              <Typography variant="body2">
                รวมประเภทผ้าที่ตู้ยังไม่ได้ตั้ง Par ด้วย (ทุกตู้ × ทุกประเภท — ใช้ตอนต้องการเพิ่มประเภทใหม่ให้หลายตู้)
              </Typography>
            }
            sx={{ mb: 2, alignItems: 'flex-start', '& .MuiCheckbox-root': { pt: 0.25 } }}
          />
          <LoadingButton
            fullWidth
            size="large"
            variant="contained"
            loading={downloading}
            onClick={handleDownload}
            startIcon={<Iconify icon="vscode-icons:file-type-excel" />}
          >
            ดาวน์โหลดเทมเพลต Excel
          </LoadingButton>
        </Card>

        <Card sx={{ p: 3, opacity: canEdit ? 1 : 0.6 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
            <Avatar sx={{ bgcolor: 'success.lighter', color: 'success.darker' }}>
              <Iconify icon="solar:upload-minimalistic-bold-duotone" />
            </Avatar>
            <Box>
              <Typography variant="overline" sx={{ color: 'text.disabled' }}>
                ขั้นตอนที่ 2
              </Typography>
              <Typography variant="h6">อัปโหลดไฟล์ที่แก้ Par ใหม่แล้ว</Typography>
            </Box>
          </Stack>
          <input
            ref={fileRef}
            type="file"
            hidden
            accept=".xlsx,.csv,.xml,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => handleFile(e.target.files?.[0])}
          />
          <Box
            role="button"
            tabIndex={0}
            onClick={() => canEdit && !checking && fileRef.current?.click()}
            onKeyDown={(e) => e.key === 'Enter' && canEdit && fileRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              if (canEdit) setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (canEdit) handleFile(e.dataTransfer.files?.[0]);
            }}
            sx={{
              py: 4,
              px: 2,
              textAlign: 'center',
              borderRadius: 2,
              cursor: canEdit ? 'pointer' : 'not-allowed',
              border: `2px dashed ${dragOver ? theme.vars.palette.success.main : theme.vars.palette.divider}`,
              bgcolor: dragOver ? varAlpha(theme.vars.palette.success.mainChannel, 0.08) : 'background.neutral',
              transition: theme.transitions.create(['border-color', 'background-color']),
            }}
          >
            {checking ? (
              <Stack spacing={1} alignItems="center">
                <LinearProgress sx={{ width: 200 }} />
                <Typography variant="body2">กำลังตรวจไฟล์…</Typography>
              </Stack>
            ) : (
              <Stack spacing={1} alignItems="center">
                <Iconify icon="solar:cloud-upload-bold-duotone" width={44} sx={{ color: 'success.main' }} />
                <Typography variant="subtitle1">ลากไฟล์มาวาง หรือคลิกเพื่อเลือกไฟล์</Typography>
                <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                  .xlsx (บันทึกจาก Excel) · ระบบจะแสดงรายการที่จะเปลี่ยนให้ตรวจก่อนกดยืนยัน
                </Typography>
              </Stack>
            )}
          </Box>
          {!canEdit && (
            <Typography variant="caption" sx={{ display: 'block', mt: 1.5, color: 'text.secondary' }}>
              บัญชีนี้ไม่มีสิทธิ์แก้ไขโครงสร้างโรงพยาบาล — อัปโหลด / ย้อนเวอร์ชันไม่ได้
            </Typography>
          )}
        </Card>
      </Box>

      <Card>
        <CardHeader
          avatar={
            <Avatar sx={{ bgcolor: 'warning.lighter', color: 'warning.darker' }}>
              <Iconify icon="solar:history-bold-duotone" />
            </Avatar>
          }
          title="ประวัติเวอร์ชัน Par"
          subheader="ทุกครั้งที่อัปโหลด / ย้อนเวอร์ชัน = 1 เวอร์ชัน · ย้อนกลับไปเวอร์ชันไหนก็ได้ (Par ที่แก้ในกล่องจำนวนผ้าที่ต้องมีหลังเวอร์ชันนั้นจะถูกแทนที่ด้วย)"
          action={
            <Tooltip title="รีเฟรช">
              <IconButton onClick={() => refreshVersions()}>
                <Iconify icon="solar:refresh-bold-duotone" />
              </IconButton>
            </Tooltip>
          }
        />
        {versionsLoading ? (
          <LinearProgress sx={{ m: 3 }} />
        ) : versions.length === 0 ? (
          <EmptyContent
            title="ยังไม่มีเวอร์ชัน"
            description="อัปโหลดไฟล์ครั้งแรก ระบบจะเก็บ Par เดิมเป็น 'ค่าตั้งต้น' ไว้ให้ย้อนกลับได้อัตโนมัติ"
            sx={{ py: 6 }}
          />
        ) : (
          <Scrollbar>
            <TableContainer sx={{ minWidth: 860, mt: 1 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>เวอร์ชัน</TableCell>
                    <TableCell>ประเภท</TableCell>
                    <TableCell>ไฟล์ / หมายเหตุ</TableCell>
                    <TableCell align="center">เปลี่ยนแปลง</TableCell>
                    <TableCell align="right">Par ทั้งหมด</TableCell>
                    <TableCell>โดย / เมื่อ</TableCell>
                    <TableCell align="right" />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {versions.map((v) => {
                    const meta = ACTION_META[v.action] ?? ACTION_META.UPLOAD;
                    return (
                      <TableRow key={v.id} hover>
                        <TableCell>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Typography variant="subtitle1">v{v.versionNo}</Typography>
                            {v.isCurrent && <Label color="success" variant="filled">ใช้งานอยู่</Label>}
                          </Stack>
                        </TableCell>
                        <TableCell>
                          <Label color={meta.color} startIcon={<Iconify icon={meta.icon} />}>
                            {meta.label}
                            {v.action === 'ROLLBACK' && v.rollbackToVersionNo ? ` → v${v.rollbackToVersionNo}` : ''}
                          </Label>
                        </TableCell>
                        <TableCell sx={{ maxWidth: 280 }}>
                          {v.fileName && (
                            <Typography variant="body2" noWrap>
                              <Iconify icon="vscode-icons:file-type-excel" width={16} sx={{ mr: 0.5, verticalAlign: '-3px' }} />
                              {v.fileName}
                            </Typography>
                          )}
                          {v.note && (
                            <Typography variant="caption" sx={{ color: 'text.secondary' }} component="div" noWrap>
                              {v.note}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>
                          {v.action === 'BASELINE' ? (
                            <Typography variant="caption" sx={{ color: 'text.disabled' }}>
                              Par เดิมก่อนอัปโหลดครั้งแรก
                            </Typography>
                          ) : (
                            <Stack direction="row" spacing={0.5} justifyContent="center">
                              <Label color="success">+{fNum(v.addedCount)}</Label>
                              <Label color="info">~{fNum(v.updatedCount)}</Label>
                              <Label color="error">−{fNum(v.removedCount)}</Label>
                            </Stack>
                          )}
                        </TableCell>
                        <TableCell align="right">{fNum(v.levelCount)}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          <Typography variant="body2">{v.userName}</Typography>
                          <Typography variant="caption" sx={{ color: 'text.disabled' }}>
                            {fDateTime(v.createdAt)}
                          </Typography>
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          <Button size="small" color="inherit" onClick={() => setDetailId(v.id)}>
                            รายละเอียด
                          </Button>
                          {canEdit && !v.isCurrent && (
                            <Button
                              size="small"
                              color="warning"
                              disabled={checking}
                              onClick={() => handleRollbackPreview(v)}
                              startIcon={<Iconify icon="solar:restart-bold" width={16} />}
                            >
                              ย้อนเป็นเวอร์ชันนี้
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </Scrollbar>
        )}
      </Card>

      <PreviewDialog
        key={preview ? `${preview.mode}-${preview.versionId ?? preview.fileName}` : 'none'}
        preview={preview}
        confirming={confirming}
        onClose={() => setPreview(null)}
        onConfirm={handleConfirm}
      />

      <VersionDetailDialog hospitalId={hospitalId} versionId={detailId} onClose={() => setDetailId(null)} />
    </Stack>
  );
}
