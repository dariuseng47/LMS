'use client';

import { useMemo, useState } from 'react';

import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import Button from '@mui/material/Button';
import Divider from '@mui/material/Divider';
import Tooltip from '@mui/material/Tooltip';
import TableRow from '@mui/material/TableRow';
import { alpha } from '@mui/material/styles';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import CardHeader from '@mui/material/CardHeader';
import Typography from '@mui/material/Typography';
import ButtonBase from '@mui/material/ButtonBase';
import TableContainer from '@mui/material/TableContainer';

import { fToNow, fDateTime } from 'src/utils/format-time';

import { Iconify } from 'src/components/iconify';
import { Scrollbar } from 'src/components/scrollbar';

import { deviceName } from 'src/sections/devices/device-constants';

import {
  STATUS_LABEL,
  STATUS_COLOR,
  scanLogLabel,
  scanEventMeta,
  stockScanExpectedStatuses,
} from '../fabric/fabric-constants';

// ----------------------------------------------------------------------
// "พบผ้าข้ามขั้นตอน" — บอกให้ชัดว่าผ้า "อยู่สถานะไหนก่อนสแกน" -> "ถูกสแกนที่ขั้นตอนไหน" และข้ามอะไรไป
// ข้อมูลจาก GET /alerts (stepSkipped รายชิ้นล่าสุด + stepSkippedPatterns สรุปทั้ง 7 วัน)
// ----------------------------------------------------------------------

const WARD_STATUSES = ['WARD_CABINET', 'IN_USE_WARD'];
const STOCK_STATUSES = ['CENTRAL_STOCK', 'CENTRAL_SUPPLY'];

// สถานะต้นทางปกติของแต่ละขั้นตอน — ตรงกับเงื่อนไข is_step_skipped ฝั่ง server
// (scans.controller.js WASH_RECEIVE_SOURCE_STATUSES / weightGate / bundleCheck, stockScan.controller.js)
function expectedFromStatuses(eventType, toStatus) {
  switch (eventType) {
    case 'WASH_RECEIVE':
      return ['WARD_CABINET', 'IN_USE_WARD', 'REWASH'];
    case 'WEIGHT_COUNT':
      return ['WASH', 'REWASH'];
    case 'BUNDLE_CHECK':
      return ['WASH'];
    case 'STOCK_SCAN':
      return stockScanExpectedStatuses(toStatus);
    default:
      return [];
  }
}

const statusText = (status) => STATUS_LABEL[status] ?? status ?? 'ไม่ทราบ';

// อธิบายเป็นภาษาคนว่าข้ามอะไรไป
function explainSkip({
  event_type: eventType,
  from_status: from,
  to_status: to,
  from_registration,
}) {
  const isWard = WARD_STATUSES.includes(from);
  const isStock = STOCK_STATUSES.includes(from);

  if (eventType === 'STOCK_SCAN') {
    if (from === to) {
      return from_registration
        ? 'ผ้าใหม่อยู่สต๊อกกลางตั้งแต่ลงทะเบียนแล้ว ถูกสแกนเข้าสต๊อคซ้ำ'
        : `ผ้าอยู่${statusText(to)}อยู่แล้ว ถูกสแกนเข้าซ้ำ (ยังไม่ได้จ่ายออก/ส่งซัก)`;
    }
    if (isWard) return 'ผ้าจากวอร์ดเข้าสต๊อคเลย โดยไม่ผ่านรับผ้ากลับเข้าซักและรับผ้าหลังซัก';
    if (from === 'REWASH') return 'ผ้าส่งซักใหม่เข้าสต๊อคเลย โดยยังไม่ผ่านรับผ้าหลังซัก';
  }
  if (eventType === 'WASH_RECEIVE') {
    if (isStock) {
      return from_registration
        ? 'ผ้าใหม่ยังไม่เคยจ่ายออกไปวอร์ด แต่ถูกส่งซัก'
        : `ผ้าอยู่${statusText(from)} ยังไม่ได้จ่ายไปตู้แผนก แต่ถูกส่งซักอีกรอบ`;
    }
    if (from === 'WASH') return 'ซักซ้ำ — ผ้าจากรอบซักก่อนยังไม่ได้สแกนเข้าสต๊อค';
  }
  if (eventType === 'WEIGHT_COUNT') {
    if (isStock) return `ผ้าอยู่${statusText(from)} ยังไม่ได้ใช้งาน/ส่งซัก แต่มาผ่านจุดชั่งน้ำหนัก`;
    if (isWard) return 'ผ้าจากวอร์ดมาผ่านจุดชั่งน้ำหนัก โดยไม่ผ่านรับผ้ากลับเข้าซัก';
  }
  if (eventType === 'BUNDLE_CHECK') {
    if (isStock) return `ผ้าอยู่${statusText(from)}แล้ว แต่ถูกนำมาตรวจนับมัดอีก`;
    if (isWard) return 'ผ้าจากวอร์ดมาโต๊ะพับ โดยไม่ผ่านการรับกลับเข้าซัก/ชั่งน้ำหนัก';
  }
  return `สถานะเดิม (${statusText(from)}) ไม่ใช่สถานะที่ควรมาก่อนขั้นตอนนี้`;
}

