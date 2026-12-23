'use client';

import { useRef, useMemo, useState, useCallback } from 'react';

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Card from '@mui/material/Card';
import Tabs from '@mui/material/Tabs';
import Stack from '@mui/material/Stack';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';

import { useSocketEvent } from 'src/hooks/use-socket-event';
import { useEffectiveHospital } from 'src/hooks/use-effective-hospital';

import { fDateTime } from 'src/utils/format-time';

import { varAlpha } from 'src/theme/styles';
import { DashboardContent } from 'src/layouts/dashboard';
import { useGetWardOutstanding } from 'src/actions/wardOutstanding';

import { Iconify } from 'src/components/iconify';
import { EmptyContent } from 'src/components/empty-content';
import { LoadingScreen } from 'src/components/loading-screen';
import { CustomBreadcrumbs } from 'src/components/custom-breadcrumbs';
import { HospitalContextChip } from 'src/components/hospital-context-chip';

import { AuditRoundsView } from '../audit-rounds-view';
import { OutstandingTreeNav } from '../outstanding-tree-nav';
import { OutstandingItemsDialog } from '../outstanding-items-dialog';
import { OutstandingDetailPanel } from '../outstanding-detail-panel';
import { fNumber, getAncestorPath, buildOutstandingTree } from '../ward-outstanding-utils';

// ----------------------------------------------------------------------

function computeSearch(search, nodeMap) {
  const q = search.trim().toLowerCase();
  if (!q) return null;
  const visible = new Set();
  const openKeys = new Set();
  const addDescendants = (node) => {
    visible.add(node.key);
    node.children.forEach(addDescendants);
  };
  nodeMap.forEach((node) => {
    if (node.type === 'HOSPITAL' || !node.name.toLowerCase().includes(q)) return;
    addDescendants(node);
    getAncestorPath(nodeMap, node.key).forEach((a) => {
      visible.add(a.key);
      if (a.key !== node.key) openKeys.add(a.key);
    });
  });
  return { visible, openKeys };
}

// ----------------------------------------------------------------------

