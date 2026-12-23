'use client';

import dayjs from 'dayjs';
import { useMemo, useState, Fragment, useEffect } from 'react';

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Tabs from '@mui/material/Tabs';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import Collapse from '@mui/material/Collapse';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import { useTheme } from '@mui/material/styles';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import Autocomplete from '@mui/material/Autocomplete';
import ToggleButton from '@mui/material/ToggleButton';
import useMediaQuery from '@mui/material/useMediaQuery';
import TableContainer from '@mui/material/TableContainer';
import LinearProgress from '@mui/material/LinearProgress';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';

import { useSocketEvent } from 'src/hooks/use-socket-event';
import { useClientPagination } from 'src/hooks/use-client-pagination';

import { fDateTime } from 'src/utils/format-time';
import { exportSheetsToExcel } from 'src/utils/export-excel';

import { useGetAuditRounds, useGetAuditRoundItems } from 'src/actions/wardOutstanding';

import { Label } from 'src/components/label';
import { Iconify } from 'src/components/iconify';
import { StatCard } from 'src/components/stat-card';
import { Scrollbar } from 'src/components/scrollbar';
import { TablePaginationBar } from 'src/components/table';
import { EmptyContent } from 'src/components/empty-content';

import { EpcCell, FabricTagTable } from 'src/sections/fabric/fabric-tag-table';
import { STATUS_LABEL, STATUS_COLOR } from 'src/sections/fabric/fabric-constants';

import { cabinetPathLabel } from './outstanding-items-dialog';
import { fAge, fNumber, buildOutstandingTree } from './ward-outstanding-utils';

// ----------------------------------------------------------------------

// แท็บ "ประวัติการสแกนก่อนเติมผ้า" (หน้า สรุปจำนวนผ้าจ่ายใช้งาน)
// 1 รอบ = ตรวจนับตู้ (สแกนตู้ก่อนเติม) 1 ครั้ง บน handheld + ผ้าที่เติมเข้าตู้ในรอบนั้น
// ดูได้ว่าแต่ละรอบ ก่อนเติมในตู้เหลือกี่ผืน เติมไปกี่ผืน หลังเติมมีกี่ผืน ไม่เจอในตู้กี่ผืน (-> ใช้งานที่วอร์ด)
// แยกรายประเภทผ้า + กดดูแท็กรายชิ้นของรอบ -> โปรไฟล์/ประวัติผ้า

const KIND_META = {
  FOUND: { label: 'สแกนเจอในตู้ (ก่อนเติม)', color: 'info' },
  FILLED: { label: 'เติมเข้าตู้', color: 'success' },
  TRANSFER: { label: 'โอนเข้าจากตู้อื่น', color: 'warning' },
};

function Num({ value, color, strong }) {
  if (value == null) return <Box component="span" sx={{ color: 'text.disabled' }}>—</Box>;
  return (
    <Box
      component="span"
      sx={{
        fontWeight: strong ? 700 : 500,
        color: value === 0 ? 'text.disabled' : color ? `${color}.main` : 'text.primary',
      }}
    >
      {fNumber(value)}
    </Box>
  );
}

