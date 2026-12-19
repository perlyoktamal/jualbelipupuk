import React, { useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Eye, FileDown, Search, Trash2, X } from 'lucide-react';
import type { DistributorRestockRecord, FertilizerCode, PurchaseMode, TransactionRecord, UserRole } from '../types.ts';
import { formatDateTime, formatKg } from '../utils/format.ts';

interface TransactionsPanelProps {
  token: string;
  userRole: UserRole;
  transactions: TransactionRecord[];
  distributorRestocks: DistributorRestockRecord[];
  storeName: string;
  storeCode: string;
  onRefresh: () => void;
}

export const TransactionsPanel: React.FC<TransactionsPanelProps> = ({
  token,
  userRole,
  transactions,
  distributorRestocks,
  storeName,
  storeCode,
  onRefresh,
}) => {
  const [activeTab, setActiveTab] = useState<'petani' | 'distributor'>('petani');
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'ALL' | PurchaseMode>('ALL');
  const [fertilizerFilter, setFertilizerFilter] = useState<'ALL' | FertilizerCode>('ALL');
  const [selectedTx, setSelectedTx] = useState<TransactionRecord | null>(null);

  const [restockSearch, setRestockSearch] = useState('');
  const [restockFertilizerFilter, setRestockFertilizerFilter] = useState<'ALL' | FertilizerCode>('ALL');
  const [selectedRestock, setSelectedRestock] = useState<DistributorRestockRecord | null>(null);

  const [cancelTarget, setCancelTarget] = useState<
    | { kind: 'tx'; item: TransactionRecord }
    | { kind: 'restock'; item: DistributorRestockRecord }
    | null
  >(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  async function handleConfirmCancel() {
    if (!cancelTarget) return;
    setCancelError(null);
    setCancelling(true);
    try {
      const url =
        cancelTarget.kind === 'tx'
          ? `/api/transactions/${cancelTarget.item.id}`
          : `/api/stocks/restock/${cancelTarget.item.id}`;
      const res = await fetch(url, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setCancelError(data.error || 'Gagal membatalkan riwayat transaksi.');
        return;
      }
      setCancelTarget(null);
      setSelectedTx(null);
      setSelectedRestock(null);
      onRefresh();
    } catch {
      setCancelError('Gagal terhubung ke server.');
    } finally {
      setCancelling(false);
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (modeFilter !== 'ALL' && tx.purchase_mode !== modeFilter) return false;
      if (fertilizerFilter !== 'ALL' && tx.fertilizer_code !== fertilizerFilter) return false;
      if (!q) return true;
      return (
        tx.receipt_no.toLowerCase().includes(q) ||
        tx.recipient_name.toLowerCase().includes(q) ||
        tx.recipient_nik.includes(q) ||
        (tx.proxy_name || '').toLowerCase().includes(q) ||
        (tx.proxy_nik || '').includes(q) ||
        (tx.proxy_relation || '').toLowerCase().includes(q) ||
        tx.operator_name.toLowerCase().includes(q)
      );
    });
  }, [transactions, search, modeFilter, fertilizerFilter]);

  const filteredRestocks = useMemo(() => {
    const q = restockSearch.trim().toLowerCase();
    return distributorRestocks.filter((r) => {
      if (restockFertilizerFilter === 'UREA' && r.urea_kg <= 0) return false;
      if (restockFertilizerFilter === 'NPK' && r.npk_kg <= 0) return false;
      if (restockFertilizerFilter === 'ORGANIK' && r.organik_kg <= 0) return false;
      if (!q) return true;
      return (
        r.nota_number.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q) ||
        r.operator_name.toLowerCase().includes(q) ||
        r.nota_date.includes(q)
      );
    });
  }, [distributorRestocks, restockSearch, restockFertilizerFilter]);

  function handleDownloadPdf() {
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4',
    });

    const totalKg = filtered.reduce((sum, tx) => sum + tx.quantity_kg, 0);
    const proxyCount = filtered.filter((tx) => tx.purchase_mode === 'diwakilkan').length;
    const printedAt = formatDateTime(new Date().toISOString());

    doc.setFontSize(14);
    doc.setTextColor(15, 23, 42);
    doc.text('LAPORAN RIWAYAT PENEBUSAN PUPUK BERSUBSIDI', 14, 15);

    doc.setFontSize(10);
    doc.setTextColor(51, 65, 85);
    doc.text(`${storeName} (${storeCode})`, 14, 21);

    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Dicetak: ${printedAt}   |   Jumlah Transaksi: ${filtered.length} (Diwakilkan: ${proxyCount})   |   Total Tersalurkan: ${formatKg(totalKg)}`,
      14,
      27
    );

    const rows = filtered.map((tx, idx) => {
      const methodText =
        tx.purchase_mode === 'diwakilkan'
          ? `Diwakilkan\nNama: ${tx.proxy_name || '-'}\nNIK: ${tx.proxy_nik || '-'}\nHubungan: ${tx.proxy_relation || '-'}`
          : 'Langsung\n(Penerima Asli)';

      return [
        String(idx + 1),
        `${tx.receipt_no}\n${formatDateTime(tx.created_at)}`,
        `${tx.recipient_name}\nNIK: ${tx.recipient_nik}\n${tx.recipient_poktan}`,
        tx.fertilizer_code,
        formatKg(tx.quantity_kg),
        methodText,
        tx.operator_name,
        tx.special_notes || '-',
      ];
    });

    autoTable(doc, {
      startY: 31,
      head: [
        [
          'No',
          'No. Struk & Waktu',
          'Penerima Terdaftar',
          'Pupuk',
          'Jumlah',
          'Metode & Perwakilan',
          'Petugas Jaga',
          'Catatan',
        ],
      ],
      body: rows,
      styles: {
        fontSize: 7.5,
        cellPadding: 2.5,
        textColor: [15, 23, 42],
        lineColor: [226, 232, 240],
        lineWidth: 0.1,
        valign: 'top',
      },
      headStyles: {
        fillColor: [21, 128, 61],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { cellWidth: 10, halign: 'center' },
        1: { cellWidth: 36 },
        2: { cellWidth: 48 },
        3: { cellWidth: 18, halign: 'center' },
        4: { cellWidth: 22, halign: 'right' },
        5: { cellWidth: 58 },
        6: { cellWidth: 30 },
        7: { cellWidth: 'auto' },
      },
      didDrawPage: (hookData) => {
        const pageCount = doc.getNumberOfPages();
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text(
          `Halaman ${hookData.pageNumber} dari ${pageCount}`,
          doc.internal.pageSize.getWidth() - 14,
          doc.internal.pageSize.getHeight() - 8,
          { align: 'right' }
        );
      },
    });

    const dateStamp = new Date().toISOString().slice(0, 10);
    doc.save(`riwayat-penebusan-pupuk-${dateStamp}.pdf`);
  }

  function handleDownloadDistributorPdf() {
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4',
    });

    const totalUrea = filteredRestocks.reduce((sum, r) => sum + r.urea_kg, 0);
    const totalNpk = filteredRestocks.reduce((sum, r) => sum + r.npk_kg, 0);
    const totalOrg = filteredRestocks.reduce((sum, r) => sum + r.organik_kg, 0);
    const grandTotal = filteredRestocks.reduce((sum, r) => sum + r.total_kg, 0);
    const printedAt = formatDateTime(new Date().toISOString());

    doc.setFontSize(14);
    doc.setTextColor(15, 23, 42);
    doc.text('LAPORAN RIWAYAT PENEBUSAN STOK KE DISTRIBUTOR', 14, 15);

    doc.setFontSize(10);
    doc.setTextColor(51, 65, 85);
    doc.text(`${storeName} (${storeCode})`, 14, 21);

    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Dicetak: ${printedAt}   |   Total Nota: ${filteredRestocks.length}   |   Urea: ${formatKg(totalUrea)}   |   NPK: ${formatKg(totalNpk)}   |   Organik: ${formatKg(totalOrg)}   |   Total Masuk: ${formatKg(grandTotal)}`,
      14,
      27
    );

    const rows = filteredRestocks.map((r, idx) => [
      String(idx + 1),
      r.nota_number,
      r.nota_date,
      r.urea_kg > 0 ? `+${formatKg(r.urea_kg)}` : '-',
      r.npk_kg > 0 ? `+${formatKg(r.npk_kg)}` : '-',
      r.organik_kg > 0 ? `+${formatKg(r.organik_kg)}` : '-',
      `+${formatKg(r.total_kg)}`,
      `${r.operator_name}${r.notes ? `\n${r.notes}` : ''}`,
    ]);

    autoTable(doc, {
      startY: 31,
      head: [['No', 'No. Nota / DO', 'Tanggal Nota', 'Urea', 'NPK', 'Organik', 'Total Masuk', 'Petugas & Catatan']],
      body: rows,
      styles: {
        fontSize: 8,
        cellPadding: 2.5,
        textColor: [15, 23, 42],
        lineColor: [226, 232, 240],
        lineWidth: 0.1,
        valign: 'top',
      },
      headStyles: {
        fillColor: [21, 128, 61],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { cellWidth: 10, halign: 'center' },
        1: { cellWidth: 46 },
        2: { cellWidth: 28 },
        3: { cellWidth: 26, halign: 'right' },
        4: { cellWidth: 26, halign: 'right' },
        5: { cellWidth: 26, halign: 'right' },
        6: { cellWidth: 30, halign: 'right' },
        7: { cellWidth: 'auto' },
      },
      didDrawPage: (hookData) => {
        const pageCount = doc.getNumberOfPages();
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text(
          `Halaman ${hookData.pageNumber} dari ${pageCount}`,
          doc.internal.pageSize.getWidth() - 14,
          doc.internal.pageSize.getHeight() - 8,
          { align: 'right' }
        );
      },
    });

    const dateStamp = new Date().toISOString().slice(0, 10);
    doc.save(`riwayat-tebus-distributor-${dateStamp}.pdf`);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Riwayat Penebusan & Audit</h1>
          <p className="text-sm text-slate-600 mt-1">
            Catatan lengkap penebusan petani maupun riwayat nota penebusan stok toko ke gudang distributor.
          </p>
        </div>

        <button
          type="button"
          onClick={activeTab === 'petani' ? handleDownloadPdf : handleDownloadDistributorPdf}
          disabled={activeTab === 'petani' ? filtered.length === 0 : filteredRestocks.length === 0}
          className="min-h-[44px] px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap self-start sm:self-auto"
        >
          <FileDown className="w-4 h-4" aria-hidden="true" />
          <span>Unduh PDF</span>
        </button>
      </div>

      {/* Tab Switcher: Farmer Redemptions vs Distributor Restocks */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
        <button
          type="button"
          onClick={() => setActiveTab('petani')}
          className={`min-h-[40px] px-4 py-2 text-xs sm:text-sm font-semibold rounded-md transition-colors whitespace-nowrap ${
            activeTab === 'petani' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Penebusan Petani ({transactions.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('distributor')}
          className={`min-h-[40px] px-4 py-2 text-xs sm:text-sm font-semibold rounded-md transition-colors whitespace-nowrap ${
            activeTab === 'distributor' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Penebusan ke Distributor ({distributorRestocks.length})
        </button>
      </div>

      {activeTab === 'distributor' ? (
        <>
          {/* Filter Bar Distributor */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-8 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={restockSearch}
                onChange={(e) => setRestockSearch(e.target.value)}
                placeholder="Cari nomor nota / DO, tanggal, petugas, atau catatan..."
                className="w-full min-h-[44px] pl-9 pr-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div className="sm:col-span-4">
              <select
                value={restockFertilizerFilter}
                onChange={(e) => setRestockFertilizerFilter(e.target.value as any)}
                className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">Semua Jenis Pupuk</option>
                <option value="UREA">Ada Urea Masuk</option>
                <option value="NPK">Ada NPK Phonska Masuk</option>
                <option value="ORGANIK">Ada Petroganik Masuk</option>
              </select>
            </div>
          </div>

          {filteredRestocks.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Belum ada riwayat transaksi penebusan stok ke gudang distributor.
            </div>
          ) : (
            <>
              {/* Mobile Cards Distributor */}
              <div className="space-y-3 md:hidden">
                {filteredRestocks.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRestock(r)}
                    className="w-full text-left bg-white border border-slate-200 hover:bg-slate-50 rounded-xl p-4 space-y-2.5 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-mono font-bold text-slate-900 truncate">Nota: {r.nota_number}</p>
                        <p className="text-xs font-mono text-slate-500 mt-0.5">{r.nota_date}</p>
                      </div>
                      <span className="text-sm font-bold font-mono tabular-nums text-emerald-700 shrink-0">
                        +{formatKg(r.total_kg)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 border border-slate-200 rounded-lg p-2 text-xs font-mono tabular-nums">
                      <div>
                        <p className="text-[10px] text-slate-500">Urea</p>
                        <p className="font-semibold text-slate-900">{r.urea_kg > 0 ? `+${formatKg(r.urea_kg)}` : '-'}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-500">NPK</p>
                        <p className="font-semibold text-slate-900">{r.npk_kg > 0 ? `+${formatKg(r.npk_kg)}` : '-'}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-500">Organik</p>
                        <p className="font-semibold text-slate-900">
                          {r.organik_kg > 0 ? `+${formatKg(r.organik_kg)}` : '-'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-1 text-xs text-slate-500">
                      <span>{r.operator_name}</span>
                      {r.notes && <span className="truncate max-w-[180px]">{r.notes}</span>}
                    </div>
                  </button>
                ))}
              </div>

              {/* Desktop Table Distributor */}
              <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-3 px-4">No. Nota & Tanggal</th>
                        <th className="py-3 px-4 text-right">Urea</th>
                        <th className="py-3 px-4 text-right">NPK Phonska</th>
                        <th className="py-3 px-4 text-right">Petroganik</th>
                        <th className="py-3 px-4 text-right">Total Masuk</th>
                        <th className="py-3 px-4">Petugas & Catatan</th>
                        <th className="py-3 px-4 text-right">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredRestocks.map((r) => (
                        <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                          <td className="py-3 px-4 text-xs">
                            <p className="font-mono font-bold text-slate-900">{r.nota_number}</p>
                            <p className="font-mono tabular-nums text-slate-500">{r.nota_date}</p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-800">
                            {r.urea_kg > 0 ? `+${formatKg(r.urea_kg)}` : '-'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-800">
                            {r.npk_kg > 0 ? `+${formatKg(r.npk_kg)}` : '-'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-800">
                            {r.organik_kg > 0 ? `+${formatKg(r.organik_kg)}` : '-'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-emerald-700">
                            +{formatKg(r.total_kg)}
                          </td>
                          <td className="py-3 px-4 text-xs">
                            <p className="font-medium text-slate-800">{r.operator_name}</p>
                            {r.notes && <p className="text-slate-500 truncate max-w-xs">{r.notes}</p>}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setSelectedRestock(r)}
                                className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
                                aria-label={`Lihat detail nota ${r.nota_number}`}
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              {userRole === 'pemilik' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCancelError(null);
                                    setCancelTarget({ kind: 'restock', item: r });
                                  }}
                                  className="p-2 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg"
                                  aria-label={`Batalkan nota ${r.nota_number}`}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </>
      ) : (
        <>
          {/* Filter Bar Petani */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari no. struk, nama/NIK petani, nama/NIK wakil, petugas..."
                className="w-full min-h-[44px] pl-9 pr-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div className="sm:col-span-3">
              <select
                value={modeFilter}
                onChange={(e) => setModeFilter(e.target.value as any)}
                className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">Semua Metode</option>
                <option value="langsung">Langsung</option>
                <option value="diwakilkan">Diwakilkan</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <select
                value={fertilizerFilter}
                onChange={(e) => setFertilizerFilter(e.target.value as any)}
                className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">Semua Jenis Pupuk</option>
                <option value="UREA">Urea</option>
                <option value="NPK">NPK Phonska</option>
                <option value="ORGANIK">Petroganik</option>
              </select>
            </div>
          </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Tidak ada riwayat transaksi yang sesuai filter.
        </div>
      ) : (
        <>
          {/* Mobile Card View */}
          <div className="space-y-3 md:hidden">
            {filtered.map((tx) => (
              <button
                key={tx.id}
                type="button"
                onClick={() => setSelectedTx(tx)}
                className="w-full text-left bg-white border border-slate-200 hover:bg-slate-50 rounded-xl p-4 space-y-2.5 transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-mono text-slate-500">{tx.receipt_no}</p>
                    <p className="text-base font-bold text-slate-900 mt-0.5">{tx.recipient_name}</p>
                    <p className="text-xs font-mono text-slate-500">{tx.recipient_nik}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold font-mono tabular-nums text-slate-900">
                      -{formatKg(tx.quantity_kg)}
                    </p>
                    <p className="text-xs font-mono text-slate-600">{tx.fertilizer_code}</p>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                  <span
                    className={`font-semibold ${
                      tx.purchase_mode === 'diwakilkan' ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {tx.purchase_mode === 'diwakilkan' ? `Diwakilkan (${tx.proxy_name})` : 'Langsung'}
                  </span>
                  <span className="font-mono text-slate-500">{formatDateTime(tx.created_at)}</span>
                </div>
              </button>
            ))}
          </div>

          {/* Desktop Table View */}
          <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">No. Struk & Waktu</th>
                    <th className="py-3 px-4">Penerima Terdaftar</th>
                    <th className="py-3 px-4">Pupuk</th>
                    <th className="py-3 px-4 text-right">Jumlah</th>
                    <th className="py-3 px-4">Metode & Perwakilan</th>
                    <th className="py-3 px-4">Petugas Jaga</th>
                    <th className="py-3 px-4 text-right">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filtered.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4 text-xs">
                        <p className="font-mono font-semibold text-slate-900">{tx.receipt_no}</p>
                        <p className="font-mono tabular-nums text-slate-500">{formatDateTime(tx.created_at)}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900">{tx.recipient_name}</p>
                        <p className="text-xs font-mono text-slate-500">{tx.recipient_nik}</p>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-800">
                        {tx.fertilizer_code}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        -{formatKg(tx.quantity_kg)}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {tx.purchase_mode === 'diwakilkan' ? (
                          <div>
                            <span className="font-semibold text-amber-700">Diwakilkan</span>
                            <p className="text-slate-700">
                              {tx.proxy_name} ({tx.proxy_relation})
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">NIK: {tx.proxy_nik || '-'}</p>
                          </div>
                        ) : (
                          <span className="font-semibold text-emerald-700">Langsung (Penerima Asli)</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">{tx.operator_name}</td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedTx(tx)}
                            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
                            aria-label={`Lihat detail ${tx.receipt_no}`}
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {userRole === 'pemilik' && (
                            <button
                              type="button"
                              onClick={() => {
                                setCancelError(null);
                                setCancelTarget({ kind: 'tx', item: tx });
                              }}
                              className="p-2 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg"
                              aria-label={`Batalkan transaksi ${tx.receipt_no}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
        </>
      )}

      {/* Detail Modal: Distributor Restock */}
      {selectedRestock && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3">
              <div>
                <p className="text-xs font-mono text-slate-500">Nota: {selectedRestock.nota_number}</p>
                <h2 className="text-lg font-bold text-slate-900 mt-0.5">Detail Penebusan ke Distributor</h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRestock(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-slate-500">Tanggal Nota</dt>
                <dd className="font-mono font-semibold text-slate-900 mt-0.5">{selectedRestock.nota_date}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Waktu Input</dt>
                <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                  {formatDateTime(selectedRestock.created_at)}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-slate-500">Dicatat Oleh</dt>
                <dd className="font-semibold text-slate-900 mt-0.5">{selectedRestock.operator_name}</dd>
              </div>
            </dl>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs">
              <p className="font-semibold text-slate-800">Rincian Pupuk Masuk</p>
              <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                <div>
                  <span className="text-slate-500 block">Urea</span>
                  <span className="font-bold text-slate-900">
                    {selectedRestock.urea_kg > 0 ? `+${formatKg(selectedRestock.urea_kg)}` : '-'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">NPK Phonska</span>
                  <span className="font-bold text-slate-900">
                    {selectedRestock.npk_kg > 0 ? `+${formatKg(selectedRestock.npk_kg)}` : '-'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Petroganik</span>
                  <span className="font-bold text-slate-900">
                    {selectedRestock.organik_kg > 0 ? `+${formatKg(selectedRestock.organik_kg)}` : '-'}
                  </span>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-200 flex items-center justify-between font-mono font-bold text-emerald-700">
                <span>Total Stok Masuk</span>
                <span>+{formatKg(selectedRestock.total_kg)}</span>
              </div>
              {selectedRestock.notes && (
                <p className="pt-2 border-t border-slate-200 text-slate-700">Catatan: {selectedRestock.notes}</p>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row gap-2">
              {userRole === 'pemilik' && (
                <button
                  type="button"
                  onClick={() => {
                    setCancelError(null);
                    setCancelTarget({ kind: 'restock', item: selectedRestock });
                  }}
                  className="min-h-[44px] px-4 py-2.5 border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                  <span>Batalkan / Hapus Nota</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedRestock(null)}
                className="flex-1 min-h-[44px] py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-lg"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detail Audit Modal */}
      {selectedTx && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3">
              <div>
                <p className="text-xs font-mono text-slate-500">{selectedTx.receipt_no}</p>
                <h2 className="text-lg font-bold text-slate-900 mt-0.5">Detail Audit Penebusan</h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTx(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-slate-500">Waktu Transaksi</dt>
                <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                  {formatDateTime(selectedTx.created_at)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Petugas Jaga</dt>
                <dd className="font-semibold text-slate-900 mt-0.5">{selectedTx.operator_name}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Penerima Terdaftar</dt>
                <dd className="font-semibold text-slate-900 mt-0.5">{selectedTx.recipient_name}</dd>
              </div>
              <div>
                <dt className="text-slate-500">NIK Penerima</dt>
                <dd className="font-mono font-semibold text-slate-900 mt-0.5">{selectedTx.recipient_nik}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Pupuk & Kuota Dikurangi</dt>
                <dd className="font-mono font-bold text-slate-900 mt-0.5">
                  {selectedTx.fertilizer_name} ({formatKg(selectedTx.quantity_kg)})
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Metode Pengambilan</dt>
                <dd
                  className={`font-semibold mt-0.5 ${
                    selectedTx.purchase_mode === 'diwakilkan' ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {selectedTx.purchase_mode === 'diwakilkan' ? 'Diwakilkan' : 'Langsung (Penerima Asli)'}
                </dd>
              </div>
            </dl>

            {(selectedTx.purchase_mode === 'diwakilkan' || selectedTx.special_notes) && (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs">
                {selectedTx.purchase_mode === 'diwakilkan' && (
                  <>
                    <p className="font-semibold text-slate-800">Identitas Perwakilan</p>
                    <p className="text-slate-700">
                      Nama Wakil: <strong>{selectedTx.proxy_name || '-'}</strong>
                    </p>
                    <p className="text-slate-700">
                      NIK Wakil: <span className="font-mono font-semibold">{selectedTx.proxy_nik || '-'}</span>
                    </p>
                    <p className="text-slate-700">
                      Hubungan Keluarga: <strong>{selectedTx.proxy_relation || '-'}</strong>
                    </p>
                  </>
                )}
                {selectedTx.special_notes && (
                  <p
                    className={`text-slate-700 ${
                      selectedTx.purchase_mode === 'diwakilkan' ? 'pt-2 border-t border-slate-200' : ''
                    }`}
                  >
                    Catatan: {selectedTx.special_notes}
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row gap-2">
              {userRole === 'pemilik' && (
                <button
                  type="button"
                  onClick={() => {
                    setCancelError(null);
                    setCancelTarget({ kind: 'tx', item: selectedTx });
                  }}
                  className="min-h-[44px] px-4 py-2.5 border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                  <span>Batalkan / Hapus</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedTx(null)}
                className="flex-1 min-h-[44px] py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-lg"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Owner Confirmation Modal: Cancel & Revert Stock/Quota */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {cancelTarget.kind === 'tx'
                    ? 'Batalkan Transaksi Penebusan?'
                    : 'Batalkan Nota Penebusan Distributor?'}
                </h2>
                <p className="text-xs font-mono text-slate-500 mt-0.5">
                  {cancelTarget.kind === 'tx'
                    ? cancelTarget.item.receipt_no
                    : `Nota: ${cancelTarget.item.nota_number}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-1.5 leading-relaxed">
              {cancelTarget.kind === 'tx' ? (
                <>
                  <p>
                    Transaksi atas nama <strong>{cancelTarget.item.recipient_name}</strong> akan dihapus dari riwayat.
                  </p>
                  <p>
                    Stok gudang <strong>{cancelTarget.item.fertilizer_code}</strong> otomatis dikembalikan{' '}
                    <strong className="font-mono">+{formatKg(cancelTarget.item.quantity_kg)}</strong> dan sisa kuota
                    petani bertambah kembali.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    Nota <strong>{cancelTarget.item.nota_number}</strong> akan dihapus dari riwayat distributor.
                  </p>
                  <p>
                    Stok gudang otomatis dikurangi kembali sejumlah{' '}
                    <strong className="font-mono">-{formatKg(cancelTarget.item.total_kg)}</strong> sesuai isi nota.
                  </p>
                </>
              )}
            </div>

            {cancelError && (
              <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {cancelError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={cancelling}
                onClick={() => setCancelTarget(null)}
                className="min-h-[44px] px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-lg"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void handleConfirmCancel()}
                className="min-h-[44px] px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg"
              >
                {cancelling ? 'Memproses...' : 'Ya, Batalkan & Kembalikan Saldo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
