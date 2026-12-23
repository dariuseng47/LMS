'use client';

import { useMemo, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import { useTheme } from '@mui/material/styles';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import ToggleButton from '@mui/material/ToggleButton';
import useMediaQuery from '@mui/material/useMediaQuery';
import InputAdornment from '@mui/material/InputAdornment';
import LinearProgress from '@mui/material/LinearProgress';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';

import { fDateTime } from 'src/utils/format-time';
import { sanitizeFileName, exportRowsToExcel } from 'src/utils/export-excel';

import { useGetWardOutstandingItems } from 'src/actions/wardOutstanding';

import { Label } from 'src/components/label';
import { Iconify } from 'src/components/iconify';

import { EpcCell, FabricTagTable } from 'src/sections/fabric/fabric-tag-table';
import { STATUS_LABEL, scanEventMeta } from 'src/sections/fabric/fabric-constants';

import { fAge, fNumber, NODE_META, AGE_BUCKETS, cabinetLabel, getAncestorPath } from './ward-outstanding-utils';

// ----------------------------------------------------------------------

// ช่วงอายุการค้างของชิ้นนั้น (ชั่วโมงที่อยู่ที่แผนก) — ขอบเขตเดียวกับ d1/d3/d7/over7 ฝั่ง server
export function ageBucketOf(hours) {
  if (hours == null) return null;
  if (hours < 24) return 'd1';
  if (hours < 72) return 'd3';
  if (hours < 168) return 'd7';
  return 'over7';
}

const STATUS_FILTERS = [
  { value: 'all', label: 'ทั้งหมด' },
  { value: 'WARD_CABINET', label: 'อยู่ในตู้' },
  { value: 'IN_USE_WARD', label: 'ใช้งานที่วอร์ด' },
];

export function scopeOfNode(node) {
  if (!node || node.type === 'HOSPITAL') return {};
  if (node.type === 'CABINET') return { cabinetId: node.id };
  return { departmentId: node.id };
}

// ตำแหน่งของตู้แบบสั้น "ตึก › แผนก › ตู้" (ไม่รวมระดับที่อยู่เหนือโหนดที่เลือก — ไม่ซ้ำกับหัว dialog)
export function cabinetPathLabel(nodeMap, cabinetId, fromNodeKey) {
  const path = getAncestorPath(nodeMap, `c-${cabinetId}`).filter((n) => n.type !== 'HOSPITAL');
  const startIdx = fromNodeKey ? path.findIndex((n) => n.key === fromNodeKey) + 1 : 0;
  return path
    .slice(Math.max(startIdx, 0))
    .map((n) => (n.type === 'CABINET' ? cabinetLabel(n.name) : n.name))
    .join(' › ');
}

/**
 * dialog ผ้ารายชิ้นที่ค้างอยู่ของโหนด (ตู้ / แผนก / ชั้น / ตึก / ทั้งโรงพยาบาล)
 * initialFilter = { categoryId?, status?: 'WARD_CABINET'|'IN_USE_WARD', age?: 'd1'|'d3'|'d7'|'over7' }
 */
export function OutstandingItemsDialog({
  open,
  onClose,
  hospitalId,
  node,
  nodeMap,
  categoriesById,
  initialFilter,
  onChanged,
}) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('md'));

  const scope = useMemo(() => scopeOfNode(node), [node]);
  const { items, truncated, itemsLoading, itemsValidating, refreshItems } =
    useGetWardOutstandingItems(hospitalId, scope, open && !!node);

  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('all');
  const [status, setStatus] = useState('all');
  const [age, setAge] = useState('all');

  // เปิดใหม่ทุกครั้ง -> ตั้งตัวกรองตามจุดที่กดมา
  useEffect(() => {
    if (!open) return;
    setSearch('');
    setCategoryId(initialFilter?.categoryId ?? 'all');
    setStatus(initialFilter?.status ?? 'all');
    setAge(initialFilter?.age ?? 'all');
  }, [open, initialFilter]);

  const showCabinet = node?.type !== 'CABINET';

  const enriched = useMemo(
    () =>
      items.map((it) => ({
        ...it,
        key: it.id,
        categoryName:
          categoriesById.get(it.fabricCategoryId)?.name ?? `ประเภท #${it.fabricCategoryId ?? '-'}`,
        bucket: ageBucketOf(it.ageHours),
        place: showCabinet ? cabinetPathLabel(nodeMap, it.cabinetId, node?.key) : '',
      })),
    [items, categoriesById, nodeMap, node, showCabinet]
  );

  // นับตามประเภท (ตามตัวกรองสถานะ/อายุ — ไม่รวมตัวกรองประเภทเอง) ใช้เป็นชิปลัดด้านบน
  const categoryCounts = useMemo(() => {
    const map = new Map();
    enriched.forEach((it) => {
      if (status !== 'all' && it.status !== status) return;
      if (age !== 'all' && it.bucket !== age) return;
      map.set(it.fabricCategoryId, (map.get(it.fabricCategoryId) ?? 0) + 1);
    });
    return [...map.entries()]
      .map(([id, count]) => ({ id, count, name: categoriesById.get(id)?.name ?? `ประเภท #${id}` }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'th'));
  }, [enriched, status, age, categoriesById]);

  const q = search.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      enriched.filter(
        (it) =>
          (categoryId === 'all' || it.fabricCategoryId === Number(categoryId)) &&
          (status === 'all' || it.status === status) &&
          (age === 'all' || it.bucket === age) &&
          (!q ||
            it.epcCode.toLowerCase().includes(q) ||
            it.categoryName.toLowerCase().includes(q) ||
            it.place.toLowerCase().includes(q))
      ),
    [enriched, categoryId, status, age, q]
  );

  const bucketCounts = useMemo(() => {
    const c = { d1: 0, d3: 0, d7: 0, over7: 0 };
    enriched.forEach((it) => {
      if (categoryId !== 'all' && it.fabricCategoryId !== Number(categoryId)) return;
      if (status !== 'all' && it.status !== status) return;
      if (it.bucket) c[it.bucket] += 1;
    });
    return c;
  }, [enriched, categoryId, status]);

  const columns = useMemo(
    () => [
      { id: 'epc', label: 'รหัส EPC (แท็ก)', render: (r) => <EpcCell epc={r.epcCode} /> },
      {
        id: 'category',
        label: 'ประเภทผ้า',
        render: (r) => (
          <Typography variant="body2" noWrap sx={{ maxWidth: 220 }}>
            {r.categoryName}
          </Typography>
        ),
      },
      {
        id: 'status',
        label: 'สถานะ',
        render: (r) => (
          <Label color={r.status === 'IN_USE_WARD' ? 'secondary' : 'info'}>
            {r.status === 'IN_USE_WARD' ? 'ใช้งานที่วอร์ด' : 'อยู่ในตู้'}
          </Label>
        ),
      },
      ...(showCabinet
        ? [
            {
              id: 'place',
              label: 'ตู้ / แผนก',
              render: (r) => (
                <Typography variant="body2" sx={{ minWidth: 160 }}>
                  {r.place || '—'}
                </Typography>
              ),
            },
          ]
        : []),
      {
        id: 'since',
        label: 'อยู่ที่แผนกมา',
        render: (r) => (
          <Stack spacing={0.25}>
            <Typography
              variant="body2"
              sx={{
                fontWeight: 600,
                whiteSpace: 'nowrap',
                color: r.bucket === 'over7' ? 'error.main' : 'text.primary',
              }}
            >
              {r.bucket === 'over7' && (
                <Iconify
                  icon="solar:danger-triangle-bold"
                  width={14}
                  sx={{ mr: 0.5, verticalAlign: '-2px' }}
                />
              )}
              {fAge(r.since)}
            </Typography>
            <Typography variant="caption" sx={{ color: 'text.disabled', whiteSpace: 'nowrap' }}>
              ตั้งแต่ {fDateTime(r.since)}
            </Typography>
          </Stack>
        ),
      },
      {
        id: 'last',
        label: 'สแกนล่าสุด',
        render: (r) =>
          r.lastScanAt ? (
            <Stack spacing={0.25}>
              <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}>
                {scanEventMeta(r.lastEventType).label}
              </Typography>
              <Typography variant="caption" sx={{ color: 'text.disabled', whiteSpace: 'nowrap' }}>
                {fDateTime(r.lastScanAt)}
              </Typography>
            </Stack>
          ) : (
            '—'
          ),
      },
      { id: 'wash', label: 'รอบซัก', align: 'right', render: (r) => fNumber(r.washCount) },
    ],
    [showCabinet]
  );

  const handleExport = () => {
    exportRowsToExcel({
      fileName: sanitizeFileName(`ผ้าค้างรายชิ้น-${node?.name ?? 'ทั้งโรงพยาบาล'}`),
      sheetName: 'ผ้ารายชิ้น',
      title: `ผ้าที่ค้างอยู่ — ${node?.type === 'HOSPITAL' ? 'ทั้งโรงพยาบาล' : node?.name}`,
      subtitle: `ส่งออกเมื่อ ${fDateTime(new Date())} · ${fNumber(filtered.length)} ชิ้น`,
      columns: [
        { key: 'epcCode', label: 'รหัส EPC', width: 200 },
        { key: 'categoryName', label: 'ประเภทผ้า', width: 180 },
        { key: 'statusLabel', label: 'สถานะ' },
        { key: 'place', label: 'ตู้ / แผนก', width: 260 },
        { key: 'since', label: 'อยู่ที่แผนกตั้งแต่', width: 150 },
        { key: 'age', label: 'ค้างมาแล้ว' },
        { key: 'lastScan', label: 'สแกนล่าสุด', width: 220 },
        { key: 'washCount', label: 'รอบซัก' },
      ],
      rows: filtered.map((r) => ({
        epcCode: r.epcCode,
        categoryName: r.categoryName,
        statusLabel: STATUS_LABEL[r.status] ?? r.status,
        place: showCabinet ? r.place : cabinetLabel(node?.name),
        since: fDateTime(r.since),
        age: fAge(r.since),
        lastScan: r.lastScanAt
          ? `${scanEventMeta(r.lastEventType).label} ${fDateTime(r.lastScanAt)}`
          : '',
        washCount: Number(r.washCount ?? 0),
      })),
    });
  };

  const meta = node ? NODE_META[node.type] : NODE_META.HOSPITAL;

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="lg" fullScreen={fullScreen}>
      <Box sx={{ position: 'relative', px: 3, pt: 2.5, pb: 2 }}>
        <IconButton onClick={onClose} sx={{ position: 'absolute', top: 12, right: 12 }}>
          <Iconify icon="mingcute:close-line" />
        </IconButton>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ pr: 6 }}>
          <Box
            sx={{
              width: 44,
              height: 44,
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 1.5,
              bgcolor: `${meta.color}.lighter`,
              color: `${meta.color}.darker`,
            }}
          >
            <Iconify icon="solar:tag-horizontal-bold-duotone" width={24} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="overline" sx={{ color: 'text.secondary' }}>
              ผ้ารายชิ้นที่ยังค้างอยู่ · {meta.label}
            </Typography>
            <Typography variant="h6" noWrap>
              {node?.type === 'HOSPITAL' ? 'ทั้งโรงพยาบาล' : node?.name}
            </Typography>
          </Box>
        </Stack>
        <Typography variant="body2" sx={{ color: 'text.secondary', mt: 1 }}>
          กดแถวผ้าชิ้นไหนก็ได้ เพื่อดูโปรไฟล์และประวัติทั้งหมดของผ้าชิ้นนั้น (ซัก / เติม / ตรวจนับ /
          รีเฟอร์)
        </Typography>
      </Box>

      {(itemsLoading || itemsValidating) && <LinearProgress sx={{ height: 2 }} />}

      <Stack spacing={1.5} sx={{ px: 3, pb: 1.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
          <TextField
            size="small"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหา EPC / ประเภทผ้า / ตู้ / แผนก"
            sx={{ flexGrow: 1 }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Iconify icon="eva:search-fill" sx={{ color: 'text.disabled' }} />
                </InputAdornment>
              ),
            }}
          />
          <TextField
            select
            size="small"
            label="ประเภทผ้า"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            sx={{ minWidth: 220 }}
          >
            <MenuItem value="all">ทุกประเภท</MenuItem>
            {categoryCounts.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name} ({fNumber(c.count)})
              </MenuItem>
            ))}
            {categoryId !== 'all' && !categoryCounts.some((c) => c.id === Number(categoryId)) && (
              <MenuItem value={categoryId}>
                {categoriesById.get(Number(categoryId))?.name ?? 'ประเภทที่เลือก'} (0)
              </MenuItem>
            )}
          </TextField>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={status}
            onChange={(_, v) => v && setStatus(v)}
          >
            {STATUS_FILTERS.map((f) => (
              <ToggleButton key={f.value} value={f.value} sx={{ px: 1.5, whiteSpace: 'nowrap' }}>
                {f.label}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Stack>

        <Stack direction="row" flexWrap="wrap" gap={1} alignItems="center">
          <Typography variant="caption" sx={{ color: 'text.secondary', mr: 0.5 }}>
            ค้างมาแล้ว:
          </Typography>
          <Chip
            size="small"
            clickable
            label="ทั้งหมด"
            color={age === 'all' ? 'primary' : 'default'}
            variant={age === 'all' ? 'filled' : 'soft'}
            onClick={() => setAge('all')}
          />
          {AGE_BUCKETS.map((b) => (
            <Chip
              key={b.key}
              size="small"
              clickable
              color={age === b.key ? b.color : 'default'}
              variant={age === b.key ? 'filled' : 'soft'}
              onClick={() => setAge(b.key)}
              label={`${b.label} ${fNumber(bucketCounts[b.key])}`}
            />
          ))}
          <Box sx={{ flexGrow: 1 }} />
          <Typography variant="subtitle2">
            {fNumber(filtered.length)}{' '}
            <Typography component="span" variant="caption" sx={{ color: 'text.secondary' }}>
              / {fNumber(enriched.length)} ชิ้น
            </Typography>
          </Typography>
          <Button
            size="small"
            variant="outlined"
            color="success"
            startIcon={<Iconify icon="solar:file-text-bold-duotone" />}
            disabled={filtered.length === 0}
            onClick={handleExport}
          >
            Export Excel
          </Button>
        </Stack>

        {categoryId === 'all' && categoryCounts.length > 1 && (
          <Stack direction="row" flexWrap="wrap" gap={0.75}>
            {categoryCounts.slice(0, 14).map((c) => (
              <Chip
                key={c.id}
                size="small"
                variant="outlined"
                clickable
                onClick={() => setCategoryId(c.id)}
                label={`${c.name} · ${fNumber(c.count)}`}
              />
            ))}
          </Stack>
        )}

        {truncated && (
          <Alert severity="warning" variant="outlined">
            ผ้ามีจำนวนมาก แสดง 20,000 ชิ้นที่ค้างนานที่สุดก่อน — เลือกตึก/แผนกให้แคบลงเพื่อดูครบ
          </Alert>
        )}
      </Stack>

      <Box sx={{ px: { xs: 0, sm: 1 }, pb: 1 }}>
        {itemsLoading ? (
          <Box sx={{ py: 8, textAlign: 'center', color: 'text.secondary' }}>
            กำลังโหลดผ้ารายชิ้น…
          </Box>
        ) : (
          <FabricTagTable
            hospitalId={hospitalId}
            rows={filtered}
            columns={columns}
            resetKey={`${categoryId}|${status}|${age}|${q}`}
            emptyText="ไม่มีผ้าที่ตรงกับตัวกรอง"
            maxHeight={fullScreen ? 'none' : 'calc(100vh - 400px)'}
            onProfileChanged={() => {
              refreshItems();
              onChanged?.();
            }}
          />
        )}
      </Box>
    </Dialog>
  );
}