// คีย์รูปแบบ สถานะเดิม|ผ้าใหม่?|ขั้นตอน|สถานะหลังสแกน — ใช้จับคู่การ์ดสรุปกับรายการรายชิ้น
const keyOf = (r) => `${r.from_status}|${!!r.from_registration}|${r.event_type}|${r.to_status}`;

const stepLabel = (eventType, toStatus) =>
  scanLogLabel({ event_type: eventType, stock_type: toStatus });

// ----------------------------------------------------------------------

function StatusPill({ status, registration, size = 'small' }) {
  if (!status) {
    return <Chip size={size} variant="outlined" label="ไม่ทราบ" />;
  }
  return (
    <Chip
      size={size}
      variant="soft"
      color={STATUS_COLOR[status] ?? 'default'}
      label={registration ? `${statusText(status)} (ผ้าใหม่)` : statusText(status)}
    />
  );
}

function StepPill({ eventType, toStatus }) {
  const meta = scanEventMeta(eventType);
  return (
    <Chip
      size="small"
      variant="outlined"
      color="warning"
      icon={<Iconify icon={meta.icon} width={16} />}
      label={stepLabel(eventType, toStatus)}
      sx={{ fontWeight: 600 }}
    />
  );
}

function Arrow({ warn }) {
  return (
    <Iconify
      icon="eva:arrow-forward-fill"
      width={18}
      sx={{ color: warn ? 'warning.main' : 'text.disabled', flexShrink: 0 }}
    />
  );
}

// เส้นทางปกติของผ้า — โชว์ไว้บนสุดให้ผู้ใช้เทียบได้ว่าผ้าแต่ละชิ้นข้ามช่วงไหน
function NormalFlow() {
  const steps = [
    { status: 'WARD_CABINET', label: 'ตู้แผนก / ใช้งานที่วอร์ด' },
    { via: 'รับผ้ากลับเข้าซัก / รับผ้าหลังซัก' },
    { status: 'WASH', label: 'ซัก ชั่ง พับ' },
    { via: 'สแกนเข้าสต๊อค' },
    { status: 'CENTRAL_STOCK', label: 'สต๊อกกลาง / จ่ายกลาง' },
    { via: 'จ่ายผ้าไปตู้แผนก' },
    { status: 'WARD_CABINET', label: 'ตู้แผนก' },
  ];
  return (
    <Box
      sx={{
        px: 2,
        py: 1.5,
        borderRadius: 1.5,
        bgcolor: 'background.neutral',
      }}
    >
      <Typography variant="overline" sx={{ color: 'text.secondary', display: 'block', mb: 1 }}>
        เส้นทางปกติของผ้า
      </Typography>
      <Stack direction="row" alignItems="center" flexWrap="wrap" sx={{ gap: 1 }}>
        {steps.map((step, i) =>
          step.via ? (
            <Stack key={i} direction="row" alignItems="center" spacing={0.5}>
              <Arrow />
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                {step.via}
              </Typography>
              <Arrow />
            </Stack>
          ) : (
            <Chip
              key={i}
              size="small"
              variant="soft"
              color={STATUS_COLOR[step.status]}
              label={step.label}
            />
          )
        )}
      </Stack>
    </Box>
  );
}

