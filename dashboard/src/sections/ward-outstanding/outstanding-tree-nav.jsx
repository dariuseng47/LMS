'use client';

import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Tooltip from '@mui/material/Tooltip';
import Collapse from '@mui/material/Collapse';
import TextField from '@mui/material/TextField';
import { useTheme } from '@mui/material/styles';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import ButtonBase from '@mui/material/ButtonBase';
import InputAdornment from '@mui/material/InputAdornment';
import FormControlLabel from '@mui/material/FormControlLabel';

import { varAlpha, bgGradient } from 'src/theme/styles';

import { Iconify } from 'src/components/iconify';

import { fNumber, NODE_META } from './ward-outstanding-utils';

// ----------------------------------------------------------------------

// ดึงเลขชั้นจากชื่อ (เช่น "ชั้น 3" -> "3") ไว้ใส่ป้ายวงกลมแบบจอบอกชั้นในลิฟต์ (เหมือนหน้าโครงสร้าง)
function floorBadge(name) {
  const match = String(name).match(/\d+/);
  return match ? match[0] : null;
}

function ExpandButton({ open, onClick, color = 'inherit', size = 28 }) {
  return (
    <IconButton
      size="small"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      sx={{ width: size, height: size, color, flexShrink: 0 }}
    >
      <Iconify
        icon="eva:arrow-ios-downward-fill"
        width={18}
        sx={{
          transition: (t) => t.transitions.create('transform'),
          transform: open ? 'rotate(0deg)' : 'rotate(-90deg)',
        }}
      />
    </IconButton>
  );
}

// แถบสัดส่วนเล็กๆ ใต้ชื่อ (ส่วนแบ่งของยอดทั้งโรงพยาบาล)
function ShareBar({ value, total, color, light }) {
  const pct = total > 0 ? Math.max((value / total) * 100, value > 0 ? 2 : 0) : 0;
  return (
    <Box
      sx={{
        mt: 0.75,
        height: 4,
        width: 1,
        borderRadius: 1,
        overflow: 'hidden',
        bgcolor: (t) =>
          light
            ? varAlpha(t.vars.palette.common.whiteChannel, 0.2)
            : varAlpha(t.vars.palette.grey['500Channel'], 0.16),
      }}
    >
      <Box
        sx={{
          height: 1,
          width: `${pct}%`,
          borderRadius: 1,
          bgcolor: light ? 'common.white' : `${color}.main`,
          transition: (t) => t.transitions.create('width'),
        }}
      />
    </Box>
  );
}

function QtyBadge({ qty, over7, light, selected, color }) {
  return (
    <Stack direction="row" alignItems="center" spacing={0.75} sx={{ flexShrink: 0 }}>
      {over7 > 0 && (
        <Tooltip title={`ค้างที่แผนกเกิน 7 วัน ${fNumber(over7)} ชิ้น`} arrow>
          <Box
            sx={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              bgcolor: 'error.main',
              boxShadow: (t) => `0 0 0 3px ${varAlpha(t.vars.palette.error.mainChannel, 0.2)}`,
            }}
          />
        </Tooltip>
      )}
      <Box
        sx={{
          px: 1,
          minWidth: 36,
          height: 24,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 0.75,
          typography: 'subtitle2',
          ...(light
            ? {
                color: 'common.white',
                bgcolor: (t) => varAlpha(t.vars.palette.common.whiteChannel, 0.2),
              }
            : selected
              ? { color: 'common.white', bgcolor: `${color}.main` }
              : qty > 0
                ? {
                    color: `${color}.darker`,
                    bgcolor: (t) => varAlpha(t.vars.palette[color].mainChannel, 0.12),
                  }
                : { color: 'text.disabled', bgcolor: 'action.hover' }),
        }}
      >
        {fNumber(qty)}
      </Box>
    </Stack>
  );
}

