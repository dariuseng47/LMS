import { useMemo } from 'react';

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Tabs from '@mui/material/Tabs';
import Table from '@mui/material/Table';
import Button from '@mui/material/Button';
import Avatar from '@mui/material/Avatar';
import Tooltip from '@mui/material/Tooltip';
import TableRow from '@mui/material/TableRow';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import CardHeader from '@mui/material/CardHeader';
import TableContainer from '@mui/material/TableContainer';

import { useTabs } from 'src/hooks/use-tabs';

import { fDateTime } from 'src/utils/format-time';

import { varAlpha } from 'src/theme/styles';

import { Iconify } from 'src/components/iconify';
import { Scrollbar } from 'src/components/scrollbar';
import { EmptyContent } from 'src/components/empty-content';

// ----------------------------------------------------------------------

const SUMMARY_TABS = [
  { value: 'category', label: 'แยกตามประเภทผ้า', icon: 'solar:t-shirt-bold-duotone' },
  { value: 'cabinet', label: 'แยกรายตู้ (ตามตึก)', icon: 'solar:buildings-2-bold-duotone' },
];

// จัดตู้ที่ต้องเติมเป็นกลุ่มตามตึก (server แนบ buildingId/buildingName/floor ให้แล้ว)
// เรียงตึกตาม sort_order ที่ admin ลากจัดไว้ในหน้าโครงสร้างองค์กร -> ชั้น -> วอร์ด -> ตู้
function groupCabinetsByBuilding(cabinets) {
  const map = new Map();
  cabinets.forEach((cab) => {
    const key = cab.buildingId ?? 'none';
    if (!map.has(key)) {
      map.set(key, {
        buildingId: cab.buildingId,
        buildingName: cab.buildingName ?? 'ไม่ทราบตึก',
        buildingSort: cab.buildingId ? (cab.buildingSort ?? 0) : Number.MAX_SAFE_INTEGER,
        total: 0,
        cabinets: [],
      });
    }
    const group = map.get(key);
    group.total += cab.totalSuggestedLoad;
    group.cabinets.push(cab);
  });

  const groups = [...map.values()].sort(
    (a, b) => a.buildingSort - b.buildingSort || a.buildingName.localeCompare(b.buildingName, 'th')
  );
  groups.forEach((g) =>
    g.cabinets.sort(
      (a, b) =>
        (a.floorSort ?? 0) - (b.floorSort ?? 0) ||
        a.wardName.localeCompare(b.wardName, 'th') ||
        a.cabinetName.localeCompare(b.cabinetName, 'th')
    )
  );
  return groups;
}

// ----------------------------------------------------------------------

export function WardCartPlanSummaryCard({
  generatedAt,
  summary,
  cabinetsToRestock,
  onRefresh,
  onStartScan,
}) {
  const tabs = useTabs('category');

  const buildingGroups = useMemo(
    () => groupCabinetsByBuilding(cabinetsToRestock),
    [cabinetsToRestock]
  );

  return (
    <Card>
      <CardHeader
        avatar={
          <Avatar sx={{ bgcolor: 'primary.lighter', color: 'primary.darker' }}>
            <Iconify icon="solar:cart-large-4-bold-duotone" width={22} />
          </Avatar>
        }
        title="สรุปรวม — ผ้าที่ต้องจัดเข้ารถ"
        subheader={
          generatedAt
            ? `คำนวณเมื่อ ${fDateTime(generatedAt)} — รวมทุกตู้ในโรงพยาบาล`
            : 'รวมทุกตู้ในโรงพยาบาล'
        }
        action={
          <Button
            size="small"
            color="inherit"
            startIcon={<Iconify icon="solar:refresh-bold-duotone" />}
            onClick={onRefresh}
          >
            คำนวณใหม่
          </Button>
        }
      />

      <Tabs
        value={tabs.value}
        onChange={tabs.onChange}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        sx={{
          mt: 1,
          px: 2.5,
          boxShadow: (t) => `inset 0 -2px 0 0 ${varAlpha(t.vars.palette.grey['500Channel'], 0.08)}`,
        }}
      >
        {SUMMARY_TABS.map((tab) => (
          <Tab
            key={tab.value}
            value={tab.value}
            iconPosition="start"
            icon={<Iconify icon={tab.icon} width={20} />}
            label={tab.label}
          />
        ))}
      </Tabs>

      {summary.length === 0 ? (
        <EmptyContent
          title="ทุกตู้ผ้ามีผ้าครบ par level แล้ว"
          description="ยังไม่ต้องจัดผ้าขึ้นรถในรอบนี้"
          sx={{ py: 8 }}
        />
      ) : (
        <>
          {tabs.value === 'category' && <CategoryTable summary={summary} />}
          {tabs.value === 'cabinet' && (
            <CabinetByBuildingTable groups={buildingGroups} onStartScan={onStartScan} />
          )}
        </>
      )}
    </Card>
  );
}

// ----------------------------------------------------------------------

