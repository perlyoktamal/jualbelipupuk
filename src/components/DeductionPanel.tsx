import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  FileCheck2,
  Plus,
  Search,
  ShieldAlert,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import type { FertilizerCode, FertilizerStock, PurchaseMode, Recipient, TransactionRecord } from '../types.ts';
import { formatDateTime, formatKg, formatRupiah, formatSeasonMt } from '../utils/format.ts';
import {
  computeSeasonQuotaSnapshot,
  getPlantingSeason,
  sumUsedInSeasonFromTransactions,
  type PlantingSeasonInfo,
} from '../utils/season.ts';

interface DeductionPanelProps {
  token: string;
  recipients: Recipient[];
  stocks: FertilizerStock[];
  transactions: TransactionRecord[];
  preselectedNik?: string;
  onTransactionSuccess: () => void;
}

type ResultModalState =
  | {
      kind: 'success';
      transactions: TransactionRecord[];
      season: PlantingSeasonInfo;
      usedStampedStatement: boolean;
      estimatedTotal: number;
    }
  | {
      kind: 'error';
      code?: string;
      title: string;
      message: string;
      details?: Record<string, any>;
    }
  | null;

type SelectedFertilizerMap = Record<FertilizerCode, { enabled: boolean; quantity: string }>;

const DEFAULT_SELECTED: SelectedFertilizerMap = {
  UREA: { enabled: true, quantity: '50' },
  NPK: { enabled: false, quantity: '50' },
  ORGANIK: { enabled: false, quantity: '40' },
};

