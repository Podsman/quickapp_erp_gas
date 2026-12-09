const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { parentPort, receiveMessageOnPort, workerData } = require('node:worker_threads');
const { isDateLike, serializeCellValue } = require('./crypto-utils.cjs');

const { gsFiles, partialsDir, rootDir, signalBuffer, port } = workerData;
const signal = new Int32Array(signalBuffer);

const BLOCKED_PUBLIC_FUNCTIONS = new Set([
  'doGet',
  'doPost',
  'include',
  'lazyInclude',
  'setupQuickappTenantOnboarding',
  'enableQuickappTenantMode',
  'authorizeQuickappExternalRequest',
  'preflightQuickappTenant',
  'provisionQuickappTenant'
]);

const GLOBAL_PROPERTY_PREFIXES = [
  'QUICKAPP_TENANT_',
  'QUICKAPP_ACTIVATION_',
  'QUICKAPP_GOOGLE_',
  'LOGIN_LOCKOUT_',
  'USER_ACCESS_TOTP_',
  'POS_PIN_LOCKOUT_'
];

function hostCallSync(op, payload) {
  Atomics.store(signal, 0, 0);
  port.postMessage({ op, payload });
  Atomics.wait(signal, 0, 0);
  const received = receiveMessageOnPort(port);
  if (!received || !received.message) {
    throw new Error(`Host bridge returned empty response for ${op}`);
  }
  if (!received.message.ok) {
    const err = new Error(received.message.error || `Host bridge error on ${op}`);
    if (received.message.code) err.code = received.message.code;
    throw err;
  }
  return received.message.result;
}

// =============================================================================
// Pure-Node DOCX (Storeless ZIP) & Printable Contract HTML Builders
// =============================================================================
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const crc = crc32(dataBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(0, 8); // STORE
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localChunks.push(local, dataBuf);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralChunks.push(central);
    offset += local.length + dataBuf.length;
  }

  const centralSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

function escapeXml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderDocxFromBlocks(blocks) {
  const logo = blocks.find(block => block.type === 'image');
  const bodyParts = blocks.map(block => {
    if (block.type === 'image') {
      const size = `cx="${block.width * 9525}" cy="${block.height * 9525}"`;
      return `<w:p><w:r><w:drawing><wp:inline><wp:extent ${size}/><wp:docPr id="1" name="Logo"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="logo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
    }
    if (block.type === 'paragraph') {
      const text = escapeXml(block.text || '').replace(/\n/g, '</w:t><w:br/><w:t xml:space="preserve">');
      const isHeading = !!block.heading;
      const sz = block.heading === 'TITLE' ? '32' : block.heading === 'HEADING1' ? '28' : block.heading === 'HEADING2' ? '24' : '22';
      const bold = isHeading ? '<w:b/>' : '';
      return `<w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>${bold}<w:sz w:val="${sz}"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
    }
    if (block.type === 'table') {
      const trs = (block.rows || []).map(row => {
        const tcs = row.map(cell =>
          `<w:tc><w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">${escapeXml(cell)}</w:t></w:r></w:p></w:tc>`
        ).join('');
        return `<w:tr>${tcs}</w:tr>`;
      }).join('');
      return `<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/></w:tblBorders></w:tblPr>${trs}</w:tbl>`;
    }
    return '';
  }).join('');

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${bodyParts}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1418"/></w:sectPr></w:body>
</w:document>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  return buildZipBuffer([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    ...(logo ? [
      { name: 'word/media/logo.png', data: Buffer.from(logo.data.split(',')[1], 'base64') },
      { name: 'word/_rels/document.xml.rels', data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="logo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/></Relationships>' }
    ] : []),
    { name: 'word/document.xml', data: documentXml }
  ]);
}

function renderHtmlFromBlocks(title, blocks) {
  const htmlBlocks = blocks.map(block => {
    if (block.type === 'paragraph') {
      const text = escapeHtml(block.text || '');
      if (block.heading === 'TITLE') return `<h1 style="text-align:center;font-size:18pt;margin:12px 0;">${text}</h1>`;
      if (block.heading === 'HEADING1') return `<h2 style="text-align:center;font-size:13pt;margin:6px 0;">${text}</h2>`;
      if (block.heading === 'HEADING2') return `<h3 style="font-size:12pt;margin:12px 0 6px;">${text}</h3>`;
      return `<p style="margin:4px 0;line-height:1.5;">${text}</p>`;
    }
    if (block.type === 'table') {
      const rows = (block.rows || []).map(row =>
        `<tr>${row.map(c => `<td style="border:1px solid #cbd5e1;padding:6px 8px;vertical-align:top;">${escapeHtml(c)}</td>`).join('')}</tr>`
      ).join('');
      return `<table style="width:100%;border-collapse:collapse;margin:10px 0;font-size:10.5pt;">${rows}</table>`;
    }
    return '';
  }).join('\n');

  return Buffer.from(`<!doctype html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 18mm 18mm 18mm 20mm; }
  body { font-family: "Times New Roman", Times, serif; font-size: 11.5pt; color: #0f172a; max-width: 820px; margin: 0 auto; padding: 24px; }
  @media print { body { padding: 0; } }
</style>
</head>
<body>${htmlBlocks}</body>
</html>`, 'utf8');
}

// =============================================================================
// VM Context + GAS Compatibility Runtime
// =============================================================================
let vmContext = null;
let activeRequest = null;

function createEmptyRequestState(meta = {}) {
  return {
    clientId: String(meta.clientId || 'cloud-client'),
    tenantId: String(meta.tenantId || ''),
    sessionToken: String(meta.sessionToken || ''),
    webId: String(meta.webId || ''),
    timeZone: resolveTimeZone(meta.timeZone || ''),
    spreadsheets: new Map(),
    activeLocks: new Set(),
    virtualDocs: new Map()
  };
}

function reviveVmCell(value) {
  if (value === null || value === undefined) return '';
  if (value && typeof value === 'object' && !Array.isArray(value) && value.__erpType === 'Date') {
    if (!value.iso) return '';
    const d = new vmContext.Date(value.iso);
    return Number.isFinite(d.getTime()) ? d : '';
  }
  if (isDateLike(value)) {
    const d = new vmContext.Date(value.getTime());
    return Number.isFinite(d.getTime()) ? d : '';
  }
  if (Array.isArray(value)) {
    return value.map(reviveVmCell);
  }
  return value;
}

function reviveVmRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map(row => Array.isArray(row) ? row.map(reviveVmCell) : []);
}

function normalizeOutCell(value) {
  if (value === null || value === undefined) return '';
  if (isDateLike(value)) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(normalizeOutCell);
  if (typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) {
      out[k] = normalizeOutCell(value[k]);
    }
    return out;
  }
  return value;
}

function colLettersToNumber(letters) {
  let num = 0;
  const upper = String(letters || '').toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    num = num * 26 + (upper.charCodeAt(i) - 64);
  }
  return num;
}

