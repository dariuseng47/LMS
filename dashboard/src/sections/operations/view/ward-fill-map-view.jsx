'use client';

import { useMemo, useState, useCallback } from 'react';

import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Alert from '@mui/material/Alert';
import Table from '@mui/material/Table';
import Button from '@mui/material/Button';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import { useTheme } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import ButtonBase from '@mui/material/ButtonBase';
import CardHeader from '@mui/material/CardHeader';
import InputAdornment from '@mui/material/InputAdornment';
import LinearProgress from '@mui/material/LinearProgress';

import { useSocketEvent } from 'src/hooks/use-socket-event';

import { fDateTime } from 'src/utils/format-time';
import { sanitizeFileName, exportRowsToExcel } from 'src/utils/export-excel';

import { varAlpha, bgGradient } from 'src/theme/styles';
import { useGetFillMap } from 'src/actions/wardOutstanding';

import { Label } from 'src/components/label';
import { Iconify } from 'src/components/iconify';
import { EmptyContent } from 'src/components/empty-content';
import { LoadingScreen } from 'src/components/loading-screen';

import { EpcCell, FabricTagTable } from 'src/sections/fabric/fabric-tag-table';
import { STATUS_LABEL, STATUS_COLOR } from 'src/sections/fabric/fabric-constants';
import { OutstandingTreeNav } from 'src/sections/ward-outstanding/outstanding-tree-nav';
import { cabinetPathLabel } from 'src/sections/ward-outstanding/outstanding-items-dialog';
import {
  fNumber,
  NODE_META,
  cabinetLabel,
  getAncestorPath,
  descendantCabinets,
  buildOutstandingTree,
} from 'src/sections/ward-outstanding/ward-outstanding-utils';

// ----------------------------------------------------------------------

// ผังประวัติการเติมผ้า — แท็บ "ประวัติการจ่ายผ้า" ของหน้า รับ-ส่งผ้าประจำวอร์ด
// ผังตึก › ชั้น › แผนก › ตู้ แบบเดียวกับหน้า "สรุปจำนวนผ้าจ่ายใช้งาน" แต่นับ "ผ้าที่สแกนเติมเข้าตู้"
// ในช่วงวันที่เลือก (ค่าเริ่มต้น = วันนี้) — กดจุดไหนก็เห็นว่าเติมอะไรไปบ้าง กี่ชิ้น แท็กอะไร
// แล้วกดแท็กเพื่อดูประวัติผ้าแต่ละชิ้น
//
// ใช้ buildOutstandingTree ตัวเดียวกัน: qty = ชิ้นที่เติม, inCabinetQty = เติมใหม่จากสต๊อก,
// inUseQty = โอนข้ามตู้ (ไม่มีอายุการค้าง -> age เป็น 0 หมด)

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

function StatTile({ icon, color, label, value, caption }) {
  return (
    <Card sx={{ p: 2, height: 1 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Box
          sx={{
            width: 30,
            height: 30,
            display: 'flex',
            borderRadius: 1,
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: `${color}.lighter`,
            color: `${color}.darker`,
          }}
        >
          <Iconify icon={icon} width={18} />
        </Box>
        <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600 }}>
          {label}
        </Typography>
      </Stack>
      <Typography variant="h4">{value}</Typography>
      {caption && (
        <Typography variant="caption" sx={{ color: 'text.disabled' }}>
          {caption}
        </Typography>
      )}
    </Card>
  );
}