// แถวชั้น / แผนก / ตู้ ในต้นไม้
function NavRow({ node, depth, selected, open, hasChildren, onSelect, onToggle, total }) {
  const meta = NODE_META[node.type];
  const { color } = meta;
  const badge = node.type === 'FLOOR' ? floorBadge(node.name) : null;

  return (
    <ButtonBase
      component="div"
      onClick={() => onSelect(node.key)}
      sx={{
        width: 1,
        py: 0.875,
        pr: 1,
        pl: 1 + depth * 1.75,
        gap: 1.25,
        display: 'flex',
        alignItems: 'center',
        textAlign: 'left',
        borderRadius: 1.25,
        position: 'relative',
        transition: (t) => t.transitions.create(['background-color']),
        '&:hover': { bgcolor: 'action.hover' },
        ...(selected && {
          bgcolor: (t) => varAlpha(t.vars.palette[color].mainChannel, 0.12),
          '&:hover': { bgcolor: (t) => varAlpha(t.vars.palette[color].mainChannel, 0.16) },
          '&::before': {
            content: '""',
            position: 'absolute',
            left: 0,
            top: 6,
            bottom: 6,
            width: 3,
            borderRadius: 2,
            bgcolor: `${color}.main`,
          },
        }),
      }}
    >
      <Box
        sx={{
          width: 30,
          height: 30,
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: node.type === 'FLOOR' ? '50%' : 1,
          bgcolor: selected ? `${color}.main` : `${color}.lighter`,
          color: selected ? 'common.white' : `${color}.darker`,
          fontSize: 13,
          fontWeight: 700,
          transition: (t) => t.transitions.create(['background-color', 'color']),
        }}
      >
        {badge ?? <Iconify icon={meta.icon} width={17} />}
      </Box>

      <Box sx={{ minWidth: 0, flexGrow: 1 }}>
        <Typography
          variant={node.type === 'CABINET' ? 'body2' : 'subtitle2'}
          noWrap
          sx={{
            color: selected ? `${color}.darker` : 'text.primary',
            fontWeight: selected ? 700 : undefined,
          }}
        >
          {node.name}
        </Typography>
        {node.type !== 'CABINET' && <ShareBar value={node.stats.qty} total={total} color={color} />}
      </Box>

      <QtyBadge
        qty={node.stats.qty}
        over7={node.stats.age.over7}
        selected={selected}
        color={color}
      />

      {hasChildren ? (
        <ExpandButton open={open} onClick={() => onToggle(node.key)} color="text.secondary" />
      ) : (
        <Box sx={{ width: 28, flexShrink: 0 }} />
      )}
    </ButtonBase>
  );
}

// กิ่งย่อยแบบ recursive (ชั้น -> แผนก -> ตู้) + เส้นนำสายตาด้านซ้าย
function Branch({ nodes, depth, ctx }) {
  return (
    <Stack spacing={0.25}>
      {nodes.map((node) => {
        const kids = ctx.visibleChildren(node);
        const open = ctx.isOpen(node.key);
        return (
          <Box key={node.key}>
            <NavRow
              node={node}
              depth={depth}
              selected={ctx.selectedKey === node.key}
              open={open}
              hasChildren={kids.length > 0}
              onSelect={ctx.onSelect}
              onToggle={ctx.onToggle}
              total={ctx.total}
            />
            {kids.length > 0 && (
              <Collapse in={open} unmountOnExit>
                <Box
                  sx={{
                    position: 'relative',
                    '&::before': {
                      content: '""',
                      position: 'absolute',
                      top: 2,
                      bottom: 8,
                      left: (t) => t.spacing(1 + depth * 1.75 + 1.85),
                      borderLeft: (t) => `1px dashed ${t.vars.palette.divider}`,
                    },
                  }}
                >
                  <Branch nodes={kids} depth={depth + 1} ctx={ctx} />
                </Box>
              </Collapse>
            )}
          </Box>
        );
      })}
    </Stack>
  );
}

