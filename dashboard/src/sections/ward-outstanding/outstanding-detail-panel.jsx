'use client';

import { useMemo, useState } from 'react';

import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import Switch from '@mui/material/Switch';
import Button from '@mui/material/Button';
import Tooltip from '@mui/material/Tooltip';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import { useTheme } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import ButtonBase from '@mui/material/ButtonBase';
import CardHeader from '@mui/material/CardHeader';
import Breadcrumbs from '@mui/material/Breadcrumbs';
import TableContainer from '@mui/material/TableContainer';
import InputAdornment from '@mui/material/InputAdornment';
import LinearProgress from '@mui/material/LinearProgress';
import FormControlLabel from '@mui/material/FormControlLabel';

import { fDateTime } from 'src/utils/format-time';

import { varAlpha, bgGradient } from 'src/theme/styles';

import { Iconify } from 'src/components/iconify';
import { Scrollbar } from 'src/components/scrollbar';
import { SpecialParChip } from 'src/components/special-par-chip';

import {
  fAge,
  fNumber,
  parColor,
  NODE_META,
  parPercent,
  AGE_BUCKETS,
  cabinetLabel,
  getAncestorPath,
  descendantCabinets,
} from './ward-outstanding-utils';

// ----------------------------------------------------------------------

function SectionTitle({ icon, color, title, subheader, action }) {
  return (
    <CardHeader
      avatar={
        <Box
          sx={{
            width: 40,
            height: 40,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 1.25,
            bgcolor: `${color}.lighter`,
            color: `${color}.darker`,
          }}
        >
          <Iconify icon={icon} width={22} />
        </Box>
      }
      title={title}
      subheader={subheader}
      action={action}
      sx={{ '& .MuiCardHeader-action': { alignSelf: 'center', m: 0 } }}
    />
  );
}

// ---------- หัวสรุป (hero) ----------

