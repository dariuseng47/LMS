'use client';

import dayjs from 'dayjs';
import { useMemo, useState } from 'react';

import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import { useTheme } from '@mui/material/styles';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import TableContainer from '@mui/material/TableContainer';
import InputAdornment from '@mui/material/InputAdornment';
import LinearProgress from '@mui/material/LinearProgress';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';

import { useSocketEvent } from 'src/hooks/use-socket-event';
import { useClientPagination } from 'src/hooks/use-client-pagination';

import { fDateTime } from 'src/utils/format-time';
import { exportRowsToExcel } from 'src/utils/export-excel';

import { useGetReferBatch, useGetReferBatches } from 'src/actions/referReceive';

import { Label } from 'src/components/label';
import { Iconify } from 'src/components/iconify';
import { StatCard } from 'src/components/stat-card';
import { Scrollbar } from 'src/components/scrollbar';
import { TablePaginationBar } from 'src/components/table';
import { EmptyContent } from 'src/components/empty-content';

import { EpcCell, FabricTagTable } from 'src/sections/fabric/fabric-tag-table';
import { cabinetLabel } from 'src/sections/ward-outstanding/ward-outstanding-utils';
import { STATUS_LABEL, STATUS_COLOR, scanEventMeta } from 'src/sections/fabric/fabric-constants';

import { lastPlaceOf, exportReferReport, summarizeReferItems } from './refer-utils';

// ----------------------------------------------------------------------