// การ์ดตึก — หัวการ์ดทรงป้ายหลังคาตึกแบบหน้าโครงสร้าง กดเลือกแล้วหัวการ์ดเปลี่ยนเป็นไล่สีเข้ม + ขอบเรือง
function BuildingCard({ node, ctx }) {
  const theme = useTheme();
  const selected = ctx.selectedKey === node.key;
  const open = ctx.isOpen(node.key);
  const kids = ctx.visibleChildren(node);
  const floorCount = node.children.filter((c) => c.type === 'FLOOR').length;
  const containsSelection = !selected && ctx.selectedPathKeys.has(node.key);

  return (
    <Box
      sx={{
        borderRadius: 2,
        overflow: 'hidden',
        border: `1px solid ${theme.vars.palette.divider}`,
        transition: theme.transitions.create(['box-shadow', 'border-color']),
        ...(selected && {
          borderColor: 'primary.main',
          boxShadow: `0 0 0 3px ${varAlpha(theme.vars.palette.primary.mainChannel, 0.2)}, ${theme.customShadows?.z8 ?? theme.shadows[4]}`,
        }),
        ...(containsSelection && {
          borderColor: varAlpha(theme.vars.palette.primary.mainChannel, 0.48),
        }),
      }}
    >
      <ButtonBase
        component="div"
        onClick={() => ctx.onSelect(node.key)}
        sx={{
          width: 1,
          py: 1.5,
          px: 1.5,
          gap: 1.5,
          display: 'flex',
          alignItems: 'center',
          textAlign: 'left',
          transition: theme.transitions.create(['background-color', 'color']),
          ...(selected
            ? {
                color: 'common.white',
                ...bgGradient({
                  color: `135deg, ${theme.vars.palette.primary.dark} 0%, ${theme.vars.palette.primary.darker} 100%`,
                }),
              }
            : {
                color: 'text.primary',
                bgcolor: varAlpha(theme.vars.palette.primary.mainChannel, 0.06),
                '&:hover': { bgcolor: varAlpha(theme.vars.palette.primary.mainChannel, 0.12) },
              }),
        }}
      >
        <Box
          sx={{
            width: 42,
            height: 42,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 1.5,
            bgcolor: selected
              ? varAlpha(theme.vars.palette.common.whiteChannel, 0.16)
              : 'background.paper',
            boxShadow: selected ? 'none' : theme.customShadows?.z1,
          }}
        >
          <Iconify icon="fluent-emoji-flat:office-building" width={28} />
        </Box>

        <Box sx={{ minWidth: 0, flexGrow: 1 }}>
          <Typography variant="subtitle1" noWrap>
            {node.name}
          </Typography>
          <Typography
            variant="caption"
            sx={{
              display: 'block',
              color: selected
                ? varAlpha(theme.vars.palette.common.whiteChannel, 0.72)
                : 'text.secondary',
            }}
          >
            {floorCount} ชั้น · {node.stats.cabinetCount} ตู้
          </Typography>
          <ShareBar value={node.stats.qty} total={ctx.total} color="primary" light={selected} />
        </Box>

        <QtyBadge
          qty={node.stats.qty}
          over7={node.stats.age.over7}
          light={selected}
          color="primary"
        />

        {kids.length > 0 && (
          <ExpandButton
            open={open}
            onClick={() => ctx.onToggle(node.key)}
            color={selected ? 'common.white' : 'text.secondary'}
            size={30}
          />
        )}
      </ButtonBase>

      {kids.length > 0 && (
        <Collapse in={open} unmountOnExit>
          <Box
            sx={{
              p: 0.75,
              backgroundImage: `repeating-linear-gradient(90deg, transparent, transparent 39px, ${varAlpha(theme.vars.palette.grey['500Channel'], 0.06)} 39px, ${varAlpha(theme.vars.palette.grey['500Channel'], 0.06)} 40px)`,
            }}
          >
            <Branch nodes={kids} depth={0} ctx={ctx} />
          </Box>
        </Collapse>
      )}
    </Box>
  );
}

// ----------------------------------------------------------------------

