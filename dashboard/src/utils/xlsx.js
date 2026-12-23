import { zipSync, strToU8, strFromU8, unzipSync } from 'fflate';

// ----------------------------------------------------------------------
// อ่าน/เขียนไฟล์ Excel (.xlsx) ฝั่งเบราว์เซอร์แบบเบา ๆ — ไม่ต้องใช้ไลบรารี spreadsheet ใหญ่ ๆ
//   .xlsx = zip ของไฟล์ XML (Office Open XML) — ใช้ fflate บีบ/แตก zip แล้วเขียน/อ่าน XML เอง
//
// ใช้กับงานที่ "ต้องอัปโหลดไฟล์กลับเข้ามา" (เช่น เทมเพลตอัปเดต Par) — ต่างจาก utils/export-excel.js
// ที่ออกเป็น SpreadsheetML 2003 (.xls) ซึ่งเหมาะกับรายงานอ่านอย่างเดียว แต่ Excel จะเตือนนามสกุลไม่ตรง
// ตอนเปิด และบันทึกกลับแล้วรูปแบบไม่แน่นอน
//
// readSpreadsheet() อ่านได้: .xlsx / .csv / SpreadsheetML 2003 (.xls ที่เป็น XML เช่นไฟล์ export ของระบบ)
// (ไฟล์ .xls แบบไบนารีของ Excel รุ่นเก่าอ่านไม่ได้ — แจ้งให้บันทึกเป็น .xlsx)
// ----------------------------------------------------------------------

const escapeXml = (value) =>
  String(value ?? '')
    // อักขระควบคุมที่ XML ไม่อนุญาต
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function columnLetter(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function columnIndex(letters) {
  let n = 0;
  for (let i = 0; i < letters.length; i += 1) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
}

// style id ใน styles.xml ด้านล่าง
export const XLSX_STYLE = {
  normal: 4,
  header: 1,
  locked: 2, // เทา = ข้อมูลอ้างอิง ไม่ต้องแก้
  input: 3, // เหลือง = ช่องให้กรอก
  title: 5,
  note: 6,
};

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="4">
<font><sz val="12"/><name val="Tahoma"/></font>
<font><b/><sz val="12"/><color rgb="FFFFFFFF"/><name val="Tahoma"/></font>
<font><b/><sz val="16"/><color rgb="FF00A76F"/><name val="Tahoma"/></font>
<font><i/><sz val="11"/><color rgb="FF637381"/><name val="Tahoma"/></font>
</fonts>
<fills count="5">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF00A76F"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF4F6F8"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF5CC"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFDFE3E8"/></left><right style="thin"><color rgb="FFDFE3E8"/></right><top style="thin"><color rgb="FFDFE3E8"/></top><bottom style="thin"><color rgb="FFDFE3E8"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function cellXml(ref, value, style) {
  const s = style != null ? ` s="${style}"` : '';
  if (value === null || value === undefined || value === '') return `<c r="${ref}"${s}/>`;
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${s}><v>${value}</v></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

/**
 * sheet = { name, columns: [{ header, width, style }], rows: [[...values]], freezeHeader?: true,
 *           preRows?: [{ values: [...], style }] }  (preRows = แถวหัวเรื่องเหนือหัวตาราง)
 * แต่ละเซลล์ในแถวเป็นค่า หรือ { value, style } เพื่อกำหนดสีเฉพาะเซลล์
 */
function sheetXml(sheet) {
  const { columns, rows, preRows = [], freezeHeader = true } = sheet;
  const headerRowNo = preRows.length + 1;
  const xmlRows = [];

  preRows.forEach((pre, i) => {
    const r = i + 1;
    const cells = pre.values.map((v, ci) => cellXml(`${columnLetter(ci)}${r}`, v, pre.style)).join('');
    xmlRows.push(`<row r="${r}"${pre.height ? ` ht="${pre.height}" customHeight="1"` : ''}>${cells}</row>`);
  });

  if (columns?.length) {
    const cells = columns
      .map((c, ci) => cellXml(`${columnLetter(ci)}${headerRowNo}`, c.header, XLSX_STYLE.header))
      .join('');
    xmlRows.push(`<row r="${headerRowNo}" ht="30" customHeight="1">${cells}</row>`);
  }

  rows.forEach((row, i) => {
    const r = headerRowNo + 1 + i;
    const cells = row
      .map((cell, ci) => {
        const isObj = cell !== null && typeof cell === 'object';
        const value = isObj ? cell.value : cell;
        const style = isObj && cell.style != null ? cell.style : (columns?.[ci]?.style ?? XLSX_STYLE.normal);
        return cellXml(`${columnLetter(ci)}${r}`, value, style);
      })
      .join('');
    xmlRows.push(`<row r="${r}">${cells}</row>`);
  });

  const cols = (columns ?? [])
    .map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? 14}" customWidth="1"/>`)
    .join('');
  const pane =
    freezeHeader && columns?.length
      ? `<pane ySplit="${headerRowNo}" topLeftCell="A${headerRowNo + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/>`
      : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="18"/>
${cols ? `<cols>${cols}</cols>` : ''}
<sheetData>${xmlRows.join('')}</sheetData>
</worksheet>`;
}

const sanitizeSheetName = (name, used) => {
  const base = String(name || 'Sheet').replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Sheet';
  let candidate = base;
  let i = 2;
  while (used.has(candidate)) {
    candidate = `${base.slice(0, 27)} (${i})`;
    i += 1;
  }
  used.add(candidate);
  return candidate;
};

export function buildXlsx(sheets) {
  const used = new Set();
  const names = sheets.map((s) => sanitizeSheetName(s.name, used));
  const files = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
</Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${names.map((n, i) => `<sheet name="${escapeXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
</workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
    'xl/styles.xml': strToU8(STYLES_XML),
  };
  sheets.forEach((sheet, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(sheet));
  });
  return zipSync(files, { level: 6 });
}