function CategoryTable({ summary }) {
  return (
    <Scrollbar>
      <TableContainer sx={{ minWidth: 640 }}>
        <Table>
          <TableHead>
            <TableRow>
              <TableCell>ประเภทผ้า</TableCell>
              <TableCell align="center">จำนวนตู้ที่ต้องเติม</TableCell>
              <TableCell align="right">จัดขึ้นรถ (ชิ้น)</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {summary.map((row) => (
              <TableRow key={row.fabricCategoryId} hover>
                <TableCell>
                  <Box sx={{ display: 'flex', alignItems: 'center' }}>
                    <Avatar
                      sx={{
                        width: 30,
                        height: 30,
                        mr: 1.5,
                        bgcolor: 'primary.lighter',
                        color: 'primary.darker',
                      }}
                    >
                      <Iconify icon="solar:t-shirt-bold-duotone" width={16} />
                    </Avatar>
                    <Typography variant="body2">{row.categoryName}</Typography>
                  </Box>
                </TableCell>
                <TableCell align="center">{row.cabinetCount}</TableCell>
                <TableCell align="right">
                  <Typography variant="subtitle1" sx={{ color: 'primary.main' }}>
                    {row.totalSuggestedLoad}
                  </Typography>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Scrollbar>
  );
}

// ----------------------------------------------------------------------

function CabinetByBuildingTable({ groups, onStartScan }) {
  const colSpan = onStartScan ? 5 : 4;

  return (
    <Scrollbar>
      <TableContainer sx={{ minWidth: 720 }}>
        <Table>
          <TableHead>
            <TableRow>
              <TableCell>ตู้ผ้า</TableCell>
              <TableCell>วอร์ด / ชั้น</TableCell>
              <TableCell>ผ้าที่ต้องจัด</TableCell>
              <TableCell align="right">จัดขึ้นรถ (ชิ้น)</TableCell>
              {onStartScan && <TableCell align="right" />}
            </TableRow>
          </TableHead>
          <TableBody>
            {groups.map((group) => (
              <BuildingRows
                key={group.buildingId ?? 'none'}
                group={group}
                colSpan={colSpan}
                onStartScan={onStartScan}
              />
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Scrollbar>
  );
}

function BuildingRows({ group, colSpan, onStartScan }) {
  return (
    <>
      <TableRow sx={{ bgcolor: 'background.neutral' }}>
        <TableCell colSpan={colSpan - (onStartScan ? 2 : 1)} sx={{ py: 1.25 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Iconify icon="solar:buildings-2-bold-duotone" width={20} sx={{ color: 'info.main' }} />
            <Typography variant="subtitle2">{group.buildingName}</Typography>
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              ({group.cabinets.length} ตู้)
            </Typography>
          </Box>
        </TableCell>
        <TableCell align="right" sx={{ py: 1.25 }}>
          <Typography variant="subtitle2" sx={{ color: 'info.main' }}>
            {group.total}
          </Typography>
        </TableCell>
        {onStartScan && <TableCell sx={{ py: 1.25 }} />}
      </TableRow>

      {group.cabinets.map((cab) => {
        const loadLines = cab.lines.filter((l) => l.suggestedLoadQty > 0);
        return (
          <TableRow key={cab.cabinetId} hover>
            <TableCell sx={{ pl: 5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Iconify icon="solar:box-bold-duotone" width={18} sx={{ color: 'warning.main' }} />
                <Typography variant="body2" sx={{ fontWeight: 'fontWeightMedium' }}>
                  {cab.cabinetName}
                </Typography>
              </Box>
            </TableCell>
            <TableCell>
              <Typography variant="body2">{cab.wardName}</Typography>
              {cab.floorName && (
                <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                  {cab.floorName}
                </Typography>
              )}
            </TableCell>
            <TableCell>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {loadLines.map((line) => (
                  <Chip
                    key={line.fabricCategoryId}
                    size="small"
                    variant="soft"
                    // ผ้าเพิ่มพิเศษ (Par ตั้งอัตโนมัติ รอยืนยัน) — สีเดียวกับป้าย "เพิ่มพิเศษ"
                    color={line.isSpecialPending ? 'secondary' : 'default'}
                    icon={
                      line.isSpecialPending ? (
                        <Iconify icon="solar:star-shine-bold-duotone" width={14} />
                      ) : undefined
                    }
                    title={
                      line.isSpecialPending
                        ? 'ผ้าเพิ่มพิเศษ — รอแอดมินยืนยันจำนวนที่ต้องมี'
                        : undefined
                    }
                    label={`${line.categoryName} × ${line.suggestedLoadQty}`}
                  />
                ))}
              </Box>
            </TableCell>
            <TableCell align="right">
              <Typography variant="subtitle1" sx={{ color: 'primary.main' }}>
                {cab.totalSuggestedLoad}
              </Typography>
            </TableCell>
            {onStartScan && (
              <TableCell align="right" sx={{ width: 56 }}>
                <Tooltip title="สแกนจ่ายผ้าเข้าตู้นี้">
                  <IconButton color="primary" onClick={() => onStartScan(cab.cabinetId)}>
                    <Iconify icon="solar:scanner-bold-duotone" />
                  </IconButton>
                </Tooltip>
              </TableCell>
            )}
          </TableRow>
        );
      })}
    </>
  );
}
