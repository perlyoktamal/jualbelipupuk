import { useCallback, useEffect, useState } from 'react';
import {
  CheckSquare,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  PackageMinus,
  RefreshCw,
  Settings,
  Store,
  Users,
} from 'lucide-react';
import { ApprovedQuotaPanel } from './components/ApprovedQuotaPanel.tsx';
import { AuthView } from './components/AuthView.tsx';
import { DeductionPanel } from './components/DeductionPanel.tsx';
import { OverviewPanel } from './components/OverviewPanel.tsx';
import { RecipientsPanel } from './components/RecipientsPanel.tsx';
import { StoreAdminPanel } from './components/StoreAdminPanel.tsx';
import { TransactionsPanel } from './components/TransactionsPanel.tsx';
import type { AuthUser, DashboardPayload } from './types.ts';

type ActiveSection = 'overview' | 'deduction' | 'recipients' | 'approved' | 'transactions' | 'admin';

export default function App() {
  const [setupStatus, setSetupStatus] = useState<{
    loaded: boolean;
    setupRequired: boolean;
    storeName: string;
    storeCode: string;
  }>({
    loaded: false,
    setupRequired: false,
    storeName: 'Kios Tani Makmur Jaya',
    storeCode: 'KIOS-RDKK-330214',
  });

  // Session token kept strictly in React state memory
  const [token, setToken] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);

  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [syncConnected, setSyncConnected] = useState(false);

  const [activeSection, setActiveSection] = useState<ActiveSection>('overview');
  const [preselectedNik, setPreselectedNik] = useState<string | undefined>(undefined);

  const loadSetupStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status');
      const data = await res.json();
      setSetupStatus({
        loaded: true,
        setupRequired: Boolean(data.setupRequired),
        storeName: data.storeName || 'Kios Tani Makmur Jaya',
        storeCode: data.storeCode || 'KIOS-RDKK-330214',
      });
    } catch {
      setSetupStatus((prev) => ({ ...prev, loaded: true }));
    }
  }, []);

  useEffect(() => {
    void loadSetupStatus();
  }, [loadSetupStatus]);

  const fetchDashboard = useCallback(async () => {
    if (!token) return;
    setLoadingDashboard(true);
    try {
      const res = await fetch('/api/dashboard', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        setToken(null);
        setAuthUser(null);
        setDashboard(null);
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as DashboardPayload;
        setDashboard(data);
      }
    } finally {
      setLoadingDashboard(false);
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    void fetchDashboard();
  }, [token, fetchDashboard]);

  // Real-time SSE stream via authenticated fetch() ReadableStream
  useEffect(() => {
    if (!token) {
      setSyncConnected(false);
      return;
    }

    let cancelled = false;
    let controller: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    async function connectStream() {
      if (cancelled) return;
      controller = new AbortController();

      try {
        const response = await fetch('/api/events', {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          throw new Error('SSE stream unavailable');
        }

        setSyncConnected(true);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const events = buffer.split('\n\n');
          buffer = events.pop() || '';

          for (const rawEvent of events) {
            if (rawEvent.includes('event: state_updated')) {
              void fetchDashboard();
            }
          }
        }
      } catch {
        setSyncConnected(false);
      }

      if (!cancelled) {
        setSyncConnected(false);
        retryTimer = setTimeout(() => {
          void connectStream();
        }, 3000);
      }
    }

    void connectStream();

    return () => {
      cancelled = true;
      setSyncConnected(false);
      controller?.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [token, fetchDashboard]);

  function handleLogout() {
    setToken(null);
    setAuthUser(null);
    setDashboard(null);
    setActiveSection('overview');
    void loadSetupStatus();
  }

  function handleNavigateToDeduction(nik?: string) {
    setPreselectedNik(nik);
    setActiveSection('deduction');
  }

  if (!setupStatus.loaded) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-sm text-slate-600">
        Memuat aplikasi KiosTani Subsidi...
      </div>
    );
  }

  if (!token || !authUser) {
    return (
      <AuthView
        setupRequired={setupStatus.setupRequired}
        storeName={setupStatus.storeName}
        storeCode={setupStatus.storeCode}
        onStaffAuthenticated={(newToken, user) => {
          setToken(newToken);
          setAuthUser(user);
        }}
      />
    );
  }

  const navItems: Array<{
    id: ActiveSection;
    label: string;
    shortLabel: string;
    icon: typeof LayoutDashboard;
    ownerOnly?: boolean;
  }> = [
    { id: 'overview', label: 'Pantau Real-Time', shortLabel: 'Pantau', icon: LayoutDashboard },
    { id: 'deduction', label: 'Penebusan Kuota', shortLabel: 'Tebus', icon: PackageMinus },
    { id: 'recipients', label: 'RDKK Petani', shortLabel: 'RDKK', icon: Users },
    { id: 'approved', label: 'Kuota Disetujui', shortLabel: 'Kuota', icon: CheckSquare },
    { id: 'transactions', label: 'Riwayat Transaksi', shortLabel: 'Riwayat', icon: ClipboardList },
    { id: 'admin', label: 'Toko & Petugas', shortLabel: 'Toko', icon: Settings, ownerOnly: true },
  ];

  const visibleNavItems = navItems.filter((item) => !item.ownerOnly || authUser.role === 'pemilik');

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-30">
        <div className="px-5 py-5 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <Store className="w-5 h-5 text-emerald-700 shrink-0" aria-hidden="true" />
            <span className="text-base font-bold tracking-tight text-slate-900 truncate">KiosTani Subsidi</span>
          </div>
          <p className="text-xs text-slate-500 mt-1 truncate">{dashboard?.storeName || setupStatus.storeName}</p>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id !== 'deduction') setPreselectedNik(undefined);
                  setActiveSection(item.id);
                }}
                className={`w-full min-h-[44px] px-3 py-2.5 rounded-lg text-sm font-medium flex items-center gap-3 transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-emerald-50 text-emerald-800 font-semibold'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="text-xs">
            <p className="font-semibold text-slate-900 truncate">{authUser.full_name}</p>
            <p className="text-slate-500">
              {authUser.role === 'pemilik' ? 'Pemilik Kios' : 'Penjaga Toko'} · @{authUser.username}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full min-h-[40px] px-3 py-2 border border-slate-200 hover:bg-slate-100 rounded-lg text-xs font-semibold text-slate-700 flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Keluar</span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen">
        {/* Top Header (Mobile & Desktop) */}
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-sm border-b border-slate-200 h-13 lg:h-15 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Store className="w-4 h-4 text-emerald-700 lg:hidden shrink-0" aria-hidden="true" />
            <span className="text-sm font-bold text-slate-900 truncate lg:hidden">
              {dashboard?.storeName || setupStatus.storeName}
            </span>
            <span className="hidden lg:inline text-xs font-mono text-slate-500">
              {dashboard?.storeCode || setupStatus.storeCode}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs text-slate-600 hidden sm:inline">
              {syncConnected ? 'Sinkronisasi real-time aktif' : 'Menyambungkan sinkronisasi...'}
            </span>
            <button
              type="button"
              onClick={() => void fetchDashboard()}
              aria-label="Muat ulang data"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loadingDashboard ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Keluar"
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Content (Bottom padding reserves space for mobile bottom tab bar) */}
        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 pb-24 lg:pb-10">
          {!dashboard ? (
            <div className="py-12 text-center text-sm text-slate-500">Memuat data stok & penerima...</div>
          ) : (
            <>
              {activeSection === 'overview' && (
                <OverviewPanel
                  data={dashboard}
                  onNavigateToDeduction={handleNavigateToDeduction}
                  onNavigateToRecipients={() => setActiveSection('approved')}
                  onNavigateToTransactions={() => setActiveSection('transactions')}
                />
              )}

              {activeSection === 'deduction' && (
                <DeductionPanel
                  token={token}
                  recipients={dashboard.recipients}
                  stocks={dashboard.stocks}
                  transactions={dashboard.transactions}
                  preselectedNik={preselectedNik}
                  onTransactionSuccess={() => void fetchDashboard()}
                />
              )}

              {activeSection === 'recipients' && (
                <RecipientsPanel
                  token={token}
                  userRole={authUser.role}
                  recipients={dashboard.recipients}
                  allocationSettings={dashboard.allocationSettings}
                  onNavigateToApproved={() => setActiveSection('approved')}
                  onRefresh={() => void fetchDashboard()}
                />
              )}

              {activeSection === 'approved' && (
                <ApprovedQuotaPanel
                  token={token}
                  userRole={authUser.role}
                  recipients={dashboard.recipients}
                  allocationSettings={dashboard.allocationSettings}
                  allocationHistory={dashboard.allocationHistory}
                  onNavigateToDeduction={handleNavigateToDeduction}
                  onRefresh={() => void fetchDashboard()}
                />
              )}

              {activeSection === 'transactions' && (
                <TransactionsPanel
                  token={token}
                  userRole={authUser.role}
                  transactions={dashboard.transactions}
                  distributorRestocks={dashboard.distributorRestocks ?? []}
                  storeName={dashboard.storeName}
                  storeCode={dashboard.storeCode}
                  onRefresh={() => void fetchDashboard()}
                />
              )}

              {activeSection === 'admin' && authUser.role === 'pemilik' && (
                <StoreAdminPanel
                  token={token}
                  authUser={authUser}
                  data={dashboard}
                  onAuthUpdated={(newToken, updatedUser) => {
                    setToken(newToken);
                    setAuthUser(updatedUser);
                  }}
                  onRefresh={() => void fetchDashboard()}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (Thumb-Zone Ergonomics) */}
      <nav
        aria-label="Navigasi utama ponsel"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 h-16 px-1"
      >
        <div
          className={`grid h-full items-center ${
            visibleNavItems.length === 6
              ? 'grid-cols-6'
              : visibleNavItems.length === 5
                ? 'grid-cols-5'
                : 'grid-cols-4'
          }`}
        >
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id !== 'deduction') setPreselectedNik(undefined);
                  setActiveSection(item.id);
                }}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-lg transition-colors ${
                  active ? 'text-emerald-700 font-semibold' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <Icon className="w-5 h-5" aria-hidden="true" />
                <span className="text-[11px] leading-tight whitespace-nowrap">{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