export function OutstandingTreeNav({
  root,
  selectedKey,
  selectedPathKeys,
  isOpen,
  onToggle,
  onSelect,
  visibleChildren,
  search,
  onSearchChange,
  hideEmpty,
  onHideEmptyChange,
  onExpandAll,
  onCollapseAll,
  // ใช้ซ้ำกับผังอื่น (เช่น ผังประวัติการเติมผ้า) — เปลี่ยนคำได้
  title = 'เลือกตึก / ชั้น / แผนก',
  hideEmptyLabel = 'ซ่อนจุดที่ไม่มีผ้าค้าง',
  sx,
}) {
  const theme = useTheme();
  const total = root.stats.qty;
  const ctx = { selectedKey, selectedPathKeys, isOpen, onToggle, onSelect, visibleChildren, total };
  const topNodes = visibleChildren(root);
  const buildings = topNodes.filter((n) => n.type === 'BUILDING');
  const others = topNodes.filter((n) => n.type !== 'BUILDING');
  const rootSelected = selectedKey === root.key;

  return (
    <Card sx={{ display: 'flex', flexDirection: 'column', ...sx }}>
      <Stack
        spacing={1.5}
        sx={{ p: 2, pb: 1.5, borderBottom: `1px dashed ${theme.vars.palette.divider}` }}
      >
        <Stack direction="row" alignItems="center" spacing={1}>
          <Iconify
            icon="solar:map-point-wave-bold-duotone"
            width={22}
            sx={{ color: 'primary.main' }}
          />
          <Typography variant="subtitle1" sx={{ flexGrow: 1 }}>
            {title}
          </Typography>
          <Tooltip title="ขยายทั้งหมด">
            <IconButton size="small" onClick={onExpandAll}>
              <Iconify icon="solar:double-alt-arrow-down-bold-duotone" width={18} />
            </IconButton>
          </Tooltip>
          <Tooltip title="ย่อทั้งหมด">
            <IconButton size="small" onClick={onCollapseAll}>
              <Iconify icon="solar:double-alt-arrow-up-bold-duotone" width={18} />
            </IconButton>
          </Tooltip>
        </Stack>

        <TextField
          size="small"
          fullWidth
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="ค้นหาตึก ชั้น แผนก หรือตู้..."
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <Iconify icon="eva:search-fill" sx={{ color: 'text.disabled' }} />
              </InputAdornment>
            ),
            endAdornment: search ? (
              <InputAdornment position="end">
                <IconButton size="small" onClick={() => onSearchChange('')}>
                  <Iconify icon="mingcute:close-line" width={16} />
                </IconButton>
              </InputAdornment>
            ) : null,
          }}
        />

        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={hideEmpty}
              onChange={(e) => onHideEmptyChange(e.target.checked)}
            />
          }
          label={
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              {hideEmptyLabel}
            </Typography>
          }
          sx={{ ml: 0 }}
        />
      </Stack>

      <Box sx={{ p: 1.5, flexGrow: 1, overflowY: 'auto', minHeight: 0 }}>
        <Stack spacing={1.25}>
          {/* ภาพรวมทั้งโรงพยาบาล */}
          <ButtonBase
            onClick={() => onSelect(root.key)}
            sx={{
              p: 1.5,
              gap: 1.5,
              width: 1,
              display: 'flex',
              alignItems: 'center',
              textAlign: 'left',
              borderRadius: 2,
              border: `1px solid ${theme.vars.palette.divider}`,
              transition: theme.transitions.create(['box-shadow', 'background-color']),
              ...(rootSelected
                ? {
                    color: 'common.white',
                    borderColor: 'secondary.main',
                    boxShadow: `0 0 0 3px ${varAlpha(theme.vars.palette.secondary.mainChannel, 0.2)}`,
                    ...bgGradient({
                      color: `135deg, ${theme.vars.palette.secondary.main} 0%, ${theme.vars.palette.secondary.dark} 100%`,
                    }),
                  }
                : {
                    bgcolor: varAlpha(theme.vars.palette.secondary.mainChannel, 0.06),
                    '&:hover': {
                      bgcolor: varAlpha(theme.vars.palette.secondary.mainChannel, 0.12),
                    },
                  }),
            }}
          >
            <Box
              sx={{
                width: 42,
                height: 42,
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 1.5,
                bgcolor: rootSelected
                  ? varAlpha(theme.vars.palette.common.whiteChannel, 0.16)
                  : 'background.paper',
              }}
            >
              <Iconify icon="fluent-emoji-flat:hospital" width={28} />
            </Box>
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <Typography variant="subtitle1" noWrap>
                ภาพรวมทั้งโรงพยาบาล
              </Typography>
              <Typography
                variant="caption"
                sx={{
                  color: rootSelected
                    ? varAlpha(theme.vars.palette.common.whiteChannel, 0.72)
                    : 'text.secondary',
                }}
              >
                {buildings.length} ตึก · {root.stats.cabinetCount} ตู้
              </Typography>
            </Box>
            <QtyBadge
              qty={total}
              over7={root.stats.age.over7}
              light={rootSelected}
              color="secondary"
            />
          </ButtonBase>

          {buildings.map((node) => (
            <BuildingCard key={node.key} node={node} ctx={ctx} />
          ))}

          {others.length > 0 && (
            <Box sx={{ pt: 0.5 }}>
              <Typography variant="overline" sx={{ px: 1, color: 'text.disabled' }}>
                ไม่ได้อยู่ใต้ตึก
              </Typography>
              <Branch nodes={others} depth={0} ctx={ctx} />
            </Box>
          )}

          {topNodes.length === 0 && (
            <Stack alignItems="center" spacing={1} sx={{ py: 5, color: 'text.disabled' }}>
              <Iconify icon="fluent-emoji-flat:magnifying-glass-tilted-left" width={44} />
              <Typography variant="body2">ไม่พบตึก / ชั้น / แผนกที่ตรงกับเงื่อนไข</Typography>
            </Stack>
          )}
        </Stack>
      </Box>
    </Card>
  );
}
