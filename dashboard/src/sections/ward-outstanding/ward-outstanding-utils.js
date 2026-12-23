// ----------------------------------------------------------------------
// ประกอบข้อมูลแบนจาก API (departments / cabinets / lines) เป็นต้นไม้
//   โรงพยาบาล › ตึก › ชั้น › แผนก › ตู้
// แล้วรวมยอดผ้าค้างขึ้นไปทุกระดับ — กดเลือกโหนดไหนก็ได้สรุปของโหนดนั้นทันทีโดยไม่ต้องยิง API ใหม่
// ----------------------------------------------------------------------

export const NODE_META = {
  HOSPITAL: {
    label: 'ทั้งโรงพยาบาล',
    color: 'secondary',
    icon: 'solar:hospital-bold-duotone',
    emoji: 'fluent-emoji-flat:hospital',
    childLabel: 'แยกตามตึก',
    childUnit: 'ตึก',
  },
  BUILDING: {
    label: 'อาคาร',
    color: 'primary',
    icon: 'solar:buildings-2-bold-duotone',
    emoji: 'fluent-emoji-flat:office-building',
    childLabel: 'แยกตามชั้น',
    childUnit: 'ชั้น',
  },
  FLOOR: {
    label: 'ชั้น',
    color: 'info',
    icon: 'solar:layers-bold-duotone',
    emoji: 'fluent-emoji-flat:elevator',
    childLabel: 'แยกตามแผนก',
    childUnit: 'แผนก',
  },
  WARD: {
    label: 'วอร์ด/แผนก',
    color: 'success',
    icon: 'solar:bed-bold-duotone',
    emoji: 'fluent-emoji-flat:bed',
    childLabel: 'แยกตามตู้ผ้า',
    childUnit: 'ตู้',
  },
  CABINET: {
    label: 'ตู้ผ้า',
    color: 'warning',
    icon: 'solar:box-bold-duotone',
    emoji: 'fluent-emoji-flat:file-cabinet',
    childLabel: null,
    childUnit: null,
  },
};

// ช่วงอายุการค้าง — ตรงกับ d1/d3/d7/over7 ที่ server คำนวณ
export const AGE_BUCKETS = [
  { key: 'd1', label: 'ภายใน 24 ชม.', color: 'success' },
  { key: 'd3', label: '1-3 วัน', color: 'info' },
  { key: 'd7', label: '3-7 วัน', color: 'warning' },
  { key: 'over7', label: 'เกิน 7 วัน', color: 'error' },
];

const emptyAge = () => ({ d1: 0, d3: 0, d7: 0, over7: 0 });

const emptyStats = () => ({
  qty: 0,
  inCabinetQty: 0,
  inUseQty: 0,
  parQty: 0, // ผลรวม Par ของ (ตู้ × ประเภท) ที่ตั้งไว้
  qtyAgainstPar: 0, // ผ้าค้างเฉพาะประเภทที่มี Par — ใช้คิด % เทียบ Par ไม่ให้ประเภทที่ไม่ได้ตั้ง Par มาทำให้เพี้ยน
  age: emptyAge(),
  oldestAt: null,
  cabinetCount: 0,
  activeCabinetCount: 0, // ตู้ที่มีผ้าค้างอย่างน้อย 1 ชิ้น
});

const minDate = (a, b) => (!a ? b : !b ? a : a < b ? a : b);

function addLineToStats(stats, line) {
  stats.qty += line.qty;
  stats.inCabinetQty += line.inCabinetQty;
  stats.inUseQty += line.inUseQty;
  if (line.parLevelQty != null) {
    stats.parQty += line.parLevelQty;
    stats.qtyAgainstPar += line.qty;
  }
  Object.keys(stats.age).forEach((k) => {
    stats.age[k] += line.age?.[k] ?? 0;
  });
  stats.oldestAt = minDate(stats.oldestAt, line.oldestAt);
}

