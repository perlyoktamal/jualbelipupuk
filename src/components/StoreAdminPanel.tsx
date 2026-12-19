import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Globe, KeyRound, PackagePlus, Receipt, Search, Store, Tag, Trash2, UserPlus, Wifi, X } from 'lucide-react';
import type { AuthUser, DashboardPayload, DistributorRestockRecord, FertilizerCode, StaffMember } from '../types.ts';
import { formatDateTime, formatKg, formatRupiah } from '../utils/format.ts';

interface StoreAdminPanelProps {
  token: string;
  authUser: AuthUser;
  data: DashboardPayload;
  onAuthUpdated: (token: string, user: AuthUser) => void;
  onRefresh: () => void;
}

export const StoreAdminPanel: React.FC<StoreAdminPanelProps> = ({
  token,
  authUser,
  data,
  onAuthUpdated,
  onRefresh,
}) => {
  const [lanInfo, setLanInfo] = useState<{ port: number; lanUrls: string[] } | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/server-info', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        if (active && info) setLanInfo(info);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token]);
  // Store settings
  const [storeName, setStoreName] = useState(data.storeName);
  const [storeCode, setStoreCode] = useState(data.storeCode);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);

  // Stock mode: distributor restock (with Nota/DO) vs manual correction
  const [stockTab, setStockTab] = useState<'distributor' | 'adjust'>('distributor');

  // Distributor restock form
  const [notaNumber, setNotaNumber] = useState('');
  const [notaDate, setNotaDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [restockUrea, setRestockUrea] = useState('0');
  const [restockNpk, setRestockNpk] = useState('0');
  const [restockOrganik, setRestockOrganik] = useState('0');
  const [restockNotes, setRestockNotes] = useState('');
  const [restockSearch, setRestockSearch] = useState('');

  // Manual stock adjustment
  const [fertilizerCode, setFertilizerCode] = useState<FertilizerCode>('UREA');
  const [deltaKg, setDeltaKg] = useState('500');
  const [stockReason, setStockReason] = useState('Koreksi stok fisik hasil opname gudang');
  const [stockMsg, setStockMsg] = useState<string | null>(null);

  // Owner account & password form
  const ownerFromStaff = data.staff.find((s) => s.role === 'pemilik');
  const [ownerFullName, setOwnerFullName] = useState(ownerFromStaff?.full_name || authUser.full_name);
  const [ownerUsername, setOwnerUsername] = useState(ownerFromStaff?.username || authUser.username);
  const [ownerCurrentPassword, setOwnerCurrentPassword] = useState('');
  const [ownerNewPassword, setOwnerNewPassword] = useState('');
  const [ownerConfirmPassword, setOwnerConfirmPassword] = useState('');
  const [ownerMsg, setOwnerMsg] = useState<string | null>(null);

  // Clerk password reset modal
  const [resetClerkTarget, setResetClerkTarget] = useState<StaffMember | null>(null);
  const [resetClerkPassword, setResetClerkPassword] = useState('');
  const [resetClerkError, setResetClerkError] = useState<string | null>(null);
  const [resettingClerkPw, setResettingClerkPw] = useState(false);

  // Annual RDKK reset modal
  const [showResetRdkkModal, setShowResetRdkkModal] = useState(false);
  const [resetRdkkPassword, setResetRdkkPassword] = useState('');
  const [resetRdkkConfirm, setResetRdkkConfirm] = useState('');
  const [resetAllocPct, setResetAllocPct] = useState(true);
  const [clearStockLogs, setClearStockLogs] = useState(false);
  const [resetRdkkError, setResetRdkkError] = useState<string | null>(null);
  const [resetRdkkSuccess, setResetRdkkSuccess] = useState<string | null>(null);
  const [resettingRdkk, setResettingRdkk] = useState(false);

  // New clerk form
  const [clerkName, setClerkName] = useState('');
  const [clerkUsername, setClerkUsername] = useState('');
  const [clerkNik, setClerkNik] = useState('');
  const [clerkPassword, setClerkPassword] = useState('');
  const [staffMsg, setStaffMsg] = useState<string | null>(null);

  // HET prices per kg
  const [hetPrices, setHetPrices] = useState<Record<FertilizerCode, string>>({
    UREA: String(data.stocks.find((s) => s.code === 'UREA')?.price_per_kg ?? 2250),
    NPK: String(data.stocks.find((s) => s.code === 'NPK')?.price_per_kg ?? 2300),
    ORGANIK: String(data.stocks.find((s) => s.code === 'ORGANIK')?.price_per_kg ?? 800),
  });
  const [hetMsg, setHetMsg] = useState<string | null>(null);

  useEffect(() => {
    setHetPrices({
      UREA: String(data.stocks.find((s) => s.code === 'UREA')?.price_per_kg ?? 2250),
      NPK: String(data.stocks.find((s) => s.code === 'NPK')?.price_per_kg ?? 2300),
      ORGANIK: String(data.stocks.find((s) => s.code === 'ORGANIK')?.price_per_kg ?? 800),
    });
  }, [data.stocks]);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [cancelRestock, setCancelRestock] = useState<DistributorRestockRecord | null>(null);
  const [cancellingRestock, setCancellingRestock] = useState(false);
  const [cancelRestockError, setCancelRestockError] = useState<string | null>(null);

  async function handleConfirmCancelRestock() {
    if (!cancelRestock) return;
    setCancelRestockError(null);
    setCancellingRestock(true);
    try {
      const res = await fetch(`/api/stocks/restock/${cancelRestock.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const out = await res.json();
      if (!res.ok) {
        setCancelRestockError(out.error || 'Gagal membatalkan nota distributor.');
        return;
      }
      setStockMsg(`Nota ${cancelRestock.nota_number} dibatalkan dan stok gudang disesuaikan kembali.`);
      setCancelRestock(null);
      onRefresh();
    } catch {
      setCancelRestockError('Gagal terhubung ke server.');
    } finally {
      setCancellingRestock(false);
    }
  }

  async function handleSaveHetPrices(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setHetMsg(null);
    setBusy(true);
    try {
      const res = await fetch('/api/stocks/prices', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          prices: {
            UREA: Number(hetPrices.UREA),
            NPK: Number(hetPrices.NPK),
            ORGANIK: Number(hetPrices.ORGANIK),
          },
        }),
      });
      const out = await res.json();
      if (!res.ok) {
        setError(out.error || 'Gagal memperbarui harga HET.');
        return;
      }
      setHetMsg('Harga HET berhasil diperbarui dan langsung berlaku di seluruh tampilan.');
      onRefresh();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSettingsMsg(null);
    setBusy(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ store_name: storeName, store_code: storeCode }),
      });
      const out = await res.json();
      if (!res.ok) {
        setError(out.error || 'Gagal menyimpan profil kios.');
        return;
      }
      setSettingsMsg('Identitas kios berhasil diperbarui.');
      onRefresh();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  const restockTotalKg =
    (Number(restockUrea) || 0) + (Number(restockNpk) || 0) + (Number(restockOrganik) || 0);

  const filteredRestocks = useMemo(() => {
    const q = restockSearch.trim().toLowerCase();
    const list = data.distributorRestocks ?? [];
    if (!q) return list;
    return list.filter(
      (r) =>
        r.nota_number.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q) ||
        r.operator_name.toLowerCase().includes(q) ||
        r.nota_date.includes(q)
    );
  }, [data.distributorRestocks, restockSearch]);

  async function handleDistributorRestock(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStockMsg(null);
    setBusy(true);
    try {
      const res = await fetch('/api/stocks/restock', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          nota_number: notaNumber,
          nota_date: notaDate,
          urea_kg: Number(restockUrea) || 0,
          npk_kg: Number(restockNpk) || 0,
          organik_kg: Number(restockOrganik) || 0,
          notes: restockNotes,
        }),
      });
      const out = await res.json();
      if (!res.ok) {
        setError(out.error || 'Gagal mencatat penebusan stok ke distributor.');
        return;
      }
      setStockMsg(
        `Nota ${out.restock.nota_number} berhasil dicatat (+${formatKg(out.restock.total_kg)}) dan stok gudang otomatis bertambah.`
      );
      setNotaNumber('');
      setRestockUrea('0');
      setRestockNpk('0');
      setRestockOrganik('0');
      setRestockNotes('');
      onRefresh();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAdjustStock(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStockMsg(null);
    setBusy(true);
    try {
      const res = await fetch('/api/stocks/adjust', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fertilizer_code: fertilizerCode,
          delta_kg: Number(deltaKg),
          reason: stockReason,
        }),
      });
      const out = await res.json();
      if (!res.ok) {
        setError(out.error || 'Gagal memperbarui stok.');
        return;
      }
      setStockMsg('Stok gudang diperbarui dan tersinkron secara real-time.');
      onRefresh();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddClerk(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStaffMsg(null);
    setBusy(true);
    try {
      const res = await fetch('/api/staff', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          full_name: clerkName,
          username: clerkUsername,
          nik: clerkNik,
          password: clerkPassword,
        }),
      });
      const out = await res.json();
      if (!res.ok) {
        setError(out.error || 'Gagal menambahkan petugas jaga.');
        return;
      }
      setClerkName('');
      setClerkUsername('');
      setClerkNik('');
      setClerkPassword('');
      setStaffMsg('Akun penjaga toko berhasil dibuat.');
      onRefresh();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateOwnerAccount(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setOwnerMsg(null);

    if (ownerNewPassword && ownerNewPassword !== ownerConfirmPassword) {
      setError('Konfirmasi kata sandi baru tidak sama.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/auth/owner-profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          full_name: ownerFullName,
          username: ownerUsername,
          current_password: ownerCurrentPassword,
          new_password: ownerNewPassword || undefined,
        }),
      });
      const out = await res.json();
      if (!res.ok) {
        setError(out.error || 'Gagal memperbarui akun pemilik.');
        return;
      }
      onAuthUpdated(out.token, out.user);
      setOwnerCurrentPassword('');
      setOwnerNewPassword('');
      setOwnerConfirmPassword('');
      setOwnerMsg(
        ownerNewPassword
          ? 'Profil dan kata sandi pemilik berhasil diperbarui.'
          : 'Profil dan username pemilik berhasil diperbarui.'
      );
      onRefresh();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResetClerkPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetClerkTarget) return;
    setResetClerkError(null);
    setResettingClerkPw(true);
    try {
      const res = await fetch(`/api/staff/${resetClerkTarget.id}/password`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ password: resetClerkPassword }),
      });
      const out = await res.json();
      if (!res.ok) {
        setResetClerkError(out.error || 'Gagal mengubah kata sandi petugas.');
        return;
      }
      setStaffMsg(`Kata sandi untuk petugas @${resetClerkTarget.username} berhasil diperbarui.`);
      setResetClerkTarget(null);
      setResetClerkPassword('');
      onRefresh();
    } catch {
      setResetClerkError('Gagal terhubung ke server.');
    } finally {
      setResettingClerkPw(false);
    }
  }

  async function handleResetRdkk(e: React.FormEvent) {
    e.preventDefault();
    setResetRdkkError(null);
    setResettingRdkk(true);
    try {
      const res = await fetch('/api/admin/reset-rdkk', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          current_password: resetRdkkPassword,
          confirm_text: resetRdkkConfirm,
          reset_allocation_pct: resetAllocPct,
          include_stock_logs: clearStockLogs,
        }),
      });
      const result = await res.json();
      if (!res.ok) {
        setResetRdkkError(result.error || 'Gagal menghapus seluruh data RDKK.');
        return;
      }
      setShowResetRdkkModal(false);
      setResetRdkkPassword('');
      setResetRdkkConfirm('');
      const extraStock = clearStockLogs
        ? `, ${result.deletedRestocks} nota distributor, dan ${result.deletedMovements} riwayat stok`
        : '';
      setResetRdkkSuccess(
        `Reset tahunan selesai: ${result.deletedRecipients} petani RDKK dan ${result.deletedTransactions} transaksi penebusan${extraStock} telah dihapus. Data siap untuk upload RDKK tahun baru.`
      );
      onRefresh();
    } catch {
      setResetRdkkError('Gagal terhubung ke server.');
    } finally {
      setResettingRdkk(false);
    }
  }

  async function toggleClerkActive(id: number, currentActive: number) {
    setError(null);
    try {
      const res = await fetch(`/api/staff/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ is_active: currentActive !== 1 }),
      });
      const out = await res.json();
      if (!res.ok) {
        setError(out.error || 'Gagal mengubah status petugas.');
        return;
      }
      onRefresh();
    } catch {
      setError('Gagal terhubung ke server.');
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Kelola Toko, Stok & Petugas Jaga</h1>
        <p className="text-sm text-slate-600 mt-1">
          Tambahkan stok masuk gudang dan buat akun petugas jaga yang memproses penebusan saat Anda tidak di toko.
        </p>
      </div>

      {error && (
        <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Distributor Restock + Stock Adjustment + Store Settings */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <PackagePlus className="w-5 h-5 text-emerald-700 shrink-0" aria-hidden="true" />
                <h2 className="text-base font-semibold text-slate-900">Stok Gudang & Tebus Distributor</h2>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => {
                    setStockTab('distributor');
                    setStockMsg(null);
                    setError(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    stockTab === 'distributor'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tebus Distributor (Nota)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStockTab('adjust');
                    setStockMsg(null);
                    setError(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    stockTab === 'adjust'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Koreksi Manual
                </button>
              </div>
            </div>

            {stockMsg && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
                {stockMsg}
              </div>
            )}

            {stockTab === 'distributor' ? (
              <>
                <form onSubmit={handleDistributorRestock} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Nomor Nota / DO Distributor *
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        value={notaNumber}
                        onChange={(e) => setNotaNumber(e.target.value)}
                        placeholder="Contoh: DO-2026-00145"
                        className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Tanggal Nota *</label>
                      <input
                        type="date"
                        required
                        value={notaDate}
                        onChange={(e) => setNotaDate(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Urea Masuk (kg)</label>
                      <input
                        type="number"
                        min={0}
                        max={500000}
                        step="1"
                        value={restockUrea}
                        onChange={(e) => setRestockUrea(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                      />
                      <p className="text-[11px] font-mono text-slate-500 mt-1">
                        Gudang: {formatKg(data.stocks.find((s) => s.code === 'UREA')?.stock_kg ?? 0)}
                      </p>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">NPK Phonska (kg)</label>
                      <input
                        type="number"
                        min={0}
                        max={500000}
                        step="1"
                        value={restockNpk}
                        onChange={(e) => setRestockNpk(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                      />
                      <p className="text-[11px] font-mono text-slate-500 mt-1">
                        Gudang: {formatKg(data.stocks.find((s) => s.code === 'NPK')?.stock_kg ?? 0)}
                      </p>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Petroganik (kg)</label>
                      <input
                        type="number"
                        min={0}
                        max={500000}
                        step="1"
                        value={restockOrganik}
                        onChange={(e) => setRestockOrganik(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                      />
                      <p className="text-[11px] font-mono text-slate-500 mt-1">
                        Gudang: {formatKg(data.stocks.find((s) => s.code === 'ORGANIK')?.stock_kg ?? 0)}
                      </p>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Catatan (Opsional)</label>
                    <input
                      type="text"
                      maxLength={250}
                      value={restockNotes}
                      onChange={(e) => setRestockNotes(e.target.value)}
                      placeholder="Contoh: Pengiriman truk nopol R 1234 AB, kondisi sak utuh"
                      className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                    <span className="text-xs font-mono tabular-nums text-slate-600">
                      Total Stok Masuk: <strong className="text-slate-900">{formatKg(restockTotalKg)}</strong>
                    </span>
                    <button
                      type="submit"
                      disabled={busy || restockTotalKg <= 0}
                      className="min-h-[44px] px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-sm font-semibold rounded-lg"
                    >
                      Simpan Nota Penebusan
                    </button>
                  </div>
                </form>

                {/* Riwayat Penebusan ke Distributor */}
                <div className="pt-4 border-t border-slate-200 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Receipt className="w-4 h-4 text-slate-500" aria-hidden="true" />
                      <p className="text-xs font-semibold text-slate-800">
                        Riwayat Penebusan Toko ke Distributor ({filteredRestocks.length})
                      </p>
                    </div>
                    {(data.distributorRestocks?.length ?? 0) > 0 && (
                      <div className="relative sm:w-52">
                        <Search
                          className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={restockSearch}
                          onChange={(e) => setRestockSearch(e.target.value)}
                          placeholder="Cari no. nota..."
                          className="w-full min-h-[36px] pl-8 pr-2.5 py-1 text-xs border border-slate-300 rounded-lg"
                        />
                      </div>
                    )}
                  </div>

                  {filteredRestocks.length === 0 ? (
                    <p className="text-xs text-slate-500 py-3 text-center border border-dashed border-slate-200 rounded-lg">
                      Belum ada catatan nota penebusan stok ke distributor.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-64 overflow-y-auto">
                      {filteredRestocks.slice(0, 15).map((r) => {
                        const parts: string[] = [];
                        if (r.urea_kg > 0) parts.push(`Urea +${formatKg(r.urea_kg)}`);
                        if (r.npk_kg > 0) parts.push(`NPK +${formatKg(r.npk_kg)}`);
                        if (r.organik_kg > 0) parts.push(`Org +${formatKg(r.organik_kg)}`);
                        return (
                          <div key={r.id} className="px-3.5 py-2.5 text-xs space-y-1">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="font-mono font-bold text-slate-900 truncate">
                                  Nota: {r.nota_number}
                                </p>
                                <p className="text-slate-600 font-mono">Tanggal: {r.nota_date}</p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-mono font-bold tabular-nums text-emerald-700">
                                  +{formatKg(r.total_kg)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCancelRestockError(null);
                                    setCancelRestock(r);
                                  }}
                                  aria-label={`Batalkan nota ${r.nota_number}`}
                                  className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            <p className="font-mono tabular-nums text-[11px] text-slate-700">{parts.join(' · ')}</p>
                            {r.notes && <p className="text-[11px] text-slate-500">Catatan: {r.notes}</p>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <form onSubmit={handleAdjustStock} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Jenis Pupuk</label>
                    <select
                      value={fertilizerCode}
                      onChange={(e) => setFertilizerCode(e.target.value as FertilizerCode)}
                      className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {data.stocks.map((s) => (
                        <option key={s.code} value={s.code}>
                          {s.name} (Sisa {formatKg(s.stock_kg)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Perubahan Stok (kg, minus untuk koreksi)
                    </label>
                    <input
                      type="number"
                      required
                      value={deltaKg}
                      onChange={(e) => setDeltaKg(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Alasan Koreksi Stok</label>
                  <input
                    type="text"
                    required
                    value={stockReason}
                    onChange={(e) => setStockReason(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[44px] px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
                >
                  Simpan Koreksi Stok
                </button>

                {data.stockMovements.length > 0 && (
                  <div className="pt-3 border-t border-slate-200 space-y-2">
                    <p className="text-xs font-semibold text-slate-700">Riwayat Mutasi Stok Gudang</p>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-56 overflow-y-auto">
                      {data.stockMovements.slice(0, 8).map((m) => (
                        <div key={m.id} className="px-3 py-2 text-xs flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 truncate">
                              {m.fertilizer_code} · {m.reason}
                            </p>
                            <p className="text-slate-500 font-mono">{formatDateTime(m.created_at)}</p>
                          </div>
                          <span
                            className={`font-mono font-bold tabular-nums shrink-0 ${
                              m.delta_kg >= 0 ? 'text-emerald-700' : 'text-red-600'
                            }`}
                          >
                            {m.delta_kg >= 0 ? `+${formatKg(m.delta_kg)}` : formatKg(m.delta_kg)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </form>
            )}
          </div>

          <form onSubmit={handleSaveHetPrices} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Tag className="w-5 h-5 text-emerald-700" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">Pengaturan Harga HET Pupuk</h2>
            </div>
            <p className="text-xs text-slate-600">
              Ubah harga eceran tertinggi (HET) per kilogram jika ada penyesuaian tarif resmi dari pemerintah.
            </p>

            {hetMsg && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
                {hetMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {data.stocks.map((stock) => {
                const priceNum = Number(hetPrices[stock.code]) || 0;
                const sakWeight = stock.code === 'ORGANIK' ? 40 : 50;
                return (
                  <div key={stock.code} className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700">
                      HET {stock.code} (Rp/kg)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={1000000}
                      step={1}
                      required
                      value={hetPrices[stock.code] ?? ''}
                      onChange={(e) =>
                        setHetPrices((prev) => ({
                          ...prev,
                          [stock.code]: e.target.value,
                        }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                    <p className="text-[11px] font-mono tabular-nums text-slate-500">
                      Per sak ({sakWeight} kg): {formatRupiah(priceNum * sakWeight)}
                    </p>
                  </div>
                );
              })}
            </div>

            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg"
            >
              Simpan Harga HET
            </button>
          </form>

          <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Store className="w-5 h-5 text-slate-700" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">Identitas Kios Resmi</h2>
            </div>

            {settingsMsg && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
                {settingsMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nama Kios</label>
                <input
                  type="text"
                  required
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Kode Kios RDKK</label>
                <input
                  type="text"
                  required
                  value={storeCode}
                  onChange={(e) => setStoreCode(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg"
            >
              Simpan Identitas Kios
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Wifi className="w-5 h-5 text-emerald-700" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">Akses Server PC Toko & Jarak Jauh</h2>
            </div>

            <div className="space-y-3 text-xs text-slate-600">
              <div>
                <p className="font-semibold text-slate-800">1. Akses via WiFi Lokal Toko (HP / Laptop Kasir)</p>
                <p className="mt-0.5">
                  Selama PC toko dan HP berada pada jaringan WiFi yang sama, buka alamat IP lokal berikut di browser HP:
                </p>
                <div className="mt-2 space-y-1.5">
                  {lanInfo && lanInfo.lanUrls.length > 0 ? (
                    lanInfo.lanUrls.map((url) => (
                      <div
                        key={url}
                        className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono text-slate-900 select-all"
                      >
                        {url}
                      </div>
                    ))
                  ) : (
                    <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono text-slate-700">
                      http://[IP-PC-TOKO]:{lanInfo?.port ?? 3000}
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <Globe className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  <span>2. Akses dari Luar Toko (Internet / Browser HP)</span>
                </div>
                <p className="mt-1 leading-relaxed">
                  Jika aplikasi dijalankan di PC toko (WiFi toko) dan ingin dipantau dari luar kota lewat internet,
                  jalankan tunnel aman di PC toko tanpa perlu membuka port router, misalnya{' '}
                  <span className="font-mono text-slate-900">cloudflared tunnel --url http://localhost:3000</span> atau
                  Tailscale Funnel, lalu buka tautan HTTPS-nya di browser HP Anda.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Owner Account + Store Clerks / Penjaga Toko */}
        <div className="lg:col-span-6 space-y-6">
          <form onSubmit={handleUpdateOwnerAccount} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-emerald-700" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">Akun & Kata Sandi Pemilik</h2>
            </div>
            <p className="text-xs text-slate-600">
              Ubah nama lengkap, username login, atau kata sandi akun pemilik kios jika terjadi kesalahan saat pendaftaran awal.
            </p>

            {ownerMsg && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
                {ownerMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nama Lengkap Pemilik *</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={ownerFullName}
                  onChange={(e) => setOwnerFullName(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Username Login Pemilik *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={32}
                  value={ownerUsername}
                  onChange={(e) => setOwnerUsername(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Kata Sandi Saat Ini *</label>
              <input
                type="password"
                required
                value={ownerCurrentPassword}
                onChange={(e) => setOwnerCurrentPassword(e.target.value)}
                placeholder="Masukkan kata sandi saat ini (atau OWNER_PASSCODE)"
                className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Kata Sandi Baru (min. 6 karakter)
                </label>
                <input
                  type="password"
                  minLength={6}
                  maxLength={128}
                  value={ownerNewPassword}
                  onChange={(e) => setOwnerNewPassword(e.target.value)}
                  placeholder="Kosongkan jika tidak diubah"
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Konfirmasi Kata Sandi Baru</label>
                <input
                  type="password"
                  minLength={ownerNewPassword ? 6 : undefined}
                  maxLength={128}
                  required={Boolean(ownerNewPassword)}
                  value={ownerConfirmPassword}
                  onChange={(e) => setOwnerConfirmPassword(e.target.value)}
                  placeholder="Ulangi kata sandi baru"
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg"
            >
              Simpan Perubahan Akun Pemilik
            </button>
          </form>

          <form onSubmit={handleAddClerk} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-emerald-700" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">Tambah Akun Penjaga Toko</h2>
            </div>
            <p className="text-xs text-slate-600">
              Penjaga toko hanya dapat memeriksa NIK penerima dan mengurangi kuota saat berjaga; tidak dapat mengubah
              kuota jatah atau menghapus data petani.
            </p>

            {staffMsg && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
                {staffMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nama Lengkap Petugas *</label>
                <input
                  type="text"
                  required
                  value={clerkName}
                  onChange={(e) => setClerkName(e.target.value)}
                  placeholder="Contoh: Budi Santoso"
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Username Login *</label>
                <input
                  type="text"
                  required
                  value={clerkUsername}
                  onChange={(e) => setClerkUsername(e.target.value)}
                  placeholder="Contoh: kasir1"
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">NIK Petugas (Opsional)</label>
                <input
                  type="text"
                  maxLength={16}
                  value={clerkNik}
                  onChange={(e) => setClerkNik(e.target.value.replace(/\D/g, ''))}
                  placeholder="16 digit NIK"
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Kata Sandi (min. 6) *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={clerkPassword}
                  onChange={(e) => setClerkPassword(e.target.value)}
                  placeholder="••••••"
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
            >
              Buat Akun Penjaga Toko
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">Daftar Akun Pengelola & Penjaga</h2>
            </div>
            <div className="divide-y divide-slate-100">
              {data.staff.map((member) => (
                <div key={member.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{member.full_name}</p>
                    <p className="text-xs font-mono text-slate-500">
                      @{member.username} · {member.role === 'pemilik' ? 'Pemilik Kios' : 'Penjaga Toko'}
                    </p>
                  </div>

                  {member.role === 'pemilik' ? (
                    <span className="text-xs font-semibold text-emerald-700 shrink-0">Pemilik Utama</span>
                  ) : (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setResetClerkTarget(member);
                          setResetClerkPassword('');
                          setResetClerkError(null);
                        }}
                        className="min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                      >
                        Ubah Sandi
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleClerkActive(member.id, member.is_active)}
                        className={`min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                          member.is_active === 1
                            ? 'border-slate-300 text-slate-700 hover:bg-slate-50'
                            : 'border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                        }`}
                      >
                        {member.is_active === 1 ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Annual Reset / Clear All RDKK Data Section */}
      <section className="bg-white border border-red-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-red-700">
              <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">Tutup Tahun & Hapus Semua Data RDKK</h2>
            </div>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
              Gunakan saat pergantian tahun (mis. persiapan RDKK 2027) untuk mengosongkan seluruh data petani RDKK (
              <span className="font-mono font-semibold text-slate-800">{data.recipients.length}</span> petani) dan
              riwayat transaksi penebusan (
              <span className="font-mono font-semibold text-slate-800">{data.transactions.length}</span> transaksi).
              Akun pemilik/petugas, identitas kios, harga HET, dan stok fisik gudang <strong>tetap aman</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setResetRdkkError(null);
              setResetRdkkPassword('');
              setResetRdkkConfirm('');
              setResetAllocPct(true);
              setClearStockLogs(false);
              setShowResetRdkkModal(true);
            }}
            className="min-h-[44px] px-4 py-2 bg-white border border-red-300 hover:bg-red-50 text-red-700 text-sm font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
            <span>Hapus Semua Data RDKK</span>
          </button>
        </div>

        {resetRdkkSuccess && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
            {resetRdkkSuccess}
          </div>
        )}
      </section>

      {/* Modal for confirming annual RDKK reset */}
      {showResetRdkkModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <form
            onSubmit={handleResetRdkk}
            className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Konfirmasi Hapus Semua RDKK</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tindakan ini tidak dapat dibatalkan. Pastikan arsip laporan PDF tahun lama sudah diunduh.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowResetRdkkModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {resetRdkkError && (
              <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {resetRdkkError}
              </div>
            )}

            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900 space-y-1">
              <p className="font-semibold">Yang akan dihapus:</p>
              <p>• {data.recipients.length} data petani RDKK</p>
              <p>• {data.transactions.length} riwayat transaksi penebusan</p>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetAllocPct}
                  onChange={(e) => setResetAllocPct(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-700"
                />
                <span>Reset persentase SK kuota ke 100% & bersihkan riwayat adendum</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearStockLogs}
                  onChange={(e) => setClearStockLogs(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-red-600"
                />
                <span>
                  Sekalian hapus {data.distributorRestocks?.length ?? 0} nota distributor & riwayat mutasi stok
                </span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Kata Sandi Pemilik *</label>
              <input
                type="password"
                required
                value={resetRdkkPassword}
                onChange={(e) => setResetRdkkPassword(e.target.value)}
                placeholder="Masukkan kata sandi pemilik"
                className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Ketik <span className="font-mono font-bold text-red-700">HAPUS RDKK</span> untuk konfirmasi *
              </label>
              <input
                type="text"
                required
                value={resetRdkkConfirm}
                onChange={(e) => setResetRdkkConfirm(e.target.value)}
                placeholder="HAPUS RDKK"
                className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowResetRdkkModal(false)}
                className="min-h-[44px] px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={resettingRdkk || resetRdkkConfirm.trim().toUpperCase() !== 'HAPUS RDKK'}
                className="min-h-[44px] px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-semibold rounded-lg"
              >
                {resettingRdkk ? 'Menghapus...' : 'Ya, Hapus Semua RDKK'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal for resetting a store clerk's password */}
      {resetClerkTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleResetClerkPassword}
            className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Ubah Kata Sandi Petugas</h2>
                <p className="text-xs font-mono text-slate-500 mt-0.5">
                  {resetClerkTarget.full_name} (@{resetClerkTarget.username})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetClerkTarget(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {resetClerkError && (
              <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {resetClerkError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Kata Sandi Baru (min. 6 karakter)
              </label>
              <input
                type="password"
                required
                minLength={6}
                maxLength={128}
                value={resetClerkPassword}
                onChange={(e) => setResetClerkPassword(e.target.value)}
                placeholder="Masukkan kata sandi baru"
                className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={resettingClerkPw}
                onClick={() => setResetClerkTarget(null)}
                className="min-h-[44px] px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={resettingClerkPw}
                className="min-h-[44px] px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg"
              >
                {resettingClerkPw ? 'Menyimpan...' : 'Simpan Kata Sandi'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmation modal for cancelling distributor restock nota */}
      {cancelRestock && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Batalkan Nota Distributor?</h2>
                <p className="text-xs font-mono text-slate-500 mt-0.5">
                  Nota: {cancelRestock.nota_number} ({cancelRestock.nota_date})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCancelRestock(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 leading-relaxed">
              Nota ini akan dihapus dari riwayat dan stok gudang akan otomatis dikurangi kembali sebesar{' '}
              <strong className="font-mono">-{formatKg(cancelRestock.total_kg)}</strong> sesuai rincian nota.
            </div>

            {cancelRestockError && (
              <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {cancelRestockError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={cancellingRestock}
                onClick={() => setCancelRestock(null)}
                className="min-h-[44px] px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-lg"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={cancellingRestock}
                onClick={() => void handleConfirmCancelRestock()}
                className="min-h-[44px] px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg"
              >
                {cancellingRestock ? 'Memproses...' : 'Ya, Batalkan Nota'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