function RoundItemsDialog({ open, onClose, hospitalId, round, place, categoriesById }) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('md'));
  const { items, itemsLoading } = useGetAuditRoundItems(hospitalId, open ? round?.roundId : null);
  const [kind, setKind] = useState('FOUND');

  useEffect(() => {
    if (open) setKind('FOUND');
  }, [open]);

  const counts = useMemo(() => {
    const c = { FOUND: 0, FILLED: 0, TRANSFER: 0 };
    items.forEach((i) => {
      c[i.kind] += 1;
    });
    return c;
  }, [items]);

  const rows = useMemo(
    () =>
      items
        .filter((i) => i.kind === kind)
        .map((i) => ({
          ...i,
          key: i.id,
          categoryName: categoriesById.get(i.fabricCategoryId)?.name ?? '—',
        })),
    [items, kind, categoriesById]
  );

  const columns = [
    { id: 'epc', label: 'รหัส EPC (แท็ก)', render: (r) => <EpcCell epc={r.epcCode} /> },
    { id: 'categoryName', label: 'ประเภทผ้า' },
    {
      id: 'time',
      label: 'เวลาสแกน',
      render: (r) => <Box sx={{ whiteSpace: 'nowrap' }}>{fDateTime(r.scannedAt)}</Box>,
    },
    { id: 'userName', label: 'ผู้สแกน' },
    {
      id: 'status',
      label: 'สถานะตอนนี้',
      render: (r) => (
        <Label color={STATUS_COLOR[r.currentStatus] || 'default'}>
          {STATUS_LABEL[r.currentStatus] ?? r.currentStatus}
        </Label>
      ),
    },
  ];

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" fullScreen={fullScreen}>
      <Box sx={{ px: 3, pt: 2.5, pb: 1, position: 'relative' }}>
        <IconButton onClick={onClose} sx={{ position: 'absolute', top: 12, right: 12 }}>
          <Iconify icon="mingcute:close-line" />
        </IconButton>
        <Typography variant="overline" sx={{ color: 'text.secondary' }}>
          แท็กรายชิ้นของรอบสแกนก่อนเติม
        </Typography>
        <Typography variant="h6" sx={{ pr: 6 }}>
          {place}
        </Typography>
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {round ? `${fDateTime(round.createdAt)} · โดย ${round.userName}` : ''}
        </Typography>
        <Tabs value={kind} onChange={(_, v) => setKind(v)} sx={{ mt: 1 }}>
          {Object.entries(KIND_META).map(([k, m]) => (
            <Tab key={k} value={k} label={`${m.label} (${fNumber(counts[k])})`} />
          ))}
        </Tabs>
      </Box>
      {itemsLoading && <LinearProgress sx={{ height: 2 }} />}
      <Box sx={{ pb: 1 }}>
        {!itemsLoading && (
          <FabricTagTable
            hospitalId={hospitalId}
            rows={rows}
            columns={columns}
            resetKey={kind}
            minWidth={640}
            emptyText="ไม่มีผ้าในกลุ่มนี้"
          />
        )}
      </Box>
    </Dialog>
  );
}

// ----------------------------------------------------------------------

