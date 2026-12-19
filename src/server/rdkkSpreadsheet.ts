import ExcelJS from 'exceljs';

export interface ParsedSeasonBreakdown {
  mt1: number;
  mt2: number;
  mt3: number;
  total: number;
}

export interface ParsedRdkkSpreadsheetRow {
  rowNumber: number;
  nik: string;
  full_name: string;
  poktan: string;
  village: string;
  commodity: string;
  land_area_ha: number;
  phone: string;
  quota_urea_kg: number;
  quota_npk_kg: number;
  quota_organik_kg: number;
  urea_breakdown: ParsedSeasonBreakdown | null;
  npk_breakdown: ParsedSeasonBreakdown | null;
  organik_breakdown: ParsedSeasonBreakdown | null;
  has_formula_mismatch: boolean;
  existsInDb: boolean;
  duplicateInFile: boolean;
  warning: string | null;
}

export interface ParsedRdkkResult {
  formatDetected: 'erd_merged' | 'flat_table';
  sheetName: string;
  hasOrganikColumn: boolean;
  rows: ParsedRdkkSpreadsheetRow[];
}

function normalizeText(value: string): string {
  return value
    .replace(/[\u00a0\u200b\u200c\u200d\ufeff]/g, ' ')
    .replace(/[_\-/:;().,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function decodeCsvBuffer(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.alloc(buffer.length - 2);
    for (let i = 2; i + 1 < buffer.length; i += 2) {
      swapped[i - 2] = buffer[i + 1];
      swapped[i - 1] = buffer[i];
    }
    return swapped.toString('utf16le');
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }
  // Heuristic: UTF-16LE without BOM contains many NUL bytes at odd positions
  const sampleLen = Math.min(buffer.length, 200);
  let nulCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0x00) nulCount++;
  }
  if (sampleLen >= 10 && nulCount > sampleLen / 4) {
    return buffer.toString('utf16le');
  }
  return buffer.toString('utf8');
}

function unwrapCellValue(val: ExcelJS.CellValue): string | number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'boolean') return val ? '1' : '0';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if ('result' in val) {
      return unwrapCellValue((val as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    }
    if ('richText' in val && Array.isArray((val as ExcelJS.CellRichTextValue).richText)) {
      return (val as ExcelJS.CellRichTextValue).richText.map((t) => t.text ?? '').join('').trim();
    }
    if ('text' in val && typeof (val as ExcelJS.CellHyperlinkValue).text === 'string') {
      return (val as ExcelJS.CellHyperlinkValue).text.trim();
    }
    if ('error' in val) return null;
  }
  return null;
}

function extractNik(raw: string | number | null): { nik: string; warning: string | null } {
  if (raw === null) return { nik: '', warning: 'NIK kosong' };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return { nik: '', warning: 'NIK tidak valid' };
    if (!Number.isSafeInteger(Math.trunc(raw))) {
      return {
        nik: String(Math.trunc(raw)).replace(/\D/g, '').slice(0, 16),
        warning: 'NIK terlalu besar sebagai angka di Excel (ubah format kolom NIK ke Text)',
      };
    }
    const digits = String(Math.trunc(raw));
    if (digits.length !== 16) {
      return { nik: digits, warning: `NIK berisi ${digits.length} digit (harus 16 digit)` };
    }
    return { nik: digits, warning: null };
  }

  let s = raw.replace(/^'/, '').trim();
  if (/^\d+[.,]\d+[eE][+-]?\d+$/.test(s)) {
    return {
      nik: '',
      warning: 'NIK berubah ke notasi ilmiah (E+) di Excel — ubah format kolom NIK ke Text terlebih dahulu',
    };
  }
  const digits = s.replace(/\D/g, '');
  if (digits.length !== 16) {
    return { nik: digits.slice(0, 16), warning: `NIK berisi ${digits.length} digit (harus 16 digit)` };
  }
  return { nik: digits, warning: null };
}