export const DeductionPanel: React.FC<DeductionPanelProps> = ({
  token,
  recipients,
  stocks,
  transactions,
  preselectedNik,
  onTransactionSuccess,
}) => {
  const [nikInput, setNikInput] = useState(preselectedNik || '');
  const [verifiedRecipient, setVerifiedRecipient] = useState<Recipient | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);

  const [selectedItems, setSelectedItems] = useState<SelectedFertilizerMap>(DEFAULT_SELECTED);
  const [purchaseMode, setPurchaseMode] = useState<PurchaseMode>('langsung');

  // Proxy, stamped statement & notes fields
  const [proxyName, setProxyName] = useState('');
  const [proxyNik, setProxyNik] = useState('');
  const [proxyRelation, setProxyRelation] = useState('');
  const [hasStampedStatement, setHasStampedStatement] = useState(false);
  const [specialNotes, setSpecialNotes] = useState('');

  const [submitLoading, setSubmitLoading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [completedTxs, setCompletedTxs] = useState<TransactionRecord[]>([]);
  const [resultModal, setResultModal] = useState<ResultModalState>(null);

  const currentSeason = useMemo(() => getPlantingSeason(), []);

  // Keep verified recipient synced with live recipients updates
  useEffect(() => {
    if (verifiedRecipient) {
      const updated = recipients.find((r) => r.nik === verifiedRecipient.nik);
      if (updated) {
        setVerifiedRecipient(updated);
      }
    }
  }, [recipients, verifiedRecipient]);

  // Preselect NIK if navigated from Recipients or Overview
  useEffect(() => {
    if (preselectedNik) {
      setNikInput(preselectedNik);
      void lookupNik(preselectedNik);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectedNik]);

  async function lookupNik(targetNik: string) {
    const clean = targetNik.trim();
    setLookupError(null);
    setCompletedTxs([]);
    setSubmitError(null);

    if (!/^\d{16}$/.test(clean)) {
      setVerifiedRecipient(null);
      setLookupError('NIK harus terdiri dari tepat 16 digit angka.');
      return;
    }

    setLookupLoading(true);
    try {
      const res = await fetch(`/api/recipients/lookup?nik=${encodeURIComponent(clean)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setVerifiedRecipient(null);
        setLookupError(data.error || 'NIK tidak terdaftar sebagai penerima pupuk bersubsidi.');
        return;
      }
      setVerifiedRecipient(data.recipient);
    } catch {
      setLookupError('Gagal memeriksa database penerima.');
    } finally {
      setLookupLoading(false);
    }
  }

  function handleLookupSubmit(e: React.FormEvent) {
    e.preventDefault();
    void lookupNik(nikInput);
  }

  function getRemainingQuota(r: Recipient, code: FertilizerCode): number {
    if (code === 'UREA') return Math.max(0, r.quota_urea_kg - r.used_urea_kg);
    if (code === 'NPK') return Math.max(0, r.quota_npk_kg - r.used_npk_kg);
    return Math.max(0, r.quota_organik_kg - r.used_organik_kg);
  }

  function getTotalQuota(r: Recipient, code: FertilizerCode): number {
    if (code === 'UREA') return r.quota_urea_kg;
    if (code === 'NPK') return r.quota_npk_kg;
    return r.quota_organik_kg;
  }

  function toggleFertilizer(code: FertilizerCode) {
    setSelectedItems((prev) => {
      const current = prev[code];
      const nextEnabled = !current.enabled;
      let nextQty = current.quantity;
      const defaultSak = code === 'ORGANIK' ? 40 : 50;
      if (nextEnabled && (!nextQty || Number(nextQty) <= 0)) {
        const rem = verifiedRecipient ? getRemainingQuota(verifiedRecipient, code) : defaultSak;
        if (code === 'ORGANIK') {
          const maxSakKg = Math.floor(rem / 40) * 40;
          nextQty = String(maxSakKg >= 40 ? Math.min(40, maxSakKg) : 40);
        } else {
          nextQty = String(rem > 0 && rem < 50 ? rem : 50);
        }
      }
      return {
        ...prev,
        [code]: {
          enabled: nextEnabled,
          quantity: nextQty,
        },
      };
    });
  }

  function updateQuantity(code: FertilizerCode, value: string) {
    setSelectedItems((prev) => ({
      ...prev,
      [code]: {
        ...prev[code],
        enabled: true,
        quantity: value,
      },
    }));
  }

  const seasonSnapshots = useMemo(() => {
    const map: Record<FertilizerCode, ReturnType<typeof computeSeasonQuotaSnapshot> | null> = {
      UREA: null,
      NPK: null,
      ORGANIK: null,
    };
    if (!verifiedRecipient) return map;
    for (const code of ['UREA', 'NPK', 'ORGANIK'] as FertilizerCode[]) {
      const usedInMt = sumUsedInSeasonFromTransactions(transactions, verifiedRecipient.id, code, currentSeason);
      map[code] = computeSeasonQuotaSnapshot(verifiedRecipient, code, usedInMt, currentSeason);
    }
    return map;
  }, [verifiedRecipient, transactions, currentSeason]);

  const activeRows = stocks
    .map((stock) => {
      const item = selectedItems[stock.code];
      const qtyNum = Number(item?.quantity) || 0;
      const remainingQuota = verifiedRecipient ? getRemainingQuota(verifiedRecipient, stock.code) : 0;
      const snap = seasonSnapshots[stock.code];
      const exceedsSeason = Boolean(
        snap?.hasSeasonData && qtyNum > snap.mtRemainingKg && qtyNum <= remainingQuota
      );
      const quotaAfter = remainingQuota - qtyNum;
      const stockAfter = stock.stock_kg - qtyNum;
      return {
        stock,
        enabled: Boolean(item?.enabled),
        quantity: item?.quantity ?? '0',
        qtyNum,
        remainingQuota,
        seasonSnapshot: snap,
        exceedsSeason,
        quotaAfter,
        stockAfter,
        estimatedValue: qtyNum * stock.price_per_kg,
      };
    })
    .filter((row) => row.enabled);

  const anyExceedsSeason = activeRows.some((row) => row.exceedsSeason);
  const totalKgSelected = activeRows.reduce((sum, row) => sum + row.qtyNum, 0);
  const totalEstimatedValue = activeRows.reduce((sum, row) => sum + row.estimatedValue, 0);

  const proxyRequirementsMet =
    purchaseMode === 'langsung' ||
    (proxyName.trim().length >= 2 &&
      (proxyNik.trim().length === 0 || /^\d{16}$/.test(proxyNik.trim())) &&
      proxyRelation.trim().length >= 2);

  // Keep button enabled once farmer + items + proxy basics are set, so quota/MT/stock violations open the failure popup
  const canSubmit =
    Boolean(verifiedRecipient) &&
    verifiedRecipient?.is_active === 1 &&
    activeRows.length > 0 &&
    proxyRequirementsMet &&
    !submitLoading;

  async function handleProcessTransaction(e: React.FormEvent) {
    e.preventDefault();
    if (!verifiedRecipient || activeRows.length === 0) return;

    setSubmitError(null);
    setSubmitLoading(true);
    try {
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          recipient_nik: verifiedRecipient.nik,
          items: activeRows.map((row) => ({
            fertilizer_code: row.stock.code,
            quantity_kg: row.qtyNum,
          })),
          purchase_mode: purchaseMode,
          proxy_name: purchaseMode === 'diwakilkan' ? proxyName : null,
          proxy_nik: purchaseMode === 'diwakilkan' && proxyNik.trim() ? proxyNik.trim() : null,
          proxy_relation: purchaseMode === 'diwakilkan' ? proxyRelation : null,
          special_notes: specialNotes,
          has_stamped_statement: hasStampedStatement,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Gagal memproses pengurangan kuota.';
        setSubmitError(msg);
        let title = 'Penebusan Gagal';
        if (data.code === 'SEASON_QUOTA_EXCEEDED') title = 'Kuota Musim Tanam Tidak Cukup';
        else if (data.code === 'ANNUAL_QUOTA_EXCEEDED') title = 'Kuota Tahunan Tidak Cukup';
        else if (data.code === 'INSUFFICIENT_STOCK') title = 'Stok Gudang Tidak Cukup';
        setResultModal({
          kind: 'error',
          code: data.code,
          title,
          message: msg,
          details: data.details,
        });
        return;
      }

      const savedList: TransactionRecord[] = Array.isArray(data.transactions)
        ? data.transactions
        : data.transaction
          ? [data.transaction]
          : [];
      const estTotal = savedList.reduce((sum, tx) => {
        const st = stocks.find((s) => s.code === tx.fertilizer_code);
        return sum + tx.quantity_kg * (st?.price_per_kg ?? 0);
      }, 0);
      setCompletedTxs(savedList);
      setResultModal({
        kind: 'success',
        transactions: savedList,
        season: data.season || currentSeason,
        usedStampedStatement: Boolean(data.usedStampedStatement),
        estimatedTotal: estTotal,
      });
      setProxyName('');
      setProxyNik('');
      setProxyRelation('');
      setHasStampedStatement(false);
      setSpecialNotes('');
      onTransactionSuccess();
    } catch {
      const msg = 'Gagal terhubung ke server saat memproses penebusan.';
      setSubmitError(msg);
      setResultModal({
        kind: 'error',
        title: 'Koneksi Gagal',
        message: msg,
      });
    } finally {
      setSubmitLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Penebusan & Pengurangan Kuota</h1>
          <p className="text-sm text-slate-600 mt-1">
            Verifikasi NIK petani terdaftar terlebih dahulu, lalu pilih satu atau beberapa jenis pupuk sekaligus dalam
            satu kali penebusan.
          </p>
        </div>

        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 flex items-center gap-2.5 shrink-0">
          <CalendarDays className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
          <div className="text-xs leading-tight">
            <p className="font-semibold text-emerald-950">Musim Tanam Aktif: {currentSeason.label}</p>
            <p className="text-emerald-800">MT 1 Jan–Apr · MT 2 Mei–Agt · MT 3 Sep–Des</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: NIK Verification & Farmer Quota Profile */}
        <section className="lg:col-span-5 space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">1. Verifikasi NIK Penerima</h2>

            <form onSubmit={handleLookupSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Nomor Induk Kependudukan (NIK 16 Digit)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    maxLength={16}
                    value={nikInput}
                    onChange={(e) => setNikInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="Contoh: 3302141205780001"
                    className="flex-1 min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <button
                    type="submit"
                    disabled={lookupLoading}
                    className="min-h-[44px] px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Search className="w-4 h-4" aria-hidden="true" />
                    <span>{lookupLoading ? 'Cek...' : 'Periksa'}</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Atau pilih cepat dari daftar penerima:
                </label>
                <select
                  value={verifiedRecipient?.nik || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val) {
                      setNikInput(val);
                      void lookupNik(val);
                    }
                  }}
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                >
                  <option value="">-- Pilih Petani Terdaftar --</option>
                  {recipients.map((r) => (
                    <option key={r.id} value={r.nik}>
                      {r.full_name} ({r.nik}) — {r.poktan}
                    </option>
                  ))}
                </select>
              </div>
            </form>

            {lookupError && (
              <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5">
                <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="text-sm text-red-800">
                  <p className="font-semibold">Akses Pembelian Ditolak</p>
                  <p className="mt-0.5">{lookupError}</p>
                </div>
              </div>
            )}

            {verifiedRecipient && (
              <div className="border-t border-slate-200 pt-4 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-emerald-700">Penerima Terverifikasi</p>
                    <h3 className="text-lg font-bold text-slate-900 mt-0.5">{verifiedRecipient.full_name}</h3>
                    <p className="text-xs font-mono text-slate-500">{verifiedRecipient.nik}</p>
                  </div>
                  <span
                    className={`text-xs font-semibold ${
                      verifiedRecipient.is_active === 1 ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {verifiedRecipient.is_active === 1 ? 'Aktif' : 'Nonaktif'}
                  </span>
                </div>

                <dl className="grid grid-cols-2 gap-3 text-xs border-y border-slate-100 py-3">
                  <div>
                    <dt className="text-slate-500">Kelompok Tani</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5">{verifiedRecipient.poktan}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Desa / Dusun</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5">{verifiedRecipient.village}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Komoditas</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5">{verifiedRecipient.commodity}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Luas Lahan</dt>
                    <dd className="font-mono font-semibold text-slate-900 mt-0.5">{verifiedRecipient.land_area_ha} Ha</dd>
                  </div>
                </dl>

                <div className="space-y-2.5">
                  <p className="text-xs font-semibold text-slate-700">Sisa Kuota Tersedia</p>
                  {(['UREA', 'NPK', 'ORGANIK'] as FertilizerCode[]).map((code) => {
                    const rem = getRemainingQuota(verifiedRecipient, code);
                    const tot = getTotalQuota(verifiedRecipient, code);
                    const pct = tot > 0 ? Math.min(100, Math.round((rem / tot) * 100)) : 0;
                    const mtText =
                      code === 'UREA'
                        ? formatSeasonMt(
                            verifiedRecipient.plan_urea_mt1_kg,
                            verifiedRecipient.plan_urea_mt2_kg,
                            verifiedRecipient.plan_urea_mt3_kg
                          )
                        : code === 'NPK'
                          ? formatSeasonMt(
                              verifiedRecipient.plan_npk_mt1_kg,
                              verifiedRecipient.plan_npk_mt2_kg,
                              verifiedRecipient.plan_npk_mt3_kg
                            )
                          : formatSeasonMt(
                              verifiedRecipient.plan_organik_mt1_kg,
                              verifiedRecipient.plan_organik_mt2_kg,
                              verifiedRecipient.plan_organik_mt3_kg
                            );
                    return (
                      <div key={code} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-medium text-slate-700">{code}</span>
                          <span className="font-mono tabular-nums font-semibold text-slate-900">
                            {formatKg(rem)} / {formatKg(tot)}
                          </span>
                        </div>
                        <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              rem <= 0 ? 'bg-red-500' : pct <= 25 ? 'bg-amber-500' : 'bg-emerald-600'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        {mtText && (
                          <p className="text-[11px] font-mono text-slate-500">
                            Jadwal RDKK (kg): {mtText}
                          </p>
                        )}
                      </div>
                    );
                  })}

                  {(formatSeasonMt(
                    verifiedRecipient.plan_urea_mt1_kg,
                    verifiedRecipient.plan_urea_mt2_kg,
                    verifiedRecipient.plan_urea_mt3_kg
                  ) ||
                    formatSeasonMt(
                      verifiedRecipient.plan_npk_mt1_kg,
                      verifiedRecipient.plan_npk_mt2_kg,
                      verifiedRecipient.plan_npk_mt3_kg
                    ) ||
                    formatSeasonMt(
                      verifiedRecipient.plan_organik_mt1_kg,
                      verifiedRecipient.plan_organik_mt2_kg,
                      verifiedRecipient.plan_organik_mt3_kg
                    )) && (
                    <div className="mt-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2 text-[11px] text-amber-900">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        Penebusan di luar jadwal musim tanam (MT) wajib disertai <strong>surat pernyataan bermeterai</strong>.
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Multi-Fertilizer Selection & Quota Deduction Form */}
        <section className="lg:col-span-7 space-y-5">
          {completedTxs.length > 0 && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" aria-hidden="true" />
                  <div>
                    <h3 className="text-base font-bold text-emerald-950">
                      Penebusan Berhasil ({completedTxs.length} Jenis Pupuk) & Stok Diperbarui
                    </h3>
                    <p className="text-xs font-mono text-emerald-800">
                      {completedTxs.length === 1
                        ? `No. Struk: ${completedTxs[0].receipt_no}`
                        : `No. Struk: ${completedTxs.map((t) => t.receipt_no).join(', ')}`}{' '}
                      · {formatDateTime(completedTxs[0].created_at)}
                    </p>
                  </div>
                </div>
              </div>

              <div className="border-t border-emerald-200/70 pt-3 space-y-2 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <span className="text-emerald-800">Penerima</span>
                    <p className="font-semibold text-emerald-950 mt-0.5">{completedTxs[0].recipient_name}</p>
                  </div>
                  <div>
                    <span className="text-emerald-800">Metode</span>
                    <p className="font-semibold text-emerald-950 mt-0.5">
                      {completedTxs[0].purchase_mode === 'diwakilkan'
                        ? `Diwakilkan (${completedTxs[0].proxy_name})`
                        : 'Langsung'}
                    </p>
                  </div>
                  <div>
                    <span className="text-emerald-800">Petugas Jaga</span>
                    <p className="font-semibold text-emerald-950 mt-0.5">{completedTxs[0].operator_name}</p>
                  </div>
                </div>

                <div className="pt-2 border-t border-emerald-200/70 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono font-semibold text-emerald-950">
                    {completedTxs.map((tx) => (
                      <span key={tx.id}>
                        {tx.fertilizer_code}: {formatKg(tx.quantity_kg)}
                      </span>
                    ))}
                  </div>
                  <span className="font-mono font-bold text-emerald-950">
                    Total: {formatKg(completedTxs.reduce((s, t) => s + t.quantity_kg, 0))}
                  </span>
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleProcessTransaction} className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">2. Pilih Jenis & Jumlah Pupuk</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Anda dapat memilih 1, 2, atau 3 jenis pupuk sekaligus dalam satu penebusan.
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                {activeRows.length} jenis dipilih
              </span>
            </div>

            {submitError && (
              <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
                {submitError}
              </div>
            )}

            {/* Multi-Fertilizer Selection Rows */}
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
              {stocks.map((stock) => {
                const isOrganik = stock.code === 'ORGANIK';
                const state = selectedItems[stock.code] || { enabled: false, quantity: isOrganik ? '40' : '50' };
                const qtyNum = Number(state.quantity) || 0;
                const remainingQuota = verifiedRecipient ? getRemainingQuota(verifiedRecipient, stock.code) : 0;
                const quotaAfter = remainingQuota - qtyNum;
                const stockAfter = stock.stock_kg - qtyNum;
                const invalidOrganikMultiple =
                  isOrganik && state.enabled && qtyNum > 0 && (!Number.isInteger(qtyNum) || qtyNum % 40 !== 0);
                const presets = isOrganik ? [40, 80, 120, 160] : [25, 50, 100, 150];
                const maxValidQty = isOrganik ? Math.floor(remainingQuota / 40) * 40 : remainingQuota;

                return (
                  <div
                    key={stock.id}
                    className={`p-4 space-y-3 transition-colors ${state.enabled ? 'bg-emerald-50/40' : 'bg-white'}`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <h3 className="text-sm font-bold text-slate-900">{stock.name}</h3>
                          <span className="text-xs font-mono text-slate-500">
                            {stock.code} · {formatRupiah(stock.price_per_kg)}/kg
                            {isOrganik ? ' (40 kg/sak)' : ''}
                          </span>
                        </div>
                        <p className="text-xs font-mono tabular-nums text-slate-600 mt-0.5">
                          Stok Gudang: {formatKg(stock.stock_kg)}
                          {verifiedRecipient && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className={remainingQuota <= 0 ? 'text-red-600 font-semibold' : 'text-slate-700 font-semibold'}>
                                Sisa Kuota Petani: {formatKg(remainingQuota)}
                              </span>
                            </>
                          )}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleFertilizer(stock.code)}
                        className={`min-h-[44px] px-4 py-2 text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
                          state.enabled
                            ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                            : 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        {state.enabled ? (
                          <>
                            <Check className="w-4 h-4" aria-hidden="true" />
                            <span>Dipilih</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-4 h-4" aria-hidden="true" />
                            <span>Pilih Pupuk</span>
                          </>
                        )}
                      </button>
                    </div>

                    {state.enabled && (
                      <div className="pt-3 border-t border-slate-200/80 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                          <div className="sm:col-span-5">
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              Jumlah {stock.code} (kg){isOrganik ? ' · Kelipatan 40 kg' : ''}
                            </label>
                            <input
                              type="number"
                              min={isOrganik ? 40 : 1}
                              max={5000}
                              step={isOrganik ? 40 : 1}
                              required={state.enabled}
                              value={state.quantity}
                              onChange={(e) => updateQuantity(stock.code, e.target.value)}
                              className={`w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono tabular-nums bg-white border rounded-lg focus:outline-none focus:ring-2 ${
                                invalidOrganikMultiple
                                  ? 'border-red-400 focus:ring-red-500'
                                  : 'border-slate-300 focus:ring-emerald-600'
                              }`}
                            />
                          </div>

                          <div className="sm:col-span-7 flex flex-wrap items-center gap-2">
                            {presets.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => updateQuantity(stock.code, String(preset))}
                                className="min-h-[40px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 hover:bg-slate-100 rounded-md text-slate-700 transition-colors whitespace-nowrap"
                              >
                                {preset} kg{isOrganik ? ` (${preset / 40} sak)` : ''}
                              </button>
                            ))}
                            {verifiedRecipient && maxValidQty > 0 && (
                              <button
                                type="button"
                                onClick={() => updateQuantity(stock.code, String(maxValidQty))}
                                className="min-h-[40px] px-3 py-1.5 text-xs font-mono bg-white border border-emerald-200 hover:bg-emerald-50 rounded-md text-emerald-800 transition-colors whitespace-nowrap"
                              >
                                Maks ({maxValidQty} kg)
                              </button>
                            )}
                          </div>
                        </div>

                        {invalidOrganikMultiple && (
                          <p role="alert" className="text-xs font-medium text-red-700">
                            Petroganik hanya dijual per sak (40 kg). Masukkan kelipatan 40 kg (40, 80, 120, dst.).
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
                          {verifiedRecipient && (
                            <span
                              className={`font-mono tabular-nums ${
                                quotaAfter < 0 ? 'text-red-600 font-semibold' : 'text-slate-600'
                              }`}
                            >
                              Sisa kuota tahunan:{' '}
                              <strong>{quotaAfter < 0 ? 'Melebihi kuota!' : formatKg(quotaAfter)}</strong>
                            </span>
                          )}
                          {verifiedRecipient && seasonSnapshots[stock.code]?.hasSeasonData && (
                            <span
                              className={`font-mono tabular-nums ${
                                qtyNum > (seasonSnapshots[stock.code]?.mtRemainingKg ?? 0)
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-emerald-800'
                              }`}
                            >
                              Sisa {currentSeason.code} ({currentSeason.shortMonths}):{' '}
                              <strong>{formatKg(seasonSnapshots[stock.code]?.mtRemainingKg ?? 0)}</strong>
                            </span>
                          )}
                          <span
                            className={`font-mono tabular-nums ${
                              stockAfter < 0 ? 'text-red-600 font-semibold' : 'text-slate-600'
                            }`}
                          >
                            Sisa stok gudang:{' '}
                            <strong>{stockAfter < 0 ? 'Stok kurang!' : formatKg(stockAfter)}</strong>
                          </span>
                          <span className="font-mono tabular-nums text-slate-700">
                            Subtotal HET: <strong>{formatRupiah(qtyNum * stock.price_per_kg)}</strong>
                            {isOrganik && qtyNum > 0 && Number.isInteger(qtyNum) && qtyNum % 40 === 0
                              ? ` (${qtyNum / 40} sak)`
                              : ''}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Live Combined Total Summary */}
            {activeRows.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                <div>
                  <span className="text-slate-500">Pupuk Dipilih</span>
                  <p className="text-sm font-bold text-slate-900 mt-0.5">
                    {activeRows.map((r) => r.stock.code).join(' + ')}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Total Berat Penebusan</span>
                  <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {formatKg(totalKgSelected)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Total Estimasi Nilai HET</span>
                  <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {formatRupiah(totalEstimatedValue)}
                  </p>
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                Pilih minimal 1 jenis pupuk di atas untuk melanjutkan penebusan.
              </div>
            )}

            {/* Purchase Mode Switch */}
            <div className="space-y-2 border-t border-slate-200 pt-4">
              <label className="block text-xs font-medium text-slate-700">Status Pengambil Pupuk</label>
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setPurchaseMode('langsung')}
                  className={`min-h-[44px] px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 ${
                    purchaseMode === 'langsung'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <UserCheck className="w-4 h-4" aria-hidden="true" />
                  <span>Diambil Penerima Asli</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPurchaseMode('diwakilkan')}
                  className={`min-h-[44px] px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 ${
                    purchaseMode === 'diwakilkan'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                  <span>Diwakilkan</span>
                </button>
              </div>
            </div>

            {/* Proxy Details & Notes */}
            <div className="space-y-4">
              {purchaseMode === 'diwakilkan' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Nama Lengkap Wakil *</label>
                    <input
                      type="text"
                      required
                      value={proxyName}
                      onChange={(e) => setProxyName(e.target.value)}
                      placeholder="Nama lengkap pengambil"
                      className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">NIK Wakil (Opsional)</label>
                    <input
                      type="text"
                      maxLength={16}
                      value={proxyNik}
                      onChange={(e) => setProxyNik(e.target.value.replace(/\D/g, ''))}
                      placeholder="Opsional (16 digit jika ada)"
                      className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Hubungan Keluarga *</label>
                    <input
                      type="text"
                      required
                      value={proxyRelation}
                      onChange={(e) => setProxyRelation(e.target.value)}
                      placeholder="Contoh: Anak Kandung / Istri / Saudara"
                      className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                </div>
              )}

              {verifiedRecipient && anyExceedsSeason && (
                <label className="flex items-start gap-2.5 p-3.5 rounded-lg bg-amber-50 border border-amber-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hasStampedStatement}
                    onChange={(e) => setHasStampedStatement(e.target.checked)}
                    className="h-4 w-4 mt-0.5 rounded border-amber-400 text-amber-700"
                  />
                  <span className="text-xs text-amber-950 leading-relaxed">
                    <strong>Tebus di luar kuota {currentSeason.code} ({currentSeason.shortMonths}):</strong> Petani telah
                    menyerahkan <strong>surat pernyataan bermeterai</strong>.
                  </span>
                </label>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Catatan (Opsional)</label>
                <textarea
                  rows={2}
                  value={specialNotes}
                  onChange={(e) => setSpecialNotes(e.target.value)}
                  placeholder="Contoh: Penerima asli sedang sakit, diambil oleh keluarga."
                  className="w-full px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>

            {!verifiedRecipient && (
              <div className="flex items-center gap-2 text-xs text-amber-700">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Silakan verifikasi NIK penerima pada panel sebelah kiri sebelum memproses transaksi.</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="submit"
                disabled={!canSubmit}
                className="w-full sm:w-auto min-h-[48px] px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap"
              >
                {submitLoading
                  ? 'Menyimpan Transaksi...'
                  : activeRows.length > 1
                    ? `Proses ${activeRows.length} Jenis Pupuk & Kurangi Kuota`
                    : 'Proses & Kurangi Kuota'}
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Result Notification Popup Modal (Success / Failure) */}
      {resultModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="deduction-result-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 overflow-hidden shadow-xl">
            {resultModal.kind === 'success' ? (
              <div className="p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
                      <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 id="deduction-result-modal-title" className="text-lg font-bold text-slate-900">
                        Penebusan Berhasil
                      </h3>
                      <p className="text-xs font-mono text-slate-500">{resultModal.season.label}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setResultModal(null)}
                    aria-label="Tutup notifikasi"
                    className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs space-y-2.5">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Petani Penerima</span>
                    <span className="font-semibold text-slate-900 text-right">
                      {resultModal.transactions[0]?.recipient_name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">NIK</span>
                    <span className="font-mono text-slate-800">{resultModal.transactions[0]?.recipient_nik}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">No. Struk</span>
                    <span className="font-mono text-slate-800 text-right">
                      {resultModal.transactions.map((t) => t.receipt_no).join(', ')}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-slate-200 space-y-1.5">
                    {resultModal.transactions.map((t) => (
                      <div key={t.id} className="flex justify-between font-mono text-slate-900">
                        <span>{t.fertilizer_name}</span>
                        <span className="font-bold">{formatKg(t.quantity_kg)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="pt-2 border-t border-slate-200 flex justify-between font-mono text-sm font-bold text-emerald-800">
                    <span>Total Estimasi HET</span>
                    <span>{formatRupiah(resultModal.estimatedTotal)}</span>
                  </div>
                </div>

                {resultModal.usedStampedStatement && (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    Dicatat sebagai penebusan lintas musim tanam dengan <strong>surat pernyataan bermeterai</strong>.
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setResultModal(null)}
                  className="w-full min-h-[46px] px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors"
                >
                  Tutup & Selesai
                </button>
              </div>
            ) : (
              <div className="p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-full bg-red-50 border border-red-200 flex items-center justify-center text-red-600 shrink-0">
                      <XCircle className="w-6 h-6" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 id="deduction-result-modal-title" className="text-lg font-bold text-slate-900">
                        {resultModal.title}
                      </h3>
                      <p className="text-xs font-mono text-slate-500">
                        {resultModal.details?.season_label || currentSeason.label}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setResultModal(null)}
                    aria-label="Tutup notifikasi"
                    className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900 leading-relaxed">
                  {resultModal.message}
                </div>

                {resultModal.code === 'SEASON_QUOTA_EXCEEDED' && resultModal.details && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs font-mono space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">Pupuk</span>
                      <span className="font-bold text-slate-900">{resultModal.details.fertilizer_code}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">Alokasi {resultModal.details.season_code}</span>
                      <span className="text-slate-900">{formatKg(Number(resultModal.details.mt_approved_kg) || 0)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">Sudah Ditebus ({resultModal.details.season_code})</span>
                      <span className="text-slate-900">{formatKg(Number(resultModal.details.mt_used_kg) || 0)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">Sisa Kuota {resultModal.details.season_code}</span>
                      <span className="font-bold text-red-700">
                        {formatKg(Number(resultModal.details.mt_remaining_kg) || 0)}
                      </span>
                    </div>
                    <div className="flex justify-between pt-1.5 border-t border-slate-200">
                      <span className="text-slate-500 font-sans">Jumlah Diminta</span>
                      <span className="font-bold text-slate-900">
                        {formatKg(Number(resultModal.details.requested_kg) || 0)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">Sisa Kuota Tahunan</span>
                      <span className="text-emerald-700 font-semibold">
                        {formatKg(Number(resultModal.details.annual_remaining_kg) || 0)}
                      </span>
                    </div>
                  </div>
                )}

                {resultModal.code === 'SEASON_QUOTA_EXCEEDED' && (
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Jika petani membawa <strong>surat pernyataan bermeterai</strong> untuk tebus di luar musim tanam,
                    centang kotak persetujuan bermeterai di formulir lalu proses ulang.
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => setResultModal(null)}
                  className="w-full min-h-[46px] px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg transition-colors"
                >
                  Tutup & Perbaiki Jumlah
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