export function downloadXlsx(fileName, sheets) {
  const bytes = buildXlsx(sheets);
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName.toLowerCase().endsWith('.xlsx') ? fileName : `${fileName}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ----------------------------------------------------------------------
// อ่านไฟล์

const byLocalName = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));

function parseXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('ไฟล์เสียหาย อ่านไม่ได้');
  return doc;
}

function readXlsxBytes(bytes) {
  let files;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('อ่านไฟล์ไม่ได้ — ต้องเป็นไฟล์ .xlsx (ถ้าเป็น .xls รุ่นเก่า ให้เปิดใน Excel แล้ว "บันทึกเป็น" .xlsx)');
  }
  const text = (path) => (files[path] ? strFromU8(files[path]) : null);

  const workbook = text('xl/workbook.xml');
  if (!workbook) throw new Error('ไม่พบข้อมูลชีตในไฟล์ — ต้องเป็นไฟล์ Excel (.xlsx)');
  const wbDoc = parseXml(workbook);
  const relsDoc = text('xl/_rels/workbook.xml.rels') ? parseXml(text('xl/_rels/workbook.xml.rels')) : null;
  const relTarget = new Map(
    relsDoc ? byLocalName(relsDoc, 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]) : []
  );

  const shared = [];
  const sst = text('xl/sharedStrings.xml');
  if (sst) {
    byLocalName(parseXml(sst), 'si').forEach((si) => {
      // ข้อความ rich text แยกเป็นหลาย <t> — รวมกัน (ข้าม rPh = คำอ่านภาษาญี่ปุ่น)
      const parts = byLocalName(si, 't').filter((t) => t.parentNode?.localName !== 'rPh');
      shared.push(parts.map((t) => t.textContent).join(''));
    });
  }

  return byLocalName(wbDoc, 'sheet').map((sheetEl, idx) => {
    const rid =
      sheetEl.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ||
      sheetEl.getAttribute('r:id');
    let target = relTarget.get(rid) || `worksheets/sheet${idx + 1}.xml`;
    target = target.replace(/^\/?xl\//, '').replace(/^\//, '');
    const xml = text(`xl/${target}`);
    const rows = [];
    if (xml) {
      byLocalName(parseXml(xml), 'row').forEach((rowEl, rowIdx) => {
        const rowNo = Number(rowEl.getAttribute('r')) || rowIdx + 1;
        const values = [];
        let nextCol = 0;
        byLocalName(rowEl, 'c').forEach((c) => {
          const ref = c.getAttribute('r');
          const col = ref ? columnIndex(ref.replace(/\d+/g, '')) : nextCol;
          nextCol = col + 1;
          const t = c.getAttribute('t');
          const v = byLocalName(c, 'v')[0]?.textContent;
          let value = null;
          if (t === 's') value = shared[Number(v)] ?? '';
          else if (t === 'inlineStr') value = byLocalName(c, 't').map((x) => x.textContent).join('');
          else if (t === 'str' || t === 'e') value = v ?? '';
          else if (t === 'b') value = v === '1';
          else if (v != null && v !== '') value = Number(v);
          values[col] = value;
        });
        rows[rowNo - 1] = values;
      });
    }
    return { name: sheetEl.getAttribute('name'), rows: Array.from(rows, (r) => r ?? []) };
  });
}

function readSpreadsheetMl(textContent) {
  const doc = parseXml(textContent);
  return byLocalName(doc, 'Worksheet').map((ws) => {
    const rows = [];
    byLocalName(ws, 'Row').forEach((rowEl) => {
      const values = [];
      let col = 0;
      byLocalName(rowEl, 'Cell').forEach((cell) => {
        const index = cell.getAttribute('ss:Index') || cell.getAttributeNS('urn:schemas-microsoft-com:office:spreadsheet', 'Index');
        if (index) col = Number(index) - 1;
        const data = byLocalName(cell, 'Data')[0];
        if (data) {
          const type = data.getAttribute('ss:Type') || data.getAttributeNS('urn:schemas-microsoft-com:office:spreadsheet', 'Type');
          values[col] = type === 'Number' ? Number(data.textContent) : data.textContent;
        }
        const across = Number(cell.getAttribute('ss:MergeAcross') || 0);
        col += 1 + across;
      });
      rows.push(values);
    });
    return { name: ws.getAttribute('ss:Name'), rows };
  });
}

function readCsv(textContent) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const src = textContent.replace(/^\uFEFF/, '');
  const delimiter = (src.split('\n')[0].match(/\t/g)?.length ?? 0) > (src.split('\n')[0].match(/,/g)?.length ?? 0) ? '\t' : ',';
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return [{ name: 'CSV', rows }];
}

/** อ่านไฟล์ที่ผู้ใช้เลือก -> [{ name, rows: [[cellValue]] }] */
export async function readSpreadsheet(file) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  // zip signature "PK"
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readXlsxBytes(bytes);
  // ไฟล์ .xls ไบนารี (OLE2) ของ Excel รุ่นเก่า
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new Error('ไฟล์ .xls รุ่นเก่าอ่านไม่ได้ — เปิดใน Excel แล้ว "บันทึกเป็น" Excel Workbook (.xlsx) ก่อนอัปโหลด');
  }
  const textContent = new TextDecoder('utf-8').decode(bytes);
  if (/^\s*(\uFEFF)?<\?xml/.test(textContent) && textContent.includes('urn:schemas-microsoft-com:office:spreadsheet')) {
    return readSpreadsheetMl(textContent.replace(/^\uFEFF/, ''));
  }
  return readCsv(textContent);
}