function parseLocalizedNumber(raw: string | number | null, isAreaHa: boolean): number | null {
  if (raw === null || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  let s = raw.replace(/\u00a0/g, '').replace(/\s+/g, '');
  s = s.replace(/(kg|ha|ton|sak)$/i, '');
  if (!s || s === '-' || s === '—') return 0;

  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > lastDot) {
      // Indonesian style: 1.250,50
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US style: 1,250.50
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    if (!isAreaHa && /^\d{1,3}(,\d{3})+$/.test(s)) {
      s = s.replace(/,/g, '');
    } else {
      s = s.replace(',', '.');
    }
  } else if (hasDot) {
    if (!isAreaHa && /^\d{1,3}(\.\d{3})+$/.test(s)) {
      s = s.replace(/\./g, '');
    }
  }

  const num = Number(s);
  return Number.isFinite(num) ? num : null;
}

function detectCsvDelimiter(content: string): string {
  const firstLines = content.split(/\r?\n/).slice(0, 5).filter((l) => l.trim().length > 0);
  let commaScore = 0;
  let semiScore = 0;
  let tabScore = 0;
  for (const line of firstLines) {
    commaScore += (line.match(/,/g) || []).length;
    semiScore += (line.match(/;/g) || []).length;
    tabScore += (line.match(/\t/g) || []).length;
  }
  if (semiScore > commaScore && semiScore >= tabScore) return ';';
  if (tabScore > commaScore && tabScore > semiScore) return '\t';
  return ',';
}

function parseCsvToGrid(text: string): Array<Array<string | number | null>> {
  const cleanText = text.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(cleanText);
  const rows: Array<Array<string | null>> = [];
  let row: Array<string | null> = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }
  return rows;
}

interface FertilizerColumnMap {
  mt1?: number;
  mt2?: number;
  mt3?: number;
  total?: number;
}

interface DetectedSchema {
  headerEndRow: number;
  formatDetected: 'erd_merged' | 'flat_table';
  nikCol: number;
  nameCol: number;
  villageCol?: number;
  poktanCol?: number;
  commodityCol?: number;
  areaCol?: number;
  phoneCol?: number;
  urea: FertilizerColumnMap;
  npk: FertilizerColumnMap;
  organik: FertilizerColumnMap;
}

function classifyFertilizerGroup(label: string): 'urea' | 'npk' | 'organik' | null {
  if (/\burea\b/.test(label)) return 'urea';
  if (/\b(npk|phonska|ponska)\b/.test(label) && !/formula|khusus/.test(label)) return 'npk';
  if (/\b(organik|petroganik|org)\b/.test(label)) return 'organik';
  return null;
}

function classifySeasonOrTotal(label: string): 'mt1' | 'mt2' | 'mt3' | 'total' | null {
  const compact = label.replace(/\s+/g, '');
  if (/^mt1$|^musimtanam1$|^musim1$/.test(compact)) return 'mt1';
  if (/^mt2$|^musimtanam2$|^musim2$/.test(compact)) return 'mt2';
  if (/^mt3$|^musimtanam3$|^musim3$/.test(compact)) return 'mt3';
  if (/(jumlah|total|jml)/.test(compact)) return 'total';
  return null;
}

function isNikHeaderLabel(t: string): boolean {
  return (
    t === 'nik' ||
    /\b(nik|no ktp|nomor ktp|ktp|nomor induk kependudukan)\b/.test(t)
  );
}

function isNameHeaderLabel(t: string): boolean {
  if (!t) return false;
  if (/\b(kelompok|poktan|gapoktan|desa|kelurahan|kecamatan|kabupaten|kios|pengecer|distributor|penyuluh|ketua|sekretaris|bendahara)\b/.test(t)) {
    return false;
  }
  return /\b(nama|nama lengkap|nama petani|nama penerima|nama anggota|petani penerima|petani|anggota)\b/.test(t);
}

