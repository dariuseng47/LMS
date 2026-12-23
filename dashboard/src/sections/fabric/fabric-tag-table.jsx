'use client';

import { useState, useCallback } from 'react';

import Box from '@mui/material/Box';
import Table from '@mui/material/Table';
import Tooltip from '@mui/material/Tooltip';
import TableRow from '@mui/material/TableRow';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import IconButton from '@mui/material/IconButton';
import TableContainer from '@mui/material/TableContainer';

import { useClientPagination } from 'src/hooks/use-client-pagination';

import { Iconify } from 'src/components/iconify';
import { Scrollbar } from 'src/components/scrollbar';
import { TablePaginationBar } from 'src/components/table';
import { EmptyContent } from 'src/components/empty-content';

import { FabricItemProfileDialog } from './fabric-item-profile-dialog';

// ----------------------------------------------------------------------

// ตารางผ้ารายชิ้น (แท็ก) แบบแบ่งหน้า — กดแถวไหนก็เปิด "โปรไฟล์ผ้า" (ประวัติซัก/ไทม์ไลน์/ประวัติรีเฟอร์)
// ใช้ร่วมกันหลายหน้า: สรุปจำนวนผ้าจ่ายใช้งาน / ผังประวัติการเติมผ้า / ประวัติการสแกนก่อนเติมผ้า / รับผ้ารีเฟอร์
//
// columns = [{ id, label, align?, width?, render: (row) => node }] — แถวต้องมี epcCode (+ key ถ้าซ้ำได้)
export function FabricTagTable({
  hospitalId,
  rows,
  columns,
  emptyText = 'ไม่มีรายการ',
  maxHeight = 520,
  minWidth = 760,
  resetKey,
  defaultRowsPerPage = 25,
  onProfileChanged,
}) {
  const { pageRows, pagination } = useClientPagination(rows, { resetKey, defaultRowsPerPage });
  // เก็บ epc ไว้แม้ปิด dialog แล้ว — ระหว่างแอนิเมชันปิด เนื้อหาเดิมยังอยู่ ไม่กระพริบ
  const [profile, setProfile] = useState({ epc: null, open: false });
  const openProfile = useCallback((epc) => setProfile({ epc, open: true }), []);

  if (!rows.length) {
    return <EmptyContent title={emptyText} sx={{ py: 6 }} slotProps={{ img: { maxWidth: 96 } }} />;
  }

  return (
    <>
      <TableContainer sx={{ position: 'relative' }}>
        <Scrollbar sx={{ maxHeight }}>
          <Table size="small" stickyHeader sx={{ minWidth }}>
            <TableHead>
              <TableRow>
                {columns.map((col) => (
                  <TableCell
                    key={col.id}
                    align={col.align}
                    sx={{ width: col.width, whiteSpace: 'nowrap' }}
                  >
                    {col.label}
                  </TableCell>
                ))}
                <TableCell sx={{ width: 48 }} />
              </TableRow>
            </TableHead>
            <TableBody>
              {pageRows.map((row) => (
                <TableRow
                  key={row.key ?? row.epcCode}
                  hover
                  onClick={() => openProfile(row.epcCode)}
                  sx={{ cursor: 'pointer' }}
                >
                  {columns.map((col) => (
                    <TableCell key={col.id} align={col.align}>
                      {col.render ? col.render(row) : row[col.id]}
                    </TableCell>
                  ))}
                  <TableCell padding="none" align="center">
                    <Tooltip title="ดูโปรไฟล์ / ประวัติผ้าชิ้นนี้">
                      <IconButton size="small">
                        <Iconify icon="solar:history-bold-duotone" width={18} />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Scrollbar>
      </TableContainer>
      <TablePaginationBar {...pagination} />

      <FabricItemProfileDialog
        epc={profile.epc}
        hospitalId={hospitalId}
        open={profile.open}
        onClose={() => setProfile((prev) => ({ ...prev, open: false }))}
        onChanged={onProfileChanged}
      />
    </>
  );
}

// EPC แบบ monospace — ใช้เป็นคอลัมน์แรกของตารางแท็ก
export function EpcCell({ epc }) {
  return (
    <Box component="span" sx={{ fontFamily: 'monospace', fontSize: 13, whiteSpace: 'nowrap' }}>
      {epc}
    </Box>
  );
}
