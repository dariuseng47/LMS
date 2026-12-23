'use client';

import { useRef, useMemo, useState, useEffect, useCallback } from 'react';

import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import Tooltip from '@mui/material/Tooltip';
import TextField from '@mui/material/TextField';
import { useTheme } from '@mui/material/styles';
import ButtonBase from '@mui/material/ButtonBase';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import CardHeader from '@mui/material/CardHeader';
import LoadingButton from '@mui/lab/LoadingButton';
import DialogTitle from '@mui/material/DialogTitle';
import Autocomplete from '@mui/material/Autocomplete';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import InputAdornment from '@mui/material/InputAdornment';
import LinearProgress from '@mui/material/LinearProgress';

import { useAutoScan } from 'src/hooks/use-auto-scan';
import { useEpcLookup } from 'src/hooks/use-epc-lookup';
import { usePermission } from 'src/hooks/use-has-permission';

import { fDateTime } from 'src/utils/format-time';

import { scanCheckpoint } from 'src/actions/rfidReader';
import { fetchReferItems, fetchReferBatch, createReferBatch, useGetReferSources } from 'src/actions/referReceive';

import { Label } from 'src/components/label';
import { toast } from 'src/components/snackbar';
import { Iconify } from 'src/components/iconify';
import { Scrollbar } from 'src/components/scrollbar';
import { EmptyContent } from 'src/components/empty-content';

import { FabricItemProfileDialog } from 'src/sections/fabric/fabric-item-profile-dialog';
import { fAge, cabinetLabel } from 'src/sections/ward-outstanding/ward-outstanding-utils';
import { STATUS_LABEL, STATUS_COLOR, scanEventMeta } from 'src/sections/fabric/fabric-constants';

import { SectionAvatar } from './restock-section-avatar';
import { ReaderNotSelectedAlert } from './scan-reader-tab';
import { NotFoundTagsButton } from './not-found-tags-button';
import { lastPlaceOf, exportReferReport, summarizeReferItems, REFER_REASON_PRESETS } from './refer-utils';

// ----------------------------------------------------------------------

const MAX_CONTINUOUS_MS = 10 * 60 * 1000;
const MAX_ROWS = 300;

function parseEpcCodes(raw) {
  return [...new Set(raw.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))];
}

function ReferTagRow({ epc, entry, onOpen, onRemove }) {
  const theme = useTheme();
  const state = entry?.state ?? 'pending';
  const item = entry?.item;
  const place = item ? lastPlaceOf(item) : '';

  return (
    <Stack
      direction="row"
      spacing={1.5}
      alignItems="flex-start"
      sx={{
        p: 1.5,
        borderRadius: 1.5,
        border: `1px solid ${theme.vars.palette.divider}`,
        bgcolor: 'background.paper',
        ...(state === 'error' && { borderColor: 'warning.main' }),
      }}
    >
      <ButtonBase
        disabled={state !== 'found'}
        onClick={() => onOpen(epc)}
        sx={{ flex: 1, minWidth: 0, display: 'block', textAlign: 'left', borderRadius: 1 }}
      >
        {state === 'found' ? (
          <>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography variant="subtitle2">{item.categoryName || 'ไม่ระบุประเภทผ้า'}</Typography>
              <Label color={STATUS_COLOR[item.status] || 'default'}>{STATUS_LABEL[item.status] ?? item.status}</Label>
              {item.referCount > 0 && (
                <Label color="warning" startIcon={<Iconify icon="solar:map-arrow-left-bold-duotone" />}>
                  เคยหลุด {item.referCount} ครั้ง
                </Label>
              )}
            </Stack>
            <Typography variant="caption" sx={{ fontFamily: 'monospace', color: 'text.secondary', wordBreak: 'break-all' }}>
              {epc}
            </Typography>
            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.5 }}>
              <Iconify icon="solar:map-point-bold-duotone" width={16} sx={{ color: 'primary.main', flexShrink: 0 }} />
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                แผนกสุดท้าย: {place || 'ไม่ทราบ (ยังไม่เคยจ่ายเข้าตู้)'}
                {item.lastCabinetName ? ` · ${cabinetLabel(item.lastCabinetName)}` : ''}
              </Typography>
            </Stack>
            <Typography variant="caption" component="div" sx={{ color: 'text.secondary', pl: 2.75 }}>
              {item.lastWardAt ? `เข้าแผนกเมื่อ ${fDateTime(item.lastWardAt)} (${fAge(item.lastWardAt)}ที่แล้ว)` : ''}
              {item.lastScannedAt
                ? `${item.lastWardAt ? ' · ' : ''}สแกนล่าสุด: ${scanEventMeta(item.lastEventType).label} ${fDateTime(item.lastScannedAt)}`
                : ''}
              {item.stillAtWard ? ' · ระบบยังคิดว่าผ้าอยู่ที่แผนก' : ''}
            </Typography>
          </>
        ) : (
          <>
            <Typography variant="body2" sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>
              {epc}
            </Typography>
            <Typography variant="caption" sx={{ color: state === 'error' ? 'warning.main' : 'text.disabled' }}>
              {state === 'error' ? 'ตรวจไม่สำเร็จ' : 'กำลังตรวจกับระบบ…'}
            </Typography>
          </>
        )}
      </ButtonBase>
      <IconButton size="small" onClick={() => onRemove(epc)}>
        <Iconify icon="mingcute:close-line" width={16} />
      </IconButton>
    </Stack>
  );
}