function detectHeaderSchema(grid: Array<Array<string | number | null>>): DetectedSchema | null {
  const scanLimit = Math.min(60, grid.length);
  let headerStart = -1;
  let maxCols = 0;

  for (let r = 0; r < scanLimit; r++) {
    const row = grid[r] || [];
    if (row.length > maxCols) maxCols = row.length;
  }

  for (let r = 0; r < scanLimit; r++) {
    const row = grid[r] || [];
    const normalized = row.map((c) => normalizeText(c == null ? '' : String(c)));
    const nikColCandidate = normalized.findIndex((t) => isNikHeaderLabel(t));
    if (nikColCandidate === -1) continue;

    // Look for name header on the same row, or (for offset merged headers) in the next 1-2 rows
    const nameSameRow = normalized.findIndex((t, idx) => idx !== nikColCandidate && isNameHeaderLabel(t));
    if (nameSameRow !== -1) {
      headerStart = r;
      break;
    }

    const nextWindow: string[] = [];
    for (let offset = 1; offset <= 2 && r + offset < scanLimit; offset++) {
      const nextRow = grid[r + offset] || [];
      const nextNorm = nextRow.map((c) => normalizeText(c == null ? '' : String(c)));
      const foundNext = nextNorm.some((t, idx) => idx !== nikColCandidate && isNameHeaderLabel(t));
      if (foundNext) {
        headerStart = r;
        break;
      }
      nextWindow.push(...nextNorm);
    }
    if (headerStart !== -1) break;
  }

  if (headerStart === -1) return null;

  // Determine how many header rows belong to this header block (1, 2, or 3)
  let headerEnd = headerStart;
  for (let offset = 1; offset <= 3 && headerStart + offset < scanLimit; offset++) {
    const candidate = grid[headerStart + offset] || [];
    const normCells = candidate.map((c) => normalizeText(c == null ? '' : String(c)));
    const hasSubHeaderToken = normCells.some(
      (t) =>
        t.length > 0 &&
        (classifySeasonOrTotal(t) !== null ||
          classifyFertilizerGroup(t) !== null ||
          t.includes('kebutuhan pupuk') ||
          isNameHeaderLabel(t))
    );
    const looksLikeDataRow = normCells.some((t) => /^\d{16}$/.test(t.replace(/\D/g, '')));
    if (hasSubHeaderToken && !looksLikeDataRow) {
      headerEnd = headerStart + offset;
    } else {
      break;
    }
  }

  // Build effective header matrix and safely forward-fill blank parent fertilizer headers
  // (covers both CSV exports and unmerged Excel headers centered across selection)
  const effectiveGrid: string[][] = [];
  for (let r = headerStart; r <= headerEnd; r++) {
    const src = grid[r] || [];
    const out: string[] = [];
    for (let c = 0; c < maxCols; c++) {
      out.push(normalizeText(src[c] == null ? '' : String(src[c])));
    }
    effectiveGrid.push(out);
  }

  for (let r = 0; r < effectiveGrid.length - 1; r++) {
    const out = effectiveGrid[r];
    const below = effectiveGrid[r + 1];
    let activeGroup = '';
    for (let c = 0; c < maxCols; c++) {
      const val = out[c];
      if (val) {
        if (classifyFertilizerGroup(val)) {
          activeGroup = val;
        } else {
          activeGroup = '';
        }
      } else if (activeGroup) {
        const belowToken = below[c] || '';
        if (classifySeasonOrTotal(belowToken) !== null) {
          out[c] = activeGroup;
        } else {
          activeGroup = '';
        }
      }
    }
  }

  const schema: DetectedSchema = {
    headerEndRow: headerEnd,
    formatDetected: headerEnd > headerStart ? 'erd_merged' : 'flat_table',
    nikCol: -1,
    nameCol: -1,
    urea: {},
    npk: {},
    organik: {},
  };

  for (let c = 0; c < maxCols; c++) {
    const stack = effectiveGrid.map((r) => r[c] || '').filter((v) => v.length > 0);
    const uniqueStack = Array.from(new Set(stack));
    const combined = uniqueStack.join(' ');
    if (!combined) continue;

    // Identify identity / land columns
    if (schema.nikCol === -1 && uniqueStack.some((t) => isNikHeaderLabel(t))) {
      schema.nikCol = c;
      continue;
    }
    if (schema.nameCol === -1 && uniqueStack.some((t) => isNameHeaderLabel(t))) {
      schema.nameCol = c;
      continue;
    }
    if (schema.villageCol === undefined && uniqueStack.some((t) => /\b(desa|kelurahan|dusun)\b/.test(t))) {
      schema.villageCol = c;
      continue;
    }
    if (schema.poktanCol === undefined && uniqueStack.some((t) => /\b(kelompok tani|poktan|gapoktan)\b/.test(t))) {
      schema.poktanCol = c;
      continue;
    }
    if (schema.commodityCol === undefined && uniqueStack.some((t) => /\b(komoditas|tanaman)\b/.test(t))) {
      schema.commodityCol = c;
      continue;
    }
    if (
      schema.areaCol === undefined &&
      uniqueStack.some((t) => /\b(rencana tanam|luas lahan|luas tanam|lahan|ha)\b/.test(t)) &&
      !classifyFertilizerGroup(combined)
    ) {
      schema.areaCol = c;
      continue;
    }
    if (schema.phoneCol === undefined && uniqueStack.some((t) => /\b(hp|telepon|telp|wa|whatsapp)\b/.test(t))) {
      schema.phoneCol = c;
      continue;
    }

    // Identify fertilizer columns (preferring deepest header token for MT1/MT2/MT3/Jumlah)
    const group =
      uniqueStack.map((t) => classifyFertilizerGroup(t)).find((g) => g !== null) ?? null;
    if (group) {
      const target = schema[group];
      const leaf = uniqueStack[uniqueStack.length - 1] || '';
      const season =
        classifySeasonOrTotal(leaf) ??
        uniqueStack.map((t) => classifySeasonOrTotal(t)).find((s) => s !== null) ??
        null;

      if (season === 'mt1' && target.mt1 === undefined) target.mt1 = c;
      else if (season === 'mt2' && target.mt2 === undefined) target.mt2 = c;
      else if (season === 'mt3' && target.mt3 === undefined) target.mt3 = c;
      else if (season === 'total' && target.total === undefined) target.total = c;
      else if (!season && target.total === undefined && target.mt1 === undefined) {
        // Flat 1-column fertilizer header like "Urea (kg)" or "Rencana Urea"
        target.total = c;
      }
    }
  }

  if (schema.nikCol === -1 || schema.nameCol === -1) return null;
  return schema;
}

