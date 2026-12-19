import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Lock,
  RotateCcw,
  Search,
  ShieldCheck,
  Store,
  UserCheck,
} from 'lucide-react';
import type { AuthUser, RecipientPortalData } from '../types.ts';
import { formatDateTime, formatKg, formatNumber, formatSeasonMt } from '../utils/format.ts';

interface AuthViewProps {
  setupRequired: boolean;
  storeName: string;
  storeCode: string;
  onStaffAuthenticated: (token: string, user: AuthUser) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({
  setupRequired,
  storeName,
  storeCode,
  onStaffAuthenticated,
}) => {
  const [activeMode, setActiveMode] = useState<'farmer' | 'staff'>('farmer');

  // Bootstrap state (first-run owner setup)
  const [claimStoreName, setClaimStoreName] = useState(storeName);
  const [claimStoreCode, setClaimStoreCode] = useState(storeCode);
  const [ownerFullName, setOwnerFullName] = useState('');
  const [ownerUsername, setOwnerUsername] = useState('pemilik');
  const [ownerPassword, setOwnerPassword] = useState('');

  // Staff login state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showRecovery, setShowRecovery] = useState(false);

  // Public farmer quota lookup state (NIK only, no login)
  const [portalNik, setPortalNik] = useState('');
  const [portalResult, setPortalResult] = useState<RecipientPortalData | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function switchMode(nextMode: 'farmer' | 'staff') {
    setActiveMode(nextMode);
    setError(null);
  }

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          store_name: claimStoreName,
          store_code: claimStoreCode,
          full_name: ownerFullName,
          username: ownerUsername,
          password: ownerPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal mengaktifkan akun pemilik.');
        return;
      }
      onStaffAuthenticated(data.token, data.user);
    } catch {
      setError('Tidak dapat terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Login gagal.');
        return;
      }
      onStaffAuthenticated(data.token, data.user);
    } catch {
      setError('Tidak dapat terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }

  async function handleFarmerQuotaCheck(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPortalResult(null);

    const cleanNik = portalNik.trim();
    if (!/^\d{16}$/.test(cleanNik)) {
      setError('NIK harus terdiri dari tepat 16 digit angka.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`/api/portal/quota?nik=${encodeURIComponent(cleanNik)}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Data kuota petani tidak ditemukan.');
        return;
      }
      setPortalResult(data);
    } catch {
      setError('Tidak dapat terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }

  function handleResetLookup() {
    setPortalNik('');
    setPortalResult(null);
    setError(null);
  }

  const quotaCards = portalResult
    ? [
        {
          code: 'UREA' as const,
          label: 'Pupuk Urea Bersubsidi',
          sakWeight: 50,
          quota: portalResult.recipient.quota_urea_kg,
          used: portalResult.recipient.used_urea_kg,
          remaining: Math.max(0, portalResult.recipient.quota_urea_kg - portalResult.recipient.used_urea_kg),
          mtText: formatSeasonMt(
            portalResult.recipient.plan_urea_mt1_kg,
            portalResult.recipient.plan_urea_mt2_kg,
            portalResult.recipient.plan_urea_mt3_kg
          ),
        },
        {
          code: 'NPK' as const,
          label: 'NPK Phonska Bersubsidi',
          sakWeight: 50,
          quota: portalResult.recipient.quota_npk_kg,
          used: portalResult.recipient.used_npk_kg,
          remaining: Math.max(0, portalResult.recipient.quota_npk_kg - portalResult.recipient.used_npk_kg),
          mtText: formatSeasonMt(
            portalResult.recipient.plan_npk_mt1_kg,
            portalResult.recipient.plan_npk_mt2_kg,
            portalResult.recipient.plan_npk_mt3_kg
          ),
        },
        {
          code: 'ORGANIK' as const,
          label: 'Petroganik Bersubsidi',
          sakWeight: 40,
          quota: portalResult.recipient.quota_organik_kg,
          used: portalResult.recipient.used_organik_kg,
          remaining: Math.max(0, portalResult.recipient.quota_organik_kg - portalResult.recipient.used_organik_kg),
          mtText: formatSeasonMt(
            portalResult.recipient.plan_organik_mt1_kg,
            portalResult.recipient.plan_organik_mt2_kg,
            portalResult.recipient.plan_organik_mt3_kg
          ),
        },
      ]
    : [];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar */}
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <Store className="w-5 h-5 text-emerald-700" aria-hidden="true" />
            <span className="text-lg font-bold tracking-tight text-slate-900">KiosTani Subsidi</span>
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs font-mono text-slate-500 whitespace-nowrap shrink-0">
            <span>{storeName}</span>
            <span aria-hidden="true">·</span>
            <span>{storeCode}</span>
          </div>

          <div className="flex items-center shrink-0">
            {activeMode === 'farmer' ? (
              <button
                type="button"
                onClick={() => switchMode('staff')}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{setupRequired ? 'Aktivasi Pemilik Kios' : 'Masuk Pemilik / Petugas'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => switchMode('farmer')}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Cek Kuota Petani</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {activeMode === 'farmer' ? (
        <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
          {/* Hero & Search Section */}
          <section className="space-y-6">
            <div className="space-y-2 max-w-2xl">
              <p className="text-xs font-semibold text-emerald-700">
                Portal Informasi Petani · Tanpa Perlu Login
              </p>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 text-balance leading-tight">
                Cek Kuota Pupuk Bersubsidi
              </h1>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                Masukkan 16 digit NIK sesuai KTP untuk melihat sisa kuota pupuk Urea, NPK, dan Organik serta riwayat
                penebusan Anda di {storeName}.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
              <form onSubmit={handleFarmerQuotaCheck} className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="farmer-nik-input" className="text-xs font-semibold text-slate-700">
                    NIK Petani Penerima (16 Digit)
                  </label>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {portalNik.length}/16 digit
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    id="farmer-nik-input"
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={16}
                    value={portalNik}
                    onChange={(e) => setPortalNik(e.target.value.replace(/\D/g, ''))}
                    className="flex-1 min-h-[46px] px-4 py-2.5 text-base font-mono tracking-wide border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    placeholder="Contoh: 3302141205780001"
                  />

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="submit"
                      disabled={loading}
                      className="flex-1 sm:flex-initial min-h-[46px] px-6 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      <Search className="w-4 h-4" aria-hidden="true" />
                      <span>{loading ? 'Mengecek...' : 'Cek Kuota'}</span>
                    </button>

                    {(portalNik.length > 0 || portalResult) && (
                      <button
                        type="button"
                        onClick={handleResetLookup}
                        aria-label="Bersihkan pencarian"
                        className="min-h-[46px] px-3.5 py-2.5 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reset</span>
                      </button>
                    )}
                  </div>
                </div>
              </form>

              {error && (
                <div
                  role="alert"
                  className="mt-4 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
                >
                  {error}
                </div>
              )}
            </div>
          </section>

          {/* Farmer Quota Result */}
          {portalResult ? (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 sm:px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-xl font-bold text-slate-900">{portalResult.recipient.full_name}</h2>
                    <span
                      className={`text-xs font-semibold ${
                        portalResult.recipient.is_active === 1 ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      · {portalResult.recipient.is_active === 1 ? 'Penerima Aktif' : 'Status Nonaktif'}
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-600 font-mono">
                    {portalResult.recipient.nik} · {portalResult.recipient.poktan} · {portalResult.recipient.village} ·{' '}
                    {portalResult.recipient.commodity} ({formatNumber(portalResult.recipient.land_area_ha)} Ha)
                  </p>
                </div>

                <div className="text-left sm:text-right text-xs text-slate-500 shrink-0">
                  <p className="font-medium text-slate-700">{portalResult.storeName}</p>
                  <p className="font-mono">{portalResult.storeCode}</p>
                </div>
              </div>

              {/* 3 Fertilizer Quota Breakdown */}
              <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 border-t border-slate-200">
                {quotaCards.map((item) => {
                  const pctRemaining = item.quota > 0 ? Math.min(100, Math.round((item.remaining / item.quota) * 100)) : 0;
                  const sakRemaining = item.remaining / item.sakWeight;
                  return (
                    <div key={item.code} className="p-5 sm:p-6 space-y-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-mono text-slate-500">{item.code}</p>
                          <h3 className="text-sm font-semibold text-slate-900 mt-0.5">{item.label}</h3>
                        </div>
                        <span
                          className={`text-xs font-semibold whitespace-nowrap ${
                            item.remaining > 0 ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {item.remaining > 0 ? 'Tersedia' : 'Habis'}
                        </span>
                      </div>

                      <div>
                        <p className="text-xs text-slate-500">Sisa Kuota Bisa Ditebus</p>
                        <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                          {formatKg(item.remaining)}
                        </p>
                        <p className="text-xs font-mono tabular-nums text-slate-500 mt-1">
                          Setara {formatNumber(sakRemaining)} sak ({item.sakWeight} kg/sak)
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-200 ${
                              item.remaining > 0 ? 'bg-emerald-600' : 'bg-slate-300'
                            }`}
                            style={{ width: `${pctRemaining}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-xs text-slate-600 font-mono tabular-nums">
                          <span>Disetujui: {formatKg(item.quota)}</span>
                          <span>Ditebus: {formatKg(item.used)}</span>
                        </div>
                        {item.mtText && (
                          <p className="text-[11px] font-mono text-slate-500 pt-1.5 border-t border-slate-100">
                            Rencana MT (kg): {item.mtText}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {quotaCards.some((c) => c.mtText) && (
                <div className="px-5 sm:px-6 py-3 bg-amber-50/70 border-t border-amber-200/80 text-xs text-amber-900">
                  Catatan: Penebusan pupuk di luar jadwal musim tanam (MT) wajib melampirkan{' '}
                  <strong>surat pernyataan bermeterai</strong>.
                </div>
              )}

              {/* Redemption History */}
              <div className="border-t border-slate-200">
                <div className="px-5 sm:px-6 py-4 flex items-center justify-between gap-4 bg-slate-50/70 border-b border-slate-200">
                  <h3 className="text-sm font-semibold text-slate-900">Riwayat Penebusan Pupuk</h3>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {formatNumber(portalResult.transactions.length)} transaksi
                  </span>
                </div>

                {portalResult.transactions.length === 0 ? (
                  <div className="px-6 py-8 text-center text-sm text-slate-500">
                    Belum ada riwayat penebusan pupuk yang tercatat untuk NIK ini.
                  </div>
                ) : (
                  <>
                    <div className="divide-y divide-slate-100 md:hidden">
                      {portalResult.transactions.map((tx) => (
                        <div key={tx.id} className="px-5 py-3.5 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-slate-900">{tx.fertilizer_name}</span>
                            <span className="text-sm font-mono tabular-nums font-bold text-slate-900">
                              -{formatKg(tx.quantity_kg)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                            <span>
                              {tx.purchase_mode === 'diwakilkan'
                                ? `Diwakilkan (${tx.proxy_name || 'Keluarga'})`
                                : 'Pengambilan Langsung'}
                            </span>
                            <span className="font-mono tabular-nums text-slate-500">
                              {formatDateTime(tx.created_at)}
                            </span>
                          </div>
                          <p className="text-[11px] font-mono text-slate-400">{tx.receipt_no}</p>
                        </div>
                      ))}
                    </div>

                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50">
                            <th className="py-2.5 px-6">Waktu</th>
                            <th className="py-2.5 px-4">No. Struk</th>
                            <th className="py-2.5 px-4">Jenis Pupuk</th>
                            <th className="py-2.5 px-4">Pengambilan</th>
                            <th className="py-2.5 px-6 text-right">Jumlah</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {portalResult.transactions.map((tx) => (
                            <tr key={tx.id} className="hover:bg-slate-50 transition-colors">
                              <td className="py-3 px-6 text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                {formatDateTime(tx.created_at)}
                              </td>
                              <td className="py-3 px-4 text-xs font-mono text-slate-600 whitespace-nowrap">
                                {tx.receipt_no}
                              </td>
                              <td className="py-3 px-4 font-medium text-slate-900">
                                {tx.fertilizer_name}
                              </td>
                              <td className="py-3 px-4 text-xs text-slate-600">
                                {tx.purchase_mode === 'diwakilkan' ? (
                                  <span className="font-medium text-amber-700">
                                    Diwakilkan · {tx.proxy_name} ({tx.proxy_relation})
                                  </span>
                                ) : (
                                  <span className="font-medium text-emerald-700">Langsung</span>
                                )}
                              </td>
                              <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                -{formatKg(tx.quantity_kg)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            </section>
          ) : (
            <section className="border-t border-slate-200 pt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-1.5">
                <p className="text-xs font-mono text-emerald-700 font-semibold">01. Tanpa Login</p>
                <h2 className="text-sm font-semibold text-slate-900">Cukup Masukkan 16 Digit NIK</h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Petani tidak memerlukan akun atau kata sandi. Masukkan NIK sesuai KTP yang terdaftar pada RDKK kios.
                </p>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-mono text-emerald-700 font-semibold">02. Sisa Kuota Real-Time</p>
                <h2 className="text-sm font-semibold text-slate-900">Pantau Urea, NPK, & Organik</h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Menampilkan total kuota disetujui, jumlah yang sudah ditebus, dan sisa kuota dalam kilogram maupun sak.
                </p>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-mono text-emerald-700 font-semibold">03. Transparan & Tercatat</p>
                <h2 className="text-sm font-semibold text-slate-900">Riwayat Penebusan Lengkap</h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Setiap pengambilan langsung maupun diwakilkan anggota keluarga tercatat dengan nomor struk dan waktu.
                </p>
              </div>
            </section>
          )}
        </main>
      ) : (
        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          {/* Left Informational Column */}
          <section className="lg:col-span-6 space-y-6 pt-2">
            <div className="space-y-3">
              <p className="text-xs font-medium text-emerald-700">
                Area Pengelola Kios · Pemilik & Petugas Jaga
              </p>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 text-balance leading-tight">
                Pantau stok kios dan kuota petani secara real-time dan akurat.
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                Setiap penebusan pupuk hanya dapat diproses untuk petani yang terdaftar pada database penerima.
                Pengambilan yang diwakilkan wajib mencatat nama wakil, hubungan keluarga, serta NIK wakil (opsional) dan catatan.
              </p>
            </div>

            <div className="border-t border-slate-200 pt-6 space-y-4">
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-emerald-700 mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Validasi Penerima Terintegrasi</h2>
                  <p className="text-sm text-slate-600">
                    NIK di luar daftar penerima otomatis ditolak oleh sistem sebelum kuota maupun stok gudang dikurangi.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <UserCheck className="w-5 h-5 text-emerald-700 mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Pencatatan Pembelian Diwakilkan</h2>
                  <p className="text-sm text-slate-600">
                    Mencatat nama lengkap wakil, hubungan keluarga dengan penerima, NIK wakil (opsional), dan catatan khusus.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Sinkronisasi Stok Saat Pemilik Tidak di Toko</h2>
                  <p className="text-sm text-slate-600">
                    Petugas jaga mencatat penebusan dari kios, dan pemilik langsung melihat sisa stok serta kuota secara real-time.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Right Staff / Owner Auth Form */}
          <section className="lg:col-span-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
              {error && (
                <div
                  role="alert"
                  className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
                >
                  {error}
                </div>
              )}

              {setupRequired ? (
                <form onSubmit={handleBootstrap} className="space-y-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-medium text-emerald-700">
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Aktivasi Awal Kios</span>
                    </div>
                    <h2 className="text-xl font-bold text-slate-900">Buat Akun Pemilik Kios</h2>
                    <p className="text-sm text-slate-600">
                      Pengaturan satu kali untuk mengamankan akses pengelolaan stok, daftar penerima, dan petugas jaga.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Nama Kios</label>
                      <input
                        type="text"
                        required
                        value={claimStoreName}
                        onChange={(e) => setClaimStoreName(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                        placeholder="Kios Tani Makmur"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Kode Kios RDKK</label>
                      <input
                        type="text"
                        required
                        value={claimStoreCode}
                        onChange={(e) => setClaimStoreCode(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                        placeholder="KIOS-RDKK-330214"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Nama Lengkap Pemilik</label>
                    <input
                      type="text"
                      required
                      value={ownerFullName}
                      onChange={(e) => setOwnerFullName(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="Contoh: H. Ahmad Sudrajat"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Username Pemilik</label>
                      <input
                        type="text"
                        required
                        value={ownerUsername}
                        onChange={(e) => setOwnerUsername(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                        placeholder="pemilik"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Kata Sandi (min. 6 karakter)</label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={ownerPassword}
                        onChange={(e) => setOwnerPassword(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                        placeholder="••••••••"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[44px] py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
                  >
                    <span>{loading ? 'Mengaktifkan...' : 'Aktifkan & Masuk ke Dashboard'}</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </form>
              ) : (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-xl font-bold text-slate-900">Masuk Sistem Kios</h2>
                    <p className="text-sm text-slate-600">
                      Gunakan akun Pemilik atau Penjaga Toko yang terdaftar pada database kios.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Username</label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="pemilik atau username petugas"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Kata Sandi</label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      placeholder="Masukkan kata sandi"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[44px] py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
                  >
                    <span>{loading ? 'Memverifikasi...' : 'Masuk ke Pemantauan Kios'}</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>

                  <div className="pt-1 text-center">
                    <button
                      type="button"
                      onClick={() => setShowRecovery((prev) => !prev)}
                      className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4"
                    >
                      Lupa username atau kata sandi?
                    </button>

                    {showRecovery && (
                      <div className="mt-3 p-3.5 text-left bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 space-y-1.5">
                        <p className="font-semibold text-slate-800">Pemulihan Akses Pemilik & Petugas</p>
                        <p>
                          Jika Anda penjaga toko, hubungi Pemilik Kios untuk membuatkan ulang kata sandi di menu{' '}
                          <span className="font-semibold text-slate-800">Toko & Petugas</span>.
                        </p>
                        <p>
                          Jika Anda Pemilik Kios, Anda dapat mengatur <span className="font-mono text-slate-800">OWNER_PASSCODE</span> di panel{' '}
                          <span className="font-semibold text-slate-800">Settings &gt; Secrets</span> lalu masuk menggunakan username{' '}
                          <span className="font-mono text-slate-800">pemilik</span>.
                        </p>
                      </div>
                    )}
                  </div>
                </form>
              )}
            </div>
          </section>
        </main>
      )}
    </div>
  );
};