function DetailHero({ node, path, hospitalTotal, onSelect, onOpenItems }) {
  const theme = useTheme();
  const meta = NODE_META[node.type];
  const pal = theme.vars.palette[meta.color];
  const share = hospitalTotal > 0 ? Math.round((node.stats.qty / hospitalTotal) * 1000) / 10 : 0;

  return (
    <Card
      sx={{
        p: { xs: 2.5, md: 3 },
        color: 'common.white',
        position: 'relative',
        overflow: 'hidden',
        ...bgGradient({ color: `135deg, ${pal.main} 0%, ${pal.dark} 100%` }),
      }}
    >
      {/* ไอคอนใหญ่ตกแต่งมุมขวา + วงกลมโปร่ง */}
      <Box
        sx={{
          top: -60,
          right: -60,
          width: 220,
          height: 220,
          borderRadius: '50%',
          position: 'absolute',
          bgcolor: varAlpha(theme.vars.palette.common.whiteChannel, 0.08),
        }}
      />
      <Box
        sx={{
          right: { xs: 12, md: 28 },
          bottom: { xs: 12, md: 20 },
          position: 'absolute',
          filter: 'drop-shadow(0 8px 16px rgba(0,0,0,0.24))',
          opacity: { xs: 0.5, sm: 1 },
        }}
      >
        <Iconify
          icon={meta.emoji}
          width={92}
          sx={{ width: { xs: 64, md: 92 }, height: { xs: 64, md: 92 } }}
        />
      </Box>

      {path.length > 1 && (
        <Breadcrumbs
          separator={<Iconify icon="eva:arrow-ios-forward-fill" width={14} />}
          sx={{
            mb: 2,
            color: varAlpha(theme.vars.palette.common.whiteChannel, 0.72),
            position: 'relative',
          }}
        >
          {path.map((p, idx) => {
            const isLast = idx === path.length - 1;
            return (
              <ButtonBase
                key={p.key}
                disabled={isLast}
                onClick={() => onSelect(p.key)}
                sx={{
                  px: 0.75,
                  py: 0.25,
                  borderRadius: 0.75,
                  typography: 'caption',
                  fontWeight: isLast ? 700 : 500,
                  color: isLast ? 'common.white' : 'inherit',
                  '&:hover': { bgcolor: varAlpha(theme.vars.palette.common.whiteChannel, 0.12) },
                }}
              >
                {p.type === 'HOSPITAL' ? 'ทั้งโรงพยาบาล' : p.name}
              </ButtonBase>
            );
          })}
        </Breadcrumbs>
      )}

      <Stack spacing={0.5} sx={{ position: 'relative', pr: { sm: 14 } }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Chip
            size="small"
            icon={<Iconify icon={meta.icon} width={14} />}
            label={meta.label}
            sx={{
              height: 22,
              color: 'common.white',
              bgcolor: varAlpha(theme.vars.palette.common.whiteChannel, 0.2),
              '& .MuiChip-icon': { color: 'inherit' },
            }}
          />
        </Stack>
        <Typography variant="h4" sx={{ wordBreak: 'break-word' }}>
          {node.type === 'HOSPITAL' ? 'ภาพรวมทั้งโรงพยาบาล' : node.name}
        </Typography>
        <Typography variant="body2" sx={{ opacity: 0.8 }}>
          ผ้าที่คาดว่ายังคงเหลืออยู่ในตู้ + แผนก (เติมแล้ว แต่ยังไม่กลับมารับผ้าหลังซัก / เข้าสต๊อค)
        </Typography>

        <Stack direction="row" alignItems="flex-end" spacing={1} sx={{ pt: 1.5 }}>
          <Typography variant="h2" sx={{ lineHeight: 1 }}>
            {fNumber(node.stats.qty)}
          </Typography>
          <Typography variant="subtitle1" sx={{ pb: 0.5, opacity: 0.85 }}>
            ชิ้น
          </Typography>
          {node.type !== 'HOSPITAL' && (
            <Chip
              size="small"
              label={`${share}% ของทั้งโรงพยาบาล`}
              sx={{
                ml: 1,
                mb: 0.5,
                height: 22,
                color: 'common.white',
                bgcolor: varAlpha(theme.vars.palette.common.whiteChannel, 0.2),
              }}
            />
          )}
        </Stack>
        {node.stats.qty > 0 && (
          <Box sx={{ pt: 1.5 }}>
            <Button
              variant="contained"
              color="inherit"
              onClick={() => onOpenItems({})}
              startIcon={<Iconify icon="solar:tag-horizontal-bold-duotone" />}
              sx={{
                color: `${meta.color}.darker`,
                bgcolor: 'common.white',
                '&:hover': { bgcolor: varAlpha(theme.vars.palette.common.whiteChannel, 0.88) },
              }}
            >
              ดูผ้ารายชิ้น (แท็ก) ทั้งหมด
            </Button>
          </Box>
        )}
      </Stack>
    </Card>
  );
}

// ---------- ตัวเลขย่อย ----------

function MiniStat({ icon, color, label, value, unit, caption, progress, onClick }) {
  const theme = useTheme();
  const isDefault = color === 'default';
  const main = isDefault ? theme.vars.palette.grey[500] : theme.vars.palette[color].main;

  return (
    <Card
      component={onClick ? ButtonBase : 'div'}
      onClick={onClick}
      sx={{
        p: 2,
        height: 1,
        width: 1,
        display: 'block',
        textAlign: 'left',
        position: 'relative',
        overflow: 'hidden',
        ...(onClick && {
          transition: theme.transitions.create(['box-shadow', 'transform']),
          '&:hover': { boxShadow: theme.customShadows?.z8, transform: 'translateY(-2px)' },
          '&:hover .ministat-more': { opacity: 1 },
        }),
      }}
    >
      {onClick && (
        <Typography
          className="ministat-more"
          variant="caption"
          sx={{
            position: 'absolute',
            right: 12,
            bottom: 10,
            color: isDefault ? 'text.secondary' : `${color}.main`,
            fontWeight: 700,
            opacity: 0.7,
            transition: theme.transitions.create('opacity'),
          }}
        >
          ดูแท็ก ›
        </Typography>
      )}
      <Iconify
        icon={icon}
        width={72}
        sx={{ position: 'absolute', right: -14, top: -14, opacity: 0.08, color: main }}
      />
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Box
          sx={{
            width: 30,
            height: 30,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 1,
            bgcolor: isDefault ? 'action.hover' : `${color}.lighter`,
            color: isDefault ? 'text.secondary' : `${color}.darker`,
          }}
        >
          <Iconify icon={icon} width={18} />
        </Box>
        <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600 }}>
          {label}
        </Typography>
      </Stack>
      <Stack direction="row" alignItems="baseline" spacing={0.5}>
        <Typography variant="h4">{value}</Typography>
        {unit && (
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {unit}
          </Typography>
        )}
      </Stack>
      {progress != null && (
        <LinearProgress
          variant="determinate"
          value={Math.min(progress, 100)}
          color={isDefault ? 'inherit' : color}
          sx={{ mt: 1, height: 6, borderRadius: 1, bgcolor: 'action.hover' }}
        />
      )}
      {caption && (
        <Typography variant="caption" sx={{ display: 'block', mt: 0.75, color: 'text.disabled' }}>
          {caption}
        </Typography>
      )}
    </Card>
  );
}

// ---------- ระยะเวลาที่ผ้าค้างอยู่ที่แผนก ----------

