import { peekCachedFabricItem, peekFreshFabricItem, rememberFabricLookup } from '../rfid/registeredTagFilter';
import { lookupFabricByEpcs } from './operations.api';

// รวมการถามข้อมูลผ้า (ประเภท/สถานะ) ของหลายแท็กเป็น request เดียว — POST /tracking/lookup
//
// เดิมทุกแท็กที่ขึ้นจอยิง GET /fabric-items/:epc ของตัวเอง + ตัวเทียบ Par ยิง lookup ทีละชิ้น สแกนกองผ้า
// 50 ชิ้น = ยิงพร้อมกัน 100+ request บน 4G เครื่องส่งพร้อมกันได้ทีละไม่กี่ตัว ที่เหลือต่อคิว ตัวท้าย ๆ รอเกือบ
// 1 นาที จอหมุนค้าง (log 27 ธ.ค. 10:29–10:31: เวลาไล่ 34 → 53 วิ ขณะที่ server ไม่มี request ช้าเลย)
//
// ตอนนี้: รอแท็กที่ไหลเข้ามา FLUSH_DELAY_MS แล้วถามทีเดียว / ถามได้ทีละ request — ระหว่างรอผล แท็กใหม่สะสม
// รอบถัดไปได้ก้อนใหญ่ขึ้นเอง / ถามสดจาก server เสมอ (สถานะผ้าต้องเป็นปัจจุบัน) แล้วเติม cache ของ
// registeredTagFilter ให้หน้าอื่นใช้ต่อ
const FLUSH_DELAY_MS = 150;
// แท็กที่เพิ่งผ่านตัวกรอง (registeredTagFilter) มีข้อมูลสดจาก endpoint เดียวกันอยู่แล้ว ไม่ต้องถามซ้ำ
// สั้นพอที่สถานะ/ตำแหน่งยังเป็นปัจจุบัน — สแกนซ้ำทีหลังเกินช่วงนี้ถามสดตามเดิม
const FRESH_MS = 3000;
const BATCH_SIZE = 200; // server รับสูงสุด 500 ต่อ request

const waiting = new Map(); // epc -> [{ resolve, reject }]
let timer = null;
let inFlight = false;

function schedule(delay) {
  if (timer || inFlight) return;
  timer = setTimeout(flush, delay);
}

async function flush() {
  timer = null;
  if (inFlight || waiting.size === 0) return;

  const codes = [...waiting.keys()].slice(0, BATCH_SIZE);
  const batch = codes.map((code) => [code, waiting.get(code)]);
  codes.forEach((code) => waiting.delete(code));

  inFlight = true;
  try {
    const { items = [], notFound = [] } = await lookupFabricByEpcs(codes);
    rememberFabricLookup(items, notFound);
    const byEpc = new Map(items.map((item) => [item.epcCode, item]));
    batch.forEach(([code, waiters]) => waiters.forEach((w) => w.resolve(byEpc.get(code) ?? null)));
  } catch (err) {
    // ถามสดไม่ได้ (เน็ตหลุด) แต่เพิ่งเคยได้ข้อมูลชิ้นนี้ — ใช้ของเดิม ดีกว่าขึ้น "?" แล้วยอดเทียบ Par ขาดไป
    // (server ตรวจสถานะจริงซ้ำตอนกดยืนยันอยู่แล้ว)
    batch.forEach(([code, waiters]) => {
      const cached = peekCachedFabricItem(code);
      waiters.forEach((w) => (cached ? w.resolve(cached) : w.reject(err)));
    });
  } finally {
    inFlight = false;
    if (waiting.size > 0) schedule(0);
  }
}

// ข้อมูลที่เพิ่งได้มาไม่เกิน FRESH_MS — ใช้ได้ทันทีไม่ต้องรอ (undefined = ต้องถามผ่าน loadFabricInfo)
export function peekFreshFabricInfo(epc) {
  return peekFreshFabricItem(epc, FRESH_MS);
}

// ข้อมูลผ้าของแท็กเดียว — resolve เป็น item จาก lookup (epcCode, status, categoryName, fabricCategoryId,
// currentLocationType, currentLocationId, …) หรือ null ถ้าไม่พบในระบบ / reject ถ้าถาม server ไม่สำเร็จ
export function loadFabricInfo(epc) {
  const fresh = peekFreshFabricInfo(epc);
  if (fresh) return Promise.resolve(fresh);
  return new Promise((resolve, reject) => {
    const list = waiting.get(epc);
    if (list) list.push({ resolve, reject });
    else waiting.set(epc, [{ resolve, reject }]);
    schedule(FLUSH_DELAY_MS);
  });
}

// หลายแท็ก — คืนรูปแบบเดียวกับ lookupFabricByEpcs ({ items, notFound }) ใช้แทนกันได้ทันที
export async function loadFabricInfos(codes) {
  const results = await Promise.all(codes.map((code) => loadFabricInfo(code)));
  const items = [];
  const notFound = [];
  results.forEach((item, i) => {
    if (item) items.push(item);
    else notFound.push(codes[i]);
  });
  return { items, notFound };
}