// "สรุปจำนวนผ้าจ่ายใช้งาน" — ผ้าที่คาดว่ายังคงเหลืออยู่ในตู้ + แผนก
// คอลัมน์ซ้าย = ผังตึก › ชั้น › แผนก › ตู้ (กดลูกศรเพื่อขยาย / กดที่ชื่อเพื่อเลือกดูสรุป)
// คอลัมน์ขวา = สรุปของจุดที่เลือก + การ์ดหน่วยย่อยที่กดเจาะลึกต่อได้
export function WardOutstandingView() {
  const { hospitalId } = useEffectiveHospital();
  const {
    generatedAt,
    departments,
    cabinets,
    categories,
    lines,
    unlocatedQty,
    outstandingLoading,
    outstandingValidating,
    refreshOutstanding,
  } = useGetWardOutstanding(hospitalId);

  // ผ้าถูกเติม/รับคืน/ตรวจนับตู้/รับหลังซัก/เข้าสต๊อค/เปลี่ยนสถานะ -> คำนวณใหม่ทันที
  useSocketEvent('scan:ward-issue', refreshOutstanding);
  useSocketEvent('scan:ward-receive', refreshOutstanding);
  useSocketEvent('scan:cabinet-audit', refreshOutstanding);
  useSocketEvent('scan:wash-receive', refreshOutstanding);
  useSocketEvent('scan:stock-scan', refreshOutstanding);
  useSocketEvent('scan:status-change', refreshOutstanding);
  // Par ถูกแก้ (กล่องจำนวนผ้าที่ต้องมี / ยืนยันผ้าเพิ่มพิเศษ / อัปโหลดไฟล์ Par / ย้อนเวอร์ชัน) -> ยอด Par ตามทันที
  useSocketEvent('par:updated', refreshOutstanding);

  const [tab, setTab] = useState('summary');
  const [auditRequest, setAuditRequest] = useState(null);
  // dialog ผ้ารายชิ้น — เก็บ node + ตัวกรองเริ่มต้นไว้ใน state (object คงที่ ไม่รีเซ็ตตัวกรองทุก render)
  const [itemsDialog, setItemsDialog] = useState({ open: false, node: null, filter: null });

  const { root, nodeMap } = useMemo(
    () => buildOutstandingTree({ departments, cabinets, lines }),
    [departments, cabinets, lines]
  );

  const categoriesById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const [selectedKey, setSelectedKey] = useState('hospital');
  const [expanded, setExpanded] = useState(() => new Set());
  const [search, setSearch] = useState('');
  const [hideEmpty, setHideEmpty] = useState(false);
  const detailRef = useRef(null);

  // ข้อมูลรีเฟรชแล้วโหนดที่เลือกหายไป (เช่น ตู้ถูกลบ) -> กลับไปภาพรวม
  const selectedNode = nodeMap.get(selectedKey) ?? root;

  const selectedPathKeys = useMemo(
    () => new Set(getAncestorPath(nodeMap, selectedNode.key).map((n) => n.key)),
    [nodeMap, selectedNode]
  );

  // ---------- ค้นหา: โหนดที่ชื่อตรง + บรรพบุรุษ (ให้เห็นเส้นทาง) + ลูกหลาน (ให้กดเจาะต่อได้) ----------
  const searchVisible = useMemo(
    () => computeSearch(search, nodeMap)?.visible ?? null,
    [search, nodeMap]
  );

  const visibleChildren = useCallback(
    (node) =>
      node.children.filter(
        (child) =>
          (!hideEmpty || child.stats.qty > 0 || selectedPathKeys.has(child.key)) &&
          (!searchVisible || searchVisible.has(child.key))
      ),
    [hideEmpty, searchVisible, selectedPathKeys]
  );

  const isOpen = useCallback((key) => expanded.has(key), [expanded]);

  const handleToggle = useCallback((key) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // พิมพ์ค้นหา -> เปิดกิ่งที่พาไปถึงชื่อที่ตรงให้เลย (ยังกดย่อเองได้ตามปกติ)
  const handleSearchChange = useCallback(
    (value) => {
      setSearch(value);
      const result = computeSearch(value, nodeMap);
      if (result && result.openKeys.size > 0) {
        setExpanded((prev) => new Set([...prev, ...result.openKeys]));
      }
    },
    [nodeMap]
  );

  const handleSelect = useCallback(
    (key) => {
      setSelectedKey(key);
      // เปิดกิ่งตั้งแต่ตึกถึงตัวเอง ให้เมนูซ้ายตามไปไฮไลท์จุดที่เลือก (กรณีเจาะลึกจากคอลัมน์ขวา)
      setExpanded((prev) => {
        const next = new Set(prev);
        getAncestorPath(nodeMap, key).forEach((n) => next.add(n.key));
        return next;
      });
      // จอเล็ก (คอลัมน์ซ้อนกัน) — เลื่อนลงไปที่สรุปให้เห็นทันที
      if (typeof window !== 'undefined' && window.innerWidth < 900 && detailRef.current) {
        detailRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [nodeMap]
  );

  const handleExpandAll = useCallback(() => {
    const all = new Set();
    nodeMap.forEach((node) => {
      if (node.children.length > 0) all.add(node.key);
    });
    setExpanded(all);
  }, [nodeMap]);

  const handleCollapseAll = useCallback(() => setExpanded(new Set()), []);

  const renderBody = () => {
    if (!hospitalId) {
      return (
        <Card sx={{ p: 2 }}>
          <EmptyContent title="กรุณาเลือกโรงพยาบาลก่อน" sx={{ py: 10 }} />
        </Card>
      );
    }
    if (outstandingLoading) {
      return (
        <Card sx={{ p: 2 }}>
          <LoadingScreen />
        </Card>
      );
    }
    if (departments.length === 0 && cabinets.length === 0) {
      return (
        <Card sx={{ p: 2 }}>
          <EmptyContent
            title="ยังไม่มีโครงสร้างอาคาร / ตู้ผ้าในโรงพยาบาลนี้"
            description="ตั้งค่าตึก ชั้น แผนก และตู้ผ้าได้ที่เมนู โครงสร้างโรงพยาบาล"
            sx={{ py: 10 }}
          />
        </Card>
      );
    }

    return (
      <Box
        sx={{
          gap: 3,
          display: 'grid',
          alignItems: 'start',
          gridTemplateColumns: {
            xs: '1fr',
            md: '360px minmax(0, 1fr)',
            lg: '400px minmax(0, 1fr)',
          },
        }}
      >
        <OutstandingTreeNav
          root={root}
          selectedKey={selectedNode.key}
          selectedPathKeys={selectedPathKeys}
          isOpen={isOpen}
          onToggle={handleToggle}
          onSelect={handleSelect}
          visibleChildren={visibleChildren}
          search={search}
          onSearchChange={handleSearchChange}
          hideEmpty={hideEmpty}
          onHideEmptyChange={setHideEmpty}
          onExpandAll={handleExpandAll}
          onCollapseAll={handleCollapseAll}
          sx={{
            position: { md: 'sticky' },
            top: { md: 'calc(var(--layout-header-desktop-height, 72px) + 16px)' },
            maxHeight: {
              xs: 560,
              md: 'calc(100vh - var(--layout-header-desktop-height, 72px) - 40px)',
            },
          }}
        />

        <Box ref={detailRef} sx={{ minWidth: 0, scrollMarginTop: 80 }}>
          <OutstandingDetailPanel
            node={selectedNode}
            nodeMap={nodeMap}
            categoriesById={categoriesById}
            hospitalTotal={root.stats.qty}
            onSelect={handleSelect}
            onOpenItems={(filter) => setItemsDialog({ open: true, node: selectedNode, filter })}
            onOpenAuditHistory={
              selectedNode.type === 'CABINET'
                ? () => {
                    setAuditRequest({ cabinetId: selectedNode.id, at: Date.now() });
                    setTab('audit');
                  }
                : undefined
            }
          />
        </Box>
      </Box>
    );
  };

  return (
    <DashboardContent maxWidth="xl">
      <HospitalContextChip sx={{ mb: 1.5 }} />

      <CustomBreadcrumbs
        heading="สรุปจำนวนผ้าจ่ายใช้งาน"
        links={[{ name: 'ปฏิบัติการ & ติดตามผ้า' }, { name: 'สรุปจำนวนผ้าจ่ายใช้งาน' }]}
        action={
          hospitalId && (
            <Stack direction="row" alignItems="center" spacing={1.5}>
              {generatedAt && (
                <Typography
                  variant="caption"
                  sx={{ color: 'text.secondary', display: { xs: 'none', sm: 'block' } }}
                >
                  อัปเดต {fDateTime(generatedAt)}
                </Typography>
              )}
              <Button
                variant="outlined"
                color="inherit"
                onClick={() => refreshOutstanding()}
                disabled={outstandingValidating}
                startIcon={
                  <Iconify
                    icon="solar:refresh-bold-duotone"
                    sx={{
                      ...(outstandingValidating && {
                        animation: 'spin 1s linear infinite',
                        '@keyframes spin': { to: { transform: 'rotate(360deg)' } },
                      }),
                    }}
                  />
                }
              >
                รีเฟรช
              </Button>
            </Stack>
          )
        }
        sx={{ mb: { xs: 2, md: 3 } }}
      />

      {hospitalId && (
        <Tabs
          value={tab}
          onChange={(_, v) => setTab(v)}
          sx={{
            mb: 3,
            boxShadow: (t) => `inset 0 -2px 0 0 ${varAlpha(t.vars.palette.grey['500Channel'], 0.08)}`,
          }}
        >
          <Tab
            value="summary"
            iconPosition="start"
            icon={<Iconify icon="solar:hospital-bold-duotone" width={22} />}
            label="สรุปผ้าคงค้างในตู้ + แผนก"
          />
          <Tab
            value="audit"
            iconPosition="start"
            icon={<Iconify icon="solar:clipboard-check-bold-duotone" width={22} />}
            label="ประวัติการสแกนก่อนเติมผ้า"
          />
        </Tabs>
      )}

      {tab === 'audit' && hospitalId && <AuditRoundsView hospitalId={hospitalId} request={auditRequest} />}

      {tab === 'summary' && hospitalId && !outstandingLoading && (
        <Alert
          severity="info"
          variant="outlined"
          icon={<Iconify icon="fluent-emoji-flat:light-bulb" width={24} />}
          sx={{ mb: 3, bgcolor: 'background.paper' }}
        >
          นับผ้าที่ <b>ถูกเติมเข้าตู้แล้ว แต่ยังไม่ถูกคืนกลับ</b> มาที่จุดรับผ้าหลังซัก
          หรือสแกนเข้าสต๊อค แยกเป็น <b>อยู่ในตู้</b> กับ <b>ใช้งานที่วอร์ด</b>{' '}
          (ตรวจนับตู้ก่อนเติมแล้วสแกนไม่เจอ = ถูกหยิบไปใช้) — กด <b>ลูกศร</b> เพื่อขยายตึก › ชั้น ›
          แผนก › ตู้ และกด <b>ชื่อ</b> เพื่อดูสรุปทางขวา · กดตัวเลข / การ์ด / แถวประเภทผ้า
          เพื่อดู <b>แท็กรายชิ้น</b> และประวัติผ้าแต่ละผืน
          {unlocatedQty > 0 && (
            <>
              {' '}
              (มีผ้าอีก <b>{fNumber(unlocatedQty)}</b>{' '}
              ชิ้นที่สถานะอยู่วอร์ดแต่ไม่ได้ผูกกับตู้ที่ยังใช้งาน จึงไม่ได้รวมในยอดนี้)
            </>
          )}
        </Alert>
      )}

      {tab === 'summary' && renderBody()}

      <OutstandingItemsDialog
        open={itemsDialog.open}
        onClose={() => setItemsDialog((prev) => ({ ...prev, open: false }))}
        hospitalId={hospitalId}
        node={itemsDialog.node}
        nodeMap={nodeMap}
        categoriesById={categoriesById}
        initialFilter={itemsDialog.filter}
        onChanged={refreshOutstanding}
      />
    </DashboardContent>
  );
}