function AgeDistribution({ stats, onOpenItems }) {
  const theme = useTheme();
  const total = stats.qty;

  return (
    <Card>
      <SectionTitle
        icon="solar:hourglass-line-bold-duotone"
        color="warning"
        title="ผ้าค้างอยู่ที่แผนกมานานเท่าไร"
        subheader="นับจากเวลาสแกนเติมเข้าตู้ครั้งล่าสุดของแต่ละชิ้น"
        action={
          stats.oldestAt ? (
            <Chip
              size="small"
              variant="soft"
              color="default"
              icon={<Iconify icon="solar:clock-circle-bold" width={14} />}
              label={`นานสุด ${fAge(stats.oldestAt)}`}
              sx={{ mr: 1 }}
            />
          ) : null
        }
      />
      <Box sx={{ p: 3, pt: 2 }}>
        <Box
          sx={{
            height: 18,
            display: 'flex',
            borderRadius: 1,
            overflow: 'hidden',
            bgcolor: varAlpha(theme.vars.palette.grey['500Channel'], 0.12),
          }}
        >
          {total > 0 &&
            AGE_BUCKETS.map((b) => {
              const v = stats.age[b.key];
              if (!v) return null;
              return (
                <Tooltip key={b.key} arrow title={`${b.label}: ${fNumber(v)} ชิ้น`}>
                  <Box
                    sx={{
                      width: `${(v / total) * 100}%`,
                      bgcolor: `${b.color}.main`,
                      transition: theme.transitions.create('width'),
                      '&:not(:last-of-type)': {
                        borderRight: `2px solid ${theme.vars.palette.background.paper}`,
                      },
                    }}
                  />
                </Tooltip>
              );
            })}
        </Box>

        <Box
          sx={{
            mt: 2.5,
            gap: 1.5,
            display: 'grid',
            gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(4, 1fr)' },
          }}
        >
          {AGE_BUCKETS.map((b) => {
            const v = stats.age[b.key];
            const pct = total > 0 ? Math.round((v / total) * 100) : 0;
            return (
              <Stack
                key={b.key}
                spacing={0.25}
                component={v > 0 ? ButtonBase : 'div'}
                onClick={v > 0 ? () => onOpenItems({ age: b.key }) : undefined}
                sx={{
                  p: 1.5,
                  width: 1,
                  alignItems: 'stretch',
                  textAlign: 'left',
                  borderRadius: 1.5,
                  border: `1px solid ${theme.vars.palette.divider}`,
                  ...(v > 0 && {
                    '&:hover': { borderColor: `${b.color}.main`, bgcolor: 'action.hover' },
                  }),
                  ...(b.key === 'over7' &&
                    v > 0 && {
                      borderColor: varAlpha(theme.vars.palette.error.mainChannel, 0.32),
                      bgcolor: varAlpha(theme.vars.palette.error.mainChannel, 0.06),
                    }),
                }}
              >
                <Stack direction="row" alignItems="center" spacing={0.75}>
                  <Box
                    sx={{ width: 10, height: 10, borderRadius: 0.5, bgcolor: `${b.color}.main` }}
                  />
                  <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    {b.label}
                  </Typography>
                </Stack>
                <Typography variant="h6">
                  {fNumber(v)}{' '}
                  <Typography component="span" variant="caption" sx={{ color: 'text.disabled' }}>
                    ({pct}%)
                  </Typography>
                </Typography>
                {v > 0 && (
                  <Typography variant="caption" sx={{ color: `${b.color}.main`, fontWeight: 600 }}>
                    กดดูประเภท / แท็ก ›
                  </Typography>
                )}
              </Stack>
            );
          })}
        </Box>
      </Box>
    </Card>
  );
}

// ---------- หน่วยย่อย (กดเพื่อเจาะลึก) ----------

