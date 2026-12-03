import { useMemo, useState } from 'react';

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Card from '@mui/material/Card';
import Tabs from '@mui/material/Tabs';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import Button from '@mui/material/Button';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import Typography from '@mui/material/Typography';
import CardHeader from '@mui/material/CardHeader';
import LoadingButton from '@mui/lab/LoadingButton';
import InputAdornment from '@mui/material/InputAdornment';
import TableContainer from '@mui/material/TableContainer';

import { usePermission } from 'src/hooks/use-has-permission';

import { fDateTime } from 'src/utils/format-time';
import { sanitizeFileName, exportRowsToExcel } from 'src/utils/export-excel';

import { varAlpha } from 'src/theme/styles';
import { useGetFabricCategories } from 'src/actions/fabric';
import { confirmSpecialParLevel } from 'src/actions/cabinets';
import { useGetSpecialParAdditions } from 'src/actions/restockReport';

import { Label } from 'src/components/label';
import { toast } from 'src/components/snackbar';
import { Iconify } from 'src/components/iconify';
import { Scrollbar } from 'src/components/scrollbar';
import { EmptyContent } from 'src/components/empty-content';
import { LoadingScreen } from 'src/components/loading-screen';

import { SectionAvatar } from './restock-section-avatar';
import { ParLevelDialog } from '../../organization/cabinet-dialogs';

// ----------------------------------------------------------------------

// แท็บ "ผ้าเพิ่มพิเศษ" — ประวัติการเติมผ้าประเภทที่ตู้ไม่ได้ตั้งจำนวนที่ต้องมี (Par) ไว้ (แผนกขอมาใช้เป็นครั้งคราว)
// ระบบตั้ง Par ให้อัตโนมัติ = จำนวนที่เติมครั้งแรก แล้วรอแอดมินยืนยัน / แก้จำนวน (ดู server/src/utils/specialPar.js)
// รายการที่ "รอยืนยัน" ขึ้นก่อนเสมอ ไม่กรองช่วงวันที่ (รายการค้างยืนยันต้องเห็นแม้เพิ่มไว้นานแล้ว)

const STATUS_META = {
  PENDING: { label: 'รอยืนยัน', color: 'secondary' },
  CONFIRMED: { label: 'ยืนยันเป็น Par ปกติ', color: 'success' },
  EDITED: { label: 'แอดมินแก้จำนวน', color: 'info' },
  REMOVED: { label: 'ลบออกจากตู้', color: 'default' },
};

const SOURCE_LABEL = { APP_ROUND: 'แอป (จ่ายผ้า)', WEB_BATCH: 'เว็บ (สแกนรับ-ส่งผ้า)' };

const FILTERS = [
  { value: 'PENDING', label: 'รอยืนยัน' },
  { value: 'all', label: 'ทั้งหมด' },
  { value: 'CONFIRMED', label: 'ยืนยันแล้ว' },
  { value: 'EDITED', label: 'แก้จำนวน' },
  { value: 'REMOVED', label: 'ลบออก' },
];

function resolutionText(item) {
  if (item.status === 'PENDING') return null;
  const parts = [];
  if (item.status !== 'REMOVED' && item.finalParQty != null) parts.push(`Par ${item.finalParQty}`);
  if (item.resolvedByName) parts.push(`โดย ${item.resolvedByName}`);
  if (item.resolvedAt) parts.push(fDateTime(item.resolvedAt));
  return parts.join(' · ');
}