function BatchDetailDialog({ hospitalId, batchId, onClose }) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('md'));
  const { batch, items, batchLoading } = useGetReferBatch(hospitalId, batchId);
  const summary = useMemo(() => summarizeReferItems(items), [items]);

  const columns = [
    { id: 'epc', label: 'รหัส EPC (แท็ก)', render: (r) => <EpcCell epc={r.epcCode} /> },
    { id: 'categoryName', label: 'ประเภทผ้า' },
    {
      id: 'status',
      label: 'สถานะตอนสแกน',
      render: (r) => (
        <Label color={STATUS_COLOR[r.prevStatus] || 'default'}>{STATUS_LABEL[r.prevStatus] ?? r.prevStatus ?? '-'}</Label>
      ),
    },
    {
      id: 'place',
      label: 'แผนกสุดท้ายก่อนหลุด',
      render: (r) => (
        <Box sx={{ minWidth: 180 }}>
          <Typography variant="body2">{lastPlaceOf(r) || 'ไม่ทราบ'}</Typography>
          {r.lastCabinetName && (
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              {cabinetLabel(r.lastCabinetName)}
              {r.lastWardAt ? ` · เข้าแผนก ${fDateTime(r.lastWardAt)}` : ''}
            </Typography>
          )}
        </Box>
      ),
    },
    {
      id: 'last',
      label: 'สแกนล่าสุดก่อนหลุด',
      render: (r) =>
        r.lastScanAt ? (
          <Box sx={{ whiteSpace: 'nowrap' }}>
            <Typography variant="body2">{scanEventMeta(r.lastEventType).label}</Typography>
            <Typography variant="caption" sx={{ color: 'text.disabled' }}>
              {fDateTime(r.lastScanAt)}
            </Typography>
          </Box>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <Dialog open={!!batchId} onClose={onClose} fullWidth maxWidth="lg" fullScreen={fullScreen}>
      <Box sx={{ px: 3, pt: 2.5, pb: 2, position: 'relative' }}>
        <IconButton onClick={onClose} sx={{ position: 'absolute', top: 12, right: 12 }}>
          <Iconify icon="mingcute:close-line" />
        </IconButton>
        <Typography variant="overline" sx={{ color: 'text.secondary' }}>
          รับผ้ารีเฟอร์ {batch ? `#${batch.id}` : ''}
        </Typography>
        <Typography variant="h6" sx={{ pr: 6 }}>
          รับคืนจาก {batch?.referFrom ?? '…'}
        </Typography>
        {batch && (
          <>
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              {fDateTime(batch.createdAt)} · โดย {batch.userName} · {batch.source === 'HANDHELD' ? 'Handheld' : 'เว็บ'} ·{' '}
              {batch.itemCount.toLocaleString('th-TH')} ชิ้น
            </Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              <b>สาเหตุ:</b> {batch.reason}
              {batch.note ? ` · หมายเหตุ: ${batch.note}` : ''}
            </Typography>
            <Stack direction="row" flexWrap="wrap" gap={0.75} sx={{ mt: 1 }}>
              {summary.byWard.slice(0, 6).map((w) => (
                <Label key={w.label} color="default">
                  {w.label} · {w.count}
                </Label>
              ))}
            </Stack>
            <Button
              size="small"
              variant="outlined"
              color="success"
              sx={{ mt: 1.5 }}
              startIcon={<Iconify icon="solar:file-text-bold-duotone" />}
              onClick={() => exportReferReport({ items, meta: { ...batch, at: batch.createdAt, batchId: batch.id } })}
            >
              Export รายงานชุดนี้ (Excel)
            </Button>
          </>
        )}
      </Box>
      {batchLoading && <LinearProgress sx={{ height: 2 }} />}
      {!batchLoading && (
        <FabricTagTable hospitalId={hospitalId} rows={items.map((i) => ({ ...i, key: i.id }))} columns={columns} />
      )}
    </Dialog>
  );
}

export function ReferHistoryView({ hospitalId }) {
  const [startDate, setStartDate] = useState(() => dayjs().subtract(29, 'day'));
  const [endDate, setEndDate] = useState(() => dayjs());
  const [search, setSearch] = useState('');
  const [detailId, setDetailId] = useState(null);

  const { batches, batchesLoading, batchesValidating, refreshBatches } = useGetReferBatches(hospitalId, {
    startDate: startDate.format('YYYY-MM-DD'),
    endDate: endDate.format('YYYY-MM-DD'),
    search: search.trim(),
  });
  useSocketEvent('refer:received', refreshBatches);

  const { pageRows, pagination } = useClientPagination(batches, { resetKey: search });

  const totals = useMemo(() => {
    const sources = new Set(batches.map((b) => b.referFrom));
    return {
      batches: batches.length,
      items: batches.reduce((s, b) => s + b.itemCount, 0),
      sources: sources.size,
    };
  }, [batches]);

  const handleExportList = () =>
    exportRowsToExcel({
      fileName: `ประวัติรับผ้ารีเฟอร์-${startDate.format('YYYYMMDD')}-${endDate.format('YYYYMMDD')}`,
      sheetName: 'ประวัติรับผ้ารีเฟอร์',
      title: 'ประวัติรับผ้ารีเฟอร์',
      subtitle: `${startDate.format('DD/MM/YYYY')} - ${endDate.format('DD/MM/YYYY')}`,
      columns: [
        { key: 'id', label: 'ชุด #', width: 60 },
        { key: 'time', label: 'เวลา', width: 140 },
        { key: 'referFrom', label: 'รับคืนจาก', width: 200 },
        { key: 'reason', label: 'สาเหตุ', width: 220 },
        { key: 'count', label: 'จำนวน (ชิ้น)' },
        { key: 'wards', label: 'แผนกสุดท้าย', width: 260 },
        { key: 'user', label: 'ผู้บันทึก', width: 140 },
        { key: 'source', label: 'ช่องทาง' },
        { key: 'note', label: 'หมายเหตุ', width: 200 },
      ],
      rows: batches.map((b) => ({
        id: b.id,
        time: fDateTime(b.createdAt),
        referFrom: b.referFrom,
        reason: b.reason,
        count: b.itemCount,
        wards: b.wards.map((w) => `${w.wardName} (${w.qty})`).join(', '),
        user: b.userName,
        source: b.source === 'HANDHELD' ? 'Handheld' : 'เว็บ',
        note: b.note ?? '',
      })),
    });

  return (
    <Stack spacing={3}>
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
          <TextField
            size="small"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหา โรงพยาบาลต้นทาง / สาเหตุ / EPC"
            sx={{ flexGrow: 1 }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Iconify icon="eva:search-fill" sx={{ color: 'text.disabled' }} />
                </InputAdornment>
              ),
            }}
          />
          <Button
            variant="outlined"
            color="success"
            disabled={batches.length === 0}
            onClick={handleExportList}
            startIcon={<Iconify icon="solar:file-text-bold-duotone" />}
          >
            Export Excel
          </Button>
        </Stack>
      </Card>

      <Box sx={{ gap: 2, display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' } }}>
        <StatCard icon="solar:clipboard-list-bold-duotone" title="ครั้งที่รับผ้ารีเฟอร์" value={totals.batches} color="warning" />
        <StatCard icon="solar:t-shirt-bold-duotone" title="ผ้าที่ได้คืน (ชิ้น)" value={totals.items} color="primary" />
        <StatCard icon="solar:hospital-bold-duotone" title="โรงพยาบาล/หน่วยงานต้นทาง" value={totals.sources} color="info" />
      </Box>

      <Card>
        {(batchesLoading || batchesValidating) && <LinearProgress sx={{ height: 2 }} />}
        {!batchesLoading && batches.length === 0 ? (
          <EmptyContent title="ไม่มีประวัติรับผ้ารีเฟอร์ในช่วงเวลานี้" sx={{ py: 8 }} />
        ) : (
          <>
            <Scrollbar>
              <TableContainer sx={{ minWidth: 900 }}>
                <Table>
                  <TableHead>
                    <TableRow>
                      <TableCell>เวลา</TableCell>
                      <TableCell>รับคืนจาก</TableCell>
                      <TableCell>สาเหตุ</TableCell>
                      <TableCell align="right">จำนวน</TableCell>
                      <TableCell>แผนกสุดท้าย</TableCell>
                      <TableCell>ผู้บันทึก</TableCell>
                      <TableCell />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {pageRows.map((b) => (
                      <TableRow key={b.id} hover onClick={() => setDetailId(b.id)} sx={{ cursor: 'pointer' }}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fDateTime(b.createdAt)}</TableCell>
                        <TableCell>
                          <Typography variant="subtitle2">{b.referFrom}</Typography>
                          {b.note && (
                            <Typography variant="caption" sx={{ color: 'text.secondary' }} noWrap component="div">
                              {b.note}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell sx={{ maxWidth: 240 }}>{b.reason}</TableCell>
                        <TableCell align="right">
                          <Typography variant="subtitle1">{b.itemCount.toLocaleString('th-TH')}</Typography>
                        </TableCell>
                        <TableCell sx={{ maxWidth: 260 }}>
                          <Typography variant="body2" noWrap>
                            {b.wards
                              .slice(0, 3)
                              .map((w) => `${w.wardName} (${w.qty})`)
                              .join(', ')}
                            {b.wards.length > 3 ? ` +${b.wards.length - 3}` : ''}
                          </Typography>
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          {b.userName}
                          <Typography variant="caption" sx={{ color: 'text.disabled' }} component="div">
                            {b.source === 'HANDHELD' ? 'Handheld' : 'เว็บ'}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">
                          <Iconify icon="eva:arrow-ios-forward-fill" />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Scrollbar>
            <TablePaginationBar {...pagination} />
          </>
        )}
      </Card>

      <BatchDetailDialog hospitalId={hospitalId} batchId={detailId} onClose={() => setDetailId(null)} />
    </Stack>
  );
}