function ChildTile({ child, maxQty, onSelect }) {
  const theme = useTheme();
  const meta = NODE_META[child.type];
  const pct = parPercent(child.stats);
  const subCount =
    child.type === 'CABINET'
      ? `${child.byCategory.size} ประเภท`
      : `${child.children.length} ${NODE_META[child.type].childUnit ?? ''}`;

  return (
    <ButtonBase
      onClick={() => onSelect(child.key)}
      sx={{
        p: 2,
        width: 1,
        gap: 1.25,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'stretch',
        textAlign: 'left',
        borderRadius: 1.5,
        border: `1px solid ${theme.vars.palette.divider}`,
        transition: theme.transitions.create(['border-color', 'box-shadow', 'transform']),
        '&:hover': {
          borderColor: `${meta.color}.main`,
          boxShadow: theme.customShadows?.z8,
          transform: 'translateY(-2px)',
          '& .drill-arrow': { opacity: 1, transform: 'translateX(0)' },
        },
      }}
    >
      <Stack direction="row" alignItems="center" spacing={1.25}>
        <Box
          sx={{
            width: 36,
            height: 36,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 1,
            bgcolor: `${meta.color}.lighter`,
            color: `${meta.color}.darker`,
          }}
        >
          <Iconify icon={meta.icon} width={20} />
        </Box>
        <Box sx={{ minWidth: 0, flexGrow: 1 }}>
          <Typography variant="subtitle2" noWrap>
            {child.name}
          </Typography>
          <Typography variant="caption" sx={{ color: 'text.disabled' }}>
            {subCount}
          </Typography>
        </Box>
        <Iconify
          className="drill-arrow"
          icon="solar:arrow-right-bold-duotone"
          width={20}
          sx={{
            color: `${meta.color}.main`,
            opacity: 0,
            transform: 'translateX(-6px)',
            transition: theme.transitions.create(['opacity', 'transform']),
          }}
        />
      </Stack>

      <Stack direction="row" alignItems="baseline" justifyContent="space-between">
        <Stack direction="row" alignItems="baseline" spacing={0.5}>
          <Typography
            variant="h5"
            sx={{ color: child.stats.qty > 0 ? 'text.primary' : 'text.disabled' }}
          >
            {fNumber(child.stats.qty)}
          </Typography>
          <Typography variant="caption" sx={{ color: 'text.secondary' }}>
            ชิ้น
          </Typography>
        </Stack>
        <Stack direction="row" spacing={0.5}>
          {child.stats.age.over7 > 0 && (
            <Tooltip arrow title="ค้างเกิน 7 วัน">
              <Chip
                size="small"
                color="error"
                variant="soft"
                icon={<Iconify icon="solar:danger-triangle-bold" width={12} />}
                label={fNumber(child.stats.age.over7)}
                sx={{ height: 20, '& .MuiChip-label': { px: 0.75, fontSize: 11 } }}
              />
            </Tooltip>
          )}
          {pct != null && (
            <Tooltip arrow title="คงเหลือเทียบ Par">
              <Chip
                size="small"
                color={parColor(pct)}
                variant="soft"
                label={`Par ${pct}%`}
                sx={{ height: 20, '& .MuiChip-label': { px: 0.75, fontSize: 11 } }}
              />
            </Tooltip>
          )}
        </Stack>
      </Stack>

      <LinearProgress
        variant="determinate"
        value={maxQty > 0 ? (child.stats.qty / maxQty) * 100 : 0}
        color={meta.color}
        sx={{ height: 6, borderRadius: 1, bgcolor: 'action.hover' }}
      />

      {child.type === 'CABINET' && (
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          <Iconify
            icon="solar:clipboard-check-bold-duotone"
            width={14}
            sx={{ mr: 0.5, verticalAlign: '-2px', color: 'secondary.main' }}
          />
          {child.lastAudit
            ? `สแกนก่อนเติมล่าสุด ${fAge(child.lastAudit.at)}ที่แล้ว · เหลือ ${fNumber(child.lastAudit.foundQty)} · เติม ${fNumber(child.lastAudit.filledQty)}`
            : 'ยังไม่เคยสแกนก่อนเติม'}
        </Typography>
      )}
    </ButtonBase>
  );
}

function ChildrenSection({ node, onSelect }) {
  const meta = NODE_META[node.type];
  const {children} = node;
  if (!meta.childLabel || children.length === 0) return null;

  // แผนก: ลูกคือตู้ / ระดับอื่นอาจมีทั้งหน่วยย่อย + ตู้ที่ผูกตรง
  const maxQty = Math.max(...children.map((c) => c.stats.qty), 0);
  const childType = children[0]?.type;
  const title = childType === 'CABINET' ? 'แยกตามตู้ผ้า' : meta.childLabel;

  return (
    <Card>
      <SectionTitle
        icon={NODE_META[childType]?.icon ?? meta.icon}
        color={NODE_META[childType]?.color ?? meta.color}
        title={title}
        subheader="กดที่การ์ดเพื่อดูรายละเอียดเชิงลึก"
      />
      <Box
        sx={{
          p: 3,
          pt: 2,
          gap: 1.5,
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', xl: 'repeat(3, 1fr)' },
        }}
      >
        {children.map((child) => (
          <ChildTile key={child.key} child={child} maxQty={maxQty} onSelect={onSelect} />
        ))}
      </Box>
    </Card>
  );
}

// ตัวเลขในตารางที่กดดูแท็กได้ (0 = ไม่ให้กด)
function QtyLink({ qty, title, onClick }) {
  if (!qty) return fNumber(qty);
  return (
    <Tooltip title={title} arrow>
      <ButtonBase
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        sx={{
          px: 0.75,
          borderRadius: 0.75,
          typography: 'body2',
          fontWeight: 600,
          color: 'inherit',
          textDecoration: 'underline dotted',
          '&:hover': { bgcolor: 'action.hover', color: 'primary.main' },
        }}
      >
        {fNumber(qty)}
      </ButtonBase>
    </Tooltip>
  );
}