export function RestockSpecialAdditionsCard({ hospitalId, hospitalName }) {
  const { can } = usePermission();
  // ยืนยัน / ปรับ Par ใช้สิทธิ์แก้โครงสร้างโรงพยาบาล (cabinets.routes.js)
  const canEditPar = can('web.organization.edit');

  const [filter, setFilter] = useState('PENDING');
  const [search, setSearch] = useState('');
  const [confirmingId, setConfirmingId] = useState(null);
  const [editTarget, setEditTarget] = useState(null); // { cabinet: {id,name}, focusCategoryId }

  const { items, counts, truncated, specialAdditionsLoading, refreshSpecialAdditions } =
    useGetSpecialParAdditions(hospitalId);
  const { categories } = useGetFabricCategories(hospitalId);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter((item) => filter === 'all' || item.status === filter)
      .filter(
        (item) =>
          !q ||
          [item.categoryName, item.cabinetName, item.wardName, item.buildingName, item.userName]
            .filter(Boolean)
            .some((text) => text.toLowerCase().includes(q))
      );
  }, [items, filter, search]);

  const totalCount = Object.values(counts).reduce((sum, n) => sum + n, 0);

  const handleConfirm = async (item) => {
    setConfirmingId(item.id);
    try {
      await confirmSpecialParLevel(item.cabinetId, item.fabricCategoryId);
      toast.success(`ยืนยัน ${item.categoryName} — ${item.cabinetName} เป็นจำนวนที่ต้องมีปกติแล้ว`);
      refreshSpecialAdditions();
    } catch (error) {
      toast.error(error?.message || 'ยืนยันไม่สำเร็จ');
    } finally {
      setConfirmingId(null);
    }
  };

  const handleExport = () => {
    exportRowsToExcel({
      fileName: `ผ้าเพิ่มพิเศษ-${hospitalName ? sanitizeFileName(hospitalName) : 'รพ'}`,
      sheetName: 'ผ้าเพิ่มพิเศษ',
      title: 'ประวัติผ้าเพิ่มพิเศษ (ตั้ง Par อัตโนมัติตอนเติมผ้า)',
      subtitle: hospitalName,
      columns: [
        { key: 'createdAt', label: 'วันที่เพิ่ม', width: 140 },
        { key: 'buildingName', label: 'ตึก' },
        { key: 'wardName', label: 'แผนก' },
        { key: 'cabinetName', label: 'ตู้' },
        { key: 'categoryName', label: 'ประเภทผ้า', width: 160 },
        { key: 'addedQty', label: 'เติมครั้งแรก (Par อัตโนมัติ)' },
        { key: 'source', label: 'ช่องทาง' },
        { key: 'userName', label: 'ผู้เติม' },
        { key: 'status', label: 'สถานะ' },
        { key: 'resolution', label: 'รายละเอียดสถานะ', width: 200 },
        { key: 'currentParQty', label: 'Par ปัจจุบัน' },
      ],
      rows: filtered.map((item) => ({
        createdAt: fDateTime(item.createdAt),
        buildingName: item.buildingName ?? '—',
        wardName: item.wardName ?? '—',
        cabinetName: item.cabinetName,
        categoryName: item.categoryName,
        addedQty: item.addedQty,
        source: SOURCE_LABEL[item.source] ?? item.source,
        userName: item.userName ?? '—',
        status: STATUS_META[item.status]?.label ?? item.status,
        resolution: resolutionText(item) ?? '',
        currentParQty: item.currentParQty ?? '—',
      })),
    });
  };

  let content;
  if (specialAdditionsLoading) content = <LoadingScreen sx={{ height: 240 }} />;
  else if (filtered.length === 0) {
    content = (
      <EmptyContent
        filled
        title={filter === 'PENDING' && !search ? 'ไม่มีผ้าเพิ่มพิเศษที่รอยืนยัน' : 'ไม่พบรายการ'}
        description="เมื่อเติมผ้าประเภทที่ตู้ไม่ได้ตั้งจำนวนไว้ ระบบจะตั้งจำนวนให้อัตโนมัติและแสดงที่นี่"
        sx={{ py: 8 }}
      />
    );
  } else {
    content = (
      <Scrollbar>
        <TableContainer sx={{ minWidth: 960 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>วันที่เพิ่ม</TableCell>
                <TableCell>ตู้ / แผนก</TableCell>
                <TableCell>ประเภทผ้า</TableCell>
                <TableCell align="center">เติมครั้งแรก</TableCell>
                <TableCell>เติมโดย</TableCell>
                <TableCell>สถานะ</TableCell>
                <TableCell align="center">Par ปัจจุบัน</TableCell>
                {canEditPar && <TableCell align="right" />}
              </TableRow>
            </TableHead>
            <TableBody>
              {filtered.map((item) => {
                const meta = STATUS_META[item.status] ?? STATUS_META.PENDING;
                const pending = item.status === 'PENDING';
                return (
                  <TableRow
                    key={item.id}
                    hover
                    sx={
                      pending
                        ? {
                            bgcolor: (theme) =>
                              varAlpha(theme.vars.palette.secondary.mainChannel, 0.06),
                          }
                        : undefined
                    }
                  >
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Typography variant="body2">{fDateTime(item.createdAt)}</Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="subtitle2" noWrap>
                        {item.cabinetName}
                        {item.cabinetDeleted ? ' (ตู้ถูกลบ)' : ''}
                      </Typography>
                      <Typography variant="caption" sx={{ color: 'text.secondary' }} noWrap>
                        {[item.wardName, item.buildingName].filter(Boolean).join(' · ') || '—'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">{item.categoryName}</Typography>
                    </TableCell>
                    <TableCell align="center">
                      <Typography variant="subtitle1">{item.addedQty}</Typography>
                      <Typography variant="caption" sx={{ color: 'text.disabled' }}>
                        ชิ้น
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" noWrap>
                        {item.userName ?? '—'}
                      </Typography>
                      <Typography variant="caption" sx={{ color: 'text.secondary' }} noWrap>
                        {SOURCE_LABEL[item.source] ?? item.source}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Label
                        color={meta.color}
                        startIcon={
                          pending ? <Iconify icon="solar:star-shine-bold-duotone" /> : undefined
                        }
                      >
                        {meta.label}
                      </Label>
                      {!pending && (
                        <Typography
                          variant="caption"
                          component="div"
                          sx={{ color: 'text.secondary', mt: 0.5 }}
                        >
                          {resolutionText(item)}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="center">
                      <Typography variant="subtitle1">{item.currentParQty ?? '—'}</Typography>
                    </TableCell>
                    {canEditPar && (
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Stack direction="row" spacing={1} justifyContent="flex-end">
                          {pending && (
                            <LoadingButton
                              size="small"
                              variant="soft"
                              color="secondary"
                              loading={confirmingId === item.id}
                              onClick={() => handleConfirm(item)}
                              startIcon={<Iconify icon="solar:check-circle-bold" width={16} />}
                            >
                              ยืนยัน
                            </LoadingButton>
                          )}
                          {!item.cabinetDeleted && (
                            <Button
                              size="small"
                              color="inherit"
                              variant="outlined"
                              onClick={() =>
                                setEditTarget({
                                  cabinet: { id: item.cabinetId, name: item.cabinetName },
                                  focusCategoryId: item.fabricCategoryId,
                                })
                              }
                              startIcon={<Iconify icon="solar:pen-bold-duotone" width={16} />}
                            >
                              ปรับ Par
                            </Button>
                          )}
                        </Stack>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Scrollbar>
    );
  }

  return (
    <Stack spacing={3}>
      <Card>
        <CardHeader
          avatar={<SectionAvatar icon="solar:star-shine-bold-duotone" color="secondary" />}
          title="ผ้าเพิ่มพิเศษ"
          subheader="เติมผ้าประเภทที่ตู้ไม่ได้ตั้งจำนวนไว้ — ระบบตั้งจำนวนที่ต้องมี (Par) ให้อัตโนมัติตามจำนวนที่เติมครั้งแรก"
          action={
            <Button
              size="small"
              color="inherit"
              variant="outlined"
              disabled={filtered.length === 0}
              onClick={handleExport}
              startIcon={<Iconify icon="solar:file-download-bold-duotone" />}
            >
              Excel
            </Button>
          }
          sx={{ mb: 2 }}
        />

        <Stack spacing={2} sx={{ px: 3, pb: 2 }}>
          <Alert severity="info" variant="outlined">
            รายการ &quot;รอยืนยัน&quot; ยังติดป้าย <b>เพิ่มพิเศษ</b> ทุกหน้า และไม่แจ้งเตือน Par ต่ำ
            — กด &quot;ยืนยัน&quot; เพื่อใช้เป็นจำนวนที่ต้องมีปกติ หรือ &quot;ปรับ Par&quot;
            เพื่อแก้จำนวน / ลบออกจากตู้ (ประวัติยังเก็บไว้ที่หน้านี้)
            {!canEditPar && ' (ต้องมีสิทธิ์แก้ไขโครงสร้างโรงพยาบาลจึงจะยืนยันได้)'}
          </Alert>

          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
            <Tabs
              value={filter}
              onChange={(e, v) => setFilter(v)}
              variant="scrollable"
              scrollButtons="auto"
              sx={{ flexGrow: 1 }}
            >
              {FILTERS.map((f) => {
                const count = f.value === 'all' ? totalCount : (counts[f.value] ?? 0);
                return (
                  <Tab
                    key={f.value}
                    value={f.value}
                    iconPosition="end"
                    label={f.label}
                    icon={
                      <Label
                        variant={f.value === filter ? 'filled' : 'soft'}
                        color={f.value === 'PENDING' ? 'secondary' : 'default'}
                      >
                        {count}
                      </Label>
                    }
                  />
                );
              })}
            </Tabs>
            <TextField
              size="small"
              placeholder="ค้นหาประเภทผ้า / ตู้ / แผนก / ผู้เติม..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              sx={{ width: { xs: 1, md: 320 } }}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <Iconify icon="eva:search-fill" sx={{ color: 'text.disabled' }} />
                  </InputAdornment>
                ),
              }}
            />
          </Stack>
          {truncated && (
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              แสดง 1,000 รายการล่าสุด
            </Typography>
          )}
        </Stack>

        <Box sx={{ pb: 1 }}>{content}</Box>
      </Card>

      <ParLevelDialog
        open={!!editTarget}
        onClose={() => setEditTarget(null)}
        cabinet={editTarget?.cabinet}
        hospitalId={hospitalId}
        categories={categories}
        focusCategoryId={editTarget?.focusCategoryId}
        onSaved={() => refreshSpecialAdditions()}
      />
    </Stack>
  );
}