export function AuditRoundsView({ hospitalId, request }) {
  const theme = useTheme();
  const [startDate, setStartDate] = useState(() => dayjs().subtract(6, 'day'));
  const [endDate, setEndDate] = useState(() => dayjs());
  const [cabinetId, setCabinetId] = useState(null);
  const [mode, setMode] = useState('rounds');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(() => new Set());
  const [itemsDialog, setItemsDialog] = useState({ open: false, round: null });

  // มาจากปุ่ม "ดูทุกรอบ" ของตู้ในแท็บสรุป -> กรองตู้นั้น ย้อนหลัง 30 วัน
  useEffect(() => {
    if (!request?.cabinetId) return;
    setCabinetId(request.cabinetId);
    setStartDate(dayjs().subtract(29, 'day'));
    setEndDate(dayjs());
    setMode('rounds');
  }, [request]);

  const { rounds, departments, cabinets, categories, truncated, roundsLoading, roundsValidating, refreshRounds } =
    useGetAuditRounds(hospitalId, {
      startDate: startDate?.format('YYYY-MM-DD'),
      endDate: endDate?.format('YYYY-MM-DD'),
      cabinetId,
    });

  useSocketEvent('scan:cabinet-audit', refreshRounds);
  useSocketEvent('scan:ward-issue', refreshRounds);

  const { nodeMap } = useMemo(
    () => buildOutstandingTree({ departments, cabinets, lines: [] }),
    [departments, cabinets]
  );
  const categoriesById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const cabinetOptions = useMemo(
    () =>
      cabinets
        .map((c) => ({ id: c.id, label: cabinetPathLabel(nodeMap, c.id) }))
        .sort((a, b) => a.label.localeCompare(b.label, 'th', { numeric: true })),
    [cabinets, nodeMap]
  );

  const enriched = useMemo(
    () => rounds.map((r) => ({ ...r, place: cabinetPathLabel(nodeMap, r.cabinetId) || `ตู้ #${r.cabinetId}` })),
    [rounds, nodeMap]
  );

  // ล่าสุดรายตู้ = รอบล่าสุดของแต่ละตู้ในช่วงวันที่เลือก (rounds เรียงใหม่ -> เก่าอยู่แล้ว)
  const latestPerCabinet = useMemo(() => {
    const seen = new Set();
    return enriched.filter((r) => {
      if (seen.has(r.cabinetId)) return false;
      seen.add(r.cabinetId);
      return true;
    });
  }, [enriched]);

  const q = search.trim().toLowerCase();
  const visible = useMemo(
    () =>
      (mode === 'rounds' ? enriched : latestPerCabinet).filter(
        (r) => !q || r.place.toLowerCase().includes(q) || r.userName.toLowerCase().includes(q)
      ),
    [mode, enriched, latestPerCabinet, q]
  );

  const { pageRows, pagination } = useClientPagination(visible, {
    resetKey: `${mode}|${q}|${cabinetId}`,
  });

  const totals = useMemo(
    () => ({
      rounds: enriched.length,
      cabinets: latestPerCabinet.length,
      found: enriched.reduce((s, r) => s + r.foundQty, 0),
      filled: enriched.reduce((s, r) => s + r.filledQty, 0),
    }),
    [enriched, latestPerCabinet]
  );

  const toggle = (id) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const handleExport = () => {
    const roundRows = visible.map((r) => ({
      time: fDateTime(r.createdAt),
      place: r.place,
      user: r.userName,
      par: r.parQty ?? '',
      expected: r.expectedQty ?? '',
      found: r.foundQty,
      filled: r.filledQty,
      transfer: r.transferQty,
      after: r.afterQty,
      inUse: r.markedInUseQty ?? '',
    }));
    const categoryRows = visible.flatMap((r) =>
      r.byCategory.map((c) => ({
        time: fDateTime(r.createdAt),
        place: r.place,
        category: categoriesById.get(c.fabricCategoryId)?.name ?? '—',
        par: c.parQty ?? '',
        found: c.foundQty,
        filled: c.filledQty,
        transfer: c.transferQty,
        after: c.afterQty,
      }))
    );
    const subtitle = `${startDate.format('DD/MM/YYYY')} - ${endDate.format('DD/MM/YYYY')}`;
    exportSheetsToExcel({
      fileName: `ประวัติการสแกนก่อนเติมผ้า-${startDate.format('YYYYMMDD')}-${endDate.format('YYYYMMDD')}`,
      sheets: [
        {
          sheetName: mode === 'rounds' ? 'รายรอบ' : 'ล่าสุดรายตู้',
          title: 'ประวัติการสแกนก่อนเติมผ้า',
          subtitle,
          columns: [
            { key: 'time', label: 'เวลาตรวจนับ', width: 140 },
            { key: 'place', label: 'ตึก / แผนก / ตู้', width: 280 },
            { key: 'user', label: 'ผู้สแกน', width: 140 },
            { key: 'par', label: 'Par รวม' },
            { key: 'expected', label: 'ระบบคิดว่าอยู่ในตู้' },
            { key: 'found', label: 'สแกนเจอ (ก่อนเติม)' },
            { key: 'filled', label: 'เติม' },
            { key: 'transfer', label: 'โอนเข้า' },
            { key: 'after', label: 'หลังเติม' },
            { key: 'inUse', label: 'ไม่เจอ → ใช้งานที่วอร์ด' },
          ],
          rows: roundRows,
        },
        {
          sheetName: 'แยกประเภทผ้า',
          title: 'ประวัติการสแกนก่อนเติมผ้า — แยกประเภทผ้า',
          subtitle,
          columns: [
            { key: 'time', label: 'เวลาตรวจนับ', width: 140 },
            { key: 'place', label: 'ตึก / แผนก / ตู้', width: 280 },
            { key: 'category', label: 'ประเภทผ้า', width: 180 },
            { key: 'par', label: 'Par' },
            { key: 'found', label: 'สแกนเจอ (ก่อนเติม)' },
            { key: 'filled', label: 'เติม' },
            { key: 'transfer', label: 'โอนเข้า' },
            { key: 'after', label: 'หลังเติม' },
          ],
          rows: categoryRows,
        },
      ],
    });
  };

  return (
    <Stack spacing={3}>
      <Alert severity="info" variant="outlined" sx={{ bgcolor: 'background.paper' }}>
        1 รอบ = พนักงาน <b>สแกนตรวจนับตู้ก่อนเติม</b> 1 ครั้ง (handheld › รับ-ส่งวอร์ด) แล้วเติมผ้าเข้าตู้
        — <b>สแกนเจอ</b> = ผ้าที่ยังเหลือในตู้ก่อนเติม, <b>เติม</b> = ผ้าที่เติมเข้าตู้ในรอบนั้น,{' '}
        <b>ไม่เจอ</b> = ผ้าที่ระบบคิดว่าอยู่ในตู้แต่สแกนไม่เจอ (ระบบเปลี่ยนเป็น &quot;ใช้งานที่วอร์ด&quot;)
        กดแถวเพื่อดูแยกประเภทผ้า และกดดูแท็กรายชิ้นได้
      </Alert>

      <Card sx={{ p: 2.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
          <DatePicker
            label="ตั้งแต่วันที่"
            value={startDate}
            maxDate={endDate}
            onChange={(v) => v && setStartDate(v)}
            slotProps={{ textField: { size: 'small', sx: { width: { md: 170 } } } }}
          />
          <DatePicker
            label="ถึงวันที่"
            value={endDate}
            minDate={startDate}
            onChange={(v) => v && setEndDate(v)}
            slotProps={{ textField: { size: 'small', sx: { width: { md: 170 } } } }}
          />
          <Autocomplete
            size="small"
            options={cabinetOptions}
            value={cabinetOptions.find((o) => o.id === cabinetId) ?? null}
            onChange={(_, v) => setCabinetId(v?.id ?? null)}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderInput={(params) => <TextField {...params} label="ตู้ (ทุกตู้)" />}
            sx={{ flexGrow: 1, minWidth: 220 }}
          />
          <ToggleButtonGroup exclusive size="small" value={mode} onChange={(_, v) => v && setMode(v)}>
            <ToggleButton value="rounds" sx={{ px: 1.5, whiteSpace: 'nowrap' }}>
              รายรอบ
            </ToggleButton>
            <ToggleButton value="latest" sx={{ px: 1.5, whiteSpace: 'nowrap' }}>
              ล่าสุดรายตู้
            </ToggleButton>
          </ToggleButtonGroup>
          <Button
            variant="outlined"
            color="success"
            startIcon={<Iconify icon="solar:file-text-bold-duotone" />}
            onClick={handleExport}
            disabled={visible.length === 0}
            sx={{ flexShrink: 0 }}
          >
            Export Excel
          </Button>
        </Stack>
      </Card>

      <Box
        sx={{
          gap: 2,
          display: 'grid',
          gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' },
        }}
      >
        <StatCard icon="solar:clipboard-list-bold-duotone" title="รอบสแกนก่อนเติม" value={totals.rounds} color="secondary" />
        <StatCard icon="solar:box-bold-duotone" title="ตู้ที่สแกน" value={totals.cabinets} color="info" />
        <StatCard icon="solar:eye-scan-bold-duotone" title="สแกนเจอในตู้ (รวม)" value={totals.found} color="primary" />
        <StatCard icon="solar:add-circle-bold-duotone" title="เติมเข้าตู้ (รวม)" value={totals.filled} color="success" />
      </Box>

      <Card>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          alignItems={{ sm: 'center' }}
          sx={{ p: 2.5, pb: 1.5 }}
        >
          <Typography variant="h6" sx={{ flexGrow: 1 }}>
            {mode === 'rounds' ? 'ทุกรอบการสแกนก่อนเติม' : 'การสแกนก่อนเติมล่าสุดของแต่ละตู้'}
            <Typography component="span" variant="body2" sx={{ color: 'text.secondary', ml: 1 }}>
              ({fNumber(visible.length)} {mode === 'rounds' ? 'รอบ' : 'ตู้'})
            </Typography>
          </Typography>
          <TextField
            size="small"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาตึก / แผนก / ตู้ / ผู้สแกน"
            sx={{ width: { sm: 300 } }}
          />
        </Stack>
        {(roundsLoading || roundsValidating) && <LinearProgress sx={{ height: 2 }} />}
        {truncated && (
          <Alert severity="warning" sx={{ mx: 2.5, mb: 1.5 }}>
            แสดง 3,000 รอบล่าสุดของช่วงที่เลือก — เลือกช่วงวันที่ให้สั้นลงหรือเลือกตู้เพื่อดูครบ
          </Alert>
        )}

        {!roundsLoading && visible.length === 0 ? (
          <EmptyContent title="ไม่มีการสแกนก่อนเติมในช่วงเวลานี้" sx={{ py: 8 }} />
        ) : (
          <>
            <Scrollbar>
              <TableContainer sx={{ minWidth: 1000 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ width: 40 }} />
                      <TableCell>เวลาตรวจนับ</TableCell>
                      <TableCell>ตึก › แผนก › ตู้</TableCell>
                      <TableCell>ผู้สแกน</TableCell>
                      <TableCell align="right">Par รวม</TableCell>
                      <TableCell align="right">สแกนเจอ (ก่อนเติม)</TableCell>
                      <TableCell align="right">เติม</TableCell>
                      <TableCell align="right">โอนเข้า</TableCell>
                      <TableCell align="right">หลังเติม</TableCell>
                      <TableCell align="right">ไม่เจอ → ใช้งาน</TableCell>
                      <TableCell />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {pageRows.map((r) => {
                      const open = expanded.has(r.roundId);
                      return (
                        <Fragment key={r.roundId}>
                          <TableRow
                            hover
                            onClick={() => toggle(r.roundId)}
                            sx={{ cursor: 'pointer', '& > td': { borderBottom: open ? 'none' : undefined } }}
                          >
                            <TableCell>
                              <Iconify
                                icon={open ? 'eva:arrow-ios-upward-fill' : 'eva:arrow-ios-downward-fill'}
                                width={18}
                              />
                            </TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>
                              <Typography variant="body2">{fDateTime(r.createdAt)}</Typography>
                              <Typography variant="caption" sx={{ color: 'text.disabled' }}>
                                {fAge(r.createdAt)}ที่แล้ว
                              </Typography>
                            </TableCell>
                            <TableCell sx={{ minWidth: 220 }}>{r.place}</TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.userName}</TableCell>
                            <TableCell align="right">
                              <Num value={r.parQty} />
                            </TableCell>
                            <TableCell align="right">
                              <Num value={r.foundQty} color="info" strong />
                            </TableCell>
                            <TableCell align="right">
                              <Num value={r.filledQty} color="success" strong />
                            </TableCell>
                            <TableCell align="right">
                              <Num value={r.transferQty} color="warning" />
                            </TableCell>
                            <TableCell align="right">
                              <Num value={r.afterQty} strong />
                            </TableCell>
                            <TableCell align="right">
                              <Num value={r.markedInUseQty} color="secondary" />
                            </TableCell>
                            <TableCell align="right">
                              <Button
                                size="small"
                                color="inherit"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setItemsDialog({ open: true, round: r });
                                }}
                                startIcon={<Iconify icon="solar:tag-horizontal-bold-duotone" width={16} />}
                                sx={{ whiteSpace: 'nowrap' }}
                              >
                                ดูแท็ก
                              </Button>
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell colSpan={11} sx={{ py: 0, ...(open ? {} : { borderBottom: 'none' }) }}>
                              <Collapse in={open} timeout="auto" unmountOnExit>
                                <Box
                                  sx={{
                                    my: 1.5,
                                    ml: { md: 5 },
                                    borderRadius: 1.5,
                                    overflow: 'hidden',
                                    border: `1px dashed ${theme.vars.palette.divider}`,
                                  }}
                                >
                                  {r.expectedQty != null && (
                                    <Stack direction="row" flexWrap="wrap" gap={1} sx={{ p: 1.5, pb: 0 }}>
                                      <Chip size="small" variant="soft" label={`ก่อนสแกน ระบบคิดว่าอยู่ในตู้ ${fNumber(r.expectedQty)} ชิ้น`} />
                                      {!!r.backInCabinetQty && (
                                        <Chip size="small" variant="soft" color="info" label={`เจอผ้าที่เคยหายกลับมาในตู้ ${fNumber(r.backInCabinetQty)}`} />
                                      )}
                                      {!!r.anomalyQty && (
                                        <Chip size="small" variant="soft" color="warning" label={`ผ้าของตู้อื่น/ไม่ได้อยู่ตู้นี้ ${fNumber(r.anomalyQty)}`} />
                                      )}
                                      {!!r.unknownQty && (
                                        <Chip size="small" variant="soft" color="error" label={`แท็กไม่พบในระบบ ${fNumber(r.unknownQty)}`} />
                                      )}
                                    </Stack>
                                  )}
                                  <Table size="small">
                                    <TableHead>
                                      <TableRow>
                                        <TableCell>ประเภทผ้า</TableCell>
                                        <TableCell align="right">Par</TableCell>
                                        <TableCell align="right">สแกนเจอ (ก่อนเติม)</TableCell>
                                        <TableCell align="right">เติม</TableCell>
                                        <TableCell align="right">โอนเข้า</TableCell>
                                        <TableCell align="right">หลังเติม</TableCell>
                                        <TableCell align="right">เทียบ Par</TableCell>
                                      </TableRow>
                                    </TableHead>
                                    <TableBody>
                                      {r.byCategory.length === 0 ? (
                                        <TableRow>
                                          <TableCell colSpan={7} sx={{ color: 'text.disabled' }}>
                                            ไม่มีข้อมูลแยกประเภท
                                          </TableCell>
                                        </TableRow>
                                      ) : (
                                        r.byCategory
                                          .map((c) => ({
                                            ...c,
                                            name: categoriesById.get(c.fabricCategoryId)?.name ?? 'ไม่ระบุประเภท',
                                          }))
                                          .sort((a, b) => a.name.localeCompare(b.name, 'th'))
                                          .map((c) => {
                                            const diff = c.parQty != null ? c.afterQty - c.parQty : null;
                                            return (
                                              <TableRow key={c.fabricCategoryId ?? 'none'}>
                                                <TableCell>{c.name}</TableCell>
                                                <TableCell align="right"><Num value={c.parQty} /></TableCell>
                                                <TableCell align="right"><Num value={c.foundQty} color="info" /></TableCell>
                                                <TableCell align="right"><Num value={c.filledQty} color="success" /></TableCell>
                                                <TableCell align="right"><Num value={c.transferQty} color="warning" /></TableCell>
                                                <TableCell align="right"><Num value={c.afterQty} strong /></TableCell>
                                                <TableCell align="right">
                                                  {diff == null ? (
                                                    <Box component="span" sx={{ color: 'text.disabled' }}>ไม่ได้ตั้ง Par</Box>
                                                  ) : diff === 0 ? (
                                                    <Label color="success">ครบ Par</Label>
                                                  ) : diff < 0 ? (
                                                    <Label color="error">ขาด {fNumber(-diff)}</Label>
                                                  ) : (
                                                    <Label color="warning">เกิน {fNumber(diff)}</Label>
                                                  )}
                                                </TableCell>
                                              </TableRow>
                                            );
                                          })
                                      )}
                                    </TableBody>
                                  </Table>
                                </Box>
                              </Collapse>
                            </TableCell>
                          </TableRow>
                        </Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            </Scrollbar>
            <TablePaginationBar {...pagination} />
          </>
        )}
      </Card>

      <RoundItemsDialog
        open={itemsDialog.open}
        onClose={() => setItemsDialog((p) => ({ ...p, open: false }))}
        hospitalId={hospitalId}
        round={itemsDialog.round}
        place={itemsDialog.round?.place}
        categoriesById={categoriesById}
      />
    </Stack>
  );
}