function parseA1Notation(a1, sheet) {
  const clean = String(a1 || '').trim();
  const match = clean.match(/^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/i);
  if (match) {
    const startCol = colLettersToNumber(match[1]);
    const startRow = Number(match[2]);
    const endCol = match[3] ? colLettersToNumber(match[3]) : startCol;
    const endRow = match[4] ? Number(match[4]) : startRow;
    return {
      row: Math.min(startRow, endRow),
      col: Math.min(startCol, endCol),
      numRows: Math.abs(endRow - startRow) + 1,
      numCols: Math.abs(endCol - startCol) + 1
    };
  }
  const colMatch = clean.match(/^\$?([A-Z]+):\$?([A-Z]+)$/i);
  if (colMatch) {
    const startCol = colLettersToNumber(colMatch[1]);
    const endCol = colLettersToNumber(colMatch[2]);
    return {
      row: 1,
      col: Math.min(startCol, endCol),
      numRows: Math.max(1, sheet.getLastRow()),
      numCols: Math.abs(endCol - startCol) + 1
    };
  }
  throw new Error(`Invalid A1 range notation: ${a1}`);
}

function getDefaultRuntimeTimeZone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) {
      new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date(0));
      return tz;
    }
  } catch {}
  return 'UTC';
}

function getActiveRequestTimeZone() {
  if (activeRequest && activeRequest.timeZone) return activeRequest.timeZone;
  return getDefaultRuntimeTimeZone();
}

function resolveTimeZone(tz) {
  const raw = String(tz || '').trim();
  if (!raw || raw.toUpperCase() === 'AUTO') {
    return (activeRequest && activeRequest.timeZone) ? activeRequest.timeZone : getDefaultRuntimeTimeZone();
  }
  if (/^GMT\+7(?::00)?$/i.test(raw) || raw === '+07:00') return 'Asia/Ho_Chi_Minh';
  if (/^UTC$/i.test(raw) || /^GMT$/i.test(raw)) return 'UTC';
  const gmtOffset = raw.match(/^GMT([+-])(\d{1,2})(?::00)?$/i);
  if (gmtOffset) {
    const sign = gmtOffset[1] === '+' ? '-' : '+';
    const etcZone = `Etc/GMT${sign}${Number(gmtOffset[2])}`;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: etcZone }).format(new Date(0));
      return etcZone;
    } catch {}
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: raw }).format(new Date(0));
    return raw;
  } catch {
    return 'UTC';
  }
}

function formatGasDate(dateInput, timeZone, pattern) {
  const d = isDateLike(dateInput) ? new Date(dateInput.getTime()) : new Date(dateInput);
  if (!Number.isFinite(d.getTime())) return '';
  const tz = resolveTimeZone(timeZone);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(d);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const yyyy = map.year;
  const yy = yyyy.slice(-2);
  const MM = map.month;
  const dd = map.day;
  const HH = map.hour === '24' ? '00' : map.hour;
  const mm = map.minute;
  const ss = map.second;
  return String(pattern || 'yyyy-MM-dd')
    .replace(/yyyy/g, yyyy)
    .replace(/yy/g, yy)
    .replace(/MM/g, MM)
    .replace(/dd/g, dd)
    .replace(/HH/g, HH)
    .replace(/mm/g, mm)
    .replace(/ss/g, ss);
}

function toBufferFromGasInput(input) {
  if (Array.isArray(input) || ArrayBuffer.isView(input)) {
    return Buffer.from(Array.from(input, b => b & 0xff));
  }
  return Buffer.from(String(input == null ? '' : input), 'utf8');
}

function toSignedByteArray(buf) {
  return Array.from(buf, b => (b > 127 ? b - 256 : b));
}

function createCloudBlob(buffer, contentType = 'application/octet-stream', name = 'blob') {
  let _buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  let _type = String(contentType || 'application/octet-stream');
  let _name = String(name || 'blob');
  return {
    get contentType() { return _type; },
    get name() { return _name; },
    getBytes() { return toSignedByteArray(_buf); },
    getBuffer() { return _buf; },
    getDataAsString(charset) { return _buf.toString(String(charset || 'utf8').toLowerCase() === 'utf-8' ? 'utf8' : 'utf8'); },
    getContentType() { return _type; },
    getName() { return _name; },
    setName(newName) { _name = String(newName); return this; },
    setContentType(newType) { _type = String(newType); return this; }
  };
}

class CloudRange {
  constructor(sheet, row, col, numRows, numCols) {
    this._sheet = sheet;
    this._row = row;
    this._col = col;
    this._numRows = numRows;
    this._numCols = numCols;
  }

  getValues() {
    const out = [];
    for (let r = 0; r < this._numRows; r++) {
      const srcRow = this._sheet._rows[this._row - 1 + r] || [];
      const row = [];
      for (let c = 0; c < this._numCols; c++) {
        const val = srcRow[this._col - 1 + c];
        row.push(val === undefined || val === null ? '' : val);
      }
      out.push(row);
    }
    return out;
  }

  getValue() {
    if (this._numRows <= 0 || this._numCols <= 0) return '';
    const srcRow = this._sheet._rows[this._row - 1] || [];
    const val = srcRow[this._col - 1];
    return val === undefined || val === null ? '' : val;
  }

  getDisplayValues() {
    const activeTz = getActiveRequestTimeZone();
    return this.getValues().map(row =>
      row.map(val => {
        if (isDateLike(val)) return formatGasDate(val, activeTz, 'dd/MM/yyyy');
        return String(val == null ? '' : val);
      })
    );
  }

  setValues(values) {
    if (!Array.isArray(values)) throw new Error('setValues expects a 2D array.');
    for (let r = 0; r < values.length; r++) {
      const targetRowIdx = this._row - 1 + r;
      while (this._sheet._rows.length <= targetRowIdx) {
        this._sheet._rows.push([]);
      }
      const targetRow = this._sheet._rows[targetRowIdx];
      const srcRow = Array.isArray(values[r]) ? values[r] : [values[r]];
      for (let c = 0; c < srcRow.length; c++) {
        const targetColIdx = this._col - 1 + c;
        while (targetRow.length < targetColIdx) targetRow.push('');
        const v = srcRow[c];
        targetRow[targetColIdx] = (v === undefined || v === null) ? '' : v;
      }
    }
    this._sheet._dirty = true;
    return this;
  }

  setValue(value) {
    return this.setValues([[value]]);
  }

  clearContent() {
    for (let r = 0; r < this._numRows; r++) {
      const targetRowIdx = this._row - 1 + r;
      const targetRow = this._sheet._rows[targetRowIdx];
      if (!targetRow) continue;
      for (let c = 0; c < this._numCols; c++) {
        const targetColIdx = this._col - 1 + c;
        if (targetColIdx < targetRow.length) targetRow[targetColIdx] = '';
      }
    }
    this._sheet._dirty = true;
    return this;
  }

  setFontWeight() { return this; }
  setBackground() { return this; }
  setFontColor() { return this; }
  setNumberFormat() { return this; }
  setHorizontalAlignment() { return this; }
  setVerticalAlignment() { return this; }
  setWrap() { return this; }
  setBorder() { return this; }
  setFontSize() { return this; }
}

