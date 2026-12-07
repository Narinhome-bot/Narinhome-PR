import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ExternalLink,
  FileText,
  PackageCheck,
  Receipt,
  ShoppingCart,
  X,
  XCircle,
} from 'lucide-react';
import {
  apiRequest,
  MasterDataBundle,
  PurchaseOrderRecord,
  PurchaseRequestRecord,
  UserProfile,
} from '../lib/api.ts';
import {
  formatCurrency,
  formatQty,
  formatThaiDateTime,
  getPermissions,
  PO_STATUS_LABELS,
} from '../lib/format.ts';

interface POViewProps {
  master: MasterDataBundle;
  user: UserProfile;
  prs: PurchaseRequestRecord[];
  pos: PurchaseOrderRecord[];
  approvalLimit: number;
  onRefresh: () => Promise<void>;
}

export const POView: React.FC<POViewProps> = ({
  master,
  user,
  prs,
  pos,
  approvalLimit,
  onRefresh,
}) => {
  const perms = getPermissions(user.role);
  const [statusFilter, setStatusFilter] = useState('all');

  // Create PO Modal
  const [showCreatePo, setShowCreatePo] = useState(false);
  const [selectedPrId, setSelectedPrId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [poNote, setPoNote] = useState('');
  const [poDraftItems, setPoDraftItems] = useState<
    Array<{ materialId: string; name: string; unit: string; qty: string; unitPrice: string }>
  >([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Approve / Reject / Void PO Modal
  const [decideModal, setDecideModal] = useState<{
    po: PurchaseOrderRecord;
    mode: 'approve' | 'reject' | 'void';
  } | null>(null);
  const [decideNote, setDecideNote] = useState('');
  const [decideError, setDecideError] = useState<string | null>(null);

  // Goods Receipt (GR) Modal
  const [grPo, setGrPo] = useState<PurchaseOrderRecord | null>(null);
  const [grQtys, setGrQtys] = useState<Record<string, string>>({});
  const [grNote, setGrNote] = useState('');
  const [overQtyConfirmed, setOverQtyConfirmed] = useState(false);
  const [overQtyReason, setOverQtyReason] = useState('');
  const [grError, setGrError] = useState<string | null>(null);

  // Invoice Modal (3-way matching)
  const [invPo, setInvPo] = useState<PurchaseOrderRecord | null>(null);
  const [invNo, setInvNo] = useState('');
  const [invGrId, setInvGrId] = useState('');
  const [invAmount, setInvAmount] = useState('');
  const [invFile, setInvFile] = useState<{
    base64: string;
    name: string;
    mime: string;
  } | null>(null);
  const [invError, setInvError] = useState<string | null>(null);

  // Acknowledge Mismatch Modal
  const [ackInv, setAckInv] = useState<{ id: string; invoiceNo: string; diff: number } | null>(
    null
  );
  const [ackNote, setAckNote] = useState('');
  const [ackError, setAckError] = useState<string | null>(null);

  // Preview Receipt Modal (in-app, avoids window.open)
  const [previewFile, setPreviewFile] = useState<{
    url: string;
    name: string;
    mime: string;
  } | null>(null);

  const approvedPrs = useMemo(
    () => prs.filter((p) => p.status === 'approved'),
    [prs]
  );

  const filteredPos = useMemo(() => {
    return pos.filter((po) => {
      if (statusFilter === 'all') return true;
      if (statusFilter === 'pending') {
        return po.status === 'pending_approval' || po.status === 'pending_step2';
      }
      if (statusFilter === 'receiving') {
        return po.status === 'waiting_gr' || po.status === 'partial_gr';
      }
      if (statusFilter === 'closed') {
        return po.status === 'rejected' || po.status === 'cancelled';
      }
      return po.status === statusFilter;
    });
  }, [pos, statusFilter]);

  const openCreatePoModal = () => {
    setFormError(null);
    const firstPr = approvedPrs[0];
    setSelectedPrId(firstPr?.id ?? '');
    setSupplierId(master.suppliers.find((s) => s.active)?.id ?? '');
    setPoNote('');
    if (firstPr) {
      setPoDraftItems(
        firstPr.items.map((it) => ({
          materialId: it.materialId,
          name: it.material?.name ?? '-',
          unit: it.material?.unit ?? '',
          qty: String(it.qty),
          unitPrice: String(it.estPrice),
        }))
      );
    } else {
      setPoDraftItems([]);
    }
    setShowCreatePo(true);
  };

  const handleSelectPr = (prId: string) => {
    setSelectedPrId(prId);
    const pr = approvedPrs.find((p) => p.id === prId);
    if (pr) {
      setPoDraftItems(
        pr.items.map((it) => ({
          materialId: it.materialId,
          name: it.material?.name ?? '-',
          unit: it.material?.unit ?? '',
          qty: String(it.qty),
          unitPrice: String(it.estPrice),
        }))
      );
    } else {
      setPoDraftItems([]);
    }
  };

  const poDraftTotal = useMemo(
    () =>
      poDraftItems.reduce(
        (sum, it) => sum + (Number(it.qty) || 0) * (Number(it.unitPrice) || 0),
        0
      ),
    [poDraftItems]
  );

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFormError(null);
    try {
      await apiRequest('/pos', {
        method: 'POST',
        body: JSON.stringify({
          prId: selectedPrId,
          supplierId,
          note: poNote,
          items: poDraftItems.map((it) => ({
            materialId: it.materialId,
            qty: Number(it.qty),
            unitPrice: Number(it.unitPrice),
          })),
        }),
      });
      setShowCreatePo(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'ไม่สามารถออกใบสั่งซื้อ (PO) ได้');
    } finally {
      setSubmitting(false);
    }
  };

  const canDecidePo = (po: PurchaseOrderRecord) => {
    if (po.createdBy === user.id) return false;
    if (po.status === 'pending_approval') {
      if (po.needSteps === 2) return user.role === 'manager';
      return perms.canApprovePO;
    }
    if (po.status === 'pending_step2') {
      return user.role === 'executive';
    }
    return false;
  };

  const handleDecidePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decideModal) return;
    setSubmitting(true);
    setDecideError(null);
    try {
      if (decideModal.mode === 'void') {
        await apiRequest(`/pos/${decideModal.po.id}/void`, {
          method: 'POST',
          body: JSON.stringify({ reason: decideNote }),
        });
      } else {
        await apiRequest(`/pos/${decideModal.po.id}/decide`, {
          method: 'POST',
          body: JSON.stringify({
            action: decideModal.mode,
            comment: decideNote,
            version: decideModal.po.version,
          }),
        });
      }
      setDecideModal(null);
      setDecideNote('');
      await onRefresh();
    } catch (err) {
      setDecideError(err instanceof Error ? err.message : 'ดำเนินการไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const openGrModal = (po: PurchaseOrderRecord) => {
    setGrPo(po);
    const initial: Record<string, string> = {};
    for (const it of po.items) {
      const remaining = Math.max(0, it.qty - it.receivedQty);
      initial[it.materialId] = remaining > 0 ? String(remaining) : '0';
    }
    setGrQtys(initial);
    setGrNote('');
    setOverQtyConfirmed(false);
    setOverQtyReason('');
    setGrError(null);
  };

  const grHasOverQty = useMemo(() => {
    if (!grPo) return false;
    return grPo.items.some((it) => {
      const add = Number(grQtys[it.materialId] ?? 0);
      return it.receivedQty + add > it.qty + 0.0001;
    });
  }, [grPo, grQtys]);

  const handleGrSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grPo) return;
    setSubmitting(true);
    setGrError(null);
    try {
      const items = Object.entries(grQtys)
        .map(([materialId, qty]) => ({ materialId, qty: Number(qty) }))
        .filter((i) => i.qty > 0);
      await apiRequest(`/pos/${grPo.id}/receive`, {
        method: 'POST',
        body: JSON.stringify({
          note: grNote,
          overQtyConfirmed,
          overQtyReason,
          items,
        }),
      });
      setGrPo(null);
      await onRefresh();
    } catch (err) {
      setGrError(err instanceof Error ? err.message : 'ไม่สามารถบันทึกการรับของได้');
    } finally {
      setSubmitting(false);
    }
  };

  const openInvoiceModal = (po: PurchaseOrderRecord) => {
    setInvPo(po);
    setInvNo('');
    setInvGrId('');
    const receivedValue = po.items.reduce(
      (sum, it) => sum + it.receivedQty * it.unitPrice,
      0
    );
    setInvAmount(receivedValue > 0 ? String(receivedValue.toFixed(2)) : String(po.total));
    setInvFile(null);
    setInvError(null);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setInvError('ไฟล์ต้องมีขนาดไม่เกิน 8 MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setInvFile({
        base64: String(reader.result || ''),
        name: file.name,
        mime: file.type,
      });
      setInvError(null);
    };
    reader.readAsDataURL(file);
  };

  const expectedInvoiceValue = useMemo(() => {
    if (!invPo) return 0;
    if (invGrId) {
      const gr = invPo.receipts.find((r) => r.id === invGrId);
      if (!gr) return 0;
      const priceMap = new Map(invPo.items.map((i) => [i.materialId, i.unitPrice]));
      return gr.items.reduce(
        (sum, gi) => sum + gi.qty * (priceMap.get(gi.materialId) ?? 0),
        0
      );
    }
    return invPo.items.reduce((sum, it) => sum + it.receivedQty * it.unitPrice, 0);
  }, [invPo, invGrId]);

  const handleInvoiceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invPo) return;
    setSubmitting(true);
    setInvError(null);
    try {
      await apiRequest(`/pos/${invPo.id}/invoices`, {
        method: 'POST',
        body: JSON.stringify({
          grId: invGrId || null,
          invoiceNo: invNo,
          amount: Number(invAmount),
          fileBase64: invFile?.base64,
          fileName: invFile?.name,
          fileMime: invFile?.mime,
        }),
      });
      setInvPo(null);
      await onRefresh();
    } catch (err) {
      setInvError(err instanceof Error ? err.message : 'ไม่สามารถแนบใบเสร็จได้');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAckSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ackInv) return;
    setSubmitting(true);
    setAckError(null);
    try {
      await apiRequest(`/invoices/${ackInv.id}/acknowledge`, {
        method: 'POST',
        body: JSON.stringify({ note: ackNote }),
      });
      setAckInv(null);
      setAckNote('');
      await onRefresh();
    } catch (err) {
      setAckError(err instanceof Error ? err.message : 'ไม่สามารถยืนยันรับทราบได้');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
          {[
            { id: 'all', label: 'ทั้งหมด' },
            { id: 'pending', label: 'รออนุมัติ' },
            { id: 'receiving', label: 'รอรับของ/รับบางส่วน' },
            { id: 'completed_gr', label: 'รับครบ' },
            { id: 'closed', label: 'ไม่อนุมัติ/ยกเลิก' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setStatusFilter(t.id)}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                statusFilter === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {perms.canCreatePO && (
          <button
            type="button"
            disabled={approvedPrs.length === 0}
            onClick={openCreatePoModal}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
          >
            <ShoppingCart className="h-4 w-4" />
            <span>ออกใบสั่งซื้อ (PO) {approvedPrs.length > 0 ? `(${approvedPrs.length} PR พร้อมออก)` : ''}</span>
          </button>
        )}
      </div>

      {/* PO Cards */}
      {filteredPos.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-700">ยังไม่มีใบสั่งซื้อ (PO)</p>
          <p className="mt-1 text-xs text-slate-500">
            จัดซื้อหรือแอดมินสามารถออก PO ได้จาก PR ที่ผ่านการอนุมัติแล้ว
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredPos.map((po) => {
            const canDecide = canDecidePo(po);
            const canReceive =
              perms.canReceiveGR &&
              (po.status === 'waiting_gr' || po.status === 'partial_gr');
            const canAttachInv =
              perms.canAttachInvoice &&
              ['waiting_gr', 'partial_gr', 'completed_gr'].includes(po.status);
            const hasMismatch = po.invoices.some((i) => i.matchStatus === 'mismatch');

            return (
              <div
                key={po.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-num text-base font-bold text-slate-900">
                        {po.docNo}
                      </span>
                      <span className="text-xs text-slate-400">·</span>
                      <span className="text-xs text-slate-500 font-mono-num">
                        อ้างอิง {po.pr?.docNo ?? '-'}
                      </span>
                      <span className="text-xs text-slate-400">·</span>
                      <span
                        className={`text-xs font-semibold ${
                          po.status === 'completed_gr'
                            ? 'text-emerald-700'
                            : po.status === 'rejected' || po.status === 'cancelled'
                              ? 'text-red-700'
                              : 'text-sky-700'
                        }`}
                      >
                        {PO_STATUS_LABELS[po.status] ?? po.status}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      ร้านค้า: <strong>{po.supplier?.name ?? '-'}</strong> · ผู้ออก:{' '}
                      {po.creator?.fullName ?? '-'} · {formatThaiDateTime(po.createdAt)}
                    </p>
                  </div>

                  <div className="text-left sm:text-right shrink-0">
                    <p className="text-lg font-bold text-slate-900 tabular-nums">
                      {formatCurrency(po.total)}
                    </p>
                    <p className="text-[11px] text-slate-500">อนุมัติ {po.needSteps} ขั้น</p>
                  </div>
                </div>

                {/* Items table */}
                <div className="overflow-x-auto border-t border-b border-slate-100 py-2">
                  <table className="w-full text-xs">
                    <thead className="text-slate-500">
                      <tr>
                        <th className="py-1.5 text-left font-medium">รายการวัสดุ</th>
                        <th className="py-1.5 text-right font-medium">สั่งซื้อ</th>
                        <th className="py-1.5 text-right font-medium">รับแล้ว</th>
                        <th className="py-1.5 text-right font-medium">ราคา/หน่วย</th>
                        <th className="py-1.5 text-right font-medium">รวม</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {po.items.map((it) => (
                        <tr key={it.id}>
                          <td className="py-2 pr-2 font-medium text-slate-800">
                            {it.material?.name ?? '-'}
                          </td>
                          <td className="py-2 text-right tabular-nums whitespace-nowrap">
                            {formatQty(it.qty)} {it.material?.unit ?? ''}
                          </td>
                          <td
                            className={`py-2 text-right font-semibold tabular-nums whitespace-nowrap ${
                              it.receivedQty >= it.qty ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {formatQty(it.receivedQty)} {it.material?.unit ?? ''}
                          </td>
                          <td className="py-2 text-right tabular-nums whitespace-nowrap">
                            {formatQty(it.unitPrice)}
                          </td>
                          <td className="py-2 text-right font-medium tabular-nums whitespace-nowrap">
                            {formatQty(it.qty * it.unitPrice)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Receipts & Invoices Summary */}
                {(po.receipts.length > 0 || po.invoices.length > 0 || po.approvals.length > 0) && (
                  <div className="grid gap-3 md:grid-cols-2 text-xs">
                    {po.receipts.length > 0 && (
                      <div className="space-y-1">
                        <p className="font-semibold text-slate-700">ประวัติรับของ (GR)</p>
                        {po.receipts.map((gr) => (
                          <p key={gr.id} className="text-slate-600">
                            <span className="font-mono-num font-medium">{gr.docNo}</span> · โดย{' '}
                            {gr.receiver?.fullName ?? '-'} · {formatThaiDateTime(gr.receivedAt)}
                            {gr.overQtyConfirmed && (
                              <span className="text-amber-700">
                                {' '}
                                (รับเกิน PO: {gr.overQtyReason})
                              </span>
                            )}
                          </p>
                        ))}
                      </div>
                    )}

                    {po.invoices.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="font-semibold text-slate-700">ใบเสร็จ / 3-Way Match</p>
                        {po.invoices.map((inv) => (
                          <div
                            key={inv.id}
                            className="flex flex-wrap items-center justify-between gap-2 text-slate-700"
                          >
                            <div>
                              <span className="font-mono-num font-medium">{inv.invoiceNo}</span> ·{' '}
                              <span className="tabular-nums">{formatCurrency(inv.amount)}</span>{' '}
                              <span className="text-slate-500 tabular-nums">
                                (ยอดรับของ {formatQty(inv.expectedAmount)} บ.)
                              </span>
                              {inv.matchStatus === 'mismatch' && (
                                <span className="ml-1.5 font-semibold text-red-700">
                                  · ยอดไม่ตรง!
                                </span>
                              )}
                              {inv.matchStatus === 'acknowledged' && (
                                <span className="ml-1.5 font-medium text-amber-700">
                                  · รับทราบแล้วโดย {inv.acknowledger?.fullName ?? '-'}
                                </span>
                              )}
                              {inv.matchStatus === 'matched' && (
                                <span className="ml-1.5 font-medium text-emerald-700">
                                  · ยอดตรง
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              {inv.signedFileUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewFile({
                                      url: inv.signedFileUrl!,
                                      name: inv.fileName || inv.invoiceNo,
                                      mime: inv.fileMime,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 text-sky-700 hover:underline"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                  <span>ดูไฟล์แนบ</span>
                                </button>
                              )}
                              {inv.matchStatus === 'mismatch' && perms.canAcknowledgeInvoice && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAckInv({
                                      id: inv.id,
                                      invoiceNo: inv.invoiceNo,
                                      diff: inv.amount - inv.expectedAmount,
                                    });
                                    setAckNote('');
                                    setAckError(null);
                                  }}
                                  className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                                >
                                  รับทราบยอดไม่ตรง
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {hasMismatch && (
                  <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      พบใบเสร็จยอดไม่ตรงกับ (จำนวนที่รับ × ราคา PO) เกิน 1 บาท
                      กรุณาให้ผู้มีสิทธิ์ตรวจสอบและกดรับทราบ
                    </span>
                  </div>
                )}

                {po.createdBy === user.id &&
                  (po.status === 'pending_approval' || po.status === 'pending_step2') && (
                    <p className="text-xs text-amber-700">
                      หมายเหตุ: คุณเป็นผู้ออก PO นี้ จึงไม่สามารถอนุมัติเองได้ (แยกหน้าที่)
                    </p>
                  )}

                {/* Action buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {canDecide && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setDecideModal({ po, mode: 'approve' });
                          setDecideNote('');
                          setDecideError(null);
                        }}
                        className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 text-xs font-medium text-white hover:bg-emerald-800"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>อนุมัติ PO</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDecideModal({ po, mode: 'reject' });
                          setDecideNote('');
                          setDecideError(null);
                        }}
                        className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-white px-3.5 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        <XCircle className="h-4 w-4" />
                        <span>ไม่อนุมัติ (คืน PR)</span>
                      </button>
                    </>
                  )}

                  {canReceive && (
                    <button
                      type="button"
                      onClick={() => openGrModal(po)}
                      className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800"
                    >
                      <PackageCheck className="h-4 w-4" />
                      <span>รับของเข้าสต๊อก (GR)</span>
                    </button>
                  )}

                  {canAttachInv && (
                    <button
                      type="button"
                      onClick={() => openInvoiceModal(po)}
                      className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <Receipt className="h-4 w-4" />
                      <span>แนบใบเสร็จ</span>
                    </button>
                  )}

                  {(perms.canCreatePO || user.role === 'manager') &&
                    po.receipts.length === 0 &&
                    !['rejected', 'cancelled'].includes(po.status) && (
                      <button
                        type="button"
                        onClick={() => {
                          setDecideModal({ po, mode: 'void' });
                          setDecideNote('');
                          setDecideError(null);
                        }}
                        className="ml-auto min-h-[44px] inline-flex items-center gap-1 rounded-xl px-3 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-red-700"
                      >
                        <Ban className="h-4 w-4" />
                        <span>ยกเลิก PO</span>
                      </button>
                    )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create PO Modal */}
      {showCreatePo && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleCreatePo}
            className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="text-base font-semibold text-slate-900">
                ออกใบสั่งซื้อ (PO) จาก PR ที่อนุมัติแล้ว
              </h3>
              <button
                type="button"
                onClick={() => setShowCreatePo(false)}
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
                  <label className="block text-xs font-medium text-slate-700">เลือกใบขอซื้อ (PR)</label>
                  <select
                    required
                    value={selectedPrId}
                    onChange={(e) => handleSelectPr(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  >
                    {approvedPrs.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.docNo} · {formatCurrency(pr.estTotal)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">ร้านค้า/ผู้ขาย</label>
                  <select
                    required
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  >
                    <option value="">-- เลือกร้านค้า --</option>
                    {master.suppliers
                      .filter((s) => s.active)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-700">
                  กำหนดราคาต่อหน่วย (ล็อกราคา ณ เวลาออกเอกสาร)
                </p>
                {poDraftItems.map((it, idx) => (
                  <div
                    key={it.materialId}
                    className="grid grid-cols-12 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 items-center"
                  >
                    <div className="col-span-12 sm:col-span-6">
                      <p className="text-xs font-medium text-slate-900">{it.name}</p>
                      <p className="text-[11px] text-slate-500">หน่วย: {it.unit}</p>
                    </div>
                    <div className="col-span-6 sm:col-span-3">
                      <label className="block text-[10px] text-slate-500">จำนวน</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={it.qty}
                        onChange={(e) => {
                          const next = [...poDraftItems];
                          next[idx] = { ...next[idx], qty: e.target.value };
                          setPoDraftItems(next);
                        }}
                        className="mt-0.5 min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-2 text-sm tabular-nums"
                      />
                    </div>
                    <div className="col-span-6 sm:col-span-3">
                      <label className="block text-[10px] text-slate-500">ราคาจริง/หน่วย</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={it.unitPrice}
                        onChange={(e) => {
                          const next = [...poDraftItems];
                          next[idx] = { ...next[idx], unitPrice: e.target.value };
                          setPoDraftItems(next);
                        }}
                        className="mt-0.5 min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-2 text-sm tabular-nums"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">หมายเหตุ PO</label>
                <input
                  type="text"
                  value={poNote}
                  onChange={(e) => setPoNote(e.target.value)}
                  placeholder="เงื่อนไขส่งมอบ หรือเครดิต"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>

              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
                <div>
                  <span className="text-slate-600">ยอดรวม PO</span>
                  <p className="text-xs text-slate-500">
                    {poDraftTotal > approvalLimit
                      ? 'เกินวงเงิน: อนุมัติ 2 ขั้น (ผจก. + ผู้บริหาร)'
                      : 'ไม่เกินวงเงิน: อนุมัติ 1 ขั้น'}
                  </p>
                </div>
                <span className="text-lg font-bold text-slate-900 tabular-nums">
                  {formatCurrency(poDraftTotal)}
                </span>
              </div>
            </div>

            <div className="flex gap-2 border-t border-slate-200 p-4">
              <button
                type="button"
                onClick={() => setShowCreatePo(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={submitting || !supplierId}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {submitting ? 'กำลังออก PO...' : 'บันทึกและส่งอนุมัติ PO'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Decide PO Modal */}
      {decideModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleDecidePo}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {decideModal.mode === 'approve'
                    ? `อนุมัติ ${decideModal.po.docNo}`
                    : decideModal.mode === 'reject'
                      ? `ไม่อนุมัติ ${decideModal.po.docNo}`
                      : `ยกเลิก ${decideModal.po.docNo}`}
                </h3>
                <p className="text-xs text-slate-500">
                  {decideModal.mode === 'reject'
                    ? 'ระบบจะคืนสถานะ PR ที่อ้างอิงกลับเป็น "อนุมัติแล้ว" เพื่อออก PO ใหม่ได้'
                    : `ยอดรวม ${formatCurrency(decideModal.po.total)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDecideModal(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {decideError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                {decideError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700">
                {decideModal.mode === 'approve' ? 'ความเห็น (ไม่บังคับ)' : 'เหตุผล (บังคับ)'}
              </label>
              <input
                type="text"
                required={decideModal.mode !== 'approve'}
                value={decideNote}
                onChange={(e) => setDecideNote(e.target.value)}
                placeholder="ระบุเหตุผล..."
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDecideModal(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ปิด
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={`flex-1 min-h-[44px] rounded-xl text-sm font-medium text-white ${
                  decideModal.mode === 'approve' ? 'bg-emerald-700' : 'bg-red-700'
                }`}
              >
                {submitting ? 'กำลังบันทึก...' : 'ยืนยัน'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Goods Receipt (GR) Modal */}
      {grPo && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleGrSubmit}
            className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  รับของเข้าสต๊อก (GR) · {grPo.docNo}
                </h3>
                <p className="text-xs text-slate-500">
                  สามารถรับบางส่วนและทยอยรับหลายครั้งได้
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGrPo(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {grError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  {grError}
                </div>
              )}

              {grPo.items.map((it) => {
                const remaining = Math.max(0, it.qty - it.receivedQty);
                return (
                  <div
                    key={it.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">
                        {it.material?.name ?? '-'}
                      </p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        สั่ง {formatQty(it.qty)} · รับแล้ว {formatQty(it.receivedQty)} · คงค้าง{' '}
                        {formatQty(remaining)} {it.material?.unit ?? ''}
                      </p>
                    </div>
                    <div className="w-28 shrink-0">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={grQtys[it.materialId] ?? '0'}
                        onChange={(e) =>
                          setGrQtys({ ...grQtys, [it.materialId]: e.target.value })
                        }
                        className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-right text-sm tabular-nums"
                      />
                    </div>
                  </div>
                );
              })}

              {grHasOverQty && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2">
                  <p className="text-xs font-semibold text-amber-900">
                    จำนวนรับครั้งนี้อาจเกินยอดสั่งซื้อใน PO (กฎธุรกิจข้อ 6)
                  </p>
                  <label className="flex items-center gap-2 text-xs text-amber-900">
                    <input
                      type="checkbox"
                      checked={overQtyConfirmed}
                      onChange={(e) => setOverQtyConfirmed(e.target.checked)}
                      className="h-4 w-4"
                    />
                    <span>ยืนยันรับของเกินจำนวน PO จริง</span>
                  </label>
                  <input
                    type="text"
                    required={overQtyConfirmed}
                    value={overQtyReason}
                    onChange={(e) => setOverQtyReason(e.target.value)}
                    placeholder="ระบุเหตุผลที่รับเกินจำนวน (เช่น ร้านส่งเผื่อแตกหัก/สั่งเพิ่มหน้างาน)"
                    className="min-h-[40px] w-full rounded-lg border border-amber-300 bg-white px-3 text-xs"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700">หมายเหตุการรับของ</label>
                <input
                  type="text"
                  value={grNote}
                  onChange={(e) => setGrNote(e.target.value)}
                  placeholder="เลขที่ใบส่งของหน้างาน หรือสภาพวัสดุ"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
            </div>

            <div className="flex gap-2 border-t border-slate-200 p-4">
              <button
                type="button"
                onClick={() => setGrPo(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {submitting ? 'กำลังรับเข้าสต๊อก...' : 'บันทึกรับของและเพิ่มสต๊อก'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Attach Invoice + 3-Way Match Modal */}
      {invPo && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleInvoiceSubmit}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  แนบใบเสร็จ / ใบส่งของ · {invPo.docNo}
                </h3>
                <p className="text-xs text-slate-500">
                  ระบบจะจับคู่ 3-Way Match กับยอดรับของจริงอัตโนมัติ
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInvPo(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {invError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                {invError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700">
                อ้างอิงใบรับของ (GR)
              </label>
              <select
                value={invGrId}
                onChange={(e) => setInvGrId(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">รวมทุกใบรับของใน PO นี้</option>
                {invPo.receipts.map((gr) => (
                  <option key={gr.id} value={gr.id}>
                    {gr.docNo} ({formatThaiDateTime(gr.receivedAt)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">เลขที่ใบเสร็จ/ใบกำกับ</label>
              <input
                type="text"
                required
                value={invNo}
                onChange={(e) => setInvNo(e.target.value)}
                placeholder="เช่น INV-2026-001"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                ยอดเงินตามใบเสร็จ (บาท)
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={invAmount}
                onChange={(e) => setInvAmount(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
              />
              <p className="mt-1 text-xs text-slate-500 tabular-nums">
                ยอดคำนวณจาก (จำนวนรับ × ราคา PO): {formatCurrency(expectedInvoiceValue)}
                {Math.abs((Number(invAmount) || 0) - expectedInvoiceValue) > 1 && (
                  <span className="ml-1.5 font-semibold text-red-700">
                    (คลาดเคลื่อนเกิน 1 บาท — ระบบจะติดธง &ldquo;ยอดไม่ตรง&rdquo;)
                  </span>
                )}
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                ไฟล์รูปภาพหรือ PDF ใบเสร็จ (เก็บแบบ Private)
              </label>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={handleFileChange}
                className="mt-1 block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-200"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInvPo(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {submitting ? 'กำลังบันทึก...' : 'บันทึกใบเสร็จ'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Acknowledge Mismatch Modal */}
      {ackInv && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleAckSubmit}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  รับทราบยอดใบเสร็จไม่ตรง · {ackInv.invoiceNo}
                </h3>
                <p className="text-xs text-red-700 tabular-nums">
                  ส่วนต่าง: {formatCurrency(ackInv.diff)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAckInv(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {ackError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                {ackError}
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700">
                เหตุผลการอนุมัติรับทราบ (บังคับ)
              </label>
              <input
                type="text"
                required
                value={ackNote}
                onChange={(e) => setAckNote(e.target.value)}
                placeholder="เช่น รวมค่าขนส่งหน้างาน / ส่วนลดท้ายบิล"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAckInv(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] rounded-xl bg-amber-700 text-sm font-medium text-white hover:bg-amber-800"
              >
                ยืนยันรับทราบ
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Private Receipt File Viewer Modal */}
      {previewFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FileText className="h-4 w-4 text-sky-700" />
                <span>{previewFile.name} (ลิงก์ชั่วคราว)</span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewFile(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center">
              {previewFile.mime === 'application/pdf' ? (
                <iframe
                  src={previewFile.url}
                  title={previewFile.name}
                  className="h-[72vh] w-full rounded-lg bg-white"
                />
              ) : (
                <img
                  src={previewFile.url}
                  alt={previewFile.name}
                  className="max-h-[75vh] max-w-full rounded-lg object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
