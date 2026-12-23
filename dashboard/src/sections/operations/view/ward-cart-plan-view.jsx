import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Grid from '@mui/material/Grid';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import Button from '@mui/material/Button';
import Avatar from '@mui/material/Avatar';
import Divider from '@mui/material/Divider';
import Tooltip from '@mui/material/Tooltip';
import TableRow from '@mui/material/TableRow';
import Accordion from '@mui/material/Accordion';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import Typography from '@mui/material/Typography';
import CardHeader from '@mui/material/CardHeader';
import TableContainer from '@mui/material/TableContainer';
import AccordionSummary from '@mui/material/AccordionSummary';
import AccordionDetails from '@mui/material/AccordionDetails';

import { useSocketEvent } from 'src/hooks/use-socket-event';

import { fDateTime } from 'src/utils/format-time';

import { useGetRestockCartPlan } from 'src/actions/restockCartPlan';

import { Iconify } from 'src/components/iconify';
import { StatCard } from 'src/components/stat-card';
import { Scrollbar } from 'src/components/scrollbar';
import { EmptyContent } from 'src/components/empty-content';
import { LoadingScreen } from 'src/components/loading-screen';
import { SpecialParChip } from 'src/components/special-par-chip';

import { fAge } from 'src/sections/ward-outstanding/ward-outstanding-utils';

import { WardCartPlanSummaryCard } from './ward-cart-plan-summary-card';

// ----------------------------------------------------------------------

const STALE_AUDIT_MS = 3 * 24 * 60 * 60 * 1000;
const msSince = (date) => (date ? Date.now() - new Date(String(date).replace(' ', 'T')).getTime() : Infinity);

function BasisTile({ icon, color, label, at, caption }) {
  return (
    <Box
      sx={{
        p: 1.75,
        flex: 1,
        minWidth: 200,
        borderRadius: 1.5,
        bgcolor: 'background.paper',
        border: (t) => `1px solid ${t.vars.palette.divider}`,
      }}
    >
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
        <Iconify icon={icon} width={20} sx={{ color: `${color}.main` }} />
        <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600 }}>
          {label}
        </Typography>
      </Stack>
      <Typography variant="subtitle1">{at ? fDateTime(at) : 'ยังไม่มีข้อมูล'}</Typography>
      <Typography variant="caption" sx={{ color: 'text.disabled' }}>
        {at ? `${fAge(at)}ที่แล้ว` : ''}
        {caption ? `${at ? ' · ' : ''}${caption}` : ''}
      </Typography>
    </Box>
  );
}

// บอกชัดๆ ว่าแผนจัดผ้าเข้ารถนี้ "คำนวณจากข้อมูลถึงเมื่อไร" และ "จากการสแกนล่าสุดเมื่อไร"
function CartPlanBasisCard({ generatedAt, basis, cabinetCount, onRefresh }) {
  return (
    <Card
      sx={{
        p: 2.5,
        border: (t) => `1px solid ${t.vars.palette.info.light}`,
        bgcolor: (t) => `rgba(${t.vars.palette.info.mainChannel} / 0.06)`,
      }}
    >
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Avatar sx={{ bgcolor: 'info.main', color: 'common.white' }}>
          <Iconify icon="solar:calculator-bold-duotone" width={24} />
        </Avatar>
        <Box sx={{ flexGrow: 1 }}>
          <Typography variant="h6">
            คำนวณจากข้อมูล ณ {generatedAt ? fDateTime(generatedAt) : '—'}
          </Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            <b>น่าจะเหลือในตู้</b> = ผ้าที่สแกนเติมเข้าตู้ หรือสแกนตรวจนับตู้แล้วเจอ{' '}
            <b>ครั้งล่าสุด</b> และยังไม่ถูกรับคืน (รับผ้าหลังซัก / เข้าสต๊อค) ·{' '}
            <b>จัดขึ้นรถ</b> = Par − น่าจะเหลือในตู้ — ตัวเลขอัปเดตเองเมื่อมีการสแกน
          </Typography>
        </Box>
        <Button
          variant="contained"
          color="info"
          onClick={onRefresh}
          startIcon={<Iconify icon="solar:refresh-bold-duotone" />}
          sx={{ flexShrink: 0 }}
        >
          คำนวณใหม่
        </Button>
      </Stack>
      <Stack direction="row" flexWrap="wrap" gap={1.5}>
        <BasisTile
          icon="solar:clipboard-check-bold-duotone"
          color="secondary"
          label="สแกนตรวจนับตู้ก่อนเติม ล่าสุด"
          at={basis?.lastAuditAt}
          caption={
            basis ? `เคยตรวจนับแล้ว ${basis.auditedCabinetCount}/${cabinetCount} ตู้` : undefined
          }
        />
        <BasisTile
          icon="solar:delivery-bold-duotone"
          color="success"
          label="สแกนเติมผ้าเข้าตู้ ล่าสุด"
          at={basis?.lastFillAt}
        />
        <BasisTile
          icon="solar:washing-machine-bold-duotone"
          color="warning"
          label="รับผ้ากลับ / รับผ้าหลังซัก ล่าสุด"
          at={basis?.lastReturnAt}
          caption="ผ้าที่รับคืนแล้วถูกหักออกจากตู้"
        />
      </Stack>
    </Card>
  );
}

