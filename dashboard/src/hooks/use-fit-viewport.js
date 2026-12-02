import { useRef, useState, useEffect, useLayoutEffect } from 'react';

// ----------------------------------------------------------------------

// ดู global.css: html[data-fit-viewport-lock] -> overflow: hidden ทั้ง html และ body
const LOCK_ATTR = 'data-fit-viewport-lock';
let lockCount = 0;

/**
 * ทำให้ส่วนของหน้า "สูงพอดีจอ" แล้วล็อกไม่ให้ทั้งหน้าเลื่อนขึ้นลง — สำหรับหน้าสแกนที่ใช้บนจอทัชสกรีน
 * (เผลอไถจอแล้วหน้าเลื่อนหนีปุ่ม) ส่วนที่ต้องเลื่อนให้เลื่อนเฉพาะในกล่องของตัวเอง (เช่น รายการแท็ก)
 *
 * ใช้: const { ref, height } = useFitViewport({ enabled: isDesktop });
 *      <Box ref={ref} sx={height ? { height } : undefined}>...</Box>
 *
 * height = พื้นที่ที่เหลือจากตำแหน่งบนสุดของ ref ถึงขอบล่างจอ (วัดใหม่ตอนหมุน/ย่อจอ หรือส่วนด้านบน
 * เปลี่ยนความสูง) | null = ไม่ fit (ปิดอยู่ หรือจอเตี้ยกว่า minHeight -> ปล่อยเลื่อนตามปกติ ดีกว่าบีบจนใช้ไม่ได้)
 */
export function useFitViewport({ enabled = true, minHeight = 460, bottomGap = 16 } = {}) {
  const ref = useRef(null);
  const [height, setHeight] = useState(null);

  useLayoutEffect(() => {
    if (!enabled) {
      setHeight(null);
      return undefined;
    }

    const update = () => {
      if (!ref.current) return;
      const top = ref.current.getBoundingClientRect().top + window.scrollY;
      const available = Math.floor(window.innerHeight - top - bottomGap);
      setHeight(available >= minHeight ? available : null);
    };

    window.scrollTo(0, 0);
    update();

    // ส่วนด้านบน (header/แท็บ/ชิปโรงพยาบาล) โหลดเสร็จทีหลังแล้วสูงขึ้น -> body เปลี่ยนขนาด -> วัดใหม่
    const observer = new ResizeObserver(update);
    observer.observe(document.body);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [enabled, minHeight, bottomGap]);

  const locked = height !== null;

  // ล็อกการเลื่อนทั้งหน้าระหว่าง fit อยู่ — ใช้ attribute บน <html> + CSS (global.css) แทนการเขียน
  // inline style แล้วจำค่าเดิมไว้คืน: แบบเดิมชนกับ MUI Modal/Popover/Drawer ที่จำ/คืน body.style.overflow
  // เหมือนกัน (เช่น เปิด popover อยู่ตอนล็อก -> จำค่า 'hidden' ไว้ -> ออกจากแท็บสแกนแล้วคืน 'hidden'
  // ทั้งหน้าเลื่อนไม่ได้จนกว่าจะรีโหลด) | นับจำนวนตัวที่ล็อกอยู่ เผื่อมีหลายตัวพร้อมกัน
  useEffect(() => {
    if (!locked) return undefined;
    lockCount += 1;
    document.documentElement.setAttribute(LOCK_ATTR, '');
    window.scrollTo(0, 0);
    return () => {
      lockCount = Math.max(0, lockCount - 1);
      if (lockCount === 0) document.documentElement.removeAttribute(LOCK_ATTR);
    };
  }, [locked]);

  return { ref, height };
}