// ---------- สแกนก่อนเติมครั้งล่าสุด (ตู้) ----------

function CabinetAuditCard({ node, onOpenAuditHistory }) {
  const theme = useTheme();
  const audit = node.lastAudit;
  const stale = audit && Date.now() - new Date(String(audit.at).replace(' ', 'T')).getTime() > 3 * 86400000;

  return (
    <Card>
      <SectionTitle
        icon="solar:clipboard-check-bold-duotone"
        color="secondary"
        title="สแกนตรวจนับตู้ก่อนเติม ครั้งล่าสุด"
        subheader={
          audit
            ? `${fDateTime(audit.at)} (${fAge(audit.at)}ที่แล้ว)${audit.userName ? ` · โดย ${audit.userName}` : ''}`
            : 'ตู้นี้ยังไม่เคยสแกนตรวจนับก่อนเติม (handheld: รับ-ส่งวอร์ด › ตรวจนับตู้)'
        }
        action={
          onOpenAuditHistory ? (
            <Button
              size="small"
              color="inherit"
              onClick={onOpenAuditHistory}
              endIcon={<Iconify icon="eva:arrow-ios-forward-fill" />}
              sx={{ mr: 1 }}
            >
              ดูทุกรอบ
            </Button>
          ) : null
        }
      />
      {audit && (
        <Box
          sx={{
            p: 3,
            pt: 2,
            gap: 1.5,
            display: 'grid',
            gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(4, 1fr)' },
          }}
        >
          {[
            { label: 'สแกนเจอในตู้ (คงเหลือก่อนเติม)', value: audit.foundQty, color: 'info' },
            { label: 'เติมเข้าตู้ในรอบนั้น', value: audit.filledQty, color: 'success' },
            {
              label: 'หลังเติม',
              value: audit.foundQty + audit.filledQty + (audit.transferQty ?? 0),
              color: 'primary',
            },
            {
              label: 'ไม่เจอในตู้ → ใช้งานที่วอร์ด',
              value: audit.markedInUseQty,
              color: 'secondary',
            },
          ].map((tile) => (
            <Stack
              key={tile.label}
              spacing={0.25}
              sx={{
                p: 1.5,
                borderRadius: 1.5,
                border: `1px solid ${theme.vars.palette.divider}`,
              }}
            >
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                {tile.label}
              </Typography>
              <Typography variant="h5" sx={{ color: `${tile.color}.main` }}>
                {tile.value == null ? '—' : fNumber(tile.value)}
              </Typography>
            </Stack>
          ))}
        </Box>
      )}
      {stale && (
        <Typography variant="caption" sx={{ display: 'block', px: 3, pb: 2, color: 'warning.main' }}>
          ตรวจนับครั้งล่าสุดนานกว่า 3 วันแล้ว — ยอด &quot;อยู่ในตู้&quot; อาจคลาดเคลื่อนจากของจริง
        </Typography>
      )}
    </Card>
  );
}

// ---------- ตู้ที่ต้องติดตาม (ผ้าค้างนาน / ไม่ได้ตรวจนับนาน) ----------

