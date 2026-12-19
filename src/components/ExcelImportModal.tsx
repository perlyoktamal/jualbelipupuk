import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatKg, formatNumber } from '../utils/format.ts';

interface SeasonBreakdown {
  mt1: number;
  mt2: number;
  mt3: number;
  total: number;
}

interface ParsedExcelRow {
  localId: string;
  selected: boolean;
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
  urea_breakdown: SeasonBreakdown | null;
  npk_breakdown: SeasonBreakdown | null;
  organik_breakdown: SeasonBreakdown | null;
  has_formula_mismatch: boolean;
  existsInDb: boolean;
  duplicateInFile: boolean;
  warning: string | null;
}

interface ExcelImportModalProps {
  token: string;
  onClose: () => void;
  onImported: () => void;
}

function formatBreakdown(b: SeasonBreakdown | null): string | null {
  if (!b) return null;
  return `MT: ${formatNumber(b.mt1)} / ${formatNumber(b.mt2)} / ${formatNumber(b.mt3)}`;
}

export const ExcelImportModal: React.FC<ExcelImportModalProps> = ({ token, onClose, onImported }) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [step, setStep] = useState<'upload' | 'preview' | 'done'>('upload');
  const [fileName, setFileName] = useState('');
  const [formatDetected, setFormatDetected] = useState<'erd_merged' | 'flat_table' | null>(null);
  const [sheetName, setSheetName] = useState('');
  const [hasOrganikColumn, setHasOrganikColumn] = useState(true);
  const [parsing, setParsing] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<ParsedExcelRow[]>([]);
  const [updateExisting, setUpdateExisting] = useState(true);
  const [mergeDuplicates, setMergeDuplicates] = useState(true);
  const [importSummary, setImportSummary] = useState<{
    inserted: number;
    updated: number;
    skipped: number;
    errors: string[];
  } | null>(null);

  function readFileAsBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('Gagal membaca file Excel/CSV.'));
        }
      };
      reader.onerror = () => reject(new Error('Gagal membaca file Excel/CSV.'));
      reader.readAsDataURL(file);
    });
  }

  async function handleDownloadTemplate() {
    setError(null);
    setDownloadingTemplate(true);
    try {
      const res = await fetch('/api/recipients/template-excel', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error || 'Gagal mengunduh template Excel RDKK.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Template-RDKK-KiosTani.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError('Gagal terhubung ke server saat mengunduh template.');
    } finally {
      setDownloadingTemplate(false);
    }
  }

  async function handleFileSelected(file: File | undefined) {
    if (!file) return;
    setError(null);

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv') && !lower.endsWith('.txt')) {
      setError(
        'Silakan pilih file Excel (.xlsx) atau CSV (.csv). Jika file Anda berformat .xls lama, simpan ulang sebagai .xlsx terlebih dahulu.'
      );
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Ukuran file Excel/CSV maksimal 10 MB.');
      return;
    }

    setFileName(file.name);
    setParsing(true);
    try {
      const base64Data = await readFileAsBase64(file);
      const res = await fetch('/api/recipients/parse-excel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fileName: file.name,
          base64Data,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal membaca isi file Excel/CSV.');
        return;
      }

      const parsedRows: ParsedExcelRow[] = (data.rows || []).map((r: any, idx: number) => ({
        localId: `${idx}-${Date.now()}`,
        selected: /^\d{16}$/.test(r.nik || '') && Boolean(r.full_name?.trim()?.length >= 2),
        rowNumber: Number(r.rowNumber) || idx + 1,
        nik: String(r.nik || ''),
        full_name: String(r.full_name || ''),
        poktan: String(r.poktan || 'Poktan Umum'),
        village: String(r.village || '-'),
        commodity: String(r.commodity || 'Padi'),
        land_area_ha: Number(r.land_area_ha) || 0.5,
        phone: String(r.phone || ''),
        quota_urea_kg: Number(r.quota_urea_kg) || 0,
        quota_npk_kg: Number(r.quota_npk_kg) || 0,
        quota_organik_kg: Number(r.quota_organik_kg) || 0,
        urea_breakdown: r.urea_breakdown ?? null,
        npk_breakdown: r.npk_breakdown ?? null,
        organik_breakdown: r.organik_breakdown ?? null,
        has_formula_mismatch: Boolean(r.has_formula_mismatch),
        existsInDb: Boolean(r.existsInDb),
        duplicateInFile: Boolean(r.duplicateInFile),
        warning: typeof r.warning === 'string' ? r.warning : null,
      }));

      if (parsedRows.length === 0) {
        setError('Tidak ditemukan baris data petani di dalam file tersebut.');
        return;
      }

      setFormatDetected(data.formatDetected === 'erd_merged' ? 'erd_merged' : 'flat_table');
      setSheetName(String(data.sheetName || ''));
      setHasOrganikColumn(Boolean(data.hasOrganikColumn));
      setRows(parsedRows);
      setStep('preview');
    } catch {
      setError('Terjadi kesalahan saat memproses file Excel/CSV.');
    } finally {
      setParsing(false);
    }
  }

  function updateRowField<K extends keyof ParsedExcelRow>(localId: string, key: K, value: ParsedExcelRow[K]) {
    setRows((prev) => prev.map((r) => (r.localId === localId ? { ...r, [key]: value } : r)));
  }

  function removeRow(localId: string) {
    setRows((prev) => prev.filter((r) => r.localId !== localId));
  }

  function toggleSelectAll(checked: boolean) {
    setRows((prev) => prev.map((r) => ({ ...r, selected: checked })));
  }

  const allSelected = rows.length > 0 && rows.every((r) => r.selected);
  const selectedRows = useMemo(() => rows.filter((r) => r.selected), [rows]);

  const duplicateNikCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of rows) {
      const nik = r.nik.trim();
      if (/^\d{16}$/.test(nik)) counts.set(nik, (counts.get(nik) ?? 0) + 1);
    }
    let dupNiks = 0;
    for (const c of counts.values()) {
      if (c > 1) dupNiks++;
    }
    return dupNiks;
  }, [rows]);

  const stats = useMemo(() => {
    const valid = selectedRows.filter((r) => /^\d{16}$/.test(r.nik.trim()) && r.full_name.trim().length >= 2);
    const totalUrea = valid.reduce((sum, r) => sum + (Number(r.quota_urea_kg) || 0), 0);
    const totalNpk = valid.reduce((sum, r) => sum + (Number(r.quota_npk_kg) || 0), 0);
    const totalOrg = valid.reduce((sum, r) => sum + (Number(r.quota_organik_kg) || 0), 0);
    const uniqueNikCount = new Set(valid.map((r) => r.nik.trim())).size;
    return {
      validCount: valid.length,
      effectiveCount: mergeDuplicates ? uniqueNikCount : valid.length,
      totalUrea,
      totalNpk,
      totalOrg,
    };
  }, [selectedRows, mergeDuplicates]);

  async function handleConfirmImport() {
    const validRows = selectedRows.filter((r) => /^\d{16}$/.test(r.nik.trim()) && r.full_name.trim().length >= 2);
    if (validRows.length === 0) {
      setError('Pilih minimal 1 baris penerima dengan NIK 16 digit yang valid untuk disimpan.');
      return;
    }

    // Optionally aggregate duplicate NIKs within the same batch so multi-commodity/plot entries sum cleanly
    let payloadRows: Array<{
      nik: string;
      full_name: string;
      poktan: string;
      village: string;
      commodity: string;
      land_area_ha: number;
      phone: string;
      plan_urea_kg: number;
      plan_urea_mt1_kg: number;
      plan_urea_mt2_kg: number;
      plan_urea_mt3_kg: number;
      plan_npk_kg: number;
      plan_npk_mt1_kg: number;
      plan_npk_mt2_kg: number;
      plan_npk_mt3_kg: number;
      plan_organik_kg: number;
      plan_organik_mt1_kg: number;
      plan_organik_mt2_kg: number;
      plan_organik_mt3_kg: number;
    }>;

    const toPayloadRow = (r: ParsedExcelRow) => ({
      nik: r.nik.trim(),
      full_name: r.full_name.trim(),
      poktan: r.poktan.trim() || 'Poktan Umum',
      village: r.village.trim() || '-',
      commodity: r.commodity.trim() || 'Padi',
      land_area_ha: Number(r.land_area_ha) > 0 ? Number(r.land_area_ha) : 0.5,
      phone: r.phone.trim(),
      plan_urea_kg: Number(r.quota_urea_kg) || 0,
      plan_urea_mt1_kg: Number(r.urea_breakdown?.mt1) || 0,
      plan_urea_mt2_kg: Number(r.urea_breakdown?.mt2) || 0,
      plan_urea_mt3_kg: Number(r.urea_breakdown?.mt3) || 0,
      plan_npk_kg: Number(r.quota_npk_kg) || 0,
      plan_npk_mt1_kg: Number(r.npk_breakdown?.mt1) || 0,
      plan_npk_mt2_kg: Number(r.npk_breakdown?.mt2) || 0,
      plan_npk_mt3_kg: Number(r.npk_breakdown?.mt3) || 0,
      plan_organik_kg: Number(r.quota_organik_kg) || 0,
      plan_organik_mt1_kg: Number(r.organik_breakdown?.mt1) || 0,
      plan_organik_mt2_kg: Number(r.organik_breakdown?.mt2) || 0,
      plan_organik_mt3_kg: Number(r.organik_breakdown?.mt3) || 0,
    });

    if (mergeDuplicates) {
      const mergedMap = new Map<string, (typeof payloadRows)[number]>();
      for (const r of validRows) {
        const key = r.nik.trim();
        const existing = mergedMap.get(key);
        const item = toPayloadRow(r);
        if (existing) {
          existing.land_area_ha = Math.min(100, Math.round((existing.land_area_ha + item.land_area_ha) * 100) / 100);
          existing.plan_urea_kg = Math.min(50000, existing.plan_urea_kg + item.plan_urea_kg);
          existing.plan_urea_mt1_kg = Math.min(50000, existing.plan_urea_mt1_kg + item.plan_urea_mt1_kg);
          existing.plan_urea_mt2_kg = Math.min(50000, existing.plan_urea_mt2_kg + item.plan_urea_mt2_kg);
          existing.plan_urea_mt3_kg = Math.min(50000, existing.plan_urea_mt3_kg + item.plan_urea_mt3_kg);
          existing.plan_npk_kg = Math.min(50000, existing.plan_npk_kg + item.plan_npk_kg);
          existing.plan_npk_mt1_kg = Math.min(50000, existing.plan_npk_mt1_kg + item.plan_npk_mt1_kg);
          existing.plan_npk_mt2_kg = Math.min(50000, existing.plan_npk_mt2_kg + item.plan_npk_mt2_kg);
          existing.plan_npk_mt3_kg = Math.min(50000, existing.plan_npk_mt3_kg + item.plan_npk_mt3_kg);
          existing.plan_organik_kg = Math.min(50000, existing.plan_organik_kg + item.plan_organik_kg);
          existing.plan_organik_mt1_kg = Math.min(50000, existing.plan_organik_mt1_kg + item.plan_organik_mt1_kg);
          existing.plan_organik_mt2_kg = Math.min(50000, existing.plan_organik_mt2_kg + item.plan_organik_mt2_kg);
          existing.plan_organik_mt3_kg = Math.min(50000, existing.plan_organik_mt3_kg + item.plan_organik_mt3_kg);
          if (!existing.phone && item.phone) existing.phone = item.phone;
          if (item.commodity && !existing.commodity.toLowerCase().includes(item.commodity.toLowerCase())) {
            existing.commodity = `${existing.commodity}, ${item.commodity}`.slice(0, 60);
          }
        } else {
          mergedMap.set(key, item);
        }
      }
      payloadRows = Array.from(mergedMap.values());
    } else {
      payloadRows = validRows.map(toPayloadRow);
    }

    setError(null);
    setImporting(true);
    try {
      const res = await fetch('/api/recipients/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          updateExisting,
          rows: payloadRows,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal mengimpor data RDKK.');
        return;
      }
      setImportSummary(data);
      setStep('done');
      onImported();
    } catch {
      setError('Gagal terhubung ke server saat menyimpan impor.');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-6xl rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Upload Excel / CSV RDKK Petani</h2>
            <p className="text-xs text-slate-500">
              Mendukung langsung format tabel e-RDKK (MT 1, MT 2, MT 3, Jumlah) maupun tabel datar (.xlsx / .csv).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal impor Excel"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-800">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {step === 'upload' && (
            <div className="space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                className="hidden"
                onChange={(e) => {
                  void handleFileSelected(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                disabled={parsing}
                onClick={() => fileInputRef.current?.click()}
                className="w-full border-2 border-dashed border-slate-300 hover:border-emerald-600 hover:bg-emerald-50/40 rounded-xl p-8 sm:p-10 text-center transition-colors flex flex-col items-center gap-3 disabled:opacity-60"
              >
                {parsing ? (
                  <>
                    <Loader2 className="w-10 h-10 text-emerald-700 animate-spin" aria-hidden="true" />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-900">Membaca data RDKK dari {fileName}...</p>
                      <p className="text-xs text-slate-500">Mendeteksi kolom NIK, lahan, dan kuota pupuk per musim tanam.</p>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                      <FileSpreadsheet className="w-6 h-6" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-900">
                        Ketuk untuk memilih file Excel (.xlsx) atau CSV (.csv)
                      </p>
                      <p className="text-xs text-slate-500 max-w-lg">
                        Langsung cocok dengan format e-RDKK resmi: <span className="font-medium text-slate-700">No, NIK, Nama, Desa, Kelompok Tani, Komoditas, Rencana Tanam (Ha), UREA (MT 1–3, Jumlah), NPK (MT 1–3, Jumlah)</span> — kolom Organik opsional.
                      </p>
                    </div>
                    <span className="mt-2 inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg">
                      <Upload className="w-4 h-4" aria-hidden="true" />
                      <span>Pilih File Excel / CSV</span>
                    </span>
                  </>
                )}
              </button>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-slate-600 space-y-1">
                  <p className="font-semibold text-slate-900">Tips agar impor bersih 100%:</p>
                  <p>
                    Format kolom <span className="font-medium text-slate-800">NIK (16 digit)</span> sebagai <span className="font-mono font-medium text-slate-800">Text</span> di Excel agar tidak berubah ke format <span className="font-mono">3,31E+15</span>. Maksimal 1.000 baris per upload (10 MB).
                  </p>
                </div>
                <button
                  type="button"
                  disabled={downloadingTemplate}
                  onClick={() => void handleDownloadTemplate()}
                  className="min-h-[44px] px-4 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-60"
                >
                  {downloadingTemplate ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                  )}
                  <span>Unduh Template .xlsx</span>
                </button>
              </div>
            </div>
          )}

          {step === 'preview' && (
            <div className="space-y-4">
              {/* Summary Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="text-[11px] text-slate-500">Baris Terbaca</p>
                  <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {formatNumber(rows.length)} baris
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {formatDetected === 'erd_merged' ? 'Format e-RDKK (MT1–MT3)' : 'Format Tabel Datar'}
                    {sheetName ? ` · ${sheetName}` : ''}
                  </p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="text-[11px] text-slate-500">Total Rencana Urea</p>
                  <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {formatKg(stats.totalUrea)}
                  </p>
                  <p className="text-[11px] text-slate-500">Dari {formatNumber(stats.validCount)} baris dipilih</p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="text-[11px] text-slate-500">Total Rencana NPK</p>
                  <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {formatKg(stats.totalNpk)}
                  </p>
                  <p className="text-[11px] text-slate-500">Dari {formatNumber(stats.validCount)} baris dipilih</p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="text-[11px] text-slate-500">Total Rencana Organik</p>
                  <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {formatKg(stats.totalOrg)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {hasOrganikColumn ? 'Dari kolom Organik' : 'Tidak ada kolom (diisi 0)'}
                  </p>
                </div>
              </div>

              {/* Controls */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={updateExisting}
                    onChange={(e) => setUpdateExisting(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-700"
                  />
                  <span>Perbarui rencana RDKK jika NIK sudah terdaftar di database</span>
                </label>

                {duplicateNikCount > 0 && (
                  <label className="flex items-center gap-2 text-xs font-medium text-amber-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mergeDuplicates}
                      onChange={(e) => setMergeDuplicates(e.target.checked)}
                      className="h-4 w-4 rounded border-amber-400 text-amber-700"
                    />
                    <span>Gabungkan (jumlahkan) {duplicateNikCount} NIK ganda dalam file</span>
                  </label>
                )}
              </div>

              {duplicateNikCount > 0 && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Ditemukan <strong>{duplicateNikCount} NIK</strong> yang muncul lebih dari 1 kali di file ini (misalnya beda komoditas/petak). Saat opsi gabung aktif, sistem akan menjumlahkan luas lahan & kuota pupuknya per NIK.
                  </span>
                </div>
              )}

              {/* Mobile Card Preview */}
              <div className="space-y-3 md:hidden">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 px-1">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) => toggleSelectAll(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-700"
                  />
                  <span>Pilih semua ({rows.length} baris)</span>
                </label>

                {rows.map((r) => {
                  const nikOk = /^\d{16}$/.test(r.nik.trim());
                  const ureaMt = formatBreakdown(r.urea_breakdown);
                  const npkMt = formatBreakdown(r.npk_breakdown);
                  return (
                    <div key={r.localId} className="border border-slate-200 rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                          <input
                            type="checkbox"
                            checked={r.selected}
                            onChange={(e) => updateRowField(r.localId, 'selected', e.target.checked)}
                            className="h-4 w-4 rounded border-slate-300 text-emerald-700"
                          />
                          <span>
                            Baris {r.rowNumber} · {r.existsInDb ? 'Sudah Ada' : 'Baru'}
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={() => removeRow(r.localId)}
                          className="p-2 text-slate-400 hover:text-red-600"
                          aria-label="Hapus baris"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      {r.warning && (
                        <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                          {r.warning}
                        </p>
                      )}

                      <div className="grid grid-cols-1 gap-2.5">
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">NIK (16 Digit)</label>
                          <input
                            type="text"
                            maxLength={16}
                            value={r.nik}
                            onChange={(e) => updateRowField(r.localId, 'nik', e.target.value.replace(/\D/g, ''))}
                            className={`w-full px-3 py-2 text-base font-mono border rounded-lg ${
                              nikOk ? 'border-slate-300' : 'border-red-400 bg-red-50'
                            }`}
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">Nama Lengkap</label>
                          <input
                            type="text"
                            value={r.full_name}
                            onChange={(e) => updateRowField(r.localId, 'full_name', e.target.value)}
                            className="w-full px-3 py-2 text-base border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">Kelompok Tani</label>
                            <input
                              type="text"
                              value={r.poktan}
                              onChange={(e) => updateRowField(r.localId, 'poktan', e.target.value)}
                              className="w-full px-3 py-2 text-base border border-slate-300 rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">Desa</label>
                            <input
                              type="text"
                              value={r.village}
                              onChange={(e) => updateRowField(r.localId, 'village', e.target.value)}
                              className="w-full px-3 py-2 text-base border border-slate-300 rounded-lg"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">Komoditas</label>
                            <input
                              type="text"
                              value={r.commodity}
                              onChange={(e) => updateRowField(r.localId, 'commodity', e.target.value)}
                              className="w-full px-3 py-2 text-base border border-slate-300 rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">Lahan (Ha)</label>
                            <input
                              type="number"
                              min={0.01}
                              step="0.01"
                              value={r.land_area_ha}
                              onChange={(e) => updateRowField(r.localId, 'land_area_ha', Number(e.target.value) || 0.5)}
                              className="w-full px-3 py-2 text-base font-mono border border-slate-300 rounded-lg"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">Urea (kg)</label>
                            <input
                              type="number"
                              min={0}
                              value={r.quota_urea_kg}
                              onChange={(e) => updateRowField(r.localId, 'quota_urea_kg', Number(e.target.value) || 0)}
                              className="w-full px-2.5 py-2 text-base font-mono border border-slate-300 rounded-lg"
                            />
                            {ureaMt && <p className="text-[10px] font-mono text-slate-500 mt-0.5">{ureaMt}</p>}
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">NPK (kg)</label>
                            <input
                              type="number"
                              min={0}
                              value={r.quota_npk_kg}
                              onChange={(e) => updateRowField(r.localId, 'quota_npk_kg', Number(e.target.value) || 0)}
                              className="w-full px-2.5 py-2 text-base font-mono border border-slate-300 rounded-lg"
                            />
                            {npkMt && <p className="text-[10px] font-mono text-slate-500 mt-0.5">{npkMt}</p>}
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">Organik (kg)</label>
                            <input
                              type="number"
                              min={0}
                              value={r.quota_organik_kg}
                              onChange={(e) =>
                                updateRowField(r.localId, 'quota_organik_kg', Number(e.target.value) || 0)
                              }
                              className="w-full px-2.5 py-2 text-base font-mono border border-slate-300 rounded-lg"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table Preview */}
              <div className="hidden md:block border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3 w-10">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          onChange={(e) => toggleSelectAll(e.target.checked)}
                          aria-label="Pilih semua baris"
                          className="h-4 w-4 rounded border-slate-300 text-emerald-700"
                        />
                      </th>
                      <th className="py-2.5 px-3">NIK (16 Digit)</th>
                      <th className="py-2.5 px-3">Nama Petani</th>
                      <th className="py-2.5 px-3">Kelompok Tani & Desa</th>
                      <th className="py-2.5 px-3">Komoditas & Ha</th>
                      <th className="py-2.5 px-3 text-right">Urea (kg)</th>
                      <th className="py-2.5 px-3 text-right">NPK (kg)</th>
                      <th className="py-2.5 px-3 text-right">Organik (kg)</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r) => {
                      const nikOk = /^\d{16}$/.test(r.nik.trim());
                      const nameOk = r.full_name.trim().length >= 2;
                      const ureaMt = formatBreakdown(r.urea_breakdown);
                      const npkMt = formatBreakdown(r.npk_breakdown);
                      return (
                        <tr key={r.localId} className="hover:bg-slate-50 align-top">
                          <td className="py-2.5 px-3">
                            <input
                              type="checkbox"
                              checked={r.selected}
                              onChange={(e) => updateRowField(r.localId, 'selected', e.target.checked)}
                              className="h-4 w-4 rounded border-slate-300 text-emerald-700 mt-1"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="text"
                              maxLength={16}
                              value={r.nik}
                              onChange={(e) => updateRowField(r.localId, 'nik', e.target.value.replace(/\D/g, ''))}
                              className={`w-36 px-2 py-1 font-mono border rounded ${
                                nikOk ? 'border-slate-300' : 'border-red-400 bg-red-50'
                              }`}
                            />
                            {r.duplicateInFile && (
                              <span className="block text-[10px] font-semibold text-amber-700 mt-0.5">
                                NIK ganda di file
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="text"
                              value={r.full_name}
                              onChange={(e) => updateRowField(r.localId, 'full_name', e.target.value)}
                              className={`w-40 px-2 py-1 border rounded ${
                                nameOk ? 'border-slate-300' : 'border-red-400 bg-red-50'
                              }`}
                            />
                          </td>
                          <td className="py-2 px-3">
                            <div className="space-y-1">
                              <input
                                type="text"
                                value={r.poktan}
                                onChange={(e) => updateRowField(r.localId, 'poktan', e.target.value)}
                                className="w-32 px-2 py-1 border border-slate-300 rounded block"
                              />
                              <input
                                type="text"
                                value={r.village}
                                onChange={(e) => updateRowField(r.localId, 'village', e.target.value)}
                                className="w-32 px-2 py-1 border border-slate-200 rounded text-slate-500 block"
                              />
                            </div>
                          </td>
                          <td className="py-2 px-3">
                            <div className="space-y-1">
                              <input
                                type="text"
                                value={r.commodity}
                                onChange={(e) => updateRowField(r.localId, 'commodity', e.target.value)}
                                className="w-24 px-2 py-1 border border-slate-300 rounded block"
                              />
                              <input
                                type="number"
                                min={0.01}
                                step="0.01"
                                value={r.land_area_ha}
                                onChange={(e) => updateRowField(r.localId, 'land_area_ha', Number(e.target.value) || 0.5)}
                                className="w-24 px-2 py-1 font-mono border border-slate-200 rounded text-slate-600 block"
                              />
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min={0}
                              value={r.quota_urea_kg}
                              onChange={(e) => updateRowField(r.localId, 'quota_urea_kg', Number(e.target.value) || 0)}
                              className="w-20 px-2 py-1 text-right font-mono tabular-nums border border-slate-300 rounded"
                            />
                            {ureaMt && (
                              <span className="block text-[10px] font-mono text-slate-500 mt-0.5 whitespace-nowrap">
                                {ureaMt}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min={0}
                              value={r.quota_npk_kg}
                              onChange={(e) => updateRowField(r.localId, 'quota_npk_kg', Number(e.target.value) || 0)}
                              className="w-20 px-2 py-1 text-right font-mono tabular-nums border border-slate-300 rounded"
                            />
                            {npkMt && (
                              <span className="block text-[10px] font-mono text-slate-500 mt-0.5 whitespace-nowrap">
                                {npkMt}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min={0}
                              value={r.quota_organik_kg}
                              onChange={(e) =>
                                updateRowField(r.localId, 'quota_organik_kg', Number(e.target.value) || 0)
                              }
                              className="w-20 px-2 py-1 text-right font-mono tabular-nums border border-slate-300 rounded"
                            />
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            {!nikOk ? (
                              <span className="text-red-600 font-semibold">NIK harus 16 digit</span>
                            ) : !nameOk ? (
                              <span className="text-red-600 font-semibold">Nama kosong</span>
                            ) : r.has_formula_mismatch ? (
                              <span className="text-amber-700 font-semibold">Cek Jumlah MT</span>
                            ) : r.existsInDb ? (
                              <span className="text-amber-700 font-semibold">
                                {updateExisting ? 'Update Kuota' : 'Lewati (Ada)'}
                              </span>
                            ) : (
                              <span className="text-emerald-700 font-semibold">Baru</span>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <button
                              type="button"
                              onClick={() => removeRow(r.localId)}
                              className="p-1.5 text-slate-400 hover:text-red-600"
                              aria-label="Hapus baris"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {step === 'done' && importSummary && (
            <div className="py-6 space-y-4 text-center max-w-md mx-auto">
              <div className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 mx-auto">
                <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-bold text-slate-900">Impor Excel / CSV Selesai</h3>
                <p className="text-sm text-slate-600">
                  Database RDKK petani telah diperbarui secara real-time dan kuota disetujui otomatis dihitung ulang sesuai % aktif.
                </p>
              </div>
              <div className="grid grid-cols-3 gap-3 text-center pt-2">
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
                  <p className="text-xs text-emerald-800">Ditambahkan</p>
                  <p className="text-xl font-bold font-mono tabular-nums text-emerald-950">{importSummary.inserted}</p>
                </div>
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
                  <p className="text-xs text-amber-800">Diperbarui</p>
                  <p className="text-xl font-bold font-mono tabular-nums text-amber-950">{importSummary.updated}</p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <p className="text-xs text-slate-600">Dilewati</p>
                  <p className="text-xl font-bold font-mono tabular-nums text-slate-900">{importSummary.skipped}</p>
                </div>
              </div>
              {importSummary.errors.length > 0 && (
                <div className="text-left p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 space-y-1 max-h-40 overflow-y-auto">
                  {importSummary.errors.slice(0, 10).map((e, i) => (
                    <p key={i}>{e}</p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
          {step === 'preview' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setStep('upload');
                  setError(null);
                }}
                className="min-h-[44px] px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-200 rounded-lg"
              >
                Pilih File Lain
              </button>
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono text-slate-600 hidden sm:inline">
                  {stats.effectiveCount} petani siap disimpan
                </span>
                <button
                  type="button"
                  disabled={importing || stats.validCount === 0}
                  onClick={() => void handleConfirmImport()}
                  className="min-h-[44px] px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
                >
                  {importing ? 'Menyimpan...' : `Simpan ${stats.effectiveCount} Petani ke Database`}
                </button>
              </div>
            </>
          ) : step === 'done' ? (
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto ml-auto min-h-[44px] px-5 py-2 bg-slate-900 text-white text-sm font-semibold rounded-lg"
            >
              Selesai & Tutup
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="ml-auto min-h-[44px] px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-200 rounded-lg"
            >
              Batal
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
