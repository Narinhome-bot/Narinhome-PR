import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Clock,
  FilePlus2,
  Plus,
  Send,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  apiRequest,
  MasterDataBundle,
  Material,
  PurchaseRequestRecord,
  UserProfile,
} from '../lib/api.ts';
import {
  formatCurrency,
  formatQty,
  formatThaiDateTime,
  getPermissions,
  PR_STATUS_LABELS,
  ROLE_LABELS,
} from '../lib/format.ts';
import { useLocalDraft } from '../hooks/usePWA.ts';

interface PRDraft {
  plotId: string;
  phaseId: string;
  note: string;
  items: Array<{ materialId: string; qty: string; estPrice: string }>;
}

interface PRViewProps {
  master: MasterDataBundle;
  user: UserProfile;
  prs: PurchaseRequestRecord[];
  approvalLimit: number;
  initialMaterial: Material | null;
  onClearInitialMaterial: () => void;
  onRefresh: () => Promise<void>;
}

export const PRView: React.FC<PRViewProps> = ({
  master,
  user,
  prs,
  approvalLimit,
  initialMaterial,
  onClearInitialMaterial,
  onRefresh,
}) => {
  const perms = getPermissions(user.role);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingPr, setEditingPr] = useState<PurchaseRequestRecord | null>(null);
  const [selectedPr, setSelectedPr] = useState<PurchaseRequestRecord | null>(null);

  const [plotId, setPlotId] = useState('');
  const [phaseId, setPhaseId] = useState('');
  const [note, setNote] = useState('');
  const [items, setItems] = useState<Array<{ materialId: string; qty: string; estPrice: string }>>([
    { materialId: '', qty: '1', estPrice: '0' },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Action modal for approve/reject/void comment
  const [actionModal, setActionModal] = useState<{
    pr: PurchaseRequestRecord;
    mode: 'approve' | 'reject' | 'void';
  } | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const { hasSavedDraft, loadDraft, saveDraft, clearDraft } = useLocalDraft<PRDraft>(
    `pr_draft_${user.id}`,
    { plotId: '', phaseId: '', note: '', items: [] }
  );

  const matMap = useMemo(
    () => new Map(master.materials.map((m) => [m.id, m])),
    [master.materials]
  );

  // Open create modal automatically when triggered from StockView
  useEffect(() => {
    if (initialMaterial) {
      setEditingPr(null);
      setPlotId(master.plots[0]?.id ?? '');
      setPhaseId(master.phases[0]?.id ?? '');
      setNote('');
      const recQty =
        initialMaterial.suggestedPrQty > 0 ? initialMaterial.suggestedPrQty : 1;
      setItems([
        {
          materialId: initialMaterial.id,
          qty: String(recQty),
          estPrice: String(initialMaterial.stdPrice),
        },
      ]);
      setFormError(null);
      setShowCreateModal(true);
      onClearInitialMaterial();
    }
  }, [initialMaterial, master.plots, master.phases, onClearInitialMaterial]);

  // Autosave draft to localStorage while creating
  useEffect(() => {
    if (showCreateModal && !editingPr && items.some((i) => i.materialId)) {
      saveDraft({ plotId, phaseId, note, items });
    }
  }, [showCreateModal, editingPr, plotId, phaseId, note, items, saveDraft]);

  const openNewForm = (useLocal = false) => {
    setEditingPr(null);
    setFormError(null);
    if (useLocal) {
      const saved = loadDraft();
      if (saved && saved.items.length > 0) {
        setPlotId(saved.plotId);
        setPhaseId(saved.phaseId);
        setNote(saved.note);
        setItems(saved.items);
        setShowCreateModal(true);
        return;
      }
    }
    setPlotId(master.plots[0]?.id ?? '');
    setPhaseId(master.phases[0]?.id ?? '');
    setNote('');
    const firstMat = master.materials.find((m) => m.active);
    setItems([
      {
        materialId: firstMat?.id ?? '',
        qty: firstMat && firstMat.suggestedPrQty > 0 ? String(firstMat.suggestedPrQty) : '1',
        estPrice: firstMat ? String(firstMat.stdPrice) : '0',
      },
    ]);
    setShowCreateModal(true);
  };

  const openEditForm = (pr: PurchaseRequestRecord) => {
    setEditingPr(pr);
    setPlotId(pr.plotId ?? '');
    setPhaseId(pr.phaseId ?? '');
    setNote(pr.note ?? '');
    setItems(
      pr.items.map((it) => ({
        materialId: it.materialId,
        qty: String(it.qty),
        estPrice: String(it.estPrice),
      }))
    );
    setFormError(null);
    setShowCreateModal(true);
  };

  const estTotal = useMemo(
    () =>
      items.reduce(
        (sum, it) => sum + (Number(it.qty) || 0) * (Number(it.estPrice) || 0),
        0
      ),
    [items]
  );

  const filteredPrs = useMemo(() => {
    return prs.filter((pr) => {
      if (statusFilter === 'all') return true;
      if (statusFilter === 'pending') {
        return pr.status === 'pending_approval' || pr.status === 'pending_step2';
      }
      if (statusFilter === 'closed') {
        return pr.status === 'rejected' || pr.status === 'cancelled';
      }
      return pr.status === statusFilter;
    });
  }, [prs, statusFilter]);

  const handleSavePR = async (submitNow: boolean) => {
    setSubmitting(true);
    setFormError(null);
    try {
      const payload = {
        plotId: plotId || null,
        phaseId: phaseId || null,
        note,
        submitNow,
        version: editingPr?.version,
        items: items
          .filter((i) => i.materialId && Number(i.qty) > 0)
          .map((i) => ({
            materialId: i.materialId,
            qty: Number(i.qty),
            estPrice: Number(i.estPrice),
          })),
      };

      if (payload.items.length === 0) {
        setFormError('กรุณาเลือกรายการวัสดุและระบุจำนวนมากกว่า 0');
        setSubmitting(false);
        return;
      }

      if (editingPr) {
        await apiRequest(`/prs/${editingPr.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/prs', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        clearDraft();
      }
      setShowCreateModal(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'ไม่สามารถบันทึกใบขอซื้อได้');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;
    setSubmitting(true);
    setActionError(null);
    try {
      if (actionModal.mode === 'void') {
        await apiRequest(`/prs/${actionModal.pr.id}/void`, {
          method: 'POST',
          body: JSON.stringify({ reason: actionNote }),
        });
      } else {
        await apiRequest(`/prs/${actionModal.pr.id}/decide`, {
          method: 'POST',
          body: JSON.stringify({
            action: actionModal.mode,
            comment: actionNote,
            version: actionModal.pr.version,
          }),
        });
      }
      setActionModal(null);
      setActionNote('');
      setSelectedPr(null);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'ดำเนินการไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const canCurrentUserDecide = (pr: PurchaseRequestRecord) => {
    if (pr.requestedBy === user.id) return false;
    if (pr.status === 'pending_approval' && perms.canApprovePRStep1) return true;
    if (pr.status === 'pending_step2' && perms.canApprovePRStep2) return true;
    return false;
  };

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
          {[
            { id: 'all', label: 'ทั้งหมด' },
            { id: 'pending', label: 'รออนุมัติ' },
            { id: 'approved', label: 'อนุมัติแล้ว' },
            { id: 'po_issued', label: 'ออก PO แล้ว' },
            { id: 'closed', label: 'ไม่อนุมัติ/ยกเลิก' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                statusFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {perms.canCreatePR && (
          <div className="flex flex-wrap items-center gap-2">
            {hasSavedDraft && (
              <button
                type="button"
                onClick={() => openNewForm(true)}
                className="min-h-[44px] rounded-xl border border-amber-300 bg-amber-50 px-3.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
              >
                กู้คืนร่างที่บันทึกในเครื่อง
              </button>
            )}
            <button
              type="button"
              onClick={() => openNewForm(false)}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <FilePlus2 className="h-4 w-4" />
              <span>เปิดใบขอซื้อ (PR)</span>
            </button>
          </div>
        )}
      </div>

      {/* PR List */}
      {filteredPrs.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-700">ยังไม่มีรายการใบขอซื้อ (PR)</p>
          <p className="mt-1 text-xs text-slate-500">
            โฟร์แมน ผู้จัดการโครงการ หรือแอดมิน สามารถกด &ldquo;เปิดใบขอซื้อ (PR)&rdquo; เพื่อเริ่มต้นได้
          </p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filteredPrs.map((pr) => {
            const isOwnPr = pr.requestedBy === user.id;
            const canDecide = canCurrentUserDecide(pr);
            const canEdit =
              perms.canCreatePR &&
              ['draft', 'rejected'].includes(pr.status) &&
              (user.role !== 'foreman' || isOwnPr);

            return (
              <div
                key={pr.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 space-y-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-num text-sm font-bold text-slate-900">
                          {pr.docNo}
                        </span>
                        <span className="text-xs text-slate-400">·</span>
                        <span
                          className={`text-xs font-semibold ${
                            pr.status === 'approved' || pr.status === 'po_issued'
                              ? 'text-emerald-700'
                              : pr.status === 'rejected' || pr.status === 'cancelled'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {PR_STATUS_LABELS[pr.status] ?? pr.status}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        ผู้ขอ: {pr.requester?.fullName ?? '-'} ·{' '}
                        {formatThaiDateTime(pr.createdAt)}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-base font-bold text-slate-900 tabular-nums">
                        {formatCurrency(pr.estTotal)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        อนุมัติ {pr.needSteps} ขั้น
                      </p>
                    </div>
                  </div>

                  <div className="text-xs text-slate-600">
                    <span>แปลง: {pr.plot?.name ?? 'ไม่ระบุแปลง'}</span>
                    <span className="mx-1.5">·</span>
                    <span>งวดงาน: {pr.phase?.name ?? 'ไม่ระบุงวด'}</span>
                  </div>

                  <div className="border-t border-slate-100 pt-2 space-y-1">
                    {pr.items.slice(0, 3).map((it) => (
                      <div
                        key={it.id}
                        className="flex items-center justify-between text-xs text-slate-700"
                      >
                        <span className="truncate pr-2">
                          {it.material?.name ?? '-'}
                        </span>
                        <span className="font-mono-num tabular-nums shrink-0">
                          {formatQty(it.qty)} {it.material?.unit ?? ''} × {formatQty(it.estPrice)}
                        </span>
                      </div>
                    ))}
                    {pr.items.length > 3 && (
                      <p className="text-[11px] text-slate-400">
                        + อีก {pr.items.length - 3} รายการ
                      </p>
                    )}
                  </div>

                  {pr.approvals.length > 0 && (
                    <div className="border-t border-slate-100 pt-2 space-y-1">
                      {pr.approvals.map((app) => (
                        <p key={app.id} className="text-[11px] text-slate-500">
                          {app.action === 'approve'
                            ? 'อนุมัติ'
                            : app.action === 'reject'
                              ? 'ไม่อนุมัติ'
                              : 'ยกเลิก'}{' '}
                          (ขั้น {app.step}) โดย {app.user?.fullName ?? '-'} ·{' '}
                          {formatThaiDateTime(app.at)}
                          {app.comment ? ` — "${app.comment}"` : ''}
                        </p>
                      ))}
                    </div>
                  )}

                  {pr.voidReason && (
                    <p className="text-xs text-red-700">เหตุผลที่ยกเลิก: {pr.voidReason}</p>
                  )}

                  {isOwnPr &&
                    (pr.status === 'pending_approval' || pr.status === 'pending_step2') && (
                      <p className="text-[11px] text-amber-700">
                        หมายเหตุ: คุณเป็นผู้เปิด PR นี้ จึงไม่สามารถอนุมัติเองได้ (แยกหน้าที่)
                      </p>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => setSelectedPr(pr)}
                    className="min-h-[40px] rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    รายละเอียด
                  </button>

                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => openEditForm(pr)}
                      className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      แก้ไข
                    </button>
                  )}

                  {canDecide && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setActionModal({ pr, mode: 'approve' });
                          setActionNote('');
                          setActionError(null);
                        }}
                        className="min-h-[40px] inline-flex items-center gap-1 rounded-xl bg-emerald-700 px-3 text-xs font-medium text-white hover:bg-emerald-800"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>อนุมัติ</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActionModal({ pr, mode: 'reject' });
                          setActionNote('');
                          setActionError(null);
                        }}
                        className="min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-red-300 bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>ไม่อนุมัติ</span>
                      </button>
                    </>
                  )}

                  {perms.canCreatePR &&
                    !['po_issued', 'cancelled'].includes(pr.status) &&
                    (user.role !== 'foreman' || isOwnPr) && (
                      <button
                        type="button"
                        onClick={() => {
                          setActionModal({ pr, mode: 'void' });
                          setActionNote('');
                          setActionError(null);
                        }}
                        className="ml-auto min-h-[40px] inline-flex items-center gap-1 rounded-xl px-2.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-red-700"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        <span>ยกเลิก</span>
                      </button>
                    )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit PR Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {editingPr ? `แก้ไขใบขอซื้อ ${editingPr.docNo}` : 'เปิดใบขอซื้อวัสดุ (PR)'}
                </h3>
                <p className="text-xs text-slate-500">
                  วงเงินอนุมัติขั้น 1 ปัจจุบัน: {formatCurrency(approvalLimit)} (เกินวงเงินอนุมัติ 2 ขั้น)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {formError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  {formError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">แปลง/บ้าน</label>
                  <select
                    value={plotId}
                    onChange={(e) => setPlotId(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-sky-600 focus:outline-none"
                  >
                    <option value="">-- ซื้อเข้าคลังกลาง --</option>
                    {master.plots.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">งวดงาน</label>
                  <select
                    value={phaseId}
                    onChange={(e) => setPhaseId(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-sky-600 focus:outline-none"
                  >
                    <option value="">-- ไม่ระบุงวด --</option>
                    {master.phases.map((ph) => (
                      <option key={ph.id} value={ph.id}>
                        {ph.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">รายการวัสดุ</span>
                  <button
                    type="button"
                    onClick={() =>
                      setItems([...items, { materialId: '', qty: '1', estPrice: '0' }])
                    }
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>เพิ่มแถว</span>
                  </button>
                </div>

                {items.map((row, idx) => {
                  const selectedMat = row.materialId ? matMap.get(row.materialId) : null;
                  return (
                    <div
                      key={idx}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <select
                          value={row.materialId}
                          onChange={(e) => {
                            const mat = matMap.get(e.target.value);
                            const next = [...items];
                            next[idx] = {
                              materialId: e.target.value,
                              qty:
                                mat && mat.suggestedPrQty > 0
                                  ? String(mat.suggestedPrQty)
                                  : next[idx].qty || '1',
                              estPrice: mat ? String(mat.stdPrice) : '0',
                            };
                            setItems(next);
                          }}
                          className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-sky-600 focus:outline-none"
                        >
                          <option value="">-- เลือกวัสดุ --</option>
                          {master.materials
                            .filter((m) => m.active)
                            .map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.code} · {m.name} (เหลือ {formatQty(m.currentStock)} {m.unit})
                              </option>
                            ))}
                        </select>
                        {items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setItems(items.filter((_, i) => i !== idx))}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600"
                            aria-label="ลบแถว"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-500">
                            จำนวน {selectedMat ? `(${selectedMat.unit})` : ''}
                            {selectedMat && selectedMat.suggestedPrQty > 0
                              ? ` · แนะนำ ${formatQty(selectedMat.suggestedPrQty)}`
                              : ''}
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={row.qty}
                            onChange={(e) => {
                              const next = [...items];
                              next[idx] = { ...next[idx], qty: e.target.value };
                              setItems(next);
                            }}
                            className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500">
                            ราคาประมาณการ/หน่วย (บาท)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={row.estPrice}
                            onChange={(e) => {
                              const next = [...items];
                              next[idx] = { ...next[idx], estPrice: e.target.value };
                              setItems(next);
                            }}
                            className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">หมายเหตุ</label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="ระบุวันที่ต้องการใช้หน้างาน หรือรายละเอียดเพิ่มเติม"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-sky-600 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
                <div>
                  <span className="text-slate-600">ยอดประมาณการรวม</span>
                  <p className="text-xs text-slate-500">
                    {estTotal > approvalLimit
                      ? 'เกินวงเงิน: ต้องอนุมัติ 2 ขั้น (ผจก. + ผู้บริหาร)'
                      : 'ไม่เกินวงเงิน: อนุมัติ 1 ขั้น (ผจก.)'}
                  </p>
                </div>
                <span className="text-lg font-bold text-slate-900 tabular-nums">
                  {formatCurrency(estTotal)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 border-t border-slate-200 p-4">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSavePR(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                บันทึกร่าง
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSavePR(true)}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Send className="h-4 w-4" />
                <span>{submitting ? 'กำลังส่ง...' : 'ส่งขออนุมัติ'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PR Details Modal */}
      {selectedPr && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900 font-mono-num">
                  {selectedPr.docNo}
                </h3>
                <p className="text-xs text-slate-500">
                  {PR_STATUS_LABELS[selectedPr.status] ?? selectedPr.status} · โดย{' '}
                  {selectedPr.requester?.fullName ?? '-'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPr(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
                <div>แปลง: {selectedPr.plot?.name ?? 'คลังกลาง'}</div>
                <div>งวดงาน: {selectedPr.phase?.name ?? '-'}</div>
                <div>วันที่สร้าง: {formatThaiDateTime(selectedPr.createdAt)}</div>
                <div>ขั้นตอนอนุมัติ: {selectedPr.needSteps} ขั้น</div>
              </div>
              {selectedPr.note && (
                <p className="text-xs text-slate-600">หมายเหตุ: {selectedPr.note}</p>
              )}

              <div className="divide-y divide-slate-100 border-t border-b border-slate-100">
                {selectedPr.items.map((it) => (
                  <div key={it.id} className="flex items-center justify-between py-2.5 text-xs">
                    <div>
                      <p className="font-medium text-slate-900">{it.material?.name ?? '-'}</p>
                      <p className="text-slate-500">
                        {formatQty(it.qty)} {it.material?.unit ?? ''} × {formatQty(it.estPrice)} บ.
                      </p>
                    </div>
                    <p className="font-semibold text-slate-900 tabular-nums">
                      {formatCurrency(it.qty * it.estPrice)}
                    </p>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between font-semibold">
                <span>รวมประมาณการ</span>
                <span className="tabular-nums">{formatCurrency(selectedPr.estTotal)}</span>
              </div>

              <div className="space-y-2 pt-2">
                <p className="text-xs font-semibold text-slate-700">ประวัติการดำเนินการ</p>
                {selectedPr.approvals.length === 0 ? (
                  <p className="flex items-center gap-1.5 text-xs text-slate-500">
                    <Clock className="h-3.5 w-3.5" />
                    <span>ยังไม่มีประวัติการอนุมัติ</span>
                  </p>
                ) : (
                  selectedPr.approvals.map((app) => (
                    <div key={app.id} className="text-xs text-slate-600">
                      • {app.action === 'approve' ? 'อนุมัติ' : app.action === 'reject' ? 'ไม่อนุมัติ' : 'ยกเลิก'}{' '}
                      ขั้น {app.step} โดย <strong>{app.user?.fullName ?? '-'}</strong> (
                      {app.user ? ROLE_LABELS[app.user.role] : '-'}) · {formatThaiDateTime(app.at)}
                      {app.comment && <p className="pl-3 text-slate-500">ความเห็น: {app.comment}</p>}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Approve / Reject / Void Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleDecision}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {actionModal.mode === 'approve'
                    ? `ยืนยันอนุมัติ ${actionModal.pr.docNo}`
                    : actionModal.mode === 'reject'
                      ? `ไม่อนุมัติ ${actionModal.pr.docNo}`
                      : `ยกเลิกเอกสาร ${actionModal.pr.docNo}`}
                </h3>
                <p className="text-xs text-slate-500">
                  ยอดรวม {formatCurrency(actionModal.pr.estTotal)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {actionError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                {actionError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700">
                {actionModal.mode === 'void'
                  ? 'เหตุผลในการยกเลิกเอกสาร (บังคับ)'
                  : actionModal.mode === 'reject'
                    ? 'เหตุผลที่ไม่อนุมัติ'
                    : 'หมายเหตุผู้อนุมัติ (ไม่บังคับ)'}
              </label>
              <input
                type="text"
                required={actionModal.mode === 'void' || actionModal.mode === 'reject'}
                value={actionNote}
                onChange={(e) => setActionNote(e.target.value)}
                placeholder="ระบุความเห็นหรือเหตุผล..."
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-sky-600 focus:outline-none"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                ปิด
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={`flex-1 min-h-[44px] rounded-xl text-sm font-medium text-white disabled:opacity-50 ${
                  actionModal.mode === 'approve'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-red-700 hover:bg-red-800'
                }`}
              >
                {submitting ? 'กำลังบันทึก...' : 'ยืนยัน'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