class CloudSheet {
  constructor(spreadsheet, name, rows = [], dirty = false) {
    this._spreadsheet = spreadsheet;
    this._name = String(name);
    this._rows = rows;
    this._dirty = dirty;
  }

  getName() { return this._name; }

  setName(newName) {
    const clean = String(newName || '').trim();
    if (!clean || clean === this._name) return this;
    this._spreadsheet._renameSheet(this._name, clean);
    this._name = clean;
    this._dirty = true;
    return this;
  }

  getParent() { return this._spreadsheet; }
  getId() { return `${this._spreadsheet.getId()}:${this._name}`; }

  getIndex() {
    return this._spreadsheet._order.indexOf(this._name) + 1;
  }

  setIndex(oneBasedIndex) {
    this._spreadsheet._moveSheetIndex(this._name, Number(oneBasedIndex));
    return this;
  }

  getLastRow() {
    return this._rows.length;
  }

  getLastColumn() {
    let max = 0;
    for (let i = 0; i < this._rows.length; i++) {
      if (this._rows[i] && this._rows[i].length > max) max = this._rows[i].length;
    }
    return max;
  }

  getMaxColumns() {
    return Math.max(26, this.getLastColumn());
  }

  getDataRange() {
    return new CloudRange(this, 1, 1, this.getLastRow(), this.getLastColumn());
  }

  getRange(rowOrA1, col, numRows, numCols) {
    if (typeof rowOrA1 === 'string') {
      const parsed = parseA1Notation(rowOrA1, this);
      return new CloudRange(this, parsed.row, parsed.col, parsed.numRows, parsed.numCols);
    }
    const r = Number(rowOrA1);
    const c = Number(col);
    const nr = numRows !== undefined ? Number(numRows) : 1;
    const nc = numCols !== undefined ? Number(numCols) : 1;
    return new CloudRange(this, r, c, nr, nc);
  }

  appendRow(rowValues) {
    const row = Array.isArray(rowValues)
      ? rowValues.map(v => (v === undefined || v === null) ? '' : v)
      : [];
    this._rows.push(row);
    this._dirty = true;
    return this;
  }

  deleteRow(rowPosition) {
    const idx = Number(rowPosition) - 1;
    if (idx >= 0 && idx < this._rows.length) {
      this._rows.splice(idx, 1);
      this._dirty = true;
    }
    return this;
  }

  clear() {
    this._rows = [];
    this._dirty = true;
    return this;
  }

  clearContents() {
    return this.clear();
  }

  insertColumnBefore(beforePosition) {
    const idx = Math.max(0, Number(beforePosition) - 1);
    for (const row of this._rows) {
      while (row.length < idx) row.push('');
      row.splice(idx, 0, '');
    }
    this._dirty = true;
    return this;
  }

  insertColumnAfter(afterPosition) {
    return this.insertColumnsAfter(afterPosition, 1);
  }

  insertColumnsAfter(afterPosition, howMany = 1) {
    const idx = Math.max(0, Number(afterPosition));
    const count = Math.max(1, Number(howMany) || 1);
    const blanks = Array(count).fill('');
    for (const row of this._rows) {
      while (row.length < idx) row.push('');
      row.splice(idx, 0, ...blanks);
    }
    this._dirty = true;
    return this;
  }

  setFrozenRows() { return this; }

  protect() {
    return {
      setDescription() { return this; },
      getEditors() { return []; },
      removeEditors() { return this; },
      canDomainEdit() { return false; },
      setDomainEdit() { return this; }
    };
  }
}

class CloudSpreadsheet {
  constructor(id, name = '') {
    this._id = String(id);
    this._name = String(name || (id === '__GLOBAL__' ? 'xPods-miniERP Tenant Registry' : `xPods-miniERP (${id})`));
    this._sheets = new Map();
    this._order = [];
    this._pendingOps = [];
    this._orderDirty = false;
    this._loadMetadata();
  }

  _loadMetadata() {
    const list = hostCallSync('sheets.list', { tenantId: this._id });
    this._order = list.map(item => item.name);
  }

  getId() { return this._id; }
  getName() { return this._name; }
  getSpreadsheetTimeZone() { return getActiveRequestTimeZone(); }
  getUrl() { return `/cloud-workbook/${this._id}`; }

  getSheetByName(name) {
    const key = String(name || '');
    if (this._sheets.has(key)) return this._sheets.get(key);
    if (!this._order.includes(key)) return null;
    const data = hostCallSync('sheets.get', { tenantId: this._id, sheetName: key });
    if (!data) return null;
    const sheet = new CloudSheet(this, data.name, reviveVmRows(data.rows), false);
    this._sheets.set(data.name, sheet);
    return sheet;
  }

  getSheets() {
    return this._order.map(name => this.getSheetByName(name)).filter(Boolean);
  }

  insertSheet(name, index) {
    let sheetName = String(name || '').trim();
    if (!sheetName) {
      let n = this._order.length + 1;
      while (this._order.includes(`Sheet${n}`)) n++;
      sheetName = `Sheet${n}`;
    }
    const existing = this.getSheetByName(sheetName);
    if (existing) return existing;

    const sheet = new CloudSheet(this, sheetName, [], true);
    this._sheets.set(sheetName, sheet);
    if (typeof index === 'number' && Number.isFinite(index)) {
      const pos = Math.max(0, Math.min(this._order.length, index - 1));
      this._order.splice(pos, 0, sheetName);
      this._orderDirty = true;
    } else {
      this._order.push(sheetName);
    }
    return sheet;
  }

  _renameSheet(oldName, newName) {
    if (this._order.includes(newName)) {
      throw new Error(`Sheet ${newName} already exists.`);
    }
    const sheet = this._sheets.get(oldName);
    if (sheet) {
      this._sheets.delete(oldName);
      this._sheets.set(newName, sheet);
    }
    const idx = this._order.indexOf(oldName);
    if (idx >= 0) this._order[idx] = newName;
    this._pendingOps.push({ op: 'rename', sheetName: oldName, newName });
  }

  _moveSheetIndex(name, oneBasedIndex) {
    const idx = this._order.indexOf(name);
    if (idx < 0) return;
    this._order.splice(idx, 1);
    const target = Math.max(0, Math.min(this._order.length, oneBasedIndex - 1));
    this._order.splice(target, 0, name);
    this._orderDirty = true;
  }

  flush() {
    const changes = [...this._pendingOps];
    for (let i = 0; i < this._order.length; i++) {
      const name = this._order[i];
      const sheet = this._sheets.get(name);
      if (sheet && sheet._dirty) {
        changes.push({
          op: 'upsert',
          sheetName: name,
          order: i,
          rows: sheet._rows.map(r => r.map(serializeCellValue))
        });
        sheet._dirty = false;
      } else if (this._orderDirty) {
        changes.push({
          op: 'reorder',
          sheetName: name,
          order: i
        });
      }
    }
    if (changes.length > 0) {
      hostCallSync('sheets.saveBatch', { tenantId: this._id, changes });
    }
    this._pendingOps = [];
    this._orderDirty = false;
  }
}