function worksheetToGrid(worksheet: ExcelJS.Worksheet): Array<Array<string | number | null>> {
  const maxRow = Math.min(worksheet.rowCount, 1500);
  let maxCol = Math.min(Math.max(worksheet.columnCount || 0, 30), 60);
  for (let r = 1; r <= Math.min(maxRow, 60); r++) {
    const wsRow = worksheet.getRow(r);
    if (wsRow.cellCount > maxCol) maxCol = Math.min(wsRow.cellCount, 60);
  }

  const grid: Array<Array<string | number | null>> = [];
  for (let r = 1; r <= maxRow; r++) {
    const wsRow = worksheet.getRow(r);
    const arr: Array<string | number | null> = [];
    for (let c = 1; c <= maxCol; c++) {
      const cell = wsRow.getCell(c);
      // Resolve merged cells to master value across the header search window
      const sourceCell = r <= 60 && cell.isMerged && cell.master ? cell.master : cell;
      arr.push(unwrapCellValue(sourceCell.value));
    }
    grid.push(arr);
  }
  return grid;
}

function summarizeGridSample(grid: Array<Array<string | number | null>>): string {
  const tokens: string[] = [];
  for (let r = 0; r < Math.min(10, grid.length) && tokens.length < 8; r++) {
    for (const c of grid[r] || []) {
      const s = c == null ? '' : String(c).replace(/\s+/g, ' ').trim();
      if (s && !tokens.includes(s)) {
        tokens.push(s.slice(0, 28));
        if (tokens.length >= 8) break;
      }
    }
  }
  return tokens.join(', ');
}