function mergeStats(target, source) {
  target.qty += source.qty;
  target.inCabinetQty += source.inCabinetQty;
  target.inUseQty += source.inUseQty;
  target.parQty += source.parQty;
  target.qtyAgainstPar += source.qtyAgainstPar;
  Object.keys(target.age).forEach((k) => {
    target.age[k] += source.age[k];
  });
  target.oldestAt = minDate(target.oldestAt, source.oldestAt);
  target.cabinetCount += source.cabinetCount;
  target.activeCabinetCount += source.activeCabinetCount;
}

function mergeCategoryMap(target, source) {
  source.forEach((row, categoryId) => {
    const cur = target.get(categoryId);
    if (!cur) {
      target.set(categoryId, { ...row, age: { ...row.age } });
      return;
    }
    cur.qty += row.qty;
    cur.inCabinetQty += row.inCabinetQty;
    cur.inUseQty += row.inUseQty;
    cur.parQty = row.parQty == null ? cur.parQty : (cur.parQty ?? 0) + row.parQty;
    cur.qtyAgainstPar += row.qtyAgainstPar;
    cur.specialCount = (cur.specialCount ?? 0) + (row.specialCount ?? 0);
    Object.keys(cur.age).forEach((k) => {
      cur.age[k] += row.age[k];
    });
    cur.oldestAt = minDate(cur.oldestAt, row.oldestAt);
    cur.cabinetCount += row.cabinetCount;
  });
}

const typeOfLevel = { BUILDING: 'BUILDING', FLOOR: 'FLOOR', WARD: 'WARD' };

/**
 * คืน { root, nodeMap } — nodeMap: key -> node
 * node = { key, type, id, name, parentKey, children[], stats, byCategory: Map, sortOrder }
 */
export function buildOutstandingTree({ departments, cabinets, lines, hospitalName }) {
  const nodeMap = new Map();

  const root = {
    key: 'hospital',
    type: 'HOSPITAL',
    id: null,
    name: hospitalName || 'ทั้งโรงพยาบาล',
    parentKey: null,
    children: [],
    stats: emptyStats(),
    byCategory: new Map(),
  };
  nodeMap.set(root.key, root);

  departments.forEach((d) => {
    nodeMap.set(`d-${d.id}`, {
      key: `d-${d.id}`,
      type: typeOfLevel[d.levelType] ?? 'WARD',
      id: d.id,
      name: d.name,
      parentKey: null,
      sortOrder: d.sortOrder ?? 0,
      children: [],
      stats: emptyStats(),
      byCategory: new Map(),
    });
  });

  departments.forEach((d) => {
    const node = nodeMap.get(`d-${d.id}`);
    const parent = d.parentId != null ? nodeMap.get(`d-${d.parentId}`) : null;
    const host = parent ?? root;
    node.parentKey = host.key;
    host.children.push(node);
  });

  // บรรทัดผ้าค้างราย ตู้
  const linesByCabinet = new Map();
  lines.forEach((line) => {
    const list = linesByCabinet.get(line.cabinetId) ?? [];
    list.push(line);
    linesByCabinet.set(line.cabinetId, list);
  });

  cabinets.forEach((c) => {
    const parent = nodeMap.get(`d-${c.departmentId}`) ?? root;
    const node = {
      key: `c-${c.id}`,
      type: 'CABINET',
      id: c.id,
      name: c.name,
      parentKey: parent.key,
      children: [],
      stats: emptyStats(),
      byCategory: new Map(),
      // ตรวจนับตู้ (สแกนก่อนเติม) ครั้งล่าสุด — { at, foundQty, filledQty, userName, ... } | null
      lastAudit: c.lastAudit ?? null,
    };
    const cabinetLines = linesByCabinet.get(c.id) ?? [];
    cabinetLines.forEach((line) => {
      addLineToStats(node.stats, line);
      node.byCategory.set(line.fabricCategoryId, {
        fabricCategoryId: line.fabricCategoryId,
        qty: line.qty,
        inCabinetQty: line.inCabinetQty,
        inUseQty: line.inUseQty,
        parQty: line.parLevelQty,
        // ผ้าเพิ่มพิเศษ (Par ตั้งอัตโนมัติตอนเติม รอยืนยัน) — นับจำนวนตู้ที่เป็นกรณีพิเศษ
        specialCount: line.isSpecialPending ? 1 : 0,
        qtyAgainstPar: line.parLevelQty != null ? line.qty : 0,
        age: { ...emptyAge(), ...line.age },
        oldestAt: line.oldestAt,
        cabinetCount: line.qty > 0 ? 1 : 0,
      });
    });
    node.stats.cabinetCount = 1;
    node.stats.activeCabinetCount = node.stats.qty > 0 ? 1 : 0;
    nodeMap.set(node.key, node);
    parent.children.push(node);
  });

  // เรียงลูก: แผนก/ชั้น/ตึก ตาม sort_order, ตู้ตามชื่อ (ตู้อยู่หลังหน่วยย่อยเสมอ)
  const sortChildren = (node) => {
    node.children.sort((a, b) => {
      const aCab = a.type === 'CABINET';
      const bCab = b.type === 'CABINET';
      if (aCab !== bCab) return aCab ? 1 : -1;
      if (aCab) return a.name.localeCompare(b.name, 'th', { numeric: true });
      return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id;
    });
    node.children.forEach(sortChildren);
  };
  sortChildren(root);

  // รวมยอดจากล่างขึ้นบน
  const aggregate = (node) => {
    if (node.type === 'CABINET') return;
    node.children.forEach((child) => {
      aggregate(child);
      mergeStats(node.stats, child.stats);
      mergeCategoryMap(node.byCategory, child.byCategory);
    });
  };
  aggregate(root);

  return { root, nodeMap };
}

