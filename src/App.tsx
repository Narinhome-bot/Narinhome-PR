import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  BarChart3,
  Building2,
  ClipboardList,
  Layers,
  LogOut,
  Package,
  RefreshCw,
  ShoppingCart,
} from 'lucide-react';
import { auth } from './lib/firebase.ts';
import {
  apiRequest,
  IssueRecord,
  MasterDataBundle,
  Material,
  PurchaseOrderRecord,
  PurchaseRequestRecord,
  UserProfile,
} from './lib/api.ts';
import { ROLE_LABELS } from './lib/format.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';
import { StockView } from './components/StockView.tsx';
import { PRView } from './components/PRView.tsx';
import { POView } from './components/POView.tsx';
import { BOQAndCostView } from './components/BOQAndCostView.tsx';
import { MasterAndReportsView } from './components/MasterAndReportsView.tsx';

type NavTab = 'stock' | 'pr' | 'po' | 'boq' | 'more';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'stock', label: 'สต๊อกวัสดุ', mobileLabel: 'สต๊อก', icon: Package },
  { id: 'pr', label: 'ขอซื้อ (PR)', mobileLabel: 'ขอซื้อ', icon: ClipboardList },
  { id: 'po', label: 'สั่งซื้อ/รับของ', mobileLabel: 'PO/รับของ', icon: ShoppingCart },
  { id: 'boq', label: 'BOQ · เบิกใช้ · ต้นทุน', mobileLabel: 'BOQ/เบิก', icon: Layers },
  { id: 'more', label: 'รายงาน & ทะเบียน', mobileLabel: 'เพิ่มเติม', icon: BarChart3 },
];

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [dbUser, setDbUser] = useState<UserProfile | null>(null);
  const [master, setMaster] = useState<MasterDataBundle | null>(null);
  const [prs, setPrs] = useState<PurchaseRequestRecord[]>([]);
  const [pos, setPos] = useState<PurchaseOrderRecord[]>([]);
  const [issues, setIssues] = useState<IssueRecord[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('stock');
  const [quickPrMaterial, setQuickPrMaterial] = useState<Material | null>(null);
  const [quickIssueMaterial, setQuickIssueMaterial] = useState<Material | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFirebaseUser(u);
      setAuthReady(true);
      if (!u) {
        setDbUser(null);
        setMaster(null);
      }
    });
    return () => unsub();
  }, []);

  const loadAllData = useCallback(async (silent = false) => {
    if (!auth.currentUser) return;
    if (silent) {
      setRefreshing(true);
    } else {
      setLoadingData(true);
    }
    setAuthError(null);
    try {
      const [meRes, masterRes, prRes, poRes, issueRes] = await Promise.all([
        apiRequest<{ user: UserProfile }>('/me'),
        apiRequest<MasterDataBundle>('/master'),
        apiRequest<PurchaseRequestRecord[]>('/prs'),
        apiRequest<PurchaseOrderRecord[]>('/pos'),
        apiRequest<IssueRecord[]>('/issues'),
      ]);
      setDbUser(meRes.user);
      setMaster(masterRes);
      setPrs(prRes);
      setPos(poRes);
      setIssues(issueRes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลได้';
      setAuthError(msg);
    } finally {
      setLoadingData(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (firebaseUser) {
      loadAllData(false);
    }
  }, [firebaseUser, loadAllData]);

  // Background refresh on window focus and every 30s to keep multi-user approvals synced
  useEffect(() => {
    if (!firebaseUser) return;
    const onFocus = () => loadAllData(true);
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(() => loadAllData(true), 30000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [firebaseUser, loadAllData]);

  const approvalLimit = useMemo(() => {
    const raw = master?.settings.find((s) => s.key === 'approval_limit')?.value ?? '50000';
    const num = Number(raw);
    return Number.isFinite(num) ? num : 50000;
  }, [master?.settings]);

  const pendingCounts = useMemo(() => {
    const pendingPr = prs.filter(
      (p) => p.status === 'pending_approval' || p.status === 'pending_step2'
    ).length;
    const pendingPo = pos.filter(
      (p) =>
        p.status === 'pending_approval' ||
        p.status === 'pending_step2' ||
        p.status === 'waiting_gr' ||
        p.status === 'partial_gr'
    ).length;
    const lowStock = master?.materials.filter((m) => m.active && m.isLowStock).length ?? 0;
    return { pendingPr, pendingPo, lowStock };
  }, [prs, pos, master?.materials]);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-600">
        กำลังเตรียมระบบ...
      </div>
    );
  }

  if (!firebaseUser || (!dbUser && authError)) {
    return (
      <>
        <AuthGate errorMessage={authError} />
        <OfflineIndicator />
      </>
    );
  }

  if (loadingData || !dbUser || !master) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-slate-50 p-4">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-slate-900" />
        <p className="text-sm text-slate-600">กำลังโหลดข้อมูลโครงการและสต๊อกวัสดุ...</p>
      </div>
    );
  }

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeTab)!;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 lg:flex">
      {/* Desktop Left Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white">
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-sky-400 shrink-0">
            <Building2 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-900">ระบบบริหารวัสดุ</p>
            <p className="truncate text-[11px] text-slate-500">โครงการบ้านจัดสรร</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const countText =
              item.id === 'stock' && pendingCounts.lowStock > 0
                ? String(pendingCounts.lowStock)
                : item.id === 'pr' && pendingCounts.pendingPr > 0
                  ? String(pendingCounts.pendingPr)
                  : item.id === 'po' && pendingCounts.pendingPo > 0
                    ? String(pendingCounts.pendingPo)
                    : null;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {countText && (
                  <span
                    className={`font-mono-num text-xs tabular-nums ${
                      isActive ? 'text-sky-300' : 'text-amber-700'
                    }`}
                  >
                    {countText}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 space-y-3">
          <PWAInstallButton />
          <div className="space-y-0.5">
            <p className="truncate text-sm font-semibold text-slate-900">{dbUser.fullName}</p>
            <p className="truncate text-xs text-slate-500">
              {ROLE_LABELS[dbUser.role]} · {dbUser.email}
            </p>
          </div>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>ออกจากระบบ</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen">
        {/* Top Header (Mobile compact 52px / Desktop 1-row) */}
        <header className="no-print sticky top-0 z-30 flex h-[52px] lg:h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-md lg:px-8">
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="truncate text-base lg:text-lg font-bold text-slate-900">
              {activeNavMeta.label}
            </h1>
            <span className="hidden sm:inline text-xs text-slate-400">·</span>
            <span className="hidden sm:inline truncate text-xs text-slate-500">
              {ROLE_LABELS[dbUser.role]}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="lg:hidden">
              <PWAInstallButton compact />
            </div>
            <button
              type="button"
              onClick={() => loadAllData(true)}
              disabled={refreshing}
              title="รีเฟรชข้อมูลล่าสุด"
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">รีเฟรช</span>
            </button>
            <button
              type="button"
              onClick={() => signOut(auth)}
              title="ออกจากระบบ"
              className="lg:hidden inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Workspace */}
        <main className="flex-1 mx-auto w-full max-w-7xl p-4 pb-24 lg:p-8 lg:pb-10">
          {activeTab === 'stock' && (
            <StockView
              master={master}
              user={dbUser}
              onRefresh={() => loadAllData(true)}
              onQuickPR={(mat) => {
                setQuickPrMaterial(mat);
                setActiveTab('pr');
              }}
              onQuickIssue={(mat) => {
                setQuickIssueMaterial(mat);
                setActiveTab('boq');
              }}
            />
          )}

          {activeTab === 'pr' && (
            <PRView
              master={master}
              user={dbUser}
              prs={prs}
              approvalLimit={approvalLimit}
              initialMaterial={quickPrMaterial}
              onClearInitialMaterial={() => setQuickPrMaterial(null)}
              onRefresh={() => loadAllData(true)}
            />
          )}

          {activeTab === 'po' && (
            <POView
              master={master}
              user={dbUser}
              prs={prs}
              pos={pos}
              approvalLimit={approvalLimit}
              onRefresh={() => loadAllData(true)}
            />
          )}

          {activeTab === 'boq' && (
            <BOQAndCostView
              master={master}
              user={dbUser}
              issues={issues}
              initialIssueMaterial={quickIssueMaterial}
              onClearInitialIssueMaterial={() => setQuickIssueMaterial(null)}
              onRefresh={() => loadAllData(true)}
            />
          )}

          {activeTab === 'more' && (
            <MasterAndReportsView
              master={master}
              user={dbUser}
              onRefresh={() => loadAllData(true)}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Thumb-Zone Navigation */}
      <nav className="no-print fixed bottom-0 left-0 right-0 z-40 grid h-16 grid-cols-5 items-center border-t border-slate-200 bg-white/95 pb-safe backdrop-blur-md lg:hidden">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                isActive ? 'text-sky-700' : 'text-slate-500'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span className="truncate max-w-[68px]">{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>

      <OfflineIndicator />
    </div>
  );
}