function readFertilizerFromRow(
  row: Array<string | number | null>,
  map: FertilizerColumnMap
): { value: number; breakdown: ParsedSeasonBreakdown | null; mismatch: boolean } {
  const hasAny =
    map.mt1 !== undefined || map.mt2 !== undefined || map.mt3 !== undefined || map.total !== undefined;
  if (!hasAny) {
    return { value: 0, breakdown: null, mismatch: false };
  }

  const hasSeasons = map.mt1 !== undefined || map.mt2 !== undefined || map.mt3 !== undefined;
  const mt1 = map.mt1 !== undefined ? Math.max(0, Math.round(parseLocalizedNumber(row[map.mt1], false) ?? 0)) : 0;
  const mt2 = map.mt2 !== undefined ? Math.max(0, Math.round(parseLocalizedNumber(row[map.mt2], false) ?? 0)) : 0;
  const mt3 = map.mt3 !== undefined ? Math.max(0, Math.round(parseLocalizedNumber(row[map.mt3], false) ?? 0)) : 0;
  const seasonSum = mt1 + mt2 + mt3;

  const rawTotal = map.total !== undefined ? parseLocalizedNumber(row[map.total], false) : null;
  const explicitTotal = rawTotal !== null ? Math.max(0, Math.round(rawTotal)) : null;

  if (hasSeasons) {
    // Use explicit Jumlah if present & non-zero (or if seasonSum is also 0); otherwise fall back to MT1+MT2+MT3
    const finalTotal =
      explicitTotal !== null && (explicitTotal > 0 || seasonSum === 0) ? explicitTotal : seasonSum;
    const mismatch = explicitTotal !== null && explicitTotal > 0 && seasonSum > 0 && explicitTotal !== seasonSum;
    return {
      value: finalTotal,
      breakdown: { mt1, mt2, mt3, total: finalTotal },
      mismatch,
    };
  }

  return {
    value: explicitTotal ?? 0,
    breakdown: null,
    mismatch: false,
  };
}

function isSummaryOrBlankRow(
  nikRaw: string | number | null,
  nameRaw: string | number | null,
  row: Array<string | number | null>
): boolean {
  const nonEmpty = row.filter((c) => c !== null && String(c).trim() !== '').length;
  if (nonEmpty === 0) return true;

  const nameStr = normalizeText(nameRaw == null ? '' : String(nameRaw));
  const nikStr = normalizeText(nikRaw == null ? '' : String(nikRaw));
  const combined = `${nikStr} ${nameStr}`.trim();

  if (!nikStr && !nameStr) return true;
  if (/^(total|jumlah|grand total|subtotal|rekap|rekapitulasi)$/.test(nameStr)) return true;
  if (/^(total|jumlah|grand total|subtotal|rekap)/.test(combined) && !/\d{10,}/.test(nikStr)) return true;
  // Skip repeated header rows inside tables
  if (isNikHeaderLabel(nikStr) && isNameHeaderLabel(nameStr)) {
    return true;
  }
  return false;
}