// โหนดบรรพบุรุษตั้งแต่ราก -> ตัวเอง (ใช้ทำ breadcrumb + เปิดกิ่งในเมนูซ้าย)
export function getAncestorPath(nodeMap, key) {
  const path = [];
  let cur = nodeMap.get(key);
  while (cur) {
    path.unshift(cur);
    cur = cur.parentKey ? nodeMap.get(cur.parentKey) : null;
  }
  return path;
}

// % ผ้าค้างเทียบ Par (null = ไม่ได้ตั้ง Par เลย)
export function parPercent(stats) {
  if (!stats.parQty) return null;
  return Math.round((stats.qtyAgainstPar / stats.parQty) * 100);
}

export function parColor(pct) {
  if (pct == null) return 'default';
  if (pct < 30) return 'error';
  if (pct < 70) return 'warning';
  return 'success';
}

// ระยะเวลาที่ผ้าค้างอยู่ที่แผนก เป็นภาษาไทยสั้นๆ เช่น "45 นาที" / "5 ชม." / "3 วัน 4 ชม." / "18 วัน"
export function fAge(date) {
  if (!date) return '—';
  const ms = Date.now() - new Date(String(date).replace(' ', 'T')).getTime();
  if (!Number.isFinite(ms)) return '—';
  const mins = Math.max(Math.floor(ms / 60000), 0);
  if (mins < 60) return `${mins} นาที`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ชม.`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return days < 3 && remH > 0 ? `${days} วัน ${remH} ชม.` : `${days} วัน`;
}

export const fNumber = (n) => Number(n ?? 0).toLocaleString('th-TH');

// ตู้ทั้งหมดใต้โหนด (รวมตัวเองถ้าเป็นตู้)
export function descendantCabinets(node) {
  if (node.type === 'CABINET') return [node];
  return node.children.flatMap(descendantCabinets);
}

// ชื่อตู้สำหรับแสดงผล — เติมคำว่า "ตู้" นำหน้าเฉพาะชื่อที่ยังไม่ได้ขึ้นต้นด้วย "ตู้" (กัน "ตู้ ตู้ 1")
export const cabinetLabel = (name) => {
  const n = String(name ?? '').trim();
  return n.startsWith('ตู้') ? n : `ตู้ ${n}`;
};