function PatternCard({ pattern, selected, onClick }) {
  return (
    <ButtonBase
      onClick={onClick}
      sx={(theme) => ({
        p: 2,
        width: 1,
        height: 1,
        textAlign: 'left',
        borderRadius: 1.5,
        display: 'block',
        border: `1px solid ${selected ? theme.vars.palette.warning.main : theme.vars.palette.divider}`,
        bgcolor: selected ? alpha(theme.palette.warning.main, 0.08) : 'transparent',
        transition: theme.transitions.create(['border-color', 'background-color']),
        '&:hover': { borderColor: theme.vars.palette.warning.main },
      })}
    >
      <Stack direction="row" alignItems="baseline" spacing={0.75} sx={{ mb: 1.25 }}>
        <Typography variant="h4" sx={{ color: 'warning.main' }}>
          {pattern.count.toLocaleString()}
        </Typography>
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          ชิ้น
        </Typography>
      </Stack>

      <Stack direction="row" alignItems="center" flexWrap="wrap" sx={{ gap: 0.75, mb: 1 }}>
        <StatusPill status={pattern.from_status} registration={pattern.from_registration} />
        <Arrow warn />
        <StepPill eventType={pattern.event_type} toStatus={pattern.to_status} />
      </Stack>

      <Typography variant="body2" sx={{ mb: 0.5 }}>
        {explainSkip(pattern)}
      </Typography>
      <Typography variant="caption" sx={{ color: 'text.disabled' }}>
        ล่าสุด {fToNow(pattern.last_at)}
      </Typography>
    </ButtonBase>
  );
}

// ----------------------------------------------------------------------