// ----------------------------------------------------------------------

// onStartScan(cabinetId) = ปุ่ม "สแกนจ่ายผ้าเข้าตู้นี้" ต่อตู้ -> ไปแท็บสแกนรับ-ส่งผ้า (เลือกตู้ + อ้างอิงแผนให้เลย)
export function WardCartPlanView({ hospitalId, onStartScan }) {
  const { generatedAt, basis, cabinets, summary, totals, cartPlanLoading, refreshCartPlan } =
    useGetRestockCartPlan(hospitalId);

  // ผ้าถูกจ่าย/รับคืน/ตรวจนับตู้/เปลี่ยนสถานะ จากที่ไหนก็ตาม -> คำนวณแผนใหม่ทันที
  useSocketEvent('scan:ward-issue', refreshCartPlan);
  useSocketEvent('scan:ward-receive', refreshCartPlan);
  useSocketEvent('scan:cabinet-audit', refreshCartPlan);
  useSocketEvent('scan:wash-receive', refreshCartPlan);
  useSocketEvent('scan:status-change', refreshCartPlan);
  useSocketEvent('par:updated', refreshCartPlan);

  if (cartPlanLoading) return <LoadingScreen />;

  const cabinetsToRestock = cabinets.filter((c) => c.totalSuggestedLoad > 0);
  const cabinetsNoPar = cabinets.filter((c) => !c.hasParConfig);
  const cabinetsStocked = cabinets.filter((c) => c.hasParConfig && c.totalSuggestedLoad === 0);

  return (
    <Stack spacing={3}>
      <CartPlanBasisCard
        generatedAt={generatedAt}
        basis={basis}
        cabinetCount={cabinets.length}
        onRefresh={() => refreshCartPlan()}
      />

      <Grid container spacing={2}>
        <Grid item xs={12} sm={4}>
          <StatCard
            icon="solar:t-shirt-bold-duotone"
            title="ผ้าที่ต้องจัดขึ้นรถรวม (ชิ้น)"
            value={totals.totalSuggestedLoad}
            color="primary"
          />
        </Grid>
        <Grid item xs={6} sm={4}>
          <StatCard
            icon="solar:box-bold-duotone"
            title="ตู้ที่ต้องเติม"
            value={`${totals.cabinetsNeedingRestock}/${totals.cabinetCount}`}
            color="warning"
          />
        </Grid>
        <Grid item xs={6} sm={4}>
          <StatCard
            icon="solar:hanger-2-bold-duotone"
            title="ชนิดผ้าที่ต้องจัด"
            value={totals.categoryCount}
            color="info"
          />
        </Grid>
      </Grid>

      <WardCartPlanSummaryCard
        generatedAt={generatedAt}
        summary={summary}
        cabinetsToRestock={cabinetsToRestock}
        onRefresh={() => refreshCartPlan()}
        onStartScan={onStartScan}
      />

      <Card>
        <CardHeader
          avatar={
            <Avatar sx={{ bgcolor: 'warning.lighter', color: 'warning.darker' }}>
              <Iconify icon="solar:box-bold-duotone" width={22} />
            </Avatar>
          }
          title="แยกรายตู้"
          subheader="เปิดดูว่าตู้ไหนต้องเติมผ้าประเภทใดกี่ชิ้น"
        />

        {cabinetsToRestock.length === 0 ? (
          <EmptyContent title="ไม่มีตู้ที่ต้องเติมผ้าในรอบนี้" sx={{ py: 6 }} />
        ) : (
          <Box sx={{ px: 2, pb: 2 }}>
            {cabinetsToRestock.map((cab) => (
              <Accordion key={cab.cabinetId} disableGutters>
                <AccordionSummary expandIcon={<Iconify icon="eva:arrow-ios-downward-fill" />}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, width: 1, pr: 1 }}>
                    <Iconify
                      icon="solar:box-bold-duotone"
                      width={20}
                      sx={{ color: 'warning.main' }}
                    />
                    <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                      <Typography variant="subtitle2" noWrap>
                        {cab.cabinetName}
                      </Typography>
                      <Typography variant="caption" sx={{ color: 'text.secondary' }} noWrap>
                        {cab.wardName}
                      </Typography>
                      <Typography
                        variant="caption"
                        component="div"
                        noWrap
                        sx={{
                          color: msSince(cab.lastAudit?.at) > STALE_AUDIT_MS ? 'warning.main' : 'text.disabled',
                        }}
                      >
                        <Iconify icon="solar:clipboard-check-bold-duotone" width={13} sx={{ mr: 0.5, verticalAlign: '-2px' }} />
                        {cab.lastAudit
                          ? `สแกนก่อนเติมล่าสุด ${fDateTime(cab.lastAudit.at)} (${fAge(cab.lastAudit.at)}ที่แล้ว) · เจอในตู้ ${cab.lastAudit.foundQty} ชิ้น`
                          : 'ยังไม่เคยสแกนตรวจนับตู้ก่อนเติม — ยอดในตู้มาจากการสแกนเติมเท่านั้น'}
                        {cab.lastFillAt ? ` · เติมล่าสุด ${fAge(cab.lastFillAt)}ที่แล้ว` : ''}
                      </Typography>
                    </Box>
                    <Chip
                      size="small"
                      color="primary"
                      variant="soft"
                      label={`จัดขึ้นรถ ${cab.totalSuggestedLoad} ชิ้น`}
                    />
                  </Box>
                </AccordionSummary>
                <AccordionDetails sx={{ p: 0 }}>
                  {onStartScan && (
                    <Box sx={{ px: 2, pb: 1.5, display: 'flex', justifyContent: 'flex-end' }}>
                      <Button
                        variant="contained"
                        onClick={() => onStartScan(cab.cabinetId)}
                        startIcon={<Iconify icon="solar:scanner-bold-duotone" />}
                        sx={{ minHeight: 44 }}
                      >
                        สแกนจ่ายผ้าเข้าตู้นี้
                      </Button>
                    </Box>
                  )}
                  <Scrollbar>
                    <TableContainer sx={{ minWidth: 560 }}>
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>ประเภทผ้า</TableCell>
                            <TableCell align="right">par level</TableCell>
                            <TableCell align="right">น่าจะเหลือในตู้</TableCell>
                            <TableCell align="right">ขาด</TableCell>
                            <TableCell align="right">จัดขึ้นรถ</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {cab.lines.map((line) => (
                            <TableRow key={line.fabricCategoryId} hover>
                              <TableCell>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                  {line.categoryName}
                                  {line.isSpecialPending && <SpecialParChip />}
                                </Box>
                              </TableCell>
                              <TableCell align="right">{line.parLevelQty}</TableCell>
                              <TableCell align="right">{line.estimatedInCabinetQty}</TableCell>
                              <TableCell align="right">
                                {line.excessQty > 0 ? (
                                  <Tooltip title="ในตู้มีผ้าประเภทนี้เกิน Par อยู่แล้ว ไม่ต้องเติม">
                                    <Chip
                                      size="small"
                                      variant="soft"
                                      color="info"
                                      label={`เกิน ${line.excessQty}`}
                                    />
                                  </Tooltip>
                                ) : (
                                  line.shortageQty
                                )}
                              </TableCell>
                              <TableCell align="right">
                                {line.suggestedLoadQty > 0 ? (
                                  <Typography variant="subtitle2" sx={{ color: 'primary.main' }}>
                                    {line.suggestedLoadQty}
                                  </Typography>
                                ) : (
                                  <Typography variant="body2" sx={{ color: 'text.disabled' }}>
                                    —
                                  </Typography>
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  </Scrollbar>
                </AccordionDetails>
              </Accordion>
            ))}
          </Box>
        )}

        {(cabinetsStocked.length > 0 || cabinetsNoPar.length > 0) && (
          <>
            <Divider sx={{ borderStyle: 'dashed' }} />
            <Box sx={{ p: 2, display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              {cabinetsStocked.map((cab) => (
                <Chip
                  key={cab.cabinetId}
                  size="small"
                  variant="soft"
                  color="success"
                  icon={<Iconify icon="solar:check-circle-bold-duotone" width={14} />}
                  label={
                    cab.totalExcess > 0
                      ? `${cab.cabinetName} (ครบ · เกิน Par ${cab.totalExcess})`
                      : `${cab.cabinetName} (ครบ)`
                  }
                />
              ))}
              {cabinetsNoPar.map((cab) => (
                <Tooltip
                  key={cab.cabinetId}
                  title="ตู้นี้ยังไม่ได้ตั้งค่า par level — ตั้งได้ที่หน้าโครงสร้างโรงพยาบาล"
                >
                  <Chip
                    size="small"
                    variant="soft"
                    color="default"
                    icon={<Iconify icon="solar:danger-triangle-bold-duotone" width={14} />}
                    label={`${cab.cabinetName} (ยังไม่ตั้ง par)`}
                  />
                </Tooltip>
              ))}
            </Box>
          </>
        )}
      </Card>
    </Stack>
  );
}
