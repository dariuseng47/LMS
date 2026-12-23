'use client';

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Alert from '@mui/material/Alert';

import { useTabs } from 'src/hooks/use-tabs';
import { useScanReader } from 'src/hooks/use-scan-reader';
import { useEffectiveHospital } from 'src/hooks/use-effective-hospital';

import { varAlpha } from 'src/theme/styles';
import { DashboardContent } from 'src/layouts/dashboard';

import { Iconify } from 'src/components/iconify';
import { EmptyContent } from 'src/components/empty-content';
import { CustomBreadcrumbs } from 'src/components/custom-breadcrumbs';
import { HospitalContextChip } from 'src/components/hospital-context-chip';

import { useAuthContext } from 'src/auth/hooks';
import { RoleBasedGuard } from 'src/auth/guard';

import { ReferScanCard } from './refer-scan-card';
import { ReferHistoryView } from './refer-history-view';
import { READER_TAB, ScanReaderTab } from './scan-reader-tab';

// ----------------------------------------------------------------------

const TABS = [
  { value: 'scan', label: 'สแกนรับผ้ารีเฟอร์', icon: <Iconify icon="solar:map-arrow-left-bold-duotone" width={22} /> },
  { value: 'history', label: 'ประวัติรับผ้ารีเฟอร์', icon: <Iconify icon="solar:history-bold-duotone" width={22} /> },
  READER_TAB,
];

const READER_DEVICE_TYPE = 'RFID_CHECKPOINT';
// ตัวแรก = คีย์จำเครื่องของหน้านี้ — ยืมเครื่องเริ่มต้นของจุดสแกนตรวจสอบผ้า / สแกนเข้าสต๊อค
const READER_POINTS = ['REFER_SCAN', 'INSPECT_SCAN', 'STOCK_SCAN'];

// "รับผ้ารีเฟอร์" — ผ้าที่หลุดไปโรงพยาบาลอื่น (นอกการควบคุม) แล้วได้คืนกลับมา
// สแกนตรวจสอบ -> ระบบบอกสถานะ + แผนก/ตู้สุดท้ายก่อนหลุดไป -> บันทึกว่าได้คืนมาจากไหน/สาเหตุ (ผูกกับผ้ารายชิ้น)
// + export รายงานชุดที่สแกนได้ — ใช้บน handheld ได้ด้วย (แอป › รับผ้ารีเฟอร์)
export function OperationsReferReceiveView() {
  const { user } = useAuthContext();
  const { hospitalId } = useEffectiveHospital();
  const tabs = useTabs('scan');

  const reader = useScanReader({
    hospitalId,
    deviceType: READER_DEVICE_TYPE,
    points: READER_POINTS,
    fallbackFirst: true,
  });

  return (
    <RoleBasedGuard hasContent currentRole={user?.role} acceptRoles={['SUPERADMIN', 'ADMIN', 'OPERATOR']}>
      <DashboardContent maxWidth="xl">
        <HospitalContextChip sx={{ mb: 1.5 }} />

        <CustomBreadcrumbs
          heading="รับผ้ารีเฟอร์"
          links={[{ name: 'ปฏิบัติการ & ติดตามผ้า' }, { name: 'รับผ้ารีเฟอร์' }]}
          sx={{ mb: { xs: 2, md: 3 } }}
        />

        {!hospitalId ? (
          <EmptyContent title="กรุณาเลือกโรงพยาบาลก่อน" sx={{ py: 10 }} />
        ) : (
          <>
            <Tabs
              value={tabs.value}
              onChange={tabs.onChange}
              sx={{
                mb: 3,
                boxShadow: (t) => `inset 0 -2px 0 0 ${varAlpha(t.vars.palette.grey['500Channel'], 0.08)}`,
              }}
            >
              {TABS.map((tab) => (
                <Tab key={tab.value} value={tab.value} icon={tab.icon} iconPosition="start" label={tab.label} />
              ))}
            </Tabs>

            {tabs.value === 'scan' && (
              <Alert severity="warning" variant="outlined" sx={{ mb: 3, bgcolor: 'background.paper' }}>
                ใช้กับผ้าที่ <b>หลุดไปโรงพยาบาลอื่น</b> แล้วได้คืนกลับมา — สแกนแล้วระบบบอก <b>สถานะ</b> และ{' '}
                <b>แผนก/ตู้สุดท้าย</b> ที่ผ้าอยู่ก่อนหลุดไป กรอกว่ารับคืนมาจากที่ไหน + สาเหตุ แล้วบันทึก
                ระบบเก็บเป็นประวัติของผ้าแต่ละผืน (ดูได้ในโปรไฟล์ผ้า › ประวัติรีเฟอร์) — การบันทึกไม่เปลี่ยนสถานะผ้า
                ส่งผ้าเข้า &quot;รับผ้าหลังซัก&quot; ต่อตามปกติ
              </Alert>
            )}

            {/* ซ่อนแทนการถอด — สลับแท็บแล้วรายการที่สแกนไว้ไม่หาย / key = โรงพยาบาล -> สลับแล้วเริ่มใหม่ */}
            <Box sx={{ display: tabs.value === 'scan' ? 'block' : 'none' }}>
              <ReferScanCard
                key={hospitalId}
                hospitalId={hospitalId}
                reader={reader}
                active={tabs.value === 'scan'}
                onOpenReader={() => tabs.setValue(READER_TAB.value)}
              />
            </Box>

            {tabs.value === 'history' && <ReferHistoryView hospitalId={hospitalId} />}

            {tabs.value === READER_TAB.value && <ScanReaderTab reader={reader} deviceType={READER_DEVICE_TYPE} />}
          </>
        )}
      </DashboardContent>
    </RoleBasedGuard>
  );
}
