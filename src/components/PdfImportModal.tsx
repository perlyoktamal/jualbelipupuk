import React, { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FileUp, Loader2, Trash2, Upload, X } from 'lucide-react';
import { formatKg } from '../utils/format.ts';

interface ParsedPdfRow {
  localId: string;
  selected: boolean;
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
  existsInDb: boolean;
}

interface PdfImportModalProps {
  token: string;
  onClose: () => void;
  onImported: () => void;
}

export const PdfImportModal: React.FC<PdfImportModalProps> = ({ token, onClose, onImported }) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [step, setStep] = useState<'upload' | 'preview' | 'done'>('upload');
  const [fileName, setFileName] = useState<string>('');
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<ParsedPdfRow[]>([]);
  const [updateExisting, setUpdateExisting] = useState(true);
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
          reject(new Error('Gagal membaca file PDF.'));
        }
      };
      reader.onerror = () => reject(new Error('Gagal membaca file PDF.'));
      reader.readAsDataURL(file);
    });
  }

  async function handleFileSelected(file: File | undefined) {
    if (!file) return;
    setError(null);

    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setError('Silakan pilih file berformat PDF (.pdf).');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Ukuran file PDF maksimal 10 MB.');
      return;
    }

    setFileName(file.name);
    setParsing(true);
    try {
      const base64Data = await readFileAsBase64(file);
      const res = await fetch('/api/recipients/parse-pdf', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: 'application/pdf',
          base64Data,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal membaca data dari PDF.');
        return;
      }

      const parsedRows: ParsedPdfRow[] = (data.rows || []).map((r: any, idx: number) => ({
        localId: `${idx}-${Date.now()}`,
        selected: /^\d{16}$/.test(r.nik || '') && Boolean(r.full_name?.trim()),
        nik: r.nik || '',
        full_name: r.full_name || '',
        poktan: r.poktan || 'Poktan Umum',
        village: r.village || '-',
        commodity: r.commodity || 'Padi',
        land_area_ha: Number(r.land_area_ha) || 0.5,
        phone: r.phone || '',
        quota_urea_kg: Number(r.quota_urea_kg) || 0,
        quota_npk_kg: Number(r.quota_npk_kg) || 0,
        quota_organik_kg: Number(r.quota_organik_kg) || 0,
        existsInDb: Boolean(r.existsInDb),
      }));

      if (parsedRows.length === 0) {
        setError('Tidak ditemukan daftar penerima pupuk di dalam PDF tersebut. Pastikan dokumen berisi tabel penerima.');
        return;
      }

      setRows(parsedRows);
      setStep('preview');
    } catch {
      setError('Terjadi kesalahan saat memproses file PDF.');
    } finally {
      setParsing(false);
    }
  }

  function updateRowField<K extends keyof ParsedPdfRow>(localId: string, key: K, value: ParsedPdfRow[K]) {
    setRows((prev) => prev.map((r) => (r.localId === localId ? { ...r, [key]: value } : r)));
  }

  function removeRow(localId: string) {
    setRows((prev) => prev.filter((r) => r.localId !== localId));
  }

  const selectedRows = rows.filter((r) => r.selected);
  const validSelectedCount = selectedRows.filter(
    (r) => /^\d{16}$/.test(r.nik.trim()) && r.full_name.trim().length >= 2
  ).length;

  async function handleConfirmImport() {
    if (selectedRows.length === 0) {
      setError('Pilih minimal 1 baris penerima untuk disimpan ke database.');
      return;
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
          rows: selectedRows.map((r) => ({
            nik: r.nik.trim(),
            full_name: r.full_name.trim(),
            poktan: r.poktan.trim(),
            village: r.village.trim(),
            commodity: r.commodity.trim(),
            land_area_ha: Number(r.land_area_ha) || 0.5,
            phone: r.phone.trim(),
            plan_urea_kg: Number(r.quota_urea_kg) || 0,
            plan_npk_kg: Number(r.quota_npk_kg) || 0,
            plan_organik_kg: Number(r.quota_organik_kg) || 0,
          })),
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
      <div className="bg-white w-full sm:max-w-5xl rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Upload PDF RDKK Petani</h2>
            <p className="text-xs text-slate-500">
              Ekstrak data petani & kuota rencana awal dari file PDF e-RDKK ke database RDKK Petani.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal impor PDF"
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
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => void handleFileSelected(e.target.files?.[0])}
              />

              <button
                type="button"
                disabled={parsing}
                onClick={() => fileInputRef.current?.click()}
                className="w-full border-2 border-dashed border-slate-300 hover:border-emerald-600 hover:bg-emerald-50/40 rounded-xl p-8 sm:p-12 text-center transition-colors flex flex-col items-center gap-3 disabled:opacity-60"
              >
                {parsing ? (
                  <>
                    <Loader2 className="w-10 h-10 text-emerald-700 animate-spin" aria-hidden="true" />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-900">Membaca tabel RDKK dari {fileName}...</p>
                      <p className="text-xs text-slate-500">Mohon tunggu sebentar, data NIK dan rencana kuota sedang diekstrak.</p>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                      <FileUp className="w-6 h-6" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-900">
                        Ketuk untuk memilih file PDF RDKK Petani
                      </p>
                      <p className="text-xs text-slate-500">
                        Mendukung dokumen e-RDKK, usulan kelompok tani, atau scan PDF tabel petani (maks. 10 MB).
                      </p>
                    </div>
                    <span className="mt-2 inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg">
                      <Upload className="w-4 h-4" aria-hidden="true" />
                      <span>Pilih File PDF</span>
                    </span>
                  </>
                )}
              </button>
            </div>
          )}

          {step === 'preview' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                <div className="text-xs space-y-0.5">
                  <p className="font-semibold text-slate-900">
                    Hasil pembacaan: {rows.length} petani ditemukan dari <span className="font-mono">{fileName}</span>
                  </p>
                  <p className="text-slate-600">
                    Periksa kembali NIK (16 digit), nama, dan rencana kuota RDKK (kg) sebelum disimpan.
                  </p>
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={updateExisting}
                    onChange={(e) => setUpdateExisting(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-700"
                  />
                  <span>Perbarui rencana RDKK jika NIK sudah ada</span>
                </label>
              </div>

              {/* Mobile card preview */}
              <div className="space-y-3 md:hidden">
                {rows.map((r) => {
                  const nikOk = /^\d{16}$/.test(r.nik.trim());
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
                          <span>{r.existsInDb ? 'NIK Sudah Terdaftar' : 'Penerima Baru'}</span>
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
                            <label className="block text-[11px] text-slate-500 mb-1">Poktan</label>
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
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">Organik (kg)</label>
                            <input
                              type="number"
                              min={0}
                              value={r.quota_organik_kg}
                              onChange={(e) => updateRowField(r.localId, 'quota_organik_kg', Number(e.target.value) || 0)}
                              className="w-full px-2.5 py-2 text-base font-mono border border-slate-300 rounded-lg"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop table preview */}
              <div className="hidden md:block border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3 w-10">Pilih</th>
                      <th className="py-2.5 px-3">NIK (16 Digit)</th>
                      <th className="py-2.5 px-3">Nama Petani</th>
                      <th className="py-2.5 px-3">Poktan & Desa</th>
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
                      return (
                        <tr key={r.localId} className="hover:bg-slate-50">
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={r.selected}
                              onChange={(e) => updateRowField(r.localId, 'selected', e.target.checked)}
                              className="h-4 w-4 rounded border-slate-300 text-emerald-700"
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
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="text"
                              value={r.full_name}
                              onChange={(e) => updateRowField(r.localId, 'full_name', e.target.value)}
                              className="w-36 px-2 py-1 border border-slate-300 rounded"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <div className="space-y-1">
                              <input
                                type="text"
                                value={r.poktan}
                                onChange={(e) => updateRowField(r.localId, 'poktan', e.target.value)}
                                className="w-36 px-2 py-1 border border-slate-300 rounded block"
                              />
                              <input
                                type="text"
                                value={r.village}
                                onChange={(e) => updateRowField(r.localId, 'village', e.target.value)}
                                className="w-36 px-2 py-1 border border-slate-200 rounded text-slate-500 block"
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
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min={0}
                              value={r.quota_npk_kg}
                              onChange={(e) => updateRowField(r.localId, 'quota_npk_kg', Number(e.target.value) || 0)}
                              className="w-20 px-2 py-1 text-right font-mono tabular-nums border border-slate-300 rounded"
                            />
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
                <h3 className="text-lg font-bold text-slate-900">Impor Data PDF Selesai</h3>
                <p className="text-sm text-slate-600">
                  Database penerima telah diperbarui secara real-time dan siap digunakan untuk penebusan.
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
                <div className="text-left p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 space-y-1">
                  {importSummary.errors.slice(0, 5).map((e, i) => (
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
                Upload PDF Lain
              </button>
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono text-slate-600 hidden sm:inline">
                  {validSelectedCount} baris siap disimpan
                </span>
                <button
                  type="button"
                  disabled={importing || validSelectedCount === 0}
                  onClick={() => void handleConfirmImport()}
                  className="min-h-[44px] px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
                >
                  {importing ? 'Menyimpan...' : `Simpan ${validSelectedCount} Penerima ke Database`}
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