function FillDetailPanel({ node, nodeMap, hospitalId, itemsByCabinet, unknownItems, categoriesById, rangeLabel, onSelect }) {
  const theme = useTheme();
  const meta = NODE_META[node.type];
  const pal = theme.vars.palette[meta.color];
  const path = getAncestorPath(nodeMap, node.key);

  const [categoryId, setCategoryId] = useState(null);
  const [search, setSearch] = useState('');

  const nodeItems = useMemo(() => {
    const list = descendantCabinets(node).flatMap((c) => itemsByCabinet.get(c.id) ?? []);
    if (node.type === 'HOSPITAL') list.push(...unknownItems);
    return list
      .map((it) => ({
        ...it,
        key: it.id,
        categoryName: categoriesById.get(it.fabricCategoryId)?.name ?? 'ไม่ระบุประเภท',
        place:
          it.cabinetId == null
            ? 'ไม่ทราบตู้ (บันทึกก่อนมีระบบติดตามตู้)'
            : cabinetPathLabel(nodeMap, it.cabinetId, node.type === 'CABINET' ? null : node.key),
      }))
      .sort((a, b) => (a.scannedAt < b.scannedAt ? 1 : -1));
  }, [node, itemsByCabinet, unknownItems, categoriesById, nodeMap]);

  const stats = useMemo(() => {
    const cabinets = new Set();
    const rounds = new Set();
    const users = new Set();
    let transfer = 0;
    nodeItems.forEach((it) => {
      if (it.cabinetId != null) cabinets.add(it.cabinetId);
      if (it.roundId != null) rounds.add(it.roundId);
      users.add(it.userName);
      if (it.isTransfer) transfer += 1;
    });
    return {
      total: nodeItems.length,
      transfer,
      fresh: nodeItems.length - transfer,
      cabinetCount: cabinets.size,
      roundCount: rounds.size,
      userCount: users.size,
    };
  }, [nodeItems]);

  const byCategory = useMemo(() => {
    const map = new Map();
    nodeItems.forEach((it) => {
      const cur = map.get(it.fabricCategoryId) ?? {
        id: it.fabricCategoryId,
        name: it.categoryName,
        qty: 0,
        transfer: 0,
        cabinets: new Set(),
      };
      cur.qty += 1;
      if (it.isTransfer) cur.transfer += 1;
      if (it.cabinetId != null) cur.cabinets.add(it.cabinetId);
      map.set(it.fabricCategoryId, cur);
    });
    return [...map.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'th'));
  }, [nodeItems]);

  const q = search.trim().toLowerCase();
  const tagRows = useMemo(
    () =>
      nodeItems.filter(
        (it) =>
          (categoryId == null || it.fabricCategoryId === categoryId) &&
          (!q ||
            it.epcCode.toLowerCase().includes(q) ||
            it.categoryName.toLowerCase().includes(q) ||
            it.place.toLowerCase().includes(q) ||
            it.userName.toLowerCase().includes(q))
      ),
    [nodeItems, categoryId, q]
  );

  const showPlace = node.type !== 'CABINET';
  const columns = [
    {
      id: 'time',
      label: 'เวลาเติม',
      render: (r) => <Box sx={{ whiteSpace: 'nowrap' }}>{fDateTime(r.scannedAt)}</Box>,
    },
    { id: 'epc', label: 'รหัส EPC (แท็ก)', render: (r) => <EpcCell epc={r.epcCode} /> },
    { id: 'categoryName', label: 'ประเภทผ้า' },
    ...(showPlace ? [{ id: 'place', label: 'ตู้ / แผนก' }] : []),
    {
      id: 'type',
      label: 'ประเภท',
      render: (r) =>
        r.isTransfer ? <Label color="warning">โอนข้ามตู้</Label> : <Label color="primary">เติมใหม่</Label>,
    },
    { id: 'userName', label: 'ผู้เติม' },
    {
      id: 'status',
      label: 'สถานะตอนนี้',
      render: (r) => (
        <Label color={STATUS_COLOR[r.currentStatus] || 'default'}>
          {STATUS_LABEL[r.currentStatus] ?? r.currentStatus}
        </Label>
      ),
    },
  ];

  const children = node.children.filter((c) => c.stats.qty > 0);
  const maxChild = Math.max(...children.map((c) => c.stats.qty), 0);

  const handleExport = () => {
    exportRowsToExcel({
      fileName: sanitizeFileName(`ประวัติการเติมผ้า-${node.type === 'HOSPITAL' ? 'ทั้งโรงพยาบาล' : node.name}`),
      sheetName: 'ผ้าที่เติม',
      title: `ประวัติการเติมผ้า — ${node.type === 'HOSPITAL' ? 'ทั้งโรงพยาบาล' : node.name}`,
      subtitle: rangeLabel,
      columns: [
        { key: 'time', label: 'เวลาเติม', width: 140 },
        { key: 'epcCode', label: 'รหัส EPC', width: 200 },
        { key: 'categoryName', label: 'ประเภทผ้า', width: 180 },
        { key: 'place', label: 'ตู้ / แผนก', width: 260 },
        { key: 'type', label: 'ประเภท' },
        { key: 'userName', label: 'ผู้เติม', width: 140 },
        { key: 'status', label: 'สถานะตอนนี้', width: 160 },
      ],
      rows: tagRows.map((r) => ({
        time: fDateTime(r.scannedAt),
        epcCode: r.epcCode,
        categoryName: r.categoryName,
        place: showPlace ? r.place : cabinetLabel(node.name),
        type: r.isTransfer ? 'โอนข้ามตู้' : 'เติมใหม่',
        userName: r.userName,
        status: STATUS_LABEL[r.currentStatus] ?? r.currentStatus,
      })),
    });
  };

  return (
    <Stack spacing={3}>
      <Card
        sx={{
          p: { xs: 2.5, md: 3 },
          color: 'common.white',
          position: 'relative',
          overflow: 'hidden',
          ...bgGradient({ color: `135deg, ${pal.main} 0%, ${pal.dark} 100%` }),
        }}
      >
        <Iconify
          icon={meta.emoji}
          width={88}
          sx={{ position: 'absolute', right: 24, bottom: 16, opacity: { xs: 0.4, sm: 1 } }}
        />
        {path.length > 1 && (
          <Stack direction="row" flexWrap="wrap" gap={0.5} sx={{ mb: 1.5, position: 'relative' }}>
            {path.map((p, idx) => (
              <ButtonBase
                key={p.key}
                disabled={idx === path.length - 1}
                onClick={() => onSelect(p.key)}
                sx={{
                  px: 0.75,
                  borderRadius: 0.75,
                  typography: 'caption',
                  color: varAlpha(theme.vars.palette.common.whiteChannel, idx === path.length - 1 ? 1 : 0.72),
                  '&:hover': { bgcolor: varAlpha(theme.vars.palette.common.whiteChannel, 0.12) },
                }}
              >
                {idx > 0 ? '› ' : ''}
                {p.type === 'HOSPITAL' ? 'ทั้งโรงพยาบาล' : p.name}
              </ButtonBase>
            ))}
          </Stack>
        )}
        <Typography variant="h4" sx={{ position: 'relative', pr: { sm: 12 } }}>
          {node.type === 'HOSPITAL' ? 'ภาพรวมทั้งโรงพยาบาล' : node.name}
        </Typography>
        <Typography variant="body2" sx={{ opacity: 0.8, position: 'relative' }}>
          ผ้าที่สแกนเติมเข้าตู้ · {rangeLabel}
        </Typography>
        <Stack direction="row" alignItems="flex-end" spacing={1} sx={{ pt: 1.5, position: 'relative' }}>
          <Typography variant="h2" sx={{ lineHeight: 1 }}>
            {fNumber(stats.total)}
          </Typography>
          <Typography variant="subtitle1" sx={{ pb: 0.5, opacity: 0.85 }}>
            ชิ้น
          </Typography>
        </Stack>
      </Card>

      <Box sx={{ gap: 2, display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', lg: 'repeat(4, 1fr)' } }}>
        <StatTile icon="solar:add-circle-bold-duotone" color="primary" label="เติมใหม่จากสต๊อก" value={fNumber(stats.fresh)} caption="ชิ้น" />
        <StatTile icon="solar:transfer-horizontal-bold-duotone" color="warning" label="โอนข้ามตู้" value={fNumber(stats.transfer)} caption="ชิ้น" />
        <StatTile
          icon="solar:box-bold-duotone"
          color="info"
          label="ตู้ที่ได้เติม"
          value={fNumber(stats.cabinetCount)}
          caption={`จาก ${fNumber(descendantCabinets(node).length)} ตู้`}
        />
        <StatTile
          icon="solar:clipboard-list-bold-duotone"
          color="secondary"
          label="รอบเติม (สแกนก่อนเติม)"
          value={fNumber(stats.roundCount)}
          caption={`ผู้เติม ${fNumber(stats.userCount)} คน`}
        />
      </Box>

      {children.length > 0 && (
        <Card>
          <CardHeader
            title={NODE_META[node.type].childLabel ?? 'หน่วยย่อย'}
            subheader="กดเพื่อดูว่าแต่ละจุดเติมอะไรไปบ้าง"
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
            {children.map((child) => {
              const cm = NODE_META[child.type];
              return (
                <ButtonBase
                  key={child.key}
                  onClick={() => onSelect(child.key)}
                  sx={{
                    p: 2,
                    gap: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'stretch',
                    textAlign: 'left',
                    borderRadius: 1.5,
                    border: `1px solid ${theme.vars.palette.divider}`,
                    '&:hover': { borderColor: `${cm.color}.main`, boxShadow: theme.customShadows?.z8 },
                  }}
                >
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Iconify icon={cm.icon} width={20} sx={{ color: `${cm.color}.main` }} />
                    <Typography variant="subtitle2" noWrap sx={{ flexGrow: 1 }}>
                      {child.name}
                    </Typography>
                    <Typography variant="h6">{fNumber(child.stats.qty)}</Typography>
                  </Stack>
                  <LinearProgress
                    variant="determinate"
                    value={maxChild ? (child.stats.qty / maxChild) * 100 : 0}
                    color={cm.color}
                    sx={{ height: 6, borderRadius: 1, bgcolor: 'action.hover' }}
                  />
                  <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    {[...child.byCategory.values()]
                      .filter((c) => c.qty > 0)
                      .sort((a, b) => b.qty - a.qty)
                      .slice(0, 3)
                      .map((c) => `${categoriesById.get(c.fabricCategoryId)?.name ?? '-'} ${fNumber(c.qty)}`)
                      .join(' · ')}
                  </Typography>
                </ButtonBase>
              );
            })}
          </Box>
        </Card>
      )}

      <Card>
        <CardHeader title="เติมอะไรไปบ้าง (แยกตามประเภทผ้า)" subheader="กดแถวเพื่อกรองแท็กด้านล่างเฉพาะประเภทนั้น" />
        {byCategory.length === 0 ? (
          <EmptyContent title="ไม่มีการเติมผ้าในช่วงเวลานี้" sx={{ py: 5 }} />
        ) : (
          <Table size="small" sx={{ mt: 1 }}>
            <TableHead>
              <TableRow>
                <TableCell>ประเภทผ้า</TableCell>
                <TableCell align="right">ทั้งหมด</TableCell>
                <TableCell align="right">เติมใหม่</TableCell>
                <TableCell align="right">โอนข้ามตู้</TableCell>
                <TableCell align="right">จำนวนตู้</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {byCategory.map((c) => (
                <TableRow
                  key={c.id ?? 'none'}
                  hover
                  selected={categoryId === c.id}
                  onClick={() => setCategoryId((prev) => (prev === c.id ? null : c.id))}
                  sx={{ cursor: 'pointer' }}
                >
                  <TableCell>
                    <Typography variant="subtitle2">{c.name}</Typography>
                  </TableCell>
                  <TableCell align="right">
                    <Typography variant="subtitle1">{fNumber(c.qty)}</Typography>
                  </TableCell>
                  <TableCell align="right">{fNumber(c.qty - c.transfer)}</TableCell>
                  <TableCell align="right" sx={{ color: c.transfer ? 'warning.main' : 'text.disabled' }}>
                    {fNumber(c.transfer)}
                  </TableCell>
                  <TableCell align="right">{fNumber(c.cabinets.size)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      <Card>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ p: 2.5, pb: 1.5 }}>
          <Box sx={{ flexGrow: 1 }}>
            <Typography variant="h6">แท็กผ้าที่เติม ({fNumber(tagRows.length)} ชิ้น)</Typography>
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              กดแถวเพื่อดูโปรไฟล์และประวัติผ้าแต่ละชิ้น
            </Typography>
          </Box>
          {categoryId != null && (
            <Chip
              color="primary"
              onDelete={() => setCategoryId(null)}
              label={`ประเภท: ${categoriesById.get(categoryId)?.name ?? '-'}`}
            />
          )}
          <TextField
            size="small"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหา EPC / ประเภท / ตู้ / ผู้เติม"
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Iconify icon="eva:search-fill" sx={{ color: 'text.disabled' }} />
                </InputAdornment>
              ),
            }}
            sx={{ width: { sm: 280 } }}
          />
          <Button
            variant="outlined"
            color="success"
            startIcon={<Iconify icon="solar:file-text-bold-duotone" />}
            onClick={handleExport}
            disabled={tagRows.length === 0}
          >
            Export Excel
          </Button>
        </Stack>
        <FabricTagTable
          hospitalId={hospitalId}
          rows={tagRows}
          columns={columns}
          resetKey={`${node.key}|${categoryId}|${q}`}
          emptyText="ไม่มีการเติมผ้าที่ตรงกับเงื่อนไข"
        />
      </Card>
    </Stack>
  );
}

// ----------------------------------------------------------------------

export function WardFillMapView({ hospitalId, startDate, endDate, rangeLabel }) {
  const { departments, cabinets, categories, items, truncated, fillLoading, fillValidating, refreshFill } =
    useGetFillMap(hospitalId, { startDate, endDate });

  useSocketEvent('scan:ward-issue', refreshFill);

  const { lines, itemsByCabinet, unknownItems } = useMemo(() => {
    const lineMap = new Map();
    const byCab = new Map();
    const unknown = [];
    items.forEach((it) => {
      if (it.cabinetId == null) {
        unknown.push(it);
        return;
      }
      const list = byCab.get(it.cabinetId) ?? [];
      list.push(it);
      byCab.set(it.cabinetId, list);
      const key = `${it.cabinetId}::${it.fabricCategoryId}`;
      const line = lineMap.get(key) ?? {
        cabinetId: it.cabinetId,
        fabricCategoryId: it.fabricCategoryId,
        qty: 0,
        inCabinetQty: 0,
        inUseQty: 0,
        parLevelQty: null,
        isSpecialPending: false,
        age: { d1: 0, d3: 0, d7: 0, over7: 0 },
        oldestAt: null,
      };
      line.qty += 1;
      if (it.isTransfer) line.inUseQty += 1;
      else line.inCabinetQty += 1;
      lineMap.set(key, line);
    });
    return { lines: [...lineMap.values()], itemsByCabinet: byCab, unknownItems: unknown };
  }, [items]);

  const { root, nodeMap } = useMemo(() => {
    const tree = buildOutstandingTree({ departments, cabinets, lines });
    // ผ้าที่ไม่ทราบตู้ (log เก่า) นับรวมในยอดทั้งโรงพยาบาลด้วย (ทำใน memo — ไม่บวกซ้ำทุก render)
    tree.root.stats.qty += unknownItems.length;
    return tree;
  }, [departments, cabinets, lines, unknownItems]);

  const categoriesById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const [selectedKey, setSelectedKey] = useState('hospital');
  const [expanded, setExpanded] = useState(() => new Set());
  const [search, setSearch] = useState('');
  const [hideEmpty, setHideEmpty] = useState(true);

  const selectedNode = nodeMap.get(selectedKey) ?? root;
  const selectedPathKeys = useMemo(
    () => new Set(getAncestorPath(nodeMap, selectedNode.key).map((n) => n.key)),
    [nodeMap, selectedNode]
  );
  const searchVisible = useMemo(() => computeSearch(search, nodeMap)?.visible ?? null, [search, nodeMap]);

  const visibleChildren = useCallback(
    (node) =>
      node.children.filter(
        (child) =>
          (!hideEmpty || child.stats.qty > 0 || selectedPathKeys.has(child.key)) &&
          (!searchVisible || searchVisible.has(child.key))
      ),
    [hideEmpty, searchVisible, selectedPathKeys]
  );

  const handleToggle = useCallback((key) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleSelect = useCallback(
    (key) => {
      setSelectedKey(key);
      setExpanded((prev) => {
        const next = new Set(prev);
        getAncestorPath(nodeMap, key).forEach((n) => next.add(n.key));
        return next;
      });
    },
    [nodeMap]
  );

  const handleSearchChange = useCallback(
    (value) => {
      setSearch(value);
      const result = computeSearch(value, nodeMap);
      if (result?.openKeys.size) setExpanded((prev) => new Set([...prev, ...result.openKeys]));
    },
    [nodeMap]
  );

  if (fillLoading) return <LoadingScreen />;

  if (departments.length === 0 && cabinets.length === 0) {
    return <EmptyContent title="ยังไม่มีโครงสร้างอาคาร / ตู้ผ้าในโรงพยาบาลนี้" sx={{ py: 10 }} />;
  }

  return (
    <Stack spacing={2}>
      {fillValidating && <LinearProgress sx={{ height: 2 }} />}
      {truncated && (
        <Alert severity="warning">แสดง 20,000 ชิ้นล่าสุดของช่วงเวลาที่เลือก — เลือกช่วงเวลาให้สั้นลงเพื่อดูครบ</Alert>
      )}
      <Box
        sx={{
          gap: 3,
          display: 'grid',
          alignItems: 'start',
          gridTemplateColumns: { xs: '1fr', md: '340px minmax(0, 1fr)', lg: '380px minmax(0, 1fr)' },
        }}
      >
        <OutstandingTreeNav
          root={root}
          selectedKey={selectedNode.key}
          selectedPathKeys={selectedPathKeys}
          isOpen={(key) => expanded.has(key)}
          onToggle={handleToggle}
          onSelect={handleSelect}
          visibleChildren={visibleChildren}
          search={search}
          onSearchChange={handleSearchChange}
          hideEmpty={hideEmpty}
          onHideEmptyChange={setHideEmpty}
          onExpandAll={() => {
            const all = new Set();
            nodeMap.forEach((n) => n.children.length && all.add(n.key));
            setExpanded(all);
          }}
          onCollapseAll={() => setExpanded(new Set())}
          title="ผังการเติมผ้า — เลือกตึก / แผนก"
          hideEmptyLabel="ซ่อนจุดที่ไม่ได้เติมผ้า"
          sx={{
            position: { md: 'sticky' },
            top: { md: 'calc(var(--layout-header-desktop-height, 72px) + 16px)' },
            maxHeight: { xs: 520, md: 'calc(100vh - var(--layout-header-desktop-height, 72px) - 40px)' },
          }}
        />
        <Box sx={{ minWidth: 0 }}>
          <FillDetailPanel
            key={selectedNode.key}
            node={selectedNode}
            nodeMap={nodeMap}
            hospitalId={hospitalId}
            itemsByCabinet={itemsByCabinet}
            unknownItems={unknownItems}
            categoriesById={categoriesById}
            rangeLabel={rangeLabel}
            onSelect={handleSelect}
          />
        </Box>
      </Box>
    </Stack>
  );
}