export function StepSkippedSection({ rows, patterns, total }) {
  const [selectedKey, setSelectedKey] = useState(null);

  const filteredRows = useMemo(
    () => (selectedKey ? rows.filter((r) => keyOf(r) === selectedKey) : rows),
    [rows, selectedKey]
  );
  const selectedPattern = patterns.find((p) => keyOf(p) === selectedKey);

  return (
    <Card>
      <CardHeader
        avatar={
          <Iconify
            icon="solar:danger-triangle-bold-duotone"
            width={24}
            sx={{ color: 'warning.main' }}
          />
        }
        title={
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="h6">พบผ้าข้ามขั้นตอน</Typography>
            <Chip size="small" color="error" label={total.toLocaleString()} />
          </Stack>
        }
        subheader="ผ้าที่ถูกสแกนในขั้นตอนที่ไม่ต่อจากสถานะเดิมของมัน (7 วันล่าสุด) — กดการ์ดเพื่อดูเฉพาะรูปแบบนั้น"
      />

      <Stack spacing={2.5} sx={{ p: 3, pt: 2 }}>
        <NormalFlow />

        {patterns.length > 0 && (
          <Box
            sx={{
              gap: 2,
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(3, 1fr)' },
            }}
          >
            {patterns.map((p) => {
              const key = keyOf(p);
              return (
                <PatternCard
                  key={key}
                  pattern={p}
                  selected={key === selectedKey}
                  onClick={() => setSelectedKey((prev) => (prev === key ? null : key))}
                />
              );
            })}
          </Box>
        )}
      </Stack>

      <Divider />

      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        flexWrap="wrap"
        sx={{ px: 3, py: 2, gap: 1 }}
      >
        <Typography variant="subtitle2">
          รายการล่าสุด {filteredRows.length.toLocaleString()} ชิ้น
          {selectedPattern && (
            <Typography component="span" variant="body2" sx={{ color: 'text.secondary', ml: 1 }}>
              — {statusText(selectedPattern.from_status)} →{' '}
              {stepLabel(selectedPattern.event_type, selectedPattern.to_status)}
            </Typography>
          )}
        </Typography>
        {selectedKey && (
          <Button
            size="small"
            color="inherit"
            variant="outlined"
            startIcon={<Iconify icon="solar:eraser-bold" />}
            onClick={() => setSelectedKey(null)}
          >
            ล้างตัวกรอง
          </Button>
        )}
      </Stack>

      <Scrollbar sx={{ maxHeight: 560 }}>
        <TableContainer sx={{ minWidth: 960 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell>ผ้า</TableCell>
                <TableCell>ข้ามจาก → มาเจอที่</TableCell>
                <TableCell sx={{ minWidth: 260 }}>ปกติควรมาจาก / สิ่งที่ข้ามไป</TableCell>
                <TableCell>ขั้นตอนก่อนหน้าล่าสุด</TableCell>
                <TableCell>สแกนโดย / เวลา</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredRows.map((row) => {
                const expected = expectedFromStatuses(row.event_type, row.to_status);
                return (
                  <TableRow key={row.id} hover sx={{ verticalAlign: 'top' }}>
                    <TableCell>
                      <Typography variant="subtitle2">{row.category_name || '—'}</Typography>
                      <Typography
                        variant="caption"
                        sx={{ color: 'text.secondary', fontFamily: 'monospace', display: 'block' }}
                      >
                        {row.epc_code}
                      </Typography>
                      {row.current_status && (
                        <Typography variant="caption" sx={{ color: 'text.disabled' }}>
                          ตอนนี้: {statusText(row.current_status)}
                        </Typography>
                      )}
                    </TableCell>

                    <TableCell>
                      <Stack direction="row" alignItems="center" flexWrap="wrap" sx={{ gap: 0.75 }}>
                        <StatusPill status={row.from_status} registration={row.from_registration} />
                        <Arrow warn />
                        <StepPill eventType={row.event_type} toStatus={row.to_status} />
                      </Stack>
                      {row.from_status_inferred && (
                        <Tooltip title="รายการเก่าก่อนระบบเริ่มบันทึกสถานะเดิม — อนุมานจากประวัติการสแกนก่อนหน้า">
                          <Typography
                            variant="caption"
                            sx={{ color: 'text.disabled', mt: 0.5, display: 'inline-block' }}
                          >
                            * สถานะเดิมอนุมานจากประวัติ
                          </Typography>
                        </Tooltip>
                      )}
                    </TableCell>

                    <TableCell>
                      {expected.length > 0 && (
                        <Stack
                          direction="row"
                          flexWrap="wrap"
                          alignItems="center"
                          sx={{ gap: 0.5, mb: 0.75 }}
                        >
                          {expected.map((s) => (
                            <Chip
                              key={s}
                              size="small"
                              variant="outlined"
                              label={statusText(s)}
                              sx={{ height: 22, fontSize: 12 }}
                            />
                          ))}
                        </Stack>
                      )}
                      <Typography variant="body2" sx={{ color: 'warning.dark' }}>
                        {explainSkip(row)}
                      </Typography>
                    </TableCell>

                    <TableCell>
                      {row.prev_event_type ? (
                        <>
                          <Typography variant="body2">
                            {scanLogLabel({
                              event_type: row.prev_event_type,
                              stock_type: row.prev_stock_type,
                            })}
                          </Typography>
                          <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                            {fDateTime(row.prev_scanned_at)}
                          </Typography>
                        </>
                      ) : (
                        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                          ลงทะเบียนผ้าใหม่
                          <br />
                          <Typography component="span" variant="caption">
                            ยังไม่เคยสแกนผ่านขั้นตอนใด
                          </Typography>
                        </Typography>
                      )}
                    </TableCell>

                    <TableCell>
                      <Typography variant="body2">
                        {row.user_name || (row.device_type ? deviceName(row.device_type) : '—')}
                      </Typography>
                      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                        {fDateTime(row.scanned_at)}
                      </Typography>
                    </TableCell>
                  </TableRow>
                );
              })}
              {filteredRows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    ไม่มีรายการในช่วงล่าสุดสำหรับรูปแบบนี้ (แสดงรายชิ้นเฉพาะ {rows.length}{' '}
                    รายการล่าสุด)
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Scrollbar>

      {total > rows.length && (
        <Typography
          variant="caption"
          sx={{ display: 'block', px: 3, py: 1.5, color: 'text.disabled', textAlign: 'right' }}
        >
          แสดงรายชิ้น {rows.length} รายการล่าสุดจากทั้งหมด {total.toLocaleString()} รายการ
          (ยอดในการ์ดสรุปนับครบทั้ง 7 วัน)
        </Typography>
      )}
    </Card>
  );
}