export async function parseRdkkSpreadsheet(
  buffer: Buffer,
  fileName: string,
  existingNikSet: Set<string>
): Promise<ParsedRdkkResult> {
  const lower = fileName.toLowerCase();
  const isCsv = lower.endsWith('.csv') || lower.endsWith('.txt');

  let grid: Array<Array<string | number | null>> = [];
  let sheetName = 'CSV';
  let schema: DetectedSchema | null = null;

  if (isCsv) {
    const text = decodeCsvBuffer(buffer);
    grid = parseCsvToGrid(text);
    schema = detectHeaderSchema(grid);
    if (!schema) {
      const sample = summarizeGridSample(grid);
      throw new Error(
        `Header kolom tidak dikenali. Pastikan file CSV memiliki kolom "NIK" dan "Nama".${sample ? ` (Terbaca awal: ${sample})` : ''}`
      );
    }
  } else {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const nonEmptySheets = workbook.worksheets.filter((ws) => ws.rowCount > 0);
    if (nonEmptySheets.length === 0) {
      throw new Error('File Excel tidak memiliki sheet atau datanya kosong.');
    }

    // Prioritize visible sheets first, then hidden sheets if needed
    const orderedSheets = [
      ...nonEmptySheets.filter((ws) => ws.state !== 'hidden' && ws.state !== 'veryHidden'),
      ...nonEmptySheets.filter((ws) => ws.state === 'hidden' || ws.state === 'veryHidden'),
    ];

    let firstSample = '';
    for (const ws of orderedSheets) {
      const candidateGrid = worksheetToGrid(ws);
      if (!firstSample) firstSample = summarizeGridSample(candidateGrid);
      const candidateSchema = detectHeaderSchema(candidateGrid);
      if (candidateSchema) {
        grid = candidateGrid;
        schema = candidateSchema;
        sheetName = ws.name || 'Sheet1';
        break;
      }
    }

    if (!schema) {
      const sheetNames = orderedSheets.map((ws) => ws.name).join(', ');
      throw new Error(
        `Header kolom tidak dikenali pada sheet (${sheetNames}). Pastikan tabel memiliki minimal kolom "NIK" dan "Nama".${firstSample ? ` (Isi awal terbaca: ${firstSample})` : ''}`
      );
    }
  }

  const hasOrganikColumn =
    schema.organik.total !== undefined ||
    schema.organik.mt1 !== undefined ||
    schema.organik.mt2 !== undefined ||
    schema.organik.mt3 !== undefined;

  const rawRows: ParsedRdkkSpreadsheetRow[] = [];
  const nikCounts = new Map<string, number>();

  for (let r = schema.headerEndRow + 1; r < grid.length; r++) {
    const row = grid[r] || [];
    const nikRaw = row[schema.nikCol] ?? null;
    const nameRaw = row[schema.nameCol] ?? null;

    if (isSummaryOrBlankRow(nikRaw, nameRaw, row)) continue;
    if (rawRows.length >= 1000) break;

    const { nik, warning: nikWarning } = extractNik(nikRaw);
    const fullName = String(nameRaw ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!nik && !fullName) continue;

    const village =
      schema.villageCol !== undefined
        ? String(row[schema.villageCol] ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || '-'
        : '-';
    const poktan =
      schema.poktanCol !== undefined
        ? String(row[schema.poktanCol] ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Poktan Umum'
        : 'Poktan Umum';
    const commodity =
      schema.commodityCol !== undefined
        ? String(row[schema.commodityCol] ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Padi'
        : 'Padi';
    const phone =
      schema.phoneCol !== undefined
        ? String(row[schema.phoneCol] ?? '').replace(/[^\d+]/g, '').slice(0, 20)
        : '';

    const areaParsed = schema.areaCol !== undefined ? parseLocalizedNumber(row[schema.areaCol], true) : null;
    const landAreaHa =
      areaParsed !== null && areaParsed > 0 && areaParsed <= 100
        ? Math.round(areaParsed * 100) / 100
        : 0.5;

    const urea = readFertilizerFromRow(row, schema.urea);
    const npk = readFertilizerFromRow(row, schema.npk);
    const organik = readFertilizerFromRow(row, schema.organik);

    const hasMismatch = urea.mismatch || npk.mismatch || organik.mismatch;
    let warning: string | null = nikWarning;
    if (!warning && fullName.length < 2) {
      warning = 'Nama petani wajib minimal 2 karakter';
    } else if (!warning && hasMismatch) {
      warning = 'Nilai Jumlah berbeda dengan total MT1+MT2+MT3 (nilai Jumlah dipakai)';
    }

    if (/^\d{16}$/.test(nik)) {
      nikCounts.set(nik, (nikCounts.get(nik) ?? 0) + 1);
    }

    rawRows.push({
      rowNumber: r + 1,
      nik,
      full_name: fullName,
      poktan,
      village,
      commodity,
      land_area_ha: landAreaHa,
      phone,
      quota_urea_kg: Math.min(50000, urea.value),
      quota_npk_kg: Math.min(50000, npk.value),
      quota_organik_kg: Math.min(50000, organik.value),
      urea_breakdown: urea.breakdown,
      npk_breakdown: npk.breakdown,
      organik_breakdown: organik.breakdown,
      has_formula_mismatch: hasMismatch,
      existsInDb: /^\d{16}$/.test(nik) && existingNikSet.has(nik),
      duplicateInFile: false,
      warning,
    });
  }

  // Flag duplicate NIKs appearing more than once within the uploaded file
  for (const row of rawRows) {
    if (/^\d{16}$/.test(row.nik) && (nikCounts.get(row.nik) ?? 0) > 1) {
      row.duplicateInFile = true;
    }
  }

  return {
    formatDetected: schema.formatDetected,
    sheetName,
    hasOrganikColumn,
    rows: rawRows,
  };
}

export async function generateRdkkTemplateBuffer(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'KiosTani Subsidi';
  const sheet = workbook.addWorksheet('Template RDKK', {
    views: [{ state: 'frozen', ySplit: 3 }],
  });

  // Merge multi-row header matching official e-RDKK format (+ optional ORGANIK)
  sheet.mergeCells('A1:A3');
  sheet.mergeCells('B1:B3');
  sheet.mergeCells('C1:C3');
  sheet.mergeCells('D1:D3');
  sheet.mergeCells('E1:E3');
  sheet.mergeCells('F1:F3');
  sheet.mergeCells('G1:G3');
  sheet.mergeCells('H1:S1');
  sheet.mergeCells('H2:K2');
  sheet.mergeCells('L2:O2');
  sheet.mergeCells('P2:S2');

  sheet.getCell('A1').value = 'No';
  sheet.getCell('B1').value = 'NIK';
  sheet.getCell('C1').value = 'Nama';
  sheet.getCell('D1').value = 'Desa';
  sheet.getCell('E1').value = 'Kelompok Tani';
  sheet.getCell('F1').value = 'Komoditas';
  sheet.getCell('G1').value = 'Rencana Tanam (Ha)';
  sheet.getCell('H1').value = 'Kebutuhan Pupuk Bersubsidi (Kg)';

  sheet.getCell('H2').value = 'UREA';
  sheet.getCell('L2').value = 'NPK';
  sheet.getCell('P2').value = 'ORGANIK';

  const subLabels = ['MT 1', 'MT 2', 'MT 3', 'Jumlah'];
  subLabels.forEach((lbl, idx) => {
    sheet.getCell(3, 8 + idx).value = lbl;
    sheet.getCell(3, 12 + idx).value = lbl;
    sheet.getCell(3, 16 + idx).value = lbl;
  });

  const headerFill: ExcelJS.FillPattern = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF3E9142' },
  };
  const headerFont: Partial<ExcelJS.Font> = {
    name: 'Calibri',
    size: 11,
    bold: true,
    color: { argb: 'FFFFFFFF' },
  };
  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFFFFFFF' } },
    left: { style: 'thin', color: { argb: 'FFFFFFFF' } },
    bottom: { style: 'thin', color: { argb: 'FFFFFFFF' } },
    right: { style: 'thin', color: { argb: 'FFFFFFFF' } },
  };

  for (let r = 1; r <= 3; r++) {
    const row = sheet.getRow(r);
    row.height = r === 1 ? 22 : 20;
    for (let c = 1; c <= 19; c++) {
      const cell = row.getCell(c);
      cell.fill = headerFill;
      cell.font = headerFont;
      cell.border = thinBorder;
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    }
  }

  // Example rows (formatted with NIK as Text '@')
  const sampleRows = [
    [1, '3312050501760002', 'CONTOH PETANI 1', 'Sukoharjo', 'Bakti Karya', 'Padi', 0.5, 50, 0, 50, { formula: 'SUM(H4:J4)', result: 100 }, 60, 0, 60, { formula: 'SUM(L4:N4)', result: 120 }, 0, 0, 0, { formula: 'SUM(P4:R4)', result: 0 }],
    [2, '3312052006800001', 'CONTOH PETANI 2', 'Sukoharjo', 'Bakti Karya', 'Padi', 1.2, 120, 120, 0, { formula: 'SUM(H5:J5)', result: 240 }, 150, 150, 0, { formula: 'SUM(L5:N5)', result: 300 }, 50, 0, 50, { formula: 'SUM(P5:R5)', result: 100 }],
  ];

  sampleRows.forEach((vals, idx) => {
    const row = sheet.getRow(4 + idx);
    vals.forEach((v, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = v;
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      if (cIdx === 1) cell.numFmt = '@';
      if (cIdx === 6) cell.numFmt = '0.00';
    });
  });

  // Format NIK column as Text for the next 500 blank rows too
  sheet.getColumn(1).width = 6;
  sheet.getColumn(2).width = 21;
  sheet.getColumn(2).numFmt = '@';
  sheet.getColumn(3).width = 26;
  sheet.getColumn(4).width = 16;
  sheet.getColumn(5).width = 18;
  sheet.getColumn(6).width = 14;
  sheet.getColumn(7).width = 16;
  for (let c = 8; c <= 19; c++) {
    sheet.getColumn(c).width = c === 11 || c === 15 || c === 19 ? 10 : 8;
  }

  for (let r = 6; r <= 50; r++) {
    sheet.getCell(r, 2).numFmt = '@';
  }

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}
