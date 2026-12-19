import React, { useMemo, useState } from 'react';
import { ArrowRight, FileSpreadsheet, FileUp, Pencil, Plus, Search, X } from 'lucide-react';
import type { AllocationSettings, Recipient, UserRole } from '../types.ts';
import { formatKg, formatNumber, formatSeasonMt } from '../utils/format.ts';
import { ExcelImportModal } from './ExcelImportModal.tsx';
import { PdfImportModal } from './PdfImportModal.tsx';

interface RecipientsPanelProps {
  token: string;
  userRole: UserRole;
  recipients: Recipient[];
  allocationSettings: AllocationSettings;
  onNavigateToApproved: () => void;
  onRefresh: () => void;
}

export const RecipientsPanel: React.FC<RecipientsPanelProps> = ({
  token,
  userRole,
  recipients,
  allocationSettings,
  onNavigateToApproved,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [poktanFilter, setPoktanFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');

  const [showExcelModal, setShowExcelModal] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingRecipient, setEditingRecipient] = useState<Recipient | null>(null);

  // Add RDKK farmer form (planned quotas)
  const [nik, setNik] = useState('');
  const [fullName, setFullName] = useState('');
  const [poktan, setPoktan] = useState('');
  const [village, setVillage] = useState('');
  const [commodity, setCommodity] = useState('Padi Sawah');
  const [landArea, setLandArea] = useState('1.0');
  const [phone, setPhone] = useState('');
  const [planUrea, setPlanUrea] = useState('250');
  const [planNpk, setPlanNpk] = useState('200');
  const [planOrganik, setPlanOrganik] = useState('150');

  // Edit RDKK farmer form
  const [editNik, setEditNik] = useState('');
  const [editFullName, setEditFullName] = useState('');
  const [editPoktan, setEditPoktan] = useState('');
  const [editVillage, setEditVillage] = useState('');
  const [editCommodity, setEditCommodity] = useState('');
  const [editLandArea, setEditLandArea] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editPlanUrea, setEditPlanUrea] = useState('');
  const [editPlanNpk, setEditPlanNpk] = useState('');
  const [editPlanOrganik, setEditPlanOrganik] = useState('');
  const [editActive, setEditActive] = useState(true);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const poktanOptions = useMemo(() => {
    return Array.from(new Set(recipients.map((r) => r.poktan))).sort();
  }, [recipients]);

  const totals = useMemo(() => {
    return recipients.reduce(
      (acc, r) => {
        if (r.is_active === 1) acc.active++;
        acc.urea += r.plan_urea_kg;
        acc.npk += r.plan_npk_kg;
        acc.organik += r.plan_organik_kg;
        return acc;
      },
      { active: 0, urea: 0, npk: 0, organik: 0 }
    );
  }, [recipients]);

  const filteredRecipients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return recipients.filter((r) => {
      if (poktanFilter !== 'ALL' && r.poktan !== poktanFilter) return false;
      if (statusFilter === 'ACTIVE' && r.is_active !== 1) return false;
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

  function openEditModal(r: Recipient) {
    setFormError(null);
    setEditingRecipient(r);
    setEditNik(r.nik);
    setEditFullName(r.full_name);
    setEditPoktan(r.poktan);
    setEditVillage(r.village);
    setEditCommodity(r.commodity);
    setEditLandArea(String(r.land_area_ha));
    setEditPhone(r.phone || '');
    setEditPlanUrea(String(r.plan_urea_kg));
    setEditPlanNpk(String(r.plan_npk_kg));
    setEditPlanOrganik(String(r.plan_organik_kg));
    setEditActive(r.is_active === 1);
  }

  async function handleAddRecipient(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const res = await fetch('/api/recipients', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          nik,
          full_name: fullName,
          poktan,
          village,
          commodity,
          land_area_ha: Number(landArea),
          phone,
          plan_urea_kg: Number(planUrea),
          plan_npk_kg: Number(planNpk),
          plan_organik_kg: Number(planOrganik),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || 'Gagal menambahkan data RDKK petani.');
        return;
      }
      setShowAddModal(false);
      setNik('');
      setFullName('');
      setPoktan('');
      setVillage('');
      setPhone('');
      onRefresh();
    } catch {
      setFormError('Gagal terhubung ke server.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingRecipient) return;
    setFormError(null);
    setSaving(true);
    try {
      const res = await fetch(`/api/recipients/${editingRecipient.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          nik: editNik,
          full_name: editFullName,
          poktan: editPoktan,
          village: editVillage,
          commodity: editCommodity,
          land_area_ha: Number(editLandArea),
          phone: editPhone,
          plan_urea_kg: Number(editPlanUrea),
          plan_npk_kg: Number(editPlanNpk),
          plan_organik_kg: Number(editPlanOrganik),
          recalculate_from_plan: true,
          is_active: editActive,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || 'Gagal memperbarui data RDKK petani.');
        return;
      }
      setEditingRecipient(null);
      onRefresh();
    } catch {
      setFormError('Gagal terhubung ke server.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Owner Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">RDKK Petani (Kuota Rencana)</h1>
          <p className="text-sm text-slate-600 mt-1">
            Database usulan rencana kebutuhan pupuk petani. Kuota resmi yang boleh ditebus di-generate pada menu Kuota
            Disetujui.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {userRole === 'pemilik' && (
            <>
              <button
                type="button"
                onClick={() => setShowExcelModal(true)}
                className="min-h-[44px] px-4 py-2 bg-white border border-emerald-700/40 hover:bg-emerald-50 text-emerald-900 text-sm font-semibold rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                <span>Upload Excel / CSV</span>
              </button>
              <button
                type="button"
                onClick={() => setShowPdfModal(true)}
                className="min-h-[44px] px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-900 text-sm font-semibold rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap"
              >
                <FileUp className="w-4 h-4 text-slate-600" aria-hidden="true" />
                <span>Upload PDF</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setShowAddModal(true);
                }}
                className="min-h-[44px] px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Tambah RDKK</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* RDKK Plan Summary Strip + Link to Kuota Disetujui */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Petani Terdaftar RDKK</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatNumber(recipients.length)} petani
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">{formatNumber(totals.active)} aktif</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Rencana Urea</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">{formatKg(totals.urea)}</p>
          <p className="text-[11px] font-mono text-slate-500 mt-0.5">SK Aktif: {allocationSettings.pct_urea}%</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Rencana NPK</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">{formatKg(totals.npk)}</p>
          <p className="text-[11px] font-mono text-slate-500 mt-0.5">SK Aktif: {allocationSettings.pct_npk}%</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2">
          <div>
            <p className="text-xs text-slate-500">Total Rencana Organik</p>
            <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">{formatKg(totals.organik)}</p>
          </div>
          <button
            type="button"
            onClick={onNavigateToApproved}
            className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 inline-flex items-center gap-1 self-start"
          >
            <span>Lihat Kuota Disetujui</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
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
            <option value="ALL">Semua Status</option>
            <option value="ACTIVE">Aktif</option>
            <option value="INACTIVE">Nonaktif</option>
          </select>
        </div>
      </div>

      {/* Empty State */}
      {filteredRecipients.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-900">Tidak ada data RDKK petani yang cocok</p>
          <p className="text-xs text-slate-500">
            Ubah kata kunci pencarian atau upload file Excel/CSV atau PDF RDKK baru ke database.
          </p>
        </div>
      ) : (
        <>
          {/* Mobile Card List (375px-767px) */}
          <div className="space-y-3 md:hidden">
            {filteredRecipients.map((r) => (
              <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-slate-900 truncate">{r.full_name}</h3>
                    <p className="text-xs font-mono text-slate-500 mt-0.5">{r.nik}</p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {r.poktan} · {r.village} · {r.commodity} ({r.land_area_ha} Ha)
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
                    <p className="text-[11px] text-slate-500">Rencana Urea</p>
                    <p className="text-xs font-mono tabular-nums font-bold text-slate-900">
                      {formatKg(r.plan_urea_kg)}
                    </p>
                    {formatSeasonMt(r.plan_urea_mt1_kg, r.plan_urea_mt2_kg, r.plan_urea_mt3_kg) && (
                      <p className="text-[9px] font-mono text-slate-500 mt-0.5 leading-tight">
                        {formatSeasonMt(r.plan_urea_mt1_kg, r.plan_urea_mt2_kg, r.plan_urea_mt3_kg)}
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">Rencana NPK</p>
                    <p className="text-xs font-mono tabular-nums font-bold text-slate-900">
                      {formatKg(r.plan_npk_kg)}
                    </p>
                    {formatSeasonMt(r.plan_npk_mt1_kg, r.plan_npk_mt2_kg, r.plan_npk_mt3_kg) && (
                      <p className="text-[9px] font-mono text-slate-500 mt-0.5 leading-tight">
                        {formatSeasonMt(r.plan_npk_mt1_kg, r.plan_npk_mt2_kg, r.plan_npk_mt3_kg)}
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">Rencana Org</p>
                    <p className="text-xs font-mono tabular-nums font-bold text-slate-900">
                      {formatKg(r.plan_organik_kg)}
                    </p>
                    {formatSeasonMt(r.plan_organik_mt1_kg, r.plan_organik_mt2_kg, r.plan_organik_mt3_kg) && (
                      <p className="text-[9px] font-mono text-slate-500 mt-0.5 leading-tight">
                        {formatSeasonMt(r.plan_organik_mt1_kg, r.plan_organik_mt2_kg, r.plan_organik_mt3_kg)}
                      </p>
                    )}
                  </div>
                </div>

                {userRole === 'pemilik' && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(r)}
                      className="w-full min-h-[44px] px-3 py-2 border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5"
                    >
                      <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Edit Data & Rencana RDKK</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Desktop Table (>= 768px) */}
          <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Petani & NIK</th>
                    <th className="py-3 px-4">Poktan & Desa</th>
                    <th className="py-3 px-4">Komoditas</th>
                    <th className="py-3 px-4 text-right">Rencana Urea</th>
                    <th className="py-3 px-4 text-right">Rencana NPK</th>
                    <th className="py-3 px-4 text-right">Rencana Organik</th>
                    <th className="py-3 px-4">Status</th>
                    {userRole === 'pemilik' && <th className="py-3 px-4 text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredRecipients.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900">{r.full_name}</p>
                        <p className="text-xs font-mono text-slate-500">{r.nik}</p>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <p className="font-medium text-slate-800">{r.poktan}</p>
                        <p className="text-slate-500">{r.village}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        <p>{r.commodity}</p>
                        <p className="font-mono text-slate-500">{r.land_area_ha} Ha</p>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                        <span className="font-semibold text-slate-900">{formatKg(r.plan_urea_kg)}</span>
                        {formatSeasonMt(r.plan_urea_mt1_kg, r.plan_urea_mt2_kg, r.plan_urea_mt3_kg) && (
                          <span className="block text-[10px] font-normal text-slate-500 whitespace-nowrap mt-0.5">
                            {formatSeasonMt(r.plan_urea_mt1_kg, r.plan_urea_mt2_kg, r.plan_urea_mt3_kg)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                        <span className="font-semibold text-slate-900">{formatKg(r.plan_npk_kg)}</span>
                        {formatSeasonMt(r.plan_npk_mt1_kg, r.plan_npk_mt2_kg, r.plan_npk_mt3_kg) && (
                          <span className="block text-[10px] font-normal text-slate-500 whitespace-nowrap mt-0.5">
                            {formatSeasonMt(r.plan_npk_mt1_kg, r.plan_npk_mt2_kg, r.plan_npk_mt3_kg)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                        <span className="font-semibold text-slate-900">{formatKg(r.plan_organik_kg)}</span>
                        {formatSeasonMt(r.plan_organik_mt1_kg, r.plan_organik_mt2_kg, r.plan_organik_mt3_kg) && (
                          <span className="block text-[10px] font-normal text-slate-500 whitespace-nowrap mt-0.5">
                            {formatSeasonMt(r.plan_organik_mt1_kg, r.plan_organik_mt2_kg, r.plan_organik_mt3_kg)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span className={`font-semibold ${r.is_active === 1 ? 'text-emerald-700' : 'text-red-600'}`}>
                          {r.is_active === 1 ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      {userRole === 'pemilik' && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditModal(r)}
                            className="px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-200 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1"
                            aria-label={`Edit data RDKK ${r.full_name}`}
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Excel / CSV Import Modal */}
      {showExcelModal && (
        <ExcelImportModal
          token={token}
          onClose={() => setShowExcelModal(false)}
          onImported={() => onRefresh()}
        />
      )}

      {/* PDF Import Modal */}
      {showPdfModal && (
        <PdfImportModal
          token={token}
          onClose={() => setShowPdfModal(false)}
          onImported={() => onRefresh()}
        />
      )}

      {/* Add RDKK Farmer Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Tambah Petani ke RDKK</h2>
                <p className="text-xs text-slate-500">
                  Isi data petani & rencana kebutuhan awal. Kuota disetujui otomatis mengikuti SK aktif.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">{formError}</div>}

            <form onSubmit={handleAddRecipient} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">NIK (16 Digit) *</label>
                  <input
                    type="text"
                    required
                    maxLength={16}
                    value={nik}
                    onChange={(e) => setNik(e.target.value.replace(/\D/g, ''))}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Nama Lengkap *</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kelompok Tani (Poktan) *</label>
                  <input
                    type="text"
                    required
                    value={poktan}
                    onChange={(e) => setPoktan(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Desa / Dusun *</label>
                  <input
                    type="text"
                    required
                    value={village}
                    onChange={(e) => setVillage(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Komoditas *</label>
                  <input
                    type="text"
                    required
                    value={commodity}
                    onChange={(e) => setCommodity(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Lahan (Ha) *</label>
                  <input
                    type="number"
                    step="0.05"
                    min="0.05"
                    required
                    value={landArea}
                    onChange={(e) => setLandArea(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">No. HP</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Rencana Urea (kg)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={planUrea}
                    onChange={(e) => setPlanUrea(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Rencana NPK (kg)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={planNpk}
                    onChange={(e) => setPlanNpk(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Rencana Org (kg)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={planOrganik}
                    onChange={(e) => setPlanOrganik(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="min-h-[44px] px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
                >
                  {saving ? 'Menyimpan...' : 'Simpan ke RDKK'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit RDKK Farmer Modal */}
      {editingRecipient && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Edit Data RDKK Petani</h2>
                <p className="text-xs text-slate-500">
                  Perbarui identitas petani atau kuota rencana RDKK (kuota disetujui dihitung ulang sesuai % aktif).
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

            {formError && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">{formError}</div>}

            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">NIK (16 Digit) *</label>
                  <input
                    type="text"
                    required
                    maxLength={16}
                    value={editNik}
                    onChange={(e) => setEditNik(e.target.value.replace(/\D/g, ''))}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Nama Lengkap *</label>
                  <input
                    type="text"
                    required
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kelompok Tani (Poktan) *</label>
                  <input
                    type="text"
                    required
                    value={editPoktan}
                    onChange={(e) => setEditPoktan(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Desa / Dusun *</label>
                  <input
                    type="text"
                    required
                    value={editVillage}
                    onChange={(e) => setEditVillage(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Komoditas *</label>
                  <input
                    type="text"
                    required
                    value={editCommodity}
                    onChange={(e) => setEditCommodity(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Lahan (Ha) *</label>
                  <input
                    type="number"
                    step="0.05"
                    min="0.05"
                    required
                    value={editLandArea}
                    onChange={(e) => setEditLandArea(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">No. HP</label>
                  <input
                    type="text"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Rencana Urea (kg)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editPlanUrea}
                    onChange={(e) => setEditPlanUrea(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Rencana NPK (kg)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editPlanNpk}
                    onChange={(e) => setEditPlanNpk(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Rencana Organik (kg)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editPlanOrganik}
                    onChange={(e) => setEditPlanOrganik(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-700"
                />
                <span className="text-sm text-slate-800">Penerima Aktif (diizinkan menebus pupuk)</span>
              </label>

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
                  disabled={saving}
                  className="min-h-[44px] px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