function WatchListCard({ node, nodeMap, onSelect }) {
  const theme = useTheme();
  const cabinets = descendantCabinets(node);
  if (cabinets.length < 2) return null;

  const auditAge = (c) =>
    c.lastAudit ? Date.now() - new Date(String(c.lastAudit.at).replace(' ', 'T')).getTime() : Infinity;

  const longOutstanding = cabinets
    .filter((c) => c.stats.age.over7 > 0)
    .sort((a, b) => b.stats.age.over7 - a.stats.age.over7)
    .slice(0, 5);
  const notAudited = cabinets
    .filter((c) => auditAge(c) > 3 * 86400000)
    .sort((a, b) => auditAge(b) - auditAge(a))
    .slice(0, 5);

  if (longOutstanding.length === 0 && notAudited.length === 0) return null;

  const renderRow = (c, right, color) => (
    <ButtonBase
      key={c.key}
      onClick={() => onSelect(c.key)}
      sx={{
        px: 1.5,
        py: 1,
        width: 1,
        gap: 1,
        display: 'flex',
        borderRadius: 1,
        textAlign: 'left',
        justifyContent: 'space-between',
        '&:hover': { bgcolor: 'action.hover' },
      }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="subtitle2" noWrap>
          {cabinetLabel(c.name)}
        </Typography>
        <Typography variant="caption" sx={{ color: 'text.disabled' }} noWrap component="div">
          {getAncestorPath(nodeMap, c.key)
            .filter((n) => n.type !== 'HOSPITAL' && n.type !== 'CABINET')
            .map((n) => n.name)
            .join(' › ') || '—'}
        </Typography>
      </Box>
      <Typography variant="subtitle2" sx={{ color: `${color}.main`, flexShrink: 0 }}>
        {right}
      </Typography>
    </ButtonBase>
  );

  return (
    <Card>
      <SectionTitle
        icon="solar:eye-scan-bold-duotone"
        color="error"
        title="ตู้ที่ต้องติดตาม"
        subheader="กดชื่อตู้เพื่อดูรายละเอียด"
      />
      <Box
        sx={{
          p: 2,
          pt: 1,
          gap: 2,
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)' },
        }}
      >
        <Box sx={{ border: `1px dashed ${theme.vars.palette.divider}`, borderRadius: 1.5, p: 1 }}>
          <Typography variant="overline" sx={{ px: 1.5, color: 'error.main' }}>
            ผ้าค้างเกิน 7 วันมากที่สุด
          </Typography>
          {longOutstanding.length === 0 ? (
            <Typography variant="body2" sx={{ px: 1.5, py: 1, color: 'text.disabled' }}>
              ไม่มีตู้ที่มีผ้าค้างเกิน 7 วัน
            </Typography>
          ) : (
            longOutstanding.map((c) => renderRow(c, `${fNumber(c.stats.age.over7)} ชิ้น`, 'error'))
          )}
        </Box>
        <Box sx={{ border: `1px dashed ${theme.vars.palette.divider}`, borderRadius: 1.5, p: 1 }}>
          <Typography variant="overline" sx={{ px: 1.5, color: 'warning.main' }}>
            ไม่ได้สแกนก่อนเติมเกิน 3 วัน
          </Typography>
          {notAudited.length === 0 ? (
            <Typography variant="body2" sx={{ px: 1.5, py: 1, color: 'text.disabled' }}>
              ทุกตู้ตรวจนับภายใน 3 วัน
            </Typography>
          ) : (
            notAudited.map((c) =>
              renderRow(c, c.lastAudit ? `${fAge(c.lastAudit.at)}ที่แล้ว` : 'ยังไม่เคย', 'warning')
            )
          )}
        </Box>
      </Box>
    </Card>
  );
}

// ---------- แยกตามประเภทผ้า ----------