function SummaryList({ title, rows, total, color }) {
  if (!rows.length) return null;
  return (
    <Box>
      <Typography variant="overline" sx={{ color: 'text.secondary' }}>
        {title}
      </Typography>
      <Stack spacing={0.75} sx={{ mt: 0.5 }}>
        {rows.slice(0, 8).map((r) => (
          <Box key={r.label}>
            <Stack direction="row" justifyContent="space-between" spacing={1}>
              <Typography variant="body2" noWrap sx={{ minWidth: 0 }}>
                {r.label}
              </Typography>
              <Typography variant="subtitle2">{r.count.toLocaleString('th-TH')}</Typography>
            </Stack>
            <LinearProgress
              variant="determinate"
              value={total ? (r.count / total) * 100 : 0}
              color={color}
              sx={{ height: 4, borderRadius: 1, bgcolor: 'action.hover' }}
            />
          </Box>
        ))}
        {rows.length > 8 && (
          <Typography variant="caption" sx={{ color: 'text.disabled' }}>
            และอีก {rows.length - 8} รายการ
          </Typography>
        )}
      </Stack>
    </Box>
  );
}

// ----------------------------------------------------------------------

export function ReferScanCard({ hospitalId, reader, active, onOpenReader, onSaved }) {
  const { devices, devicesLoading, deviceId } = reader;
  const { can } = usePermission();
  const canEdit = can('web.operations.refer_receive.edit');

  const [scanning, setScanning] = useState(false);
  const [epcs, setEpcs] = useState([]);
  const seenRef = useRef(new Set());

  const addEpcs = useCallback((codes) => {
    const fresh = [];
    codes.forEach((raw) => {
      const code = typeof raw === 'string' ? raw.trim() : raw?.epc?.trim();
      if (!code || seenRef.current.has(code)) return;
      seenRef.current.add(code);
      fresh.push(code);
    });
    if (fresh.length) setEpcs((prev) => [...[...fresh].reverse(), ...prev]);
    return fresh.length;
  }, []);

  const removeEpc = useCallback((code) => {
    seenRef.current.delete(code);
    setEpcs((prev) => prev.filter((c) => c !== code));
  }, []);

  const handleClear = useCallback(() => {
    seenRef.current = new Set();
    setEpcs([]);
  }, []);

  const lookup = useEpcLookup(epcs, hospitalId, fetchReferItems);
  const { listedEpcs, notFoundEpcs } = lookup;

  // ---------- เครื่องอ่าน ----------
  const handleScanOnce = useCallback(async () => {
    if (!deviceId) {
      toast.error('เลือกเครื่องอ่าน RFID ก่อน');
      return;
    }
    setScanning(true);
    try {
      const { epcs: tags } = await scanCheckpoint(Number(deviceId), hospitalId);
      if (tags.length === 0) toast.error('ไม่พบแท็กในระยะสัญญาณ');
      else {
        const added = addEpcs(tags);
        toast.success(added ? `อ่านแท็กใหม่ได้ ${added} รายการ` : 'แท็กที่อ่านได้อยู่ในรายการแล้วทั้งหมด');
      }
    } catch (error) {
      toast.error(error?.message || 'สแกนไม่สำเร็จ — ตรวจสอบว่าเครื่องอ่านเปิดอยู่และเชื่อมเครือข่ายได้');
    } finally {
      setScanning(false);
    }
  }, [deviceId, hospitalId, addEpcs]);

  const handleContinuousTags = useCallback((tags) => addEpcs(tags), [addEpcs]);
  const { running: continuous, start: startContinuous, stop: stopContinuous } = useAutoScan({
    hospitalId,
    onTags: handleContinuousTags,
    maxErrors: 3,
  });

  const [continuousSec, setContinuousSec] = useState(0);
  useEffect(() => {
    if (!continuous) return undefined;
    const startedAt = Date.now();
    setContinuousSec(0);
    const timer = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      setContinuousSec(Math.floor(elapsed / 1000));
      if (elapsed >= MAX_CONTINUOUS_MS) {
        stopContinuous();
        toast.info('หยุดอ่านต่อเนื่องอัตโนมัติ (ครบ 10 นาที)');
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [continuous, stopContinuous]);

  useEffect(() => {
    if (!active) stopContinuous();
  }, [active, stopContinuous]);

  const handleToggleContinuous = () => {
    if (continuous) {
      stopContinuous();
      return;
    }
    if (!deviceId) {
      toast.error('เลือกเครื่องอ่าน RFID ก่อน');
      return;
    }
    startContinuous(Number(deviceId));
  };

  const [manualOpen, setManualOpen] = useState(false);
  const [manualText, setManualText] = useState('');

  // ---------- ข้อมูลที่ตรวจแล้ว ----------
  const foundItems = useMemo(
    () => epcs.map((c) => lookup.results[c]).filter((e) => e?.state === 'found').map((e) => e.item),
    [epcs, lookup.results]
  );
  const summary = useMemo(() => summarizeReferItems(foundItems), [foundItems]);

  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const filteredEpcs = useMemo(
    () =>
      listedEpcs.filter((code) => {
        if (!q) return true;
        const item = lookup.results[code]?.item;
        return (
          code.toLowerCase().includes(q) ||
          item?.categoryName?.toLowerCase().includes(q) ||
          lastPlaceOf(item ?? {}).toLowerCase().includes(q) ||
          item?.lastCabinetName?.toLowerCase().includes(q)
        );
      }),
    [listedEpcs, lookup.results, q]
  );

  // ---------- ฟอร์ม ----------
  const { referFromOptions, reasonOptions, refreshSources } = useGetReferSources(hospitalId);
  const reasonChoices = useMemo(
    () => [...new Set([...REFER_REASON_PRESETS, ...reasonOptions])],
    [reasonOptions]
  );
  const [referFrom, setReferFrom] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState(null);

  const canSave =
    canEdit && foundItems.length > 0 && lookup.ready && referFrom.trim() && reason.trim() && !saving;

  const handleSave = async () => {
    setSaving(true);
    try {
      const result = await createReferBatch(hospitalId, {
        epcCodes: foundItems.map((i) => i.epcCode),
        referFrom: referFrom.trim(),
        reason: reason.trim(),
        note: note.trim() || null,
        source: 'WEB',
        deviceId: deviceId ? Number(deviceId) : null,
      });
      toast.success(`บันทึกรับผ้ารีเฟอร์ ${result.itemCount} ชิ้นแล้ว`);
      setLastSaved({ batchId: result.batchId, itemCount: result.itemCount, referFrom: referFrom.trim() });
      stopContinuous();
      handleClear();
      setNote('');
      refreshSources();
      onSaved?.();
    } catch (error) {
      toast.error(error?.message || 'บันทึกไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const handleExportCurrent = () =>
    exportReferReport({
      items: foundItems,
      meta: { referFrom: referFrom.trim() || null, reason: reason.trim() || null, note: note.trim() || null },
    });

  const handleExportSaved = async () => {
    try {
      const { batch, items } = await fetchReferBatch(hospitalId, lastSaved.batchId);
      exportReferReport({
        items,
        meta: { ...batch, at: batch.createdAt, batchId: batch.id },
      });
    } catch (error) {
      toast.error(error?.message || 'ดาวน์โหลดรายงานไม่สำเร็จ');
    }
  };

  const [profile, setProfile] = useState({ epc: null, open: false });

  return (
    <Box sx={{ gap: 3, display: 'grid', alignItems: 'start', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 7fr) minmax(0, 5fr)' } }}>
      <Card>
        <CardHeader
          avatar={<SectionAvatar icon="solar:map-arrow-left-bold-duotone" color="warning" />}
          title="1. สแกนผ้าที่ได้คืนจากโรงพยาบาลอื่น"
          subheader="ระบบบอกสถานะ + แผนก/ตู้สุดท้ายที่ผ้าอยู่ก่อนหลุดไป · กดผ้าเพื่อดูประวัติทั้งหมด"
        />
        <Stack spacing={2} sx={{ p: 3, pt: 2 }}>
          <ReaderNotSelectedAlert reader={reader} onOpenReader={onOpenReader} />
          {!devicesLoading && devices.length === 0 && (
            <Alert severity="info">ยังไม่มีเครื่องอ่าน RFID จุดตรวจสอบ — กรอก/วางรหัส EPC เองได้จากปุ่มคีย์บอร์ด</Alert>
          )}

          <Stack direction="row" spacing={1.5}>
            <Button
              size="large"
              variant="contained"
              color={continuous ? 'error' : 'warning'}
              disabled={!deviceId || scanning}
              onClick={handleToggleContinuous}
              startIcon={<Iconify icon={continuous ? 'solar:stop-circle-bold' : 'solar:radar-2-bold-duotone'} width={26} />}
              sx={{ flex: 1, minHeight: 60, fontSize: 18, fontWeight: 700 }}
            >
              {continuous
                ? `หยุดอ่าน · ${Math.floor(continuousSec / 60)}:${String(continuousSec % 60).padStart(2, '0')}`
                : 'เริ่มอ่านต่อเนื่อง'}
            </Button>
            <LoadingButton
              size="large"
              variant="outlined"
              loading={scanning}
              disabled={!deviceId || continuous}
              onClick={handleScanOnce}
              sx={{ minHeight: 60, px: 2.5, fontWeight: 700 }}
            >
              อ่านครั้งเดียว
            </LoadingButton>
            <Tooltip title="กรอกรหัส EPC เอง (วางได้หลายรายการ)">
              <Button variant="outlined" color="inherit" onClick={() => setManualOpen(true)} sx={{ minWidth: 0, px: 2 }}>
                <Iconify icon="solar:keyboard-bold-duotone" width={24} />
              </Button>
            </Tooltip>
          </Stack>

          <Stack direction="row" spacing={1} alignItems="center">
            <TextField
              size="small"
              fullWidth
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหา EPC / ประเภทผ้า / แผนก / ตู้"
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <Iconify icon="eva:search-fill" sx={{ color: 'text.disabled' }} />
                  </InputAdornment>
                ),
              }}
            />
            <Button
              color="error"
              variant="outlined"
              disabled={epcs.length === 0}
              onClick={handleClear}
              startIcon={<Iconify icon="solar:trash-bin-trash-bold" />}
              sx={{ flexShrink: 0 }}
            >
              ล้าง
            </Button>
          </Stack>

          <Stack direction="row" flexWrap="wrap" gap={1} alignItems="center">
            <Chip color="primary" variant="soft" label={`พบในระบบ ${lookup.foundCount.toLocaleString('th-TH')} ชิ้น`} />
            {lookup.pendingCount > 0 && <Chip variant="soft" label={`กำลังตรวจ ${lookup.pendingCount}`} />}
            {notFoundEpcs.length > 0 && <NotFoundTagsButton epcs={notFoundEpcs} onRemove={removeEpc} />}
            {lookup.failedCount > 0 && (
              <Chip
                color="warning"
                onClick={lookup.retryFailed}
                icon={<Iconify icon="solar:restart-bold" />}
                label={`ตรวจไม่สำเร็จ ${lookup.failedCount} — แตะเพื่อลองใหม่`}
              />
            )}
          </Stack>

          {listedEpcs.length === 0 ? (
            <EmptyContent
              title="ยังไม่มีผ้าในรายการ"
              description="กด “เริ่มอ่านต่อเนื่อง” แล้วนำผ้าที่ได้คืนผ่านเครื่องอ่าน หรือกดปุ่มคีย์บอร์ดเพื่อกรอกรหัส EPC"
              sx={{ py: 5 }}
            />
          ) : (
            <Scrollbar sx={{ maxHeight: 620 }}>
              <Stack spacing={1} sx={{ pr: 1 }}>
                {filteredEpcs.slice(0, MAX_ROWS).map((code) => (
                  <ReferTagRow
                    key={code}
                    epc={code}
                    entry={lookup.results[code]}
                    onOpen={(epc) => setProfile({ epc, open: true })}
                    onRemove={removeEpc}
                  />
                ))}
                {filteredEpcs.length > MAX_ROWS && (
                  <Typography variant="caption" sx={{ textAlign: 'center', color: 'text.secondary' }}>
                    แสดง {MAX_ROWS} รายการล่าสุด — อีก {filteredEpcs.length - MAX_ROWS} ชิ้นนับรวมในสรุป/รายงานแล้ว
                  </Typography>
                )}
              </Stack>
            </Scrollbar>
          )}
        </Stack>
      </Card>

      <Stack spacing={3}>
        {lastSaved && (
          <Alert
            severity="success"
            onClose={() => setLastSaved(null)}
            action={
              <Button color="inherit" size="small" onClick={handleExportSaved} startIcon={<Iconify icon="solar:file-text-bold-duotone" />}>
                Export รายงาน
              </Button>
            }
          >
            บันทึกรับผ้ารีเฟอร์จาก <b>{lastSaved.referFrom}</b> {lastSaved.itemCount} ชิ้นแล้ว (ชุด #{lastSaved.batchId})
          </Alert>
        )}

        <Card>
          <CardHeader
            avatar={<SectionAvatar icon="solar:chart-square-bold-duotone" color="info" />}
            title="สรุปชุดที่สแกนได้"
            subheader={`${foundItems.length.toLocaleString('th-TH')} ชิ้น`}
            action={
              <Button
                size="small"
                variant="outlined"
                color="success"
                disabled={foundItems.length === 0}
                onClick={handleExportCurrent}
                startIcon={<Iconify icon="solar:file-text-bold-duotone" />}
                sx={{ mr: 1 }}
              >
                Export Excel
              </Button>
            }
          />
          <Stack spacing={2.5} sx={{ p: 3, pt: 2 }}>
            {foundItems.length === 0 ? (
              <Typography variant="body2" sx={{ color: 'text.disabled' }}>
                สแกนผ้าแล้วสรุปจะขึ้นที่นี่ (แยกตามแผนกสุดท้าย / ประเภทผ้า / สถานะ)
              </Typography>
            ) : (
              <>
                <SummaryList title="แผนกสุดท้ายก่อนหลุดไป" rows={summary.byWard} total={foundItems.length} color="primary" />
                <SummaryList title="ประเภทผ้า" rows={summary.byCategory} total={foundItems.length} color="secondary" />
                <SummaryList title="สถานะตอนสแกน" rows={summary.byStatus} total={foundItems.length} color="info" />
              </>
            )}
          </Stack>
        </Card>

        <Card>
          <CardHeader
            avatar={<SectionAvatar icon="solar:pen-new-square-bold-duotone" color="primary" />}
            title="2. บันทึกที่มา / สาเหตุ"
            subheader="บันทึกเป็นประวัติผูกกับผ้าทุกชิ้นในชุด (ไม่เปลี่ยนสถานะผ้า)"
          />
          <Stack spacing={2} sx={{ p: 3, pt: 2 }}>
            <Autocomplete
              freeSolo
              options={referFromOptions}
              inputValue={referFrom}
              onInputChange={(_, v) => setReferFrom(v)}
              renderInput={(params) => (
                <TextField
                  {...params}
                  required
                  label="รับคืนมาจาก (โรงพยาบาล / หน่วยงาน)"
                  placeholder="พิมพ์ชื่อ เช่น รพ.ศูนย์ขอนแก่น"
                  inputProps={{ ...params.inputProps, maxLength: 255 }}
                />
              )}
            />
            <Autocomplete
              freeSolo
              options={reasonChoices}
              inputValue={reason}
              onInputChange={(_, v) => setReason(v)}
              renderInput={(params) => (
                <TextField
                  {...params}
                  required
                  label="สาเหตุที่ผ้าหลุดไป"
                  placeholder="เลือก หรือพิมพ์เอง"
                  inputProps={{ ...params.inputProps, maxLength: 255 }}
                />
              )}
            />
            <Stack direction="row" flexWrap="wrap" gap={0.75}>
              {REFER_REASON_PRESETS.map((r) => (
                <Chip key={r} size="small" variant={reason === r ? 'filled' : 'outlined'} color={reason === r ? 'primary' : 'default'} label={r} onClick={() => setReason(r)} />
              ))}
            </Stack>
            <TextField
              label="หมายเหตุ (ไม่บังคับ)"
              multiline
              minRows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              inputProps={{ maxLength: 1000 }}
            />
            {!canEdit && (
              <Alert severity="info">บัญชีนี้ดูได้อย่างเดียว — ไม่มีสิทธิ์บันทึกรับผ้ารีเฟอร์</Alert>
            )}
            {foundItems.length > 0 && !lookup.ready && (
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                รอตรวจแท็กกับระบบให้ครบก่อนบันทึก…
              </Typography>
            )}
            <LoadingButton
              size="large"
              variant="contained"
              color="warning"
              loading={saving}
              disabled={!canSave}
              onClick={handleSave}
              startIcon={<Iconify icon="solar:diskette-bold-duotone" />}
              sx={{ minHeight: 52, fontWeight: 700 }}
            >
              บันทึกรับผ้ารีเฟอร์ ({foundItems.length.toLocaleString('th-TH')} ชิ้น)
            </LoadingButton>
          </Stack>
        </Card>
      </Stack>

      <Dialog open={manualOpen} onClose={() => setManualOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>กรอกรหัส EPC (วางได้หลายรายการ)</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={5}
            value={manualText}
            onChange={(e) => setManualText(e.target.value)}
            placeholder={'EPC-0001\nEPC-0002'}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={() => setManualOpen(false)}>
            ยกเลิก
          </Button>
          <Button
            variant="contained"
            disabled={!manualText.trim()}
            onClick={() => {
              const added = addEpcs(parseEpcCodes(manualText));
              toast.success(added ? `เพิ่มเข้ารายการ ${added} รายการ` : 'รหัสที่กรอกอยู่ในรายการแล้วทั้งหมด');
              setManualText('');
              setManualOpen(false);
            }}
          >
            เพิ่ม
          </Button>
        </DialogActions>
      </Dialog>

      <FabricItemProfileDialog
        epc={profile.epc}
        hospitalId={hospitalId}
        open={profile.open}
        onClose={() => setProfile((p) => ({ ...p, open: false }))}
        onChanged={(epc) => lookup.recheck(epc)}
      />
    </Box>
  );
}
