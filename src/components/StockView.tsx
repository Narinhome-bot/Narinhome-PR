import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  ClipboardPlus,
  History,
  PackageMinus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  apiRequest,
  MasterDataBundle,
  Material,
  UserProfile,
} from '../lib/api.ts';
import {
  formatCurrency,
  formatQty,
  formatThaiDateTime,
  getPermissions,
} from '../lib/format.ts';

interface StockMovementRow {
  id: string;
  type: string;
  qty: number;
  refType: string;
  note: string;
  at: string;
  actor: string;
}

interface StockViewProps {
  master: MasterDataBundle;
  user: UserProfile;
  onRefresh: () => Promise<void>;
  onQuickPR: (material: Material) => void;
  onQuickIssue: (material: Material) => void;
}

const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  opening: 'สต๊อกตั้งต้น',
  receive: 'รับของ (GR)',
  issue: 'เบิกใช้งาน',
  adjust: 'ปรับยอดสต๊อก',
};

export const StockView: React.FC<StockViewProps> = ({
  master,
  user,
  onRefresh,
  onQuickPR,
  onQuickIssue,
}) => {
  const perms = getPermissions(user.role);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [stockFilter, setStockFilter] = useState<'all' | 'low'>('all');

  // Movement ledger modal
  const [ledgerMat, setLedgerMat] = useState<Material | null>(null);
  const [movements, setMovements] = useState<StockMovementRow[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(false);

  // Stock adjustment modal (Admin only)
  const [adjustMat, setAdjustMat] = useState<Material | null>(null);
  const [adjustDelta, setAdjustDelta] = useState('');
  const [adjustNote, setAdjustNote] = useState('');
  const [adjustSubmitting, setAdjustSubmitting] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);

  const catMap = useMemo(
    () => new Map(master.categories.map((c) => [c.id, c.name])),
    [master.categories]
  );

  const filteredMaterials = useMemo(() => {
    const q = search.trim().toLowerCase();
    return master.materials
      .filter((m) => m.active)
      .filter((m) => (categoryFilter === 'all' ? true : m.categoryId === categoryFilter))
      .filter((m) => (stockFilter === 'low' ? m.isLowStock : true))
      .filter((m) => {
        if (!q) return true;
        return (
          m.code.toLowerCase().includes(q) ||
          m.name.toLowerCase().includes(q) ||
          m.unit.toLowerCase().includes(q)
        );
      });
  }, [master.materials, categoryFilter, stockFilter, search]);

  const lowStockCount = useMemo(
    () => master.materials.filter((m) => m.active && m.isLowStock).length,
    [master.materials]
  );

  const totalStockValue = useMemo(
    () =>
      master.materials
        .filter((m) => m.active)
        .reduce((sum, m) => sum + m.currentStock * m.stdPrice, 0),
    [master.materials]
  );

  const openLedger = async (mat: Material) => {
    setLedgerMat(mat);
    setLoadingLedger(true);
    try {
      const rows = await apiRequest<StockMovementRow[]>(`/materials/${mat.id}/movements`);
      setMovements(rows);
    } catch {
      setMovements([]);
    } finally {
      setLoadingLedger(false);
    }
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustMat) return;
    setAdjustSubmitting(true);
    setAdjustError(null);
    try {
      await apiRequest(`/materials/${adjustMat.id}/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          deltaQty: Number(adjustDelta),
          note: adjustNote,
        }),
      });
      setAdjustMat(null);
      setAdjustDelta('');
      setAdjustNote('');
      await onRefresh();
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : 'ไม่สามารถปรับยอดสต๊อกได้');
    } finally {
      setAdjustSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top KPI strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">รายการวัสดุใช้งาน</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            {master.materials.filter((m) => m.active).length}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">ต่ำกว่าจุดสั่งซื้อ</p>
          <p
            className={`mt-1 text-2xl font-bold tabular-nums ${
              lowStockCount > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {lowStockCount}
          </p>
        </div>
        <div className="col-span-2 rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">มูลค่าสต๊อกคงเหลือ (อ้างอิงราคามาตรฐาน)</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            {formatCurrency(totalStockValue)}
          </p>
        </div>
      </div>

      {/* Alert strip when below reorder point */}
      {lowStockCount > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>
              พบวัสดุ <strong>{lowStockCount} รายการ</strong> คงเหลือต่ำกว่าจุดสั่งซื้อขั้นต่ำ
              ระบบคำนวณยอดแนะนำสั่งซื้อ (2 × ขั้นต่ำ − คงเหลือ) ให้พร้อมเปิด PR
            </span>
          </div>
          <button
            type="button"
            onClick={() => setStockFilter(stockFilter === 'low' ? 'all' : 'low')}
            className="min-h-[40px] rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
          >
            {stockFilter === 'low' ? 'แสดงทั้งหมด' : 'ดูเฉพาะรายการที่ต้องสั่ง'}
          </button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหารหัสวัสดุ หรือชื่อวัสดุ..."
            className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="กรองตามหมวดหมู่"
            className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-sky-600 focus:outline-none"
          >
            <option value="all">ทุกหมวดหมู่</option>
            {master.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setStockFilter('all')}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                stockFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ทั้งหมด
            </button>
            <button
              type="button"
              onClick={() => setStockFilter('low')}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                stockFilter === 'low'
                  ? 'bg-white text-red-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ต่ำกว่าขั้นต่ำ ({lowStockCount})
            </button>
          </div>
        </div>
      </div>

      {/* Empty State */}
      {filteredMaterials.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-700">ไม่พบรายการวัสดุตามเงื่อนไขที่ค้นหา</p>
          <p className="mt-1 text-xs text-slate-500">
            แอดมินสามารถเพิ่มวัสดุใหม่ นำเข้าไฟล์ CSV/XLSX หรือนำเข้าจากไฟล์ BOQ ได้ในเมนูเพิ่มเติม
          </p>
        </div>
      ) : (
        <>
          {/* Mobile List Cards (< lg) */}
          <div className="space-y-3 lg:hidden">
            {filteredMaterials.map((m) => {
              const ratio =
                m.reorderPoint > 0
                  ? Math.min(100, Math.round((m.currentStock / (m.reorderPoint * 2)) * 100))
                  : 100;
              return (
                <div
                  key={m.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-slate-500 font-mono-num">
                        {m.code} · {m.categoryId ? catMap.get(m.categoryId) ?? '-' : 'ทั่วไป'}
                      </p>
                      <h3 className="mt-0.5 text-base font-semibold text-slate-900 break-words">
                        {m.name}
                      </h3>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`text-lg font-bold tabular-nums ${
                          m.isLowStock ? 'text-red-700' : 'text-slate-900'
                        }`}
                      >
                        {formatQty(m.currentStock)} {m.unit}
                      </p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        ขั้นต่ำ {formatQty(m.reorderPoint)}
                      </p>
                    </div>
                  </div>

                  {/* Reorder bar */}
                  <div className="space-y-1">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full ${
                          m.isLowStock ? 'bg-red-600' : 'bg-sky-700'
                        }`}
                        style={{ width: `${Math.max(4, ratio)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
                      <span>
                        {m.isLowStock
                          ? `ต้องสั่งเพิ่ม (แนะนำ ${formatQty(m.suggestedPrQty)} ${m.unit})`
                          : 'สต๊อกปกติ'}
                      </span>
                      <span>ราคามาตรฐาน {formatQty(m.stdPrice)} บ.</span>
                    </div>
                  </div>

                  {/* Action Buttons >= 44px */}
                  <div className="flex flex-wrap gap-2 pt-1 border-t border-slate-100">
                    {perms.canCreatePR && (
                      <button
                        type="button"
                        onClick={() => onQuickPR(m)}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                      >
                        <ClipboardPlus className="h-4 w-4" />
                        <span>เปิด PR</span>
                      </button>
                    )}
                    {perms.canIssueMaterial && (
                      <button
                        type="button"
                        onClick={() => onQuickIssue(m)}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <PackageMinus className="h-4 w-4" />
                        <span>เบิกใช้</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openLedger(m)}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <History className="h-4 w-4" />
                      <span>ประวัติ</span>
                    </button>
                    {perms.canManageMasterAndBOQ && (
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustMat(m);
                          setAdjustError(null);
                        }}
                        className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <SlidersHorizontal className="h-4 w-4" />
                        <span>ปรับยอด</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop High-Density Table (>= lg) */}
          <div className="hidden lg:block overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <tr>
                    <th className="px-4 py-3">รหัส</th>
                    <th className="px-4 py-3">ชื่อวัสดุ</th>
                    <th className="px-4 py-3">หมวดหมู่</th>
                    <th className="px-4 py-3 text-right">คงเหลือ</th>
                    <th className="px-4 py-3 text-right">จุดสั่งซื้อ</th>
                    <th className="px-4 py-3 text-right">แนะนำเปิด PR</th>
                    <th className="px-4 py-3 text-right">ราคามาตรฐาน</th>
                    <th className="px-4 py-3 text-right">ดำเนินการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMaterials.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                        {m.code}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        <div>{m.name}</div>
                        {m.isLowStock && (
                          <div className="mt-0.5 flex items-center gap-1 text-xs font-medium text-red-700">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            <span>ต่ำกว่าจุดสั่งซื้อขั้นต่ำ</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {m.categoryId ? catMap.get(m.categoryId) ?? '-' : '-'}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-semibold tabular-nums whitespace-nowrap ${
                          m.isLowStock ? 'text-red-700' : 'text-slate-900'
                        }`}
                      >
                        {formatQty(m.currentStock)} {m.unit}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-600 tabular-nums whitespace-nowrap">
                        {formatQty(m.reorderPoint)} {m.unit}
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-sky-700 tabular-nums whitespace-nowrap">
                        {m.suggestedPrQty > 0 ? `${formatQty(m.suggestedPrQty)} ${m.unit}` : '-'}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700 tabular-nums whitespace-nowrap">
                        {formatQty(m.stdPrice)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {perms.canCreatePR && (
                            <button
                              type="button"
                              onClick={() => onQuickPR(m)}
                              className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                            >
                              เปิด PR
                            </button>
                          )}
                          {perms.canIssueMaterial && (
                            <button
                              type="button"
                              onClick={() => onQuickIssue(m)}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              เบิกใช้
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openLedger(m)}
                            title="ดูประวัติเคลื่อนไหวสต๊อก"
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                          >
                            <History className="h-4 w-4" />
                          </button>
                          {perms.canManageMasterAndBOQ && (
                            <button
                              type="button"
                              onClick={() => {
                                setAdjustMat(m);
                                setAdjustError(null);
                              }}
                              title="ปรับยอดสต๊อก"
                              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                            >
                              <ArrowDownUp className="h-4 w-4" />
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

      {/* Stock Movement Ledger Modal */}
      {ledgerMat && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <p className="text-xs text-slate-500 font-mono-num">{ledgerMat.code}</p>
                <h3 className="text-base font-semibold text-slate-900">
                  บัญชีเคลื่อนไหวสต๊อก: {ledgerMat.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setLedgerMat(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="ปิด"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              {loadingLedger ? (
                <p className="text-sm text-slate-500">กำลังโหลดข้อมูล...</p>
              ) : movements.length === 0 ? (
                <p className="text-sm text-slate-500">ยังไม่มีรายการเคลื่อนไหวสต๊อก</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {movements.map((mv) => (
                    <div key={mv.id} className="flex items-start justify-between gap-4 py-3 text-sm">
                      <div>
                        <p className="font-medium text-slate-900">
                          {MOVEMENT_TYPE_LABELS[mv.type] ?? mv.type}
                        </p>
                        <p className="text-xs text-slate-500">
                          {mv.note || '-'} · โดย {mv.actor} · {formatThaiDateTime(mv.at)}
                        </p>
                      </div>
                      <span
                        className={`font-mono-num font-semibold tabular-nums whitespace-nowrap ${
                          mv.qty >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {mv.qty >= 0 ? '+' : ''}
                        {formatQty(mv.qty)} {ledgerMat.unit}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Admin Stock Adjustment Modal */}
      {adjustMat && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleAdjustSubmit}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">ปรับยอดสต๊อก</h3>
                <p className="text-xs text-slate-500">
                  {adjustMat.name} (คงเหลือปัจจุบัน: {formatQty(adjustMat.currentStock)}{' '}
                  {adjustMat.unit})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustMat(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {adjustError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                {adjustError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700">
                จำนวนที่ปรับ (+ เพิ่ม / − ลด)
              </label>
              <input
                type="number"
                step="0.01"
                required
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
                placeholder="เช่น 10 หรือ -5"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm tabular-nums focus:border-sky-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                เหตุผลในการปรับยอด (บังคับ)
              </label>
              <input
                type="text"
                required
                value={adjustNote}
                onChange={(e) => setAdjustNote(e.target.value)}
                placeholder="เช่น ตรวจนับสต๊อกประจำเดือน"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-sky-600 focus:outline-none"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustMat(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={adjustSubmitting}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {adjustSubmitting ? 'กำลังบันทึก...' : 'บันทึกปรับยอด'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
