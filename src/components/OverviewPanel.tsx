import React from 'react';
import { ArrowRight, Package, Users, ClipboardCheck } from 'lucide-react';
import type { DashboardPayload, FertilizerCode } from '../types.ts';
import { formatDateTime, formatKg, formatNumber, formatRupiah } from '../utils/format.ts';

interface OverviewPanelProps {
  data: DashboardPayload;
  onNavigateToDeduction: (nik?: string) => void;
  onNavigateToRecipients: () => void;
  onNavigateToTransactions: () => void;
}

export const OverviewPanel: React.FC<OverviewPanelProps> = ({
  data,
  onNavigateToDeduction,
  onNavigateToRecipients,
  onNavigateToTransactions,
}) => {
  const activeRecipients = data.recipients.filter((r) => r.is_active === 1);

  function getTotalRemainingQuota(code: FertilizerCode): number {
    return activeRecipients.reduce((sum, r) => {
      if (code === 'UREA') return sum + Math.max(0, r.quota_urea_kg - r.used_urea_kg);
      if (code === 'NPK') return sum + Math.max(0, r.quota_npk_kg - r.used_npk_kg);
      return sum + Math.max(0, r.quota_organik_kg - r.used_organik_kg);
    }, 0);
  }

  function getTotalAllocatedQuota(code: FertilizerCode): number {
    return activeRecipients.reduce((sum, r) => {
      if (code === 'UREA') return sum + r.quota_urea_kg;
      if (code === 'NPK') return sum + r.quota_npk_kg;
      return sum + r.quota_organik_kg;
    }, 0);
  }

  const proxyTransactionsCount = data.transactions.filter((t) => t.purchase_mode === 'diwakilkan').length;
  const totalDistributedKg = data.transactions.reduce((sum, t) => sum + t.quantity_kg, 0);
  const monthlySummary = data.monthlySummary;
  const monthlyTotalHetValue = monthlySummary.by_fertilizer.reduce(
    (sum, item) => sum + item.total_kg * item.price_per_kg,
    0
  );

  return (
    <div className="space-y-8">
      {/* Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Pantau Stok & Kuota Real-Time</h1>
          <p className="text-sm text-slate-600 mt-1">
            Ringkasan stok gudang kios dan alokasi kuota petani yang diperbarui otomatis setiap ada penebusan.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigateToDeduction()}
          className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <span>Catat Penebusan Kuota</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* 3 Warehouse Fertilizer Stock Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {data.stocks.map((stock) => {
          const remainingFarmerQuota = getTotalRemainingQuota(stock.code);
          const totalAllocated = getTotalAllocatedQuota(stock.code);
          const sakWeight = stock.code === 'ORGANIK' ? 40 : 50;
          const sakCount = Math.floor(stock.stock_kg / sakWeight);
          const isLow = stock.stock_kg < 500;
          const isEmpty = stock.stock_kg <= 0;

          return (
            <div key={stock.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-mono text-slate-500">{stock.code} · HET {formatRupiah(stock.price_per_kg)}/kg</p>
                  <h2 className="text-base font-semibold text-slate-900 mt-0.5">{stock.name}</h2>
                </div>
                <span
                  className={`text-xs font-semibold whitespace-nowrap ${
                    isEmpty ? 'text-red-600' : isLow ? 'text-amber-600' : 'text-emerald-700'
                  }`}
                >
                  {isEmpty ? 'Stok Habis' : isLow ? 'Stok Menipis' : 'Tersedia'}
                </span>
              </div>

              <div>
                <p className="text-3xl font-bold font-mono tabular-nums text-slate-900">
                  {formatKg(stock.stock_kg)}
                </p>
                <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
                  Setara {formatNumber(sakCount)} sak ({sakWeight} kg)
                </p>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                <span className="text-slate-600">Sisa kuota disetujui petani</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {formatKg(remainingFarmerQuota)} / {formatKg(totalAllocated)}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Monthly Sales Summary (Current Month) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Ringkasan Penjualan Bulanan</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Periode {monthlySummary.month_label} · Total pupuk bersubsidi terjual pada bulan berjalan
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className="font-mono tabular-nums font-semibold text-slate-900">
              Total: {formatKg(monthlySummary.total_kg)}
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-600">
              {formatNumber(monthlySummary.total_transactions)} transaksi
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums font-semibold text-emerald-700">
              Nilai HET {formatRupiah(monthlyTotalHetValue)}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
          {monthlySummary.by_fertilizer.map((item) => {
            const sakWeight = item.fertilizer_code === 'ORGANIK' ? 40 : 50;
            const sakEquivalent = item.total_kg / sakWeight;
            const estimatedValue = item.total_kg * item.price_per_kg;
            const sharePct =
              monthlySummary.total_kg > 0 ? Math.round((item.total_kg / monthlySummary.total_kg) * 100) : 0;

            return (
              <div key={item.fertilizer_code} className="p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-mono text-slate-500">{item.fertilizer_code}</p>
                    <h3 className="text-sm font-semibold text-slate-900 truncate mt-0.5">{item.fertilizer_name}</h3>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                    {formatNumber(item.transaction_count)} transaksi
                  </span>
                </div>

                <div>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                    {formatKg(item.total_kg)}
                  </p>
                  <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
                    Setara {formatNumber(sakEquivalent)} sak ({sakWeight} kg) · {formatRupiah(estimatedValue)}
                  </p>
                </div>

                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Porsi volume bulan ini</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-700">{sharePct}%</span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 rounded-full transition-all duration-200"
                      style={{ width: `${sharePct}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {monthlySummary.total_transactions === 0 && (
          <div className="px-5 py-3 border-t border-slate-100 bg-slate-50 text-xs text-slate-500">
            Belum ada penjualan pupuk yang tercatat pada bulan {monthlySummary.month_label}.
          </div>
        )}
      </section>

      {/* Operational Summary Metrics Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-xs text-slate-500">Petani Penerima Aktif</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {formatNumber(activeRecipients.length)} orang
            </p>
          </div>
          <Users className="w-5 h-5 text-slate-400 shrink-0" aria-hidden="true" />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-xs text-slate-500">Total Tersalurkan (Tercatat)</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {formatKg(totalDistributedKg)}
            </p>
          </div>
          <Package className="w-5 h-5 text-slate-400 shrink-0" aria-hidden="true" />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-xs text-slate-500">Penebusan Diwakilkan</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {formatNumber(proxyTransactionsCount)} transaksi
            </p>
          </div>
          <ClipboardCheck className="w-5 h-5 text-slate-400 shrink-0" aria-hidden="true" />
        </div>
      </div>

      {/* Main Split: Recent Transactions & Farmer Quota Watchlist */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Aktivitas Penebusan Terbaru</h2>
              <p className="text-xs text-slate-500">Mencatat petugas jaga, jenis pupuk, serta keterangan perwakilan</p>
            </div>
            <button
              type="button"
              onClick={onNavigateToTransactions}
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
            >
              Lihat semua
            </button>
          </div>

          {data.transactions.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Belum ada transaksi penebusan pupuk yang tercatat.
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100 md:hidden">
                {data.transactions.slice(0, 6).map((tx) => (
                  <div key={tx.id} className="px-4 py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900 truncate">{tx.recipient_name}</p>
                      <span className="text-sm font-mono tabular-nums font-bold text-slate-900 shrink-0">
                        -{formatKg(tx.quantity_kg)} {tx.fertilizer_code}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className={tx.purchase_mode === 'diwakilkan' ? 'font-semibold text-amber-700' : 'font-semibold text-emerald-700'}>
                        {tx.purchase_mode === 'diwakilkan' ? `Diwakilkan (${tx.proxy_name})` : 'Langsung'}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500">{formatDateTime(tx.created_at)}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50">
                      <th className="py-2.5 px-4">Penerima</th>
                      <th className="py-2.5 px-4">Pupuk</th>
                      <th className="py-2.5 px-4">Metode</th>
                      <th className="py-2.5 px-4 text-right">Jumlah</th>
                      <th className="py-2.5 px-4">Petugas & Waktu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {data.transactions.slice(0, 7).map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{tx.recipient_name}</p>
                          <p className="text-xs font-mono text-slate-500">{tx.recipient_nik}</p>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-800">
                          {tx.fertilizer_code}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          {tx.purchase_mode === 'diwakilkan' ? (
                            <div>
                              <span className="font-semibold text-amber-700">Diwakilkan</span>
                              <p className="text-slate-500 truncate max-w-[160px]">{tx.proxy_name}</p>
                            </div>
                          ) : (
                            <span className="font-semibold text-emerald-700">Langsung</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                          -{formatKg(tx.quantity_kg)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          <p className="font-medium text-slate-800 truncate max-w-[140px]">{tx.operator_name}</p>
                          <p className="font-mono tabular-nums text-slate-500">{formatDateTime(tx.created_at)}</p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Ringkasan Kuota Disetujui</h2>
              <p className="text-xs text-slate-500">
                SK Aktif: Urea {data.allocationSettings.pct_urea}% · NPK {data.allocationSettings.pct_npk}% · Organik{' '}
                {data.allocationSettings.pct_organik}%
              </p>
            </div>
            <button
              type="button"
              onClick={onNavigateToRecipients}
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
            >
              Atur kuota
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {data.recipients.slice(0, 6).map((r) => {
              const remUrea = Math.max(0, r.quota_urea_kg - r.used_urea_kg);
              const remNpk = Math.max(0, r.quota_npk_kg - r.used_npk_kg);
              const remOrg = Math.max(0, r.quota_organik_kg - r.used_organik_kg);
              return (
                <div key={r.id} className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{r.full_name}</p>
                    <p className="text-xs text-slate-500 font-mono truncate">
                      {r.nik} · {r.poktan}
                    </p>
                    <p className="text-xs text-slate-600 font-mono tabular-nums mt-1">
                      Urea {formatKg(remUrea)} · NPK {formatKg(remNpk)} · Org {formatKg(remOrg)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigateToDeduction(r.nik)}
                    className="px-3 py-1.5 text-xs font-semibold text-emerald-700 border border-emerald-200 hover:bg-emerald-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Kurangi Kuota
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