function getOrOpenSpreadsheet(id) {
  const key = String(id || '').trim();
  if (!key) throw new Error('SPREADSHEET_ID_REQUIRED: Thiếu mã workbook.');
  if (activeRequest.spreadsheets.has(key)) {
    return activeRequest.spreadsheets.get(key);
  }
  const ss = new CloudSpreadsheet(key);
  activeRequest.spreadsheets.set(key, ss);
  return ss;
}

function resolvePropertyScope(key) {
  const cleanKey = String(key || '');
  if (GLOBAL_PROPERTY_PREFIXES.some(prefix => cleanKey.startsWith(prefix))) {
    return '__GLOBAL__';
  }
  return activeRequest && activeRequest.tenantId ? activeRequest.tenantId : '__GLOBAL__';
}

function createGasSandbox() {
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    TypeError,
    RangeError,
    SyntaxError,
    Int32Array,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    ArrayBuffer,
    DataView,
    Map,
    Set,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    encodeURI,
    decodeURI,
    escape,
    unescape,
    atob: str => Buffer.from(String(str), 'base64').toString('binary'),
    btoa: str => Buffer.from(String(str), 'binary').toString('base64'),

    Logger: {
      log(msg) {
        if (process.env.NODE_ENV !== 'test') {
          console.log('[GAS]', String(msg));
        }
      }
    },

    SpreadsheetApp: {
      openById(id) {
        const clean = String(id || '').trim();
        if (clean === '1OPkLYlSsB1KW81DygYxNGq1VhGz9MiMHymvQMcJjkOY') {
          throw new Error('LEGACY_WORKBOOK_DISABLED: Chế độ Cloud không sử dụng Google Sheets cũ.');
        }
        return getOrOpenSpreadsheet(clean);
      },
      getActiveSpreadsheet() {
        if (!activeRequest || !activeRequest.tenantId) return null;
        return getOrOpenSpreadsheet(activeRequest.tenantId);
      },
      create(name) {
        const id = '__GLOBAL__';
        const ss = getOrOpenSpreadsheet(id);
        ss._name = String(name || ss._name);
        return ss;
      },
      flush() {
        if (!activeRequest) return;
        for (const ss of activeRequest.spreadsheets.values()) {
          ss.flush();
        }
      }
    },

    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty(key) {
            const clean = String(key || '');
            if (clean === 'QUICKAPP_TENANT_MODE') return 'true';
            if (clean === 'QUICKAPP_TENANT_REGISTRY_SPREADSHEET_ID') return '__GLOBAL__';
            if (clean === 'QUICKAPP_GOOGLE_OAUTH_CLIENT_ID') return 'cloud-desktop-oauth-disabled';
            return hostCallSync('props.get', {
              scope: resolvePropertyScope(clean),
              key: clean
            });
          },
          setProperty(key, value) {
            const clean = String(key || '');
            hostCallSync('props.set', {
              scope: resolvePropertyScope(clean),
              key: clean,
              value: String(value == null ? '' : value)
            });
          },
          deleteProperty(key) {
            const clean = String(key || '');
            hostCallSync('props.delete', {
              scope: resolvePropertyScope(clean),
              key: clean
            });
          }
        };
      }
    },

    CacheService: {
      getScriptCache() {
        return {
          get(key) {
            return hostCallSync('cache.get', { key: String(key || '') });
          },
          put(key, value, expirationInSeconds = 600) {
            hostCallSync('cache.put', {
              key: String(key || ''),
              value: String(value == null ? '' : value),
              ttlSeconds: Number(expirationInSeconds) || 600
            });
          },
          remove(key) {
            hostCallSync('cache.remove', { key: String(key || '') });
          }
        };
      }
    },

    LockService: {
      getScriptLock() {
        let heldLockId = null;
        const lockName = activeRequest && activeRequest.tenantId
          ? `tenant:${activeRequest.tenantId}`
          : 'global:__GLOBAL__';
        return {
          waitLock(timeoutMs = 10000) {
            if (heldLockId) return;
            heldLockId = hostCallSync('lock.acquire', {
              lockName,
              timeoutMs: Number(timeoutMs) || 10000
            });
            activeRequest.activeLocks.add(heldLockId);
          },
          tryLock(timeoutMs = 1000) {
            try {
              this.waitLock(timeoutMs);
              return true;
            } catch {
              return false;
            }
          },
          releaseLock() {
            if (!heldLockId) return;
            const id = heldLockId;
            heldLockId = null;
            activeRequest.activeLocks.delete(id);
            hostCallSync('lock.release', { lockId: id });
          }
        };
      }
    },

    Session: {
      getScriptTimeZone() {
        return getActiveRequestTimeZone();
      },
      getTemporaryActiveUserKey() {
        return activeRequest ? activeRequest.clientId : 'cloud-client';
      },
      getActiveUser() {
        return { getEmail: () => 'cloud-runtime@xpods.local' };
      },
      getEffectiveUser() {
        return { getEmail: () => 'cloud-runtime@xpods.local' };
      }
    },

    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256', MD5: 'MD5', SHA_1: 'SHA_1' },
      Charset: { UTF_8: 'UTF_8', US_ASCII: 'US_ASCII' },
      computeDigest(algorithm, value) {
        const algMap = { SHA_256: 'sha256', MD5: 'md5', SHA_1: 'sha1' };
        const alg = algMap[String(algorithm || 'SHA_256')] || 'sha256';
        const buf = toBufferFromGasInput(value);
        return toSignedByteArray(crypto.createHash(alg).update(buf).digest());
      },
      computeHmacSha1Signature(value, key) {
        const msgBuf = toBufferFromGasInput(value);
        const keyBuf = toBufferFromGasInput(key);
        return toSignedByteArray(crypto.createHmac('sha1', keyBuf).update(msgBuf).digest());
      },
      base64Decode(encoded) {
        return toSignedByteArray(Buffer.from(String(encoded || ''), 'base64'));
      },
      base64EncodeWebSafe(bytes) {
        return toBufferFromGasInput(bytes).toString('base64url');
      },
      getUuid() {
        return crypto.randomUUID();
      },
      newBlob(bytes, contentType, name) {
        const buf = toBufferFromGasInput(bytes);
        return createCloudBlob(buf, contentType, name);
      },
      ungzip(blob) {
        const input = blob && typeof blob.getBuffer === 'function'
          ? blob.getBuffer()
          : toBufferFromGasInput(blob && typeof blob.getBytes === 'function' ? blob.getBytes() : blob);
        const out = zlib.gunzipSync(input);
        return createCloudBlob(out, 'text/plain', 'ungzipped');
      },
      formatDate(date, timeZone, format) {
        return formatGasDate(date, timeZone, format);
      }
    },

    UrlFetchApp: {
      fetch(url, options = {}) {
        const res = hostCallSync('http.fetch', {
          url: String(url || ''),
          options: {
            method: options.method || 'get',
            contentType: options.contentType,
            headers: options.headers || {},
            payload: options.payload
          }
        });
        return {
          getResponseCode: () => res.statusCode,
          getContentText: () => res.body,
          getHeaders: () => res.headers || {}
        };
      }
    },

    DocumentApp: {
      ParagraphHeading: {
        TITLE: 'TITLE',
        HEADING1: 'HEADING1',
        HEADING2: 'HEADING2',
        NORMAL: 'NORMAL'
      },
      create(title) {
        const docId = 'DOC-' + crypto.randomUUID().replace(/-/g, '');
        const blocks = [];
        const docState = {
          id: docId,
          title: String(title || 'Document'),
          blocks,
          trashed: false
        };
        activeRequest.virtualDocs.set(docId, docState);
        const bodyObj = {
          clear() { blocks.length = 0; return bodyObj; },
          setMarginTop() { return bodyObj; },
          setMarginBottom() { return bodyObj; },
          setMarginLeft() { return bodyObj; },
          setMarginRight() { return bodyObj; },
          appendImage(blob) {
            const buf = blob.getBuffer();
            if (buf.length < 24 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a') throw new Error('Invalid PNG logo');
            const block = { type: 'image', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20),
              data: 'data:image/png;base64,' + buf.toString('base64') };
            blocks.push(block);
            return { getWidth: () => block.width, getHeight: () => block.height,
              setWidth(w) { block.width = w; return this; }, setHeight(h) { block.height = h; return this; } };
          },
          appendParagraph(text) {
            const block = { type: 'paragraph', text: String(text == null ? '' : text), heading: null };
            blocks.push(block);
            return {
              setHeading(h) { block.heading = h; return this; }
            };
          },
          appendTable(rows) {
            const normalized = Array.isArray(rows)
              ? rows.map(r => Array.isArray(r) ? r.map(c => String(c == null ? '' : c)) : [])
              : [];
            blocks.push({ type: 'table', rows: normalized });
            return { setBorderWidth() { return this; } };
          }
        };
        return {
          getId: () => docId,
          getBody: () => bodyObj,
          saveAndClose() { return this; }
        };
      }
    },

    DriveApp: {
      createFile(blob) {
        const tenantId = (activeRequest && activeRequest.tenantId) || '__GLOBAL__';
        const buf = blob && typeof blob.getBuffer === 'function'
          ? blob.getBuffer()
          : toBufferFromGasInput(blob && typeof blob.getBytes === 'function' ? blob.getBytes() : '');
        const mimeType = (blob && blob.contentType) || 'application/octet-stream';
        const fileName = (blob && blob.name) || 'export.bin';
        const saved = hostCallSync('files.save', {
          tenantId,
          fileName,
          mimeType,
          contentBase64: buf.toString('base64')
        });
        return {
          getId: () => saved.fileId,
          getUrl: () => `/api/files/${saved.fileId}`,
          isTrashed: () => false,
          setTrashed(v) {
            if (v) hostCallSync('files.trash', { fileId: saved.fileId });
          }
        };
      },
      getFileById(id) {
        const cleanId = String(id || '').trim();
        if (activeRequest && activeRequest.virtualDocs.has(cleanId)) {
          const doc = activeRequest.virtualDocs.get(cleanId);
          return {
            getAs(mimeType) {
              const requested = String(mimeType || 'application/pdf');
              if (requested.includes('wordprocessingml')) {
                const buf = renderDocxFromBlocks(doc.blocks);
                return createCloudBlob(buf, requested, `${doc.title}.docx`);
              }
              if (requested === 'application/pdf') {
                const encoded = hostCallSync('documents.renderPdf', { blocks: doc.blocks });
                return createCloudBlob(Buffer.from(encoded, 'base64'), requested, `${doc.title}.pdf`);
              }
              const htmlBuf = renderHtmlFromBlocks(doc.title, doc.blocks);
              return createCloudBlob(htmlBuf, 'text/html; charset=utf-8', `${doc.title}.html`);
            },
            isTrashed: () => doc.trashed,
            setTrashed(v) { doc.trashed = !!v; }
          };
        }
        const existingFile = hostCallSync('files.get', { fileId: cleanId });
        if (existingFile) {
          return {
            getId: () => existingFile.fileId,
            getUrl: () => `/api/files/${existingFile.fileId}`,
            isTrashed: () => Boolean(existingFile.trashed),
            setTrashed(v) {
              if (v) hostCallSync('files.trash', { fileId: existingFile.fileId });
            }
          };
        }
        return {
          getId: () => cleanId,
          makeCopy(copyName) {
            const tenantId = (activeRequest && activeRequest.tenantId) || cleanId;
            const backupId = 'BKP-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
            const res = hostCallSync('backups.createSnapshot', {
              tenantId,
              backupId,
              backupName: String(copyName || backupId),
              createdBy: activeRequest && activeRequest.clientId || 'system'
            });
            return {
              getId: () => res.backupId,
              getUrl: () => `/api/backups/${res.backupId}`
            };
          }
        };
      }
    },

    HtmlService: {
      XFrameOptionsMode: { DEFAULT: 'DEFAULT', ALLOWALL: 'ALLOWALL' },
      createHtmlOutputFromFile(filename) {
        const clean = String(filename || '').replace(/\.html$/i, '');
        const candidates = [
          partialsDir ? path.join(partialsDir, `${clean}.html`) : '',
          path.join(rootDir, `${clean}.html`)
        ].filter(Boolean);
        let content = '';
        for (const p of candidates) {
          if (fs.existsSync(p)) {
            content = fs.readFileSync(p, 'utf8');
            break;
          }
        }
        return {
          getContent: () => content
        };
      },
      createTemplateFromFile(filename) {
        return {
          getRawContent: () => sandbox.HtmlService.createHtmlOutputFromFile(filename).getContent()
        };
      }
    },

    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(text) {
        return {
          setMimeType() { return this; },
          getContent: () => String(text || '')
        };
      }
    },

    __xpodsGetTrustedNowMs() {
      return hostCallSync('db.nowMs', {});
    }
  };

  sandbox.globalThis = sandbox;
  return sandbox;
}

