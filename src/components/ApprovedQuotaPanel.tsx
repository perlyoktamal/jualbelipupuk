import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, History, Pencil, RefreshCw, Search, X } from 'lucide-react';
import type { AllocationHistoryRecord, AllocationSettings, Recipient, UserRole } from '../types.ts';
import { formatDateTime, formatKg, formatSeasonMt } from '../utils/format.ts';

interface ApprovedQuotaPanelProps {
  token: string;
  userRole: UserRole;
  recipients: Recipient[];
  allocationSettings: AllocationSettings;
  allocationHistory: AllocationHistoryRecord[];
  onNavigateToDeduction: (nik: string) => void;
  onRefresh: () => void;
}

export const ApprovedQuotaPanel: React.FC<ApprovedQuotaPanelProps> = ({
  token,
  userRole,
  recipients,
  allocationSettings,
  allocationHistory,
  onNavigateToDeduction,
  onRefresh,
}) => {
  const [pctUrea, setPctUrea] = useState(String(allocationSettings.pct_urea));
  const [pctNpk, setPctNpk] = useState(String(allocationSettings.pct_npk));
  const [pctOrganik, setPctOrganik] = useState(String(allocationSettings.pct_organik));
  const [addendumNote, setAddendumNote] = useState('');

  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [genMessage, setGenMessage] = useState<string | null>(null);

  // Filter & search
  const [search, setSearch] = useState('');
  const [poktanFilter, setPoktanFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'AVAILABLE' | 'EMPTY' | 'INACTIVE'>('ALL');

  // Individual approved quota override modal (owner)
  const [editingRecipient, setEditingRecipient] = useState<Recipient | null>(null);
  const [editQuotaUrea, setEditQuotaUrea] = useState('');
  const [editQuotaNpk, setEditQuotaNpk] = useState('');
  const [editQuotaOrganik, setEditQuotaOrganik] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    setPctUrea(String(allocationSettings.pct_urea));
    setPctNpk(String(allocationSettings.pct_npk));
    setPctOrganik(String(allocationSettings.pct_organik));
  }, [allocationSettings.pct_urea, allocationSettings.pct_npk, allocationSettings.pct_organik]);

  const poktanOptions = useMemo(() => {
    return Array.from(new Set(recipients.map((r) => r.poktan))).sort();
  }, [recipients]);

  const previewStats = useMemo(() => {
    const pU = Math.max(0, Number(pctUrea) || 0);
    const pN = Math.max(0, Number(pctNpk) || 0);
    const pO = Math.max(0, Number(pctOrganik) || 0);

    let planUrea = 0;
    let planNpk = 0;
    let planOrg = 0;
    let currentApprovedUrea = 0;
    let currentApprovedNpk = 0;
    let currentApprovedOrg = 0;
    let nextApprovedUrea = 0;
    let nextApprovedNpk = 0;
    let nextApprovedOrg = 0;

    for (const r of recipients) {
      planUrea += r.plan_urea_kg;
      planNpk += r.plan_npk_kg;
      planOrg += r.plan_organik_kg;

      currentApprovedUrea += r.quota_urea_kg;
      currentApprovedNpk += r.quota_npk_kg;
      currentApprovedOrg += r.quota_organik_kg;

      nextApprovedUrea += Math.max(r.used_urea_kg, Math.round(r.plan_urea_kg * (pU / 100)));
      nextApprovedNpk += Math.max(r.used_npk_kg, Math.round(r.plan_npk_kg * (pN / 100)));
      nextApprovedOrg += Math.max(r.used_organik_kg, Math.round(r.plan_organik_kg * (pO / 100)));
    }

    return {
      planUrea,
      planNpk,
      planOrg,
      currentApprovedUrea,
      currentApprovedNpk,
      currentApprovedOrg,
      nextApprovedUrea,
      nextApprovedNpk,
      nextApprovedOrg,
      deltaUrea: nextApprovedUrea - currentApprovedUrea,
      deltaNpk: nextApprovedNpk - currentApprovedNpk,
      deltaOrg: nextApprovedOrg - currentApprovedOrg,
    };
  }, [recipients, pctUrea, pctNpk, pctOrganik]);

  const filteredRecipients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return recipients.filter((r) => {
      if (poktanFilter !== 'ALL' && r.poktan !== poktanFilter) return false;

      const totalRemaining =
        Math.max(0, r.quota_urea_kg - r.used_urea_kg) +
        Math.max(0, r.quota_npk_kg - r.used_npk_kg) +
        Math.max(0, r.quota_organik_kg - r.used_organik_kg);

      if (statusFilter === 'AVAILABLE' && (r.is_active !== 1 || totalRemaining <= 0)) return false;
      if (statusFilter === 'EMPTY' && (r.is_active !== 1 || totalRemaining > 0)) return false;
      if (statusFilter === 'INACTIVE' && r.is_active === 1) return false;

      if (!q) return true;
      return (
        r.full_name.toLowerCase().includes(q) ||
        r.nik.includes(q) ||
        r.poktan.toLowerCase().includes(q) ||
        r.village.toLowerCase().includes(q)
      );
    });
  }, [recipients, search, poktanFilter, statusFilter]);

  async function handleGenerateQuotas(e: React.FormEvent) {
    e.preventDefault();
    setGenError(null);
    setGenMessage(null);
    setGenerating(true);

    const prevPctUrea = allocationSettings.pct_urea;
    const prevPctNpk = allocationSettings.pct_npk;
    const prevPctOrg = allocationSettings.pct_organik;
    const prevTotalUrea = previewStats.currentApprovedUrea;
    const prevTotalNpk = previewStats.currentApprovedNpk;
    const prevTotalOrg = previewStats.currentApprovedOrg;
    const expectedNextUrea = previewStats.nextApprovedUrea;
    const expectedNextNpk = previewStats.nextApprovedNpk;
    const expectedNextOrg = previewStats.nextApprovedOrg;

    try {
      const res = await fetch('/api/allocations/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          pct_urea: Number(pctUrea),
          pct_npk: Number(pctNpk),
          pct_organik: Number(pctOrganik),
          note: addendumNote,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGenError(data.error || 'Gagal melakukan generate kuota disetujui.');
        return;
      }

      const changes: string[] = [];
      const nextPctUrea = Number(data.allocationSettings.pct_urea);
      const nextPctNpk = Number(data.allocationSettings.pct_npk);
      const nextPctOrg = Number(data.allocationSettings.pct_organik);
      if (nextPctUrea !== prevPctUrea || expectedNextUrea !== prevTotalUrea) {
        const diff = expectedNextUrea - prevTotalUrea;
        changes.push(`Urea ${prevPctUrea}% -> ${nextPctUrea}% (${diff >= 0 ? '+' : '-'}${formatKg(Math.abs(diff))})`);
      }
      if (nextPctNpk !== prevPctNpk || expectedNextNpk !== prevTotalNpk) {
        const diff = expectedNextNpk - prevTotalNpk;
        changes.push(`NPK ${prevPctNpk}% -> ${nextPctNpk}% (${diff >= 0 ? '+' : '-'}${formatKg(Math.abs(diff))})`);
      }
      if (nextPctOrg !== prevPctOrg || expectedNextOrg !== prevTotalOrg) {
        const diff = expectedNextOrg - prevTotalOrg;
        changes.push(
          `Organik ${prevPctOrg}% -> ${nextPctOrg}% (${diff >= 0 ? '+' : '-'}${formatKg(Math.abs(diff))})`
        );
      }

      const changeSummary =
        changes.length > 0
          ? changes.join(', ')
          : `Urea ${nextPctUrea}%, NPK ${nextPctNpk}%, Organik ${nextPctOrg}%`;
      const clampedNote =
        data.clampedCount > 0
          ? ` (${data.clampedCount} petani menyesuaikan jumlah yang sudah terlanjur ditebus)`
          : '';
      setGenMessage(
        `Kuota disetujui berhasil diperbarui untuk ${data.updatedCount} petani: ${changeSummary}${clampedNote}.`
      );
      setAddendumNote('');
      onRefresh();
    } catch {
      setGenError('Gagal terhubung ke server saat generate kuota.');
    } finally {
      setGenerating(false);
    }
  }

  function openEditModal(r: Recipient) {
    setEditError(null);
    setEditingRecipient(r);
    setEditQuotaUrea(String(r.quota_urea_kg));
    setEditQuotaNpk(String(r.quota_npk_kg));
    setEditQuotaOrganik(String(r.quota_organik_kg));
  }

  async function handleSaveApprovedOverride(e: React.FormEvent) {
    e.preventDefault();
    if (!editingRecipient) return;
    setEditError(null);
    setEditSaving(true);
    try {
      const res = await fetch(`/api/recipients/${editingRecipient.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          quota_urea_kg: Number(editQuotaUrea),
          quota_npk_kg: Number(editQuotaNpk),
          quota_organik_kg: Number(editQuotaOrganik),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEditError(data.error || 'Gagal memperbarui kuota disetujui.');
        return;
      }
      setEditingRecipient(null);
      onRefresh();
    } catch {
      setEditError('Gagal terhubung ke server.');
    } finally {
      setEditSaving(false);
    }
  }

  function formatDelta(delta: number): string {
    if (delta > 0) return `+${formatKg(delta)}`;
    if (delta < 0) return `-${formatKg(Math.abs(delta))}`;
    return 'Aktif';
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Kuota Disetujui Pemerintah</h1>
        <p className="text-sm text-slate-600 mt-1">
          Kuota resmi yang siap ditebus petani, hasil generate dari database RDKK Petani berdasarkan persentase SK
          atau adendum pemerintah.
        </p>
      </div>

      {/* Owner Generator / Addendum Panel */}
      {userRole === 'pemilik' ? (
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Generate & Adendum Persentase Kuota dari RDKK
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Isi persentase sesuai penetapan pemerintah. Jika ada adendum tengah tahun (mis. NPK dari 50% menjadi
                70%), cukup ubah angka menjadi 70% lalu klik Generate.
              </p>
            </div>
            {allocationSettings.updated_at && (
              <span className="text-xs font-mono text-slate-500 whitespace-nowrap">
                Terakhir: {formatDateTime(allocationSettings.updated_at)}
              </span>
            )}
          </div>

          {genError && (
            <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
              {genError}
            </div>
          )}
          {genMessage && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900 flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{genMessage}</span>
            </div>
          )}

          <form onSubmit={handleGenerateQuotas} className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Urea % */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-800">Urea Disetujui (%)</label>
                  <span className="text-[11px] font-mono text-slate-500">
                    Saat ini: {allocationSettings.pct_urea}%
                  </span>
                </div>
                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    max={200}
                    step="0.5"
                    required
                    value={pctUrea}
                    onChange={(e) => setPctUrea(e.target.value)}
                    className="w-full min-h-[44px] pl-3 pr-9 py-2 text-base sm:text-sm font-mono tabular-nums font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-500">%</span>
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-600 space-y-0.5 pt-1 border-t border-slate-200/80">
                  <div className="flex justify-between">
                    <span>Rencana RDKK</span>
                    <span>{formatKg(previewStats.planUrea)}</span>
                  </div>
                  <div className="flex justify-between font-semibold text-slate-900">
                    <span>Hasil Generate</span>
                    <span>
                      {formatKg(previewStats.nextApprovedUrea)}{' '}
                      <span className={previewStats.deltaUrea > 0 ? 'text-emerald-700' : 'text-slate-500'}>
                        ({formatDelta(previewStats.deltaUrea)})
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              {/* NPK % */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-800">NPK Phonska Disetujui (%)</label>
                  <span className="text-[11px] font-mono text-slate-500">
                    Saat ini: {allocationSettings.pct_npk}%
                  </span>
                </div>
                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    max={200}
                    step="0.5"
                    required
                    value={pctNpk}
                    onChange={(e) => setPctNpk(e.target.value)}
                    className="w-full min-h-[44px] pl-3 pr-9 py-2 text-base sm:text-sm font-mono tabular-nums font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-500">%</span>
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-600 space-y-0.5 pt-1 border-t border-slate-200/80">
                  <div className="flex justify-between">
                    <span>Rencana RDKK</span>
                    <span>{formatKg(previewStats.planNpk)}</span>
                  </div>
                  <div className="flex justify-between font-semibold text-slate-900">
                    <span>Hasil Generate</span>
                    <span>
                      {formatKg(previewStats.nextApprovedNpk)}{' '}
                      <span className={previewStats.deltaNpk > 0 ? 'text-emerald-700' : 'text-slate-500'}>
                        ({formatDelta(previewStats.deltaNpk)})
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              {/* Organik % */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-800">Petroganik Disetujui (%)</label>
                  <span className="text-[11px] font-mono text-slate-500">
                    Saat ini: {allocationSettings.pct_organik}%
                  </span>
                </div>
                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    max={200}
                    step="0.5"
                    required
                    value={pctOrganik}
                    onChange={(e) => setPctOrganik(e.target.value)}
                    className="w-full min-h-[44px] pl-3 pr-9 py-2 text-base sm:text-sm font-mono tabular-nums font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-500">%</span>
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-600 space-y-0.5 pt-1 border-t border-slate-200/80">
                  <div className="flex justify-between">
                    <span>Rencana RDKK</span>
                    <span>{formatKg(previewStats.planOrg)}</span>
                  </div>
                  <div className="flex justify-between font-semibold text-slate-900">
                    <span>Hasil Generate</span>
                    <span>
                      {formatKg(previewStats.nextApprovedOrg)}{' '}
                      <span className={previewStats.deltaOrg > 0 ? 'text-emerald-700' : 'text-slate-500'}>
                        ({formatDelta(previewStats.deltaOrg)})
                      </span>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
              <div className="flex-1">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Keterangan Penetapan / Adendum (Opsional)
                </label>
                <input
                  type="text"
                  value={addendumNote}
                  onChange={(e) => setAddendumNote(e.target.value)}
                  placeholder="Contoh: Adendum Tengah Tahun — NPK naik dari 50% menjadi 70%"
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <button
                type="submit"
                disabled={generating}
                className="min-h-[44px] px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-4 h-4 ${generating ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{generating ? 'Memproses...' : 'Generate Kuota dari RDKK'}</span>
              </button>
            </div>
          </form>

          {allocationHistory.length > 0 && (
            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <History className="w-4 h-4 text-slate-500" aria-hidden="true" />
                <span>Riwayat Penetapan & Adendum Persentase</span>
              </div>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-48 overflow-y-auto">
                {allocationHistory.map((h, idx) => {
                  const prev = allocationHistory[idx + 1];
                  const ureaText = prev && prev.pct_urea !== h.pct_urea ? `${prev.pct_urea}% -> ${h.pct_urea}%` : `${h.pct_urea}%`;
                  const npkText = prev && prev.pct_npk !== h.pct_npk ? `${prev.pct_npk}% -> ${h.pct_npk}%` : `${h.pct_npk}%`;
                  const orgText =
                    prev && prev.pct_organik !== h.pct_organik
                      ? `${prev.pct_organik}% -> ${h.pct_organik}%`
                      : `${h.pct_organik}%`;

                  return (
                    <div
                      key={h.id}
                      className="px-3.5 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                    >
                      <div className="space-y-0.5">
                        <p className="font-medium text-slate-900">{h.note}</p>
                        <p className="font-mono text-[11px] text-slate-600">
                          Urea {ureaText} · NPK {npkText} · Organik {orgText}
                        </p>
                      </div>
                      <div className="text-[11px] text-slate-500 sm:text-right shrink-0">
                        <span className="font-medium text-slate-700">{h.operator_name}</span>
                        <span className="mx-1.5">·</span>
                        <span className="font-mono tabular-nums">{formatDateTime(h.created_at)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="font-semibold text-slate-800">Persentase Kuota Pemerintah Aktif:</span>
          <span className="font-mono font-semibold text-emerald-800">
            Urea {allocationSettings.pct_urea}% · NPK {allocationSettings.pct_npk}% · Organik{' '}
            {allocationSettings.pct_organik}%
          </span>
        </div>
      )}

      {/* Filter Toolbar for Approved Quotas */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-6 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama petani, NIK 16 digit, Poktan, atau desa..."
            className="w-full min-h-[44px] pl-9 pr-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>

        <div className="sm:col-span-3">
          <select
            value={poktanFilter}
            onChange={(e) => setPoktanFilter(e.target.value)}
            className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
          >
            <option value="ALL">Semua Poktan</option>
            {poktanOptions.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-3">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
          >
            <option value="ALL">Semua Status Kuota</option>
            <option value="AVAILABLE">Kuota Tersedia</option>
            <option value="EMPTY">Kuota Habis</option>
            <option value="INACTIVE">Status Nonaktif</option>
          </select>
        </div>
      </div>

      {/* Approved Quotas List */}
      {filteredRecipients.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Tidak ada data kuota disetujui yang sesuai filter.
        </div>
      ) : (
        <>
          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {filteredRecipients.map((r) => {
              const remUrea = Math.max(0, r.quota_urea_kg - r.used_urea_kg);
              const remNpk = Math.max(0, r.quota_npk_kg - r.used_npk_kg);
              const remOrg = Math.max(0, r.quota_organik_kg - r.used_organik_kg);
              return (
                <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-slate-900 truncate">{r.full_name}</h3>
                      <p className="text-xs font-mono text-slate-500 mt-0.5">{r.nik}</p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {r.poktan} · {r.village}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-semibold shrink-0 ${
                        r.is_active === 1 ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {r.is_active === 1 ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                    <div>
                      <p className="text-[11px] text-slate-500">Sisa Urea</p>
                      <p className="text-xs font-mono tabular-nums font-bold text-slate-900">{formatKg(remUrea)}</p>
                      <p className="text-[10px] font-mono text-slate-500">ACC {formatKg(r.quota_urea_kg)}</p>
                      {formatSeasonMt(r.plan_urea_mt1_kg, r.plan_urea_mt2_kg, r.plan_urea_mt3_kg) && (
                        <p className="text-[9px] font-mono text-slate-500 mt-0.5 leading-tight">
                          {formatSeasonMt(r.plan_urea_mt1_kg, r.plan_urea_mt2_kg, r.plan_urea_mt3_kg)}
                        </p>
                      )}
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Sisa NPK</p>
                      <p className="text-xs font-mono tabular-nums font-bold text-slate-900">{formatKg(remNpk)}</p>
                      <p className="text-[10px] font-mono text-slate-500">ACC {formatKg(r.quota_npk_kg)}</p>
                      {formatSeasonMt(r.plan_npk_mt1_kg, r.plan_npk_mt2_kg, r.plan_npk_mt3_kg) && (
                        <p className="text-[9px] font-mono text-slate-500 mt-0.5 leading-tight">
                          {formatSeasonMt(r.plan_npk_mt1_kg, r.plan_npk_mt2_kg, r.plan_npk_mt3_kg)}
                        </p>
                      )}
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Sisa Org</p>
                      <p className="text-xs font-mono tabular-nums font-bold text-slate-900">{formatKg(remOrg)}</p>
                      <p className="text-[10px] font-mono text-slate-500">ACC {formatKg(r.quota_organik_kg)}</p>
                      {formatSeasonMt(r.plan_organik_mt1_kg, r.plan_organik_mt2_kg, r.plan_organik_mt3_kg) && (
                        <p className="text-[9px] font-mono text-slate-500 mt-0.5 leading-tight">
                          {formatSeasonMt(r.plan_organik_mt1_kg, r.plan_organik_mt2_kg, r.plan_organik_mt3_kg)}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={r.is_active !== 1}
                      onClick={() => onNavigateToDeduction(r.nik)}
                      className="flex-1 min-h-[44px] px-3 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-semibold rounded-lg transition-colors"
                    >
                      Tebus / Kurangi Kuota
                    </button>
                    {userRole === 'pemilik' && (
                      <button
                        type="button"
                        onClick={() => openEditModal(r)}
                        className="min-h-[44px] px-3 py-2 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
                      >
                        <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Sesuaikan</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Petani & NIK</th>
                    <th className="py-3 px-4">Poktan & Desa</th>
                    <th className="py-3 px-4 text-right">Urea (Sisa / Disetujui)</th>
                    <th className="py-3 px-4 text-right">NPK (Sisa / Disetujui)</th>
                    <th className="py-3 px-4 text-right">Organik (Sisa / Disetujui)</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredRecipients.map((r) => {
                    const remUrea = Math.max(0, r.quota_urea_kg - r.used_urea_kg);
                    const remNpk = Math.max(0, r.quota_npk_kg - r.used_npk_kg);
                    const remOrg = Math.max(0, r.quota_organik_kg - r.used_organik_kg);
                    return (
                      <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3 px-4">
                          <p className="font-semibold text-slate-900">{r.full_name}</p>
                          <p className="text-xs font-mono text-slate-500">{r.nik}</p>
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <p className="font-medium text-slate-800">{r.poktan}</p>
                          <p className="text-slate-500">{r.village}</p>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                          <span className="font-semibold text-slate-900">{formatKg(remUrea)}</span>
                          <span className="text-slate-500"> / {formatKg(r.quota_urea_kg)}</span>
                          <span className="block text-[11px] text-slate-400">RDKK: {formatKg(r.plan_urea_kg)}</span>
                          {formatSeasonMt(r.plan_urea_mt1_kg, r.plan_urea_mt2_kg, r.plan_urea_mt3_kg) && (
                            <span className="block text-[10px] text-slate-500 whitespace-nowrap">
                              {formatSeasonMt(r.plan_urea_mt1_kg, r.plan_urea_mt2_kg, r.plan_urea_mt3_kg)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                          <span className="font-semibold text-slate-900">{formatKg(remNpk)}</span>
                          <span className="text-slate-500"> / {formatKg(r.quota_npk_kg)}</span>
                          <span className="block text-[11px] text-slate-400">RDKK: {formatKg(r.plan_npk_kg)}</span>
                          {formatSeasonMt(r.plan_npk_mt1_kg, r.plan_npk_mt2_kg, r.plan_npk_mt3_kg) && (
                            <span className="block text-[10px] text-slate-500 whitespace-nowrap">
                              {formatSeasonMt(r.plan_npk_mt1_kg, r.plan_npk_mt2_kg, r.plan_npk_mt3_kg)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                          <span className="font-semibold text-slate-900">{formatKg(remOrg)}</span>
                          <span className="text-slate-500"> / {formatKg(r.quota_organik_kg)}</span>
                          <span className="block text-[11px] text-slate-400">
                            RDKK: {formatKg(r.plan_organik_kg)}
                          </span>
                          {formatSeasonMt(r.plan_organik_mt1_kg, r.plan_organik_mt2_kg, r.plan_organik_mt3_kg) && (
                            <span className="block text-[10px] text-slate-500 whitespace-nowrap">
                              {formatSeasonMt(r.plan_organik_mt1_kg, r.plan_organik_mt2_kg, r.plan_organik_mt3_kg)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={r.is_active !== 1}
                              onClick={() => onNavigateToDeduction(r.nik)}
                              className="px-3 py-1.5 text-xs font-semibold text-emerald-700 border border-emerald-200 hover:bg-emerald-50 disabled:opacity-40 rounded-lg transition-colors"
                            >
                              Tebus
                            </button>
                            {userRole === 'pemilik' && (
                              <button
                                type="button"
                                onClick={() => openEditModal(r)}
                                className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 border border-slate-200 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1"
                              >
                                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Sesuaikan</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Individual Approved Quota Override Modal */}
      {editingRecipient && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Sesuaikan Kuota Disetujui</h2>
                <p className="text-xs text-slate-500">
                  {editingRecipient.full_name} ({editingRecipient.nik})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRecipient(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">{editError}</div>
            )}

            <form onSubmit={handleSaveApprovedOverride} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Kuota Urea Disetujui (RDKK: {formatKg(editingRecipient.plan_urea_kg)} · Terpakai:{' '}
                  {formatKg(editingRecipient.used_urea_kg)})
                </label>
                <input
                  type="number"
                  min={editingRecipient.used_urea_kg}
                  required
                  value={editQuotaUrea}
                  onChange={(e) => setEditQuotaUrea(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Kuota NPK Disetujui (RDKK: {formatKg(editingRecipient.plan_npk_kg)} · Terpakai:{' '}
                  {formatKg(editingRecipient.used_npk_kg)})
                </label>
                <input
                  type="number"
                  min={editingRecipient.used_npk_kg}
                  required
                  value={editQuotaNpk}
                  onChange={(e) => setEditQuotaNpk(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Kuota Organik Disetujui (RDKK: {formatKg(editingRecipient.plan_organik_kg)} · Terpakai:{' '}
                  {formatKg(editingRecipient.used_organik_kg)})
                </label>
                <input
                  type="number"
                  min={editingRecipient.used_organik_kg}
                  required
                  value={editQuotaOrganik}
                  onChange={(e) => setEditQuotaOrganik(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingRecipient(null)}
                  className="min-h-[44px] px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="min-h-[44px] px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
                >
                  {editSaving ? 'Menyimpan...' : 'Simpan Kuota'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