function CategoryTable({ node, categoriesById, onOpenItems }) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [showEmpty, setShowEmpty] = useState(false);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...node.byCategory.values()]
      .map((r) => ({
        ...r,
        name: categoriesById.get(r.fabricCategoryId)?.name ?? `ประเภท #${r.fabricCategoryId}`,
        groupName: categoriesById.get(r.fabricCategoryId)?.groupName ?? null,
      }))
      .filter((r) => showEmpty || r.qty > 0)
      .filter(
        (r) => !q || r.name.toLowerCase().includes(q) || r.groupName?.toLowerCase().includes(q)
      )
      .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'th'));
  }, [node, categoriesById, query, showEmpty]);

  const maxQty = Math.max(...rows.map((r) => r.qty), 0);
  const emptyCount = [...node.byCategory.values()].filter((r) => r.qty === 0).length;

  return (
    <Card>
      <SectionTitle
        icon="solar:t-shirt-bold-duotone"
        color="secondary"
        title="แยกตามประเภทผ้า"
        subheader={`${[...node.byCategory.values()].filter((r) => r.qty > 0).length} ประเภทที่มีผ้าค้าง · กดแถวเพื่อดูแท็กรายชิ้น`}
      />

      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        alignItems={{ sm: 'center' }}
        spacing={1.5}
        sx={{ px: 3, pt: 2, pb: 1.5 }}
      >
        <TextField
          size="small"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="ค้นหาประเภทผ้า..."
          sx={{ flexGrow: 1, maxWidth: { sm: 320 } }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <Iconify icon="eva:search-fill" sx={{ color: 'text.disabled' }} />
              </InputAdornment>
            ),
          }}
        />
        {emptyCount > 0 && (
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={showEmpty}
                onChange={(e) => setShowEmpty(e.target.checked)}
              />
            }
            label={
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                แสดงประเภทที่ตั้ง Par แต่ไม่มีผ้าค้าง ({emptyCount})
              </Typography>
            }
            sx={{ ml: 0 }}
          />
        )}
      </Stack>

      {rows.length === 0 ? (
        <Stack alignItems="center" spacing={1} sx={{ py: 6, color: 'text.disabled' }}>
          <Iconify icon="fluent-emoji-flat:sparkles" width={48} />
          <Typography variant="body2">
            {query ? 'ไม่พบประเภทผ้าที่ค้นหา' : 'ไม่มีผ้าค้างอยู่ที่นี่ — ผ้ากลับเข้าระบบครบแล้ว'}
          </Typography>
        </Stack>
      ) : (
        <TableContainer sx={{ position: 'relative' }}>
          <Scrollbar sx={{ maxHeight: 520 }}>
            <Table size="small" stickyHeader sx={{ minWidth: 680 }}>
              <TableHead>
                <TableRow>
                  <TableCell>ประเภทผ้า</TableCell>
                  <TableCell align="right">คงเหลือ</TableCell>
                  <TableCell align="right">
                    <Tooltip
                      arrow
                      title="อยู่ในตู้ — สแกนเติมเข้าตู้ หรือตรวจนับตู้รอบล่าสุดแล้วเจอ"
                    >
                      <span>ในตู้</span>
                    </Tooltip>
                  </TableCell>
                  <TableCell align="right">
                    <Tooltip
                      arrow
                      title="ใช้งานที่วอร์ด — ตรวจนับตู้ก่อนเติมแล้วสแกนไม่เจอ (ถูกหยิบไปใช้ แต่ยังไม่ลงมาซัก/เข้าสต๊อค)"
                    >
                      <span>ใช้งาน</span>
                    </Tooltip>
                  </TableCell>
                  <TableCell sx={{ width: 180 }}>เทียบ Par</TableCell>
                  <TableCell>ค้างนานสุด</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => {
                  const pct = r.parQty ? Math.round((r.qtyAgainstPar / r.parQty) * 100) : null;
                  return (
                    <TableRow
                      key={r.fabricCategoryId}
                      hover
                      onClick={
                        r.qty > 0 ? () => onOpenItems({ categoryId: r.fabricCategoryId }) : undefined
                      }
                      sx={{ cursor: r.qty > 0 ? 'pointer' : 'default' }}
                    >
                      <TableCell>
                        <Stack direction="row" alignItems="center" spacing={1.25}>
                          <Box
                            sx={{
                              width: 6,
                              height: 28,
                              flexShrink: 0,
                              borderRadius: 1,
                              bgcolor: varAlpha(theme.vars.palette.secondary.mainChannel, 0.16),
                              position: 'relative',
                              overflow: 'hidden',
                            }}
                          >
                            <Box
                              sx={{
                                position: 'absolute',
                                left: 0,
                                right: 0,
                                bottom: 0,
                                height: `${maxQty > 0 ? (r.qty / maxQty) * 100 : 0}%`,
                                bgcolor: 'secondary.main',
                              }}
                            />
                          </Box>
                          <Box sx={{ minWidth: 0 }}>
                            <Stack direction="row" alignItems="center" spacing={0.75}>
                              <Typography variant="subtitle2" noWrap>
                                {r.name}
                              </Typography>
                              {r.specialCount > 0 && (
                                <SpecialParChip
                                  label={
                                    node.type === 'CABINET'
                                      ? 'เพิ่มพิเศษ'
                                      : `เพิ่มพิเศษ ${r.specialCount} ตู้`
                                  }
                                />
                              )}
                            </Stack>
                            {r.groupName && (
                              <Typography variant="caption" sx={{ color: 'text.disabled' }}>
                                {r.groupName}
                              </Typography>
                            )}
                          </Box>
                        </Stack>
                      </TableCell>
                      <TableCell align="right">
                        <Typography
                          variant="subtitle1"
                          sx={{ color: r.qty > 0 ? 'text.primary' : 'text.disabled' }}
                        >
                          {fNumber(r.qty)}
                        </Typography>
                      </TableCell>
                      <TableCell align="right" sx={{ color: 'text.secondary' }}>
                        <QtyLink
                          qty={r.inCabinetQty}
                          title="ดูแท็กที่อยู่ในตู้"
                          onClick={() =>
                            onOpenItems({ categoryId: r.fabricCategoryId, status: 'WARD_CABINET' })
                          }
                        />
                      </TableCell>
                      <TableCell
                        align="right"
                        sx={{ color: r.inUseQty > 0 ? 'text.primary' : 'text.disabled' }}
                      >
                        <QtyLink
                          qty={r.inUseQty}
                          title="ดูแท็กที่ใช้งานที่วอร์ด"
                          onClick={() =>
                            onOpenItems({ categoryId: r.fabricCategoryId, status: 'IN_USE_WARD' })
                          }
                        />
                      </TableCell>
                      <TableCell>
                        {pct == null ? (
                          <Typography variant="caption" sx={{ color: 'text.disabled' }}>
                            ไม่ได้ตั้ง Par
                          </Typography>
                        ) : (
                          <Stack spacing={0.5}>
                            <Stack direction="row" justifyContent="space-between">
                              <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                                {fNumber(r.qtyAgainstPar)} / {fNumber(r.parQty)}
                              </Typography>
                              <Typography
                                variant="caption"
                                sx={{ fontWeight: 700, color: `${parColor(pct)}.main` }}
                              >
                                {pct}%
                              </Typography>
                            </Stack>
                            <LinearProgress
                              variant="determinate"
                              value={Math.min(pct, 100)}
                              color={parColor(pct)}
                              sx={{ height: 5, borderRadius: 1, bgcolor: 'action.hover' }}
                            />
                          </Stack>
                        )}
                      </TableCell>
                      <TableCell>
                        {r.oldestAt && r.qty > 0 ? (
                          <Stack direction="row" alignItems="center" spacing={0.75}>
                            {r.age.over7 > 0 && (
                              <Iconify
                                icon="solar:danger-triangle-bold"
                                width={16}
                                sx={{ color: 'error.main' }}
                              />
                            )}
                            <Typography
                              variant="body2"
                              sx={{
                                color: r.age.over7 > 0 ? 'error.main' : 'text.secondary',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {fAge(r.oldestAt)}
                            </Typography>
                          </Stack>
                        ) : (
                          <Typography variant="caption" sx={{ color: 'text.disabled' }}>
                            —
                          </Typography>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Scrollbar>
        </TableContainer>
      )}
    </Card>
  );
}

// ----------------------------------------------------------------------

export function OutstandingDetailPanel({
  node,
  nodeMap,
  categoriesById,
  hospitalTotal,
  onSelect,
  onOpenItems,
  onOpenAuditHistory,
}) {
  const path = getAncestorPath(nodeMap, node.key);
  const { stats } = node;
  const pct = parPercent(stats);
  const inUsePct = stats.qty > 0 ? Math.round((stats.inUseQty / stats.qty) * 100) : 0;

  return (
    <Stack spacing={3}>
      <DetailHero
        node={node}
        path={path}
        hospitalTotal={hospitalTotal}
        onSelect={onSelect}
        onOpenItems={onOpenItems}
      />

      <Box
        sx={{
          gap: 2,
          display: 'grid',
          gridTemplateColumns: { xs: 'repeat(2, 1fr)', lg: 'repeat(4, 1fr)' },
        }}
      >
        <MiniStat
          icon="solar:box-bold-duotone"
          color="info"
          label="อยู่ในตู้"
          value={fNumber(stats.inCabinetQty)}
          unit="ชิ้น"
          caption="สแกนเติม / ตรวจนับแล้วเจอในตู้"
          onClick={stats.inCabinetQty > 0 ? () => onOpenItems({ status: 'WARD_CABINET' }) : undefined}
        />
        <MiniStat
          icon="solar:user-hand-up-bold-duotone"
          color="secondary"
          label="ใช้งานที่วอร์ด"
          value={fNumber(stats.inUseQty)}
          unit="ชิ้น"
          caption={`ตรวจนับตู้แล้วไม่เจอ · ${inUsePct}% ของผ้าค้าง`}
          onClick={stats.inUseQty > 0 ? () => onOpenItems({ status: 'IN_USE_WARD' }) : undefined}
        />
        <MiniStat
          icon="solar:target-bold-duotone"
          color={parColor(pct)}
          label="คงเหลือเทียบ Par"
          value={pct == null ? '—' : `${pct}%`}
          progress={pct}
          caption={
            pct == null
              ? 'ยังไม่ได้ตั้ง Par'
              : `${fNumber(stats.qtyAgainstPar)} / ${fNumber(stats.parQty)} ชิ้น`
          }
        />
        <MiniStat
          icon="solar:danger-triangle-bold-duotone"
          color={stats.age.over7 > 0 ? 'error' : 'success'}
          label="ค้างเกิน 7 วัน"
          value={fNumber(stats.age.over7)}
          unit="ชิ้น"
          caption={
            node.type === 'CABINET'
              ? 'ในตู้นี้'
              : `${fNumber(stats.activeCabinetCount)} / ${fNumber(stats.cabinetCount)} ตู้มีผ้าค้าง`
          }
          onClick={stats.age.over7 > 0 ? () => onOpenItems({ age: 'over7' }) : undefined}
        />
      </Box>

      {node.type === 'CABINET' && (
        <CabinetAuditCard node={node} onOpenAuditHistory={onOpenAuditHistory} />
      )}

      <AgeDistribution stats={stats} onOpenItems={onOpenItems} />

      <WatchListCard node={node} nodeMap={nodeMap} onSelect={onSelect} />

      <ChildrenSection node={node} onSelect={onSelect} />

      <CategoryTable
        key={node.key}
        node={node}
        categoriesById={categoriesById}
        onOpenItems={onOpenItems}
      />
    </Stack>
  );
}