const publicFunctionWhitelist = new Set();

function loadGasCodebase() {
  const sandbox = createGasSandbox();
  vmContext = vm.createContext(sandbox);

  const orderedFiles = [...gsFiles].sort((a, b) => {
    if (path.basename(a) === 'code.gs') return -1;
    if (path.basename(b) === 'code.gs') return 1;
    return a.localeCompare(b);
  });

  for (const filePath of orderedFiles) {
    const code = fs.readFileSync(filePath, 'utf8');
    vm.runInContext(code, vmContext, { filename: path.basename(filePath) });
    for (const match of code.matchAll(/^function\s+([A-Za-z0-9_]+)\s*\(/gm)) {
      const fnName = match[1];
      if (!fnName.endsWith('_') && !BLOCKED_PUBLIC_FUNCTIONS.has(fnName)) {
        publicFunctionWhitelist.add(fnName);
      }
    }
  }

  // Install internal Cloud onboarding helper inside the VM so tenant creation
  // uses the exact ERP password hashing, schemas, and Go-Live routines.
  vm.runInContext(`
    function __cloudBootstrapTenant__(payload) {
      var tenantId = String(payload.tenantId || '').trim();
      var ownerEmail = quickappTenantNormalizeEmail_(payload.ownerEmail);
      var company = payload.company || {};
      var branch = payload.branch || {};
      var admin = payload.admin || {};
      var integrations = payload.integrations || {};
      var webId = String(payload.webId || '').trim();
      var openingMode = String(payload.openingMode || 'zero');

      var registry = quickappTenantRegistrySheet_();
      var existing = quickappTenantFindEntry_(ownerEmail, 'cloud:' + tenantId, tenantId);
      var now = new Date();
      if (!existing) {
        registry.appendRow([
          tenantId,
          ownerEmail,
          'cloud:' + tenantId,
          tenantId,
          'initializing',
          QUICKAPP_TENANT_SCHEMA_VERSION_,
          now,
          now,
          ''
        ]);
        existing = quickappTenantFindEntry_('', '', tenantId);
      }

      var ss = SpreadsheetApp.openById(tenantId);
      var users = ss.getSheetByName(USERS_SHEET_NAME) || ss.insertSheet(USERS_SHEET_NAME);
      var headers = typeof EMPLOYEE_COLUMNS !== 'undefined' ? EMPLOYEE_COLUMNS : [];
      if (!headers.length) throw new Error('ERP_SCHEMA_UNAVAILABLE: Missing EMPLOYEE_COLUMNS.');
      if (!users.getLastRow()) {
        users.getRange(1, 1, 1, headers.length).setValues([headers]);
        users.setFrozenRows(1);
      }
      var passwordChangeCol = userAccessPasswordChangeColumn_(users, true);
      var adminUsername = String(admin.username || 'admin').trim();
      var adminPassword = String(admin.password || '');
      if (adminUsername.length < 2 || adminPassword.length < 6 || userAccessPasswordHasDisallowedCharacters_(adminPassword)) {
        throw new Error('INVALID_ADMIN_CREDENTIALS: Tài khoản hoặc mật khẩu quản trị không hợp lệ.');
      }

      var adminRow = Array(Math.max(headers.length, users.getLastColumn())).fill('');
      adminRow[0] = adminUsername;
      adminRow[1] = userAccessNewPasswordHash_(adminPassword);
      adminRow[2] = 'admin';
      adminRow[3] = now;
      adminRow[4] = 'ALL';
      adminRow[5] = ownerEmail;
      adminRow[6] = adminUsername;
      adminRow[7] = String(admin.fullName || adminUsername).trim();
      adminRow[13] = 'Đang làm việc';
      adminRow[14] = 'Đang sử dụng';
      adminRow[36] = 'ALL';
      adminRow[passwordChangeCol] = false;
      users.appendRow(adminRow);

      var deptCode = String(branch.deptCode || 'MAIN').trim().toUpperCase();
      var storeName = String(branch.storeName || company.companyName || deptCode).trim();
      var warehouseCode = String(branch.warehouseCode || ('WH-' + deptCode)).trim().toUpperCase();
      var siteCode = String(branch.siteCode || ('SITE-' + deptCode)).trim().toUpperCase();
      var rawPriceRegion = String(branch.priceRegion || '').trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, '_').slice(0, 24);
      var priceRegion = /^[A-Z0-9_-]{1,24}$/.test(rawPriceRegion) ? rawPriceRegion : 'HCM';
      var priceRegionsList = Array.isArray(company.priceRegions) && company.priceRegions.length
        ? company.priceRegions
        : [
            { code: 'ZONE_1', name: 'Vùng giá 1 (Zone 1)', description: 'Bảng giá khu vực 1 (nhiều kho dùng chung)' },
            { code: 'ZONE_2', name: 'Vùng giá 2 (Zone 2)', description: 'Bảng giá khu vực 2 (nhiều kho dùng chung)' }
          ];

      var festiveWarehouseCode = String(branch.festiveWarehouse || (siteCode + '_FESTIVE')).trim().toUpperCase();
      var whSheet = ss.getSheetByName('Config_Warehouse') || ss.insertSheet('Config_Warehouse');
      if (whSheet.getLastRow() === 0) {
        whSheet.getRange(1, 1, 1, 8).setValues([['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']]);
        whSheet.setFrozenRows(1);
        whSheet.appendRow([storeName, deptCode, warehouseCode, siteCode, '', '', '', festiveWarehouseCode]);
      } else {
        var whHeaders = whSheet.getRange(1, 1, 1, Math.max(1, whSheet.getLastColumn())).getValues()[0]
          .map(function(v) { return String(v || '').trim(); });
        var festColIdx = whHeaders.findIndex(function(v) { return v.toUpperCase().replace(/[\s_]+/g, '') === 'FESTIVEWAREHOUSE'; });
        if (festColIdx < 0) {
          festColIdx = whSheet.getLastColumn() < 8 ? 7 : whSheet.getLastColumn();
          whSheet.getRange(1, festColIdx + 1).setValue('Festive Warehouse');
        }
        var newWhRow = new Array(Math.max(4, festColIdx + 1)).fill('');
        newWhRow[0] = storeName;
        newWhRow[1] = deptCode;
        newWhRow[2] = warehouseCode;
        newWhRow[3] = siteCode;
        newWhRow[festColIdx] = festiveWarehouseCode;
        whSheet.appendRow(newWhRow);
      }

      var bootstrapToken = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
      CacheService.getScriptCache().put(
        purchaseSessionCacheKey_(bootstrapToken),
        JSON.stringify({
          username: adminUsername,
          deviceId: webId || '',
          tenantId: tenantId,
          issuedAt: Date.now(),
          bootstrap: true
        }),
        21600
      );

      QUICKAPP_TENANT_BOOTSTRAP_SPREADSHEET_CONTEXT_ = ss;
      try {
        var setupRes = setupErpMasterSheets(bootstrapToken);
        if (!setupRes || setupRes.success !== true) {
          throw new Error((setupRes && setupRes.message) || 'ERP_SCHEMA_SETUP_FAILED');
        }
        if (!ss.getSheetByName('FestiveWarehouseLog')) {
          var festLogSheet = ss.insertSheet('FestiveWarehouseLog');
          if (typeof warehouseVoucherEnsureLedgerMetadataForSheet_ === 'function') {
            warehouseVoucherEnsureLedgerMetadataForSheet_(festLogSheet, 'FestiveWarehouseLog', true);
          }
        }

        var scSheet = ss.getSheetByName('StoreConfigs');
        if (scSheet) {
          scSheet.appendRow([
            adminUsername,
            String(company.companyName || '').trim(),
            String(company.address || '').trim(),
            deptCode,
            String(company.taxCode || '').trim(),
            String(company.phone || '').trim(),
            ''
          ]);
        }

        var posBranchSheet = ss.getSheetByName('RetailPOSBranches');
        if (posBranchSheet) {
          posBranchSheet.appendRow([deptCode, warehouseCode, priceRegion, true, 'POS-01,POS-02']);
        }

        var rawCountry = String(company.country || 'VN').trim().toUpperCase();
        var country = (rawCountry === 'VIETNAM' || !rawCountry) ? 'VN' : rawCountry;
        var isVietnam = (country === 'VN');
        var isAustralia = (country === 'AU');
        var resolvedAccStandard = isVietnam
          ? String(company.accStandard || 'TT200').trim()
          : (isAustralia ? String(company.accStandard || 'AASB').trim() : String(company.accStandard || '').trim());
        var resolvedVatRate = isVietnam
          ? (company.vatRate !== undefined && company.vatRate !== null && String(company.vatRate).trim() !== '' ? String(company.vatRate).trim() : '8')
          : (isAustralia
              ? (company.vatRate !== undefined && company.vatRate !== null && String(company.vatRate).trim() !== '' ? String(company.vatRate).trim() : (company.isGstRegistered === false ? '0' : '10'))
              : String(company.vatRate !== undefined && company.vatRate !== null ? company.vatRate : '').trim());
        var resolvedFuncCurrency = isVietnam
          ? String(company.functionalCurrency || 'VND').trim()
          : (isAustralia ? String(company.functionalCurrency || 'AUD').trim() : String(company.functionalCurrency || '').trim());
        var resolvedRepCurrency = isVietnam
          ? String(company.reportingCurrency || 'USD').trim()
          : (isAustralia ? String(company.reportingCurrency || 'AUD').trim() : String(company.reportingCurrency || '').trim());
        var resolvedFxSource = isVietnam
          ? String(company.fxSource || 'VIETCOMBANK').trim()
          : (isAustralia ? String(company.fxSource || 'FRANKFURTER').trim() : String(company.fxSource || '').trim());
        var cleanAuAbn = isAustralia ? String(company.taxCode || '').replace(/\D/g, '') : '';

        var sysPayload = {
          country: country,
          companyName: String(company.companyName || '').trim(),
          tradeName: String(company.tradeName || storeName || '').trim(),
          brandShortName: String(company.brandShortName || '').trim(),
          brandLogoDataUrl: String(company.brandLogoDataUrl || '').trim(),
          businessIndustry: String(company.businessIndustry || 'all_erp_dynamic').trim(),
          taxCode: String(company.taxCode || '').trim(),
          acn: String(company.acn || '').trim(),
          address: String(company.address || '').trim(),
          phone: String(company.phone || '').trim(),
          email: ownerEmail,
          legalRep: String(company.legalRep || '').trim(),
          accStandard: resolvedAccStandard,
          invMethod: String(company.invMethod || 'FIFO').trim(),
          vatRate: resolvedVatRate,
          fiscalYear: String(company.fiscalYear || '').trim(),
          fiscalYearStartMonth: String(company.fiscalYearStartMonth || (isAustralia ? '7' : '1')).trim(),
          isGstRegistered: isAustralia ? String(company.isGstRegistered !== false) : '',
          accountingBasis: isAustralia ? String(company.accountingBasis || 'ACCRUAL').trim().toUpperCase() : '',
          reportingFrequency: isAustralia ? String(company.reportingFrequency || 'QUARTERLY').trim().toUpperCase() : '',
          basMethod: isAustralia ? String(company.basMethod || 'SIMPLER').trim().toUpperCase() : '',
          peppolParticipantId: isAustralia ? String(company.peppolParticipantId || (cleanAuAbn ? ('0151:' + cleanAuAbn) : '')).trim() : '',
          peppolApProvider: isAustralia ? String(company.peppolApProvider || integrations.vatProvider || '').trim() : '',
          statutoryProfile: (company.statutoryProfile && typeof company.statutoryProfile === 'object') ? company.statutoryProfile : {},
          storeName: storeName,
          deptCode: deptCode,
          warehouseCode: warehouseCode,
          siteCode: siteCode,
          priceRegion: priceRegion,
          priceRegions: JSON.stringify(priceRegionsList),
          functionalCurrency: resolvedFuncCurrency,
          reportingCurrency: resolvedRepCurrency,
          fxSource: resolvedFxSource,
          timezone: String(company.timezone || 'AUTO').trim() || 'AUTO',
          dateFormat: isVietnam ? String(company.dateFormat || 'DD/MM/YYYY').trim() : String(company.dateFormat || 'YYYY-MM-DD').trim(),
          vatProvider: String(integrations.vatProvider || '').trim(),
          vatUsername: String(integrations.vatUsername || '').trim(),
          vatPassword: String(integrations.vatPassword || '').trim(),
          posPin: String(integrations.posPin || '').trim(),
          onboardingCompleted: 'true',
          cloudMode: 'true'
        };
        saveSystemConfig(sysPayload, bootstrapToken);

        if (typeof taxApplyLocationPreset === 'function') {
          taxApplyLocationPreset({
            country: country,
            accStandard: resolvedAccStandard || (isVietnam ? 'TT99' : (isAustralia ? 'AASB' : '')),
            overwriteExisting: true
          }, bootstrapToken);
        }

        var activationResult = null;
        if (webId) {
          var key = String(integrations.licenseKey || '').trim().toUpperCase();
          if (key) {
            activationResult = activateQuickapp(key, webId);
          } else {
            activationResult = getQuickappActivationStatus(webId);
          }
        }

        if (openingMode === 'zero') {
          if (isVietnam || isAustralia) {
            var fiscalYear = Number(company.fiscalYear) || new Date().getFullYear();
            var defaultAccounts = isVietnam ? [
              { accountCode: '111', accountName: 'Tiền mặt', normalSide: 'DEBIT' },
              { accountCode: '112', accountName: 'Tiền gửi ngân hàng', normalSide: 'DEBIT' },
              { accountCode: '131', accountName: 'Phải thu của khách hàng', normalSide: 'DEBIT' },
              { accountCode: '133', accountName: 'Thuế GTGT được khấu trừ', normalSide: 'DEBIT' },
              { accountCode: '156', accountName: 'Hàng hóa', normalSide: 'DEBIT' },
              { accountCode: '211', accountName: 'Tài sản cố định hữu hình', normalSide: 'DEBIT' },
              { accountCode: '331', accountName: 'Phải trả cho người bán', normalSide: 'CREDIT' },
              { accountCode: '3331', accountName: 'Thuế GTGT phải nộp', normalSide: 'CREDIT' },
              { accountCode: '411', accountName: 'Vốn đầu tư của chủ sở hữu', normalSide: 'CREDIT' },
              { accountCode: '421', accountName: 'Lợi nhuận sau thuế chưa phân phối', normalSide: 'CREDIT' },
              { accountCode: '511', accountName: 'Doanh thu bán hàng và cung cấp dịch vụ', normalSide: 'CREDIT' },
              { accountCode: '632', accountName: 'Giá vốn hàng bán', normalSide: 'DEBIT' },
              { accountCode: '641', accountName: 'Chi phí bán hàng', normalSide: 'DEBIT' },
              { accountCode: '642', accountName: 'Chi phí quản lý doanh nghiệp', normalSide: 'DEBIT' }
            ] : [
              { accountCode: '1110', accountName: 'Cash on Hand', normalSide: 'DEBIT' },
              { accountCode: '1120', accountName: 'Cash at Bank (AUD)', normalSide: 'DEBIT' },
              { accountCode: '1200', accountName: 'Accounts Receivable (Trade Debtors)', normalSide: 'DEBIT' },
              { accountCode: '1300', accountName: 'Inventory on Hand', normalSide: 'DEBIT' },
              { accountCode: '1510', accountName: 'Property, Plant & Equipment (Cost)', normalSide: 'DEBIT' },
              { accountCode: '2000', accountName: 'Accounts Payable (Trade Creditors)', normalSide: 'CREDIT' },
              { accountCode: '2110', accountName: 'GST Collected (Output Tax — 1A)', normalSide: 'CREDIT' },
              { accountCode: '2120', accountName: 'GST Paid (Input Tax Credits — 1B)', normalSide: 'DEBIT' },
              { accountCode: '2130', accountName: 'PAYG Withholding Payable (W2)', normalSide: 'CREDIT' },
              { accountCode: '2140', accountName: 'Superannuation Guarantee Payable', normalSide: 'CREDIT' },
              { accountCode: '3100', accountName: 'Issued Share Capital', normalSide: 'CREDIT' },
              { accountCode: '3200', accountName: 'Retained Earnings', normalSide: 'CREDIT' },
              { accountCode: '4100', accountName: 'Sales Revenue — Goods (Taxable)', normalSide: 'CREDIT' },
              { accountCode: '5100', accountName: 'Cost of Goods Sold (COGS)', normalSide: 'DEBIT' },
              { accountCode: '6100', accountName: 'Salaries & Wages Expense', normalSide: 'DEBIT' },
              { accountCode: '6110', accountName: 'Superannuation Expense (12% SG)', normalSide: 'DEBIT' },
              { accountCode: '6200', accountName: 'Rent & Occupancy Expenses', normalSide: 'DEBIT' }
            ];
            accountingSaveAccountMappingsBatch(defaultAccounts.map(function(a) {
              return {
                accountCode: a.accountCode,
                accountName: a.accountName,
                normalSide: a.normalSide,
                openingBalanceRequired: true,
                active: true
              };
            }), bootstrapToken);
            accountingSaveOpeningBalancesBatch({
              fiscalYear: fiscalYear,
              branch: 'ALL',
              sourceReference: 'Khởi tạo mở sổ Onboarding',
              reconciled: true,
              rows: defaultAccounts.map(function(a) {
                return { accountCode: a.accountCode, openingDebit: 0, openingCredit: 0 };
              })
            }, bootstrapToken);
            if (typeof taxSaveVatCarryForward === 'function') {
              taxSaveVatCarryForward({
                fiscalYear: fiscalYear,
                period: 'Q1',
                branch: 'ALL',
                closingCredit: 0,
                closingDebit: 0,
                reconciled: true,
                sourceReference: 'Khởi tạo mở sổ Onboarding'
              }, bootstrapToken);
            }
          }
          if (typeof systemCreateBackup === 'function') {
            systemCreateBackup(bootstrapToken, 'Snapshot khởi tạo Onboarding');
          }
        }

        quickappTenantUpdateEntry_(existing, 'ready', '');
        SpreadsheetApp.flush();
        return {
          success: true,
          tenantId: tenantId,
          email: ownerEmail,
          adminUsername: adminUsername,
          activation: activationResult
        };
      } finally {
        QUICKAPP_TENANT_BOOTSTRAP_SPREADSHEET_CONTEXT_ = null;
        CacheService.getScriptCache().remove(purchaseSessionCacheKey_(bootstrapToken));
      }
    }

    function __cloudGetTenantCompanyProfile__(tenantId) {
      var id = String(tenantId || '').trim();
      if (!id) return {};
      var ss = SpreadsheetApp.openById(id);
      QUICKAPP_TENANT_BOOTSTRAP_SPREADSHEET_CONTEXT_ = ss;
      try {
        return typeof getSystemConfig === 'function' ? (getSystemConfig() || {}) : {};
      } finally {
        QUICKAPP_TENANT_BOOTSTRAP_SPREADSHEET_CONTEXT_ = null;
      }
    }
  `, vmContext, { filename: 'cloud_bootstrap.internal.js' });
}

loadGasCodebase();

function ensureActiveUserSessionContext(sessionToken) {
  if (!sessionToken || typeof vmContext.quickappTenantContextCacheKey_ !== 'function') return;
  const cache = vmContext.CacheService.getScriptCache();
  const sessionKey = vmContext.purchaseSessionCacheKey_(sessionToken);
  const raw = cache.get(sessionKey);
  if (!raw) return;
  const session = JSON.parse(raw);
  if (!session || !session.tenantId) return;
  activeRequest.tenantId = String(session.tenantId);
  const contextKey = vmContext.quickappTenantContextCacheKey_();
  cache.put(contextKey, sessionToken, 21600);
}

function executeInvocation(msg) {
  const { id, type, method, args, context } = msg;
  activeRequest = createEmptyRequestState(context);
  try {
    if (context && context.sessionToken) {
      ensureActiveUserSessionContext(context.sessionToken);
    }
    let result;
    if (type === 'bootstrapTenant') {
      result = vmContext.__cloudBootstrapTenant__(args && args[0]);
    } else if (type === 'getTenantCompanyProfile') {
      result = vmContext.__cloudGetTenantCompanyProfile__(args && args[0]);
    } else if (type === 'lookupTax') {
      const fn = vmContext.taxFetchExternalMst_;
      result = typeof fn === 'function' ? fn(String((args && args[0]) || '')) : null;
    } else if (type === 'listPublicFunctions') {
      result = Array.from(publicFunctionWhitelist).sort();
    } else {
      if (!publicFunctionWhitelist.has(method)) {
        const err = new Error(`METHOD_NOT_ALLOWED: Hàm ${method} không tồn tại hoặc không được phép gọi.`);
        err.code = 'METHOD_NOT_ALLOWED';
        throw err;
      }
      const fn = vmContext[method];
      if (typeof fn !== 'function') {
        throw new Error(`METHOD_NOT_FOUND: ${method}`);
      }
      const revivedArgs = Array.isArray(args) ? args.map(reviveVmCell) : [];
      result = fn.apply(vmContext, revivedArgs);
    }
    vmContext.SpreadsheetApp.flush();
    parentPort.postMessage({
      id,
      ok: true,
      result: normalizeOutCell(result)
    });
  } catch (error) {
    parentPort.postMessage({
      id,
      ok: false,
      code: error && error.code ? String(error.code) : undefined,
      error: String(error && error.message ? error.message : error)
    });
  } finally {
    for (const lockId of Array.from(activeRequest.activeLocks)) {
      try {
        hostCallSync('lock.release', { lockId });
      } catch (_) {}
    }
    activeRequest = null;
  }
}

parentPort.on('message', executeInvocation);
parentPort.postMessage({ ready: true, publicFunctions: Array.from(publicFunctionWhitelist).sort() });
