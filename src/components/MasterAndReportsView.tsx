import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  FileSpreadsheet,
  Pencil,
  Plus,
  Printer,
  Search,
  Shield,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiRequest,
  AppRole,
  Category,
  HouseType,
  MasterDataBundle,
  Material,
  Phase,
  Plot,
  Project,
  Supplier,
  UserProfile,
} from '../lib/api.ts';
import {
  formatCurrency,
  formatQty,
  formatThaiDateTime,
  getPermissions,
  PO_STATUS_LABELS,
  PR_STATUS_LABELS,
  ROLE_LABELS,
} from '../lib/format.ts';

interface MasterAndReportsViewProps {
  master: MasterDataBundle;
  user: UserProfile;
  onRefresh: () => Promise<void>;
}

type TopSection = 'reports' | 'master' | 'audit';
type ReportType =
  | 'cost_vs_boq'
  | 'stock'
  | 'pending'
  | 'mismatched_invoices'
  | 'purchases'
  | 'approvals';

export const MasterAndReportsView: React.FC<MasterAndReportsViewProps> = ({
  master,
  user,
  onRefresh,
}) => {
  const perms = getPermissions(user.role);
  const [section, setSection] = useState<TopSection>(
    perms.canViewCostReports ? 'reports' : 'master'
  );

  // Reports state
  const [reportType, setReportType] = useState<ReportType>('cost_vs_boq');
  const [reportData, setReportData] = useState<unknown>(null);
  const [loadingReport, setLoadingReport] = useState(false);

  // Master data sub-tab
  const [masterTab, setMasterTab] = useState<
    'materials' | 'suppliers' | 'phases' | 'plots' | 'users' | 'settings'
  >(perms.canManageMasterAndBOQ ? 'materials' : 'suppliers');

  // Users & Audit Log
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<
    Array<{
      id: string;
      action: string;
      tableName: string;
      recordId: string;
      before: unknown;
      after: unknown;
      at: string;
      user: UserProfile | null;
    }>
  >([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditTable, setAuditTable] = useState('');

  // Quick add forms state
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Material form
  const [matCode, setMatCode] = useState('');
  const [matName, setMatName] = useState('');
  const [matUnit, setMatUnit] = useState('ถุง');
  const [matCategoryId, setMatCategoryId] = useState('');
  const [matStdPrice, setMatStdPrice] = useState('0');
  const [matReorder, setMatReorder] = useState('0');
  const [matOpening, setMatOpening] = useState('0');

  // Category form
  const [newCatName, setNewCatName] = useState('');

  // Supplier form
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supTaxId, setSupTaxId] = useState('');
  const [supAddress, setSupAddress] = useState('');

  // Phase form
  const [phaseSeq, setPhaseSeq] = useState('');
  const [phaseName, setPhaseName] = useState('');

  // Project / HouseType / Plot forms
  const [projName, setProjName] = useState('');
  const [projLocation, setProjLocation] = useState('');
  const [htName, setHtName] = useState('');
  const [htOverhead, setHtOverhead] = useState('15');
  const [plotName, setPlotName] = useState('');
  const [plotHtId, setPlotHtId] = useState('');
  const [plotProjId, setPlotProjId] = useState('');

  // User form
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserRole, setNewUserRole] = useState<AppRole>('foreman');

  // Settings form
  const [approvalLimitInput, setApprovalLimitInput] = useState('50000');
  const [overheadDefaultInput, setOverheadDefaultInput] = useState('15');

  // Search filters in Master Data
  const [matSearch, setMatSearch] = useState('');
  const [supSearch, setSupSearch] = useState('');

  // Edit & Delete Modal States
  const [modalBusy, setModalBusy] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<{
    title: string;
    description: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const [editMaterial, setEditMaterial] = useState<{
    id: string;
    code: string;
    name: string;
    unit: string;
    categoryId: string;
    stdPrice: string;
    reorderPoint: string;
    active: boolean;
    version: number;
  } | null>(null);
  const [editCategory, setEditCategory] = useState<Category | null>(null);
  const [editSupplier, setEditSupplier] = useState<Supplier | null>(null);
  const [editPhase, setEditPhase] = useState<{ id: string; seq: string; name: string } | null>(null);
  const [editProject, setEditProject] = useState<Project | null>(null);
  const [editHouseType, setEditHouseType] = useState<{
    id: string;
    name: string;
    overheadPct: string;
  } | null>(null);
  const [editPlot, setEditPlot] = useState<{
    id: string;
    name: string;
    houseTypeId: string;
    projectId: string;
    active: boolean;
  } | null>(null);
  const [editUser, setEditUser] = useState<{
    id: string;
    email: string;
    fullName: string;
    role: AppRole;
    active: boolean;
  } | null>(null);

  useEffect(() => {
    const al = master.settings.find((s) => s.key === 'approval_limit')?.value ?? '50000';
    const oh = master.settings.find((s) => s.key === 'overhead_default')?.value ?? '15';
    setApprovalLimitInput(al);
    setOverheadDefaultInput(oh);
    if (!plotHtId && master.houseTypes[0]) setPlotHtId(master.houseTypes[0].id);
    if (!plotProjId && master.projects[0]) setPlotProjId(master.projects[0].id);
    if (!matCategoryId && master.categories[0]) setMatCategoryId(master.categories[0].id);
  }, [master, plotHtId, plotProjId, matCategoryId]);

  const categoryMap = useMemo(
    () => new Map(master.categories.map((c) => [c.id, c.name])),
    [master.categories]
  );

  const filteredMaterials = useMemo(() => {
    const q = matSearch.trim().toLowerCase();
    if (!q) return master.materials;
    return master.materials.filter((m) => {
      const catName = m.categoryId ? categoryMap.get(m.categoryId) ?? '' : '';
      return (
        m.code.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        catName.toLowerCase().includes(q)
      );
    });
  }, [master.materials, matSearch, categoryMap]);

  const filteredSuppliers = useMemo(() => {
    const q = supSearch.trim().toLowerCase();
    if (!q) return master.suppliers;
    return master.suppliers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.taxId.toLowerCase().includes(q)
    );
  }, [master.suppliers, supSearch]);

  const loadReport = useCallback(async (type: ReportType) => {
    setLoadingReport(true);
    try {
      const endpointMap: Record<ReportType, string> = {
        cost_vs_boq: '/reports/cost-vs-boq',
        stock: '/reports/stock',
        pending: '/reports/pending',
        mismatched_invoices: '/reports/mismatched-invoices',
        purchases: '/reports/purchases',
        approvals: '/reports/approvals',
      };
      const data = await apiRequest(endpointMap[type]);
      setReportData(data);
    } catch {
      setReportData(null);
    } finally {
      setLoadingReport(false);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    if (!perms.canManageMasterAndBOQ && !perms.canViewAuditLog) return;
    try {
      const rows = await apiRequest<UserProfile[]>('/users');
      setUsersList(rows);
    } catch {
      setUsersList([]);
    }
  }, [perms.canManageMasterAndBOQ, perms.canViewAuditLog]);

  const loadAuditLog = useCallback(async () => {
    if (!perms.canViewAuditLog) return;
    try {
      const q = new URLSearchParams();
      if (auditTable) q.set('tableName', auditTable);
      if (auditSearch.trim()) q.set('search', auditSearch.trim());
      const rows = await apiRequest<typeof auditLogs>(`/audit-log?${q.toString()}`);
      setAuditLogs(rows);
    } catch {
      setAuditLogs([]);
    }
  }, [perms.canViewAuditLog, auditTable, auditSearch]);

  useEffect(() => {
    if (section === 'reports') loadReport(reportType);
  }, [section, reportType, loadReport]);

  useEffect(() => {
    if (section === 'master' && masterTab === 'users') loadUsers();
  }, [section, masterTab, loadUsers]);

  useEffect(() => {
    if (section === 'audit') loadAuditLog();
  }, [section, loadAuditLog]);

  const notify = (msg: string) => {
    setErrorMsg(null);
    setFeedback(msg);
  };
  const notifyErr = (err: unknown) => {
    setFeedback(null);
    setErrorMsg(err instanceof Error ? err.message : 'ดำเนินการไม่สำเร็จ');
  };

  // Export Report to Excel (.xlsx)
  const exportReportExcel = () => {
    if (!reportData) return;
    const wb = XLSX.utils.book_new();
    let sheetRows: Array<Record<string, unknown>> = [];

    if (reportType === 'cost_vs_boq' && Array.isArray(reportData)) {
      sheetRows = reportData.map((r) => ({
        แปลงบ้าน: r.plotName,
        'Type บ้าน': r.houseTypeName,
        'งบวัสดุ BOQ (บาท)': r.boqMatBudget,
        'เบิกใช้จริง (บาท)': r.actualMatCost,
        'คงเหลืองบ (บาท)': r.variance,
        '% ใช้ไป': Number(r.pctUsed).toFixed(2),
      }));
    } else if (reportType === 'stock' && Array.isArray(reportData)) {
      sheetRows = reportData.map((r) => ({
        รหัสวัสดุ: r.code,
        ชื่อวัสดุ: r.name,
        หมวดหมู่: r.categoryName,
        คงเหลือ: r.currentStock,
        หน่วย: r.unit,
        จุดสั่งซื้อขั้นต่ำ: r.reorderPoint,
        แนะนำสั่งซื้อ: r.suggestedPrQty,
        มูลค่าคงเหลือ: r.stockValue,
      }));
    } else if (reportType === 'pending' && Array.isArray(reportData)) {
      sheetRows = reportData.map((r) => ({
        ประเภท: r.docType,
        เลขที่เอกสาร: r.docNo,
        สถานะ: r.status,
        'ยอดเงิน (บาท)': r.amount,
        'ผู้ขอ/ร้านค้า': r.ownerName,
        'ค้าง (วัน)': r.ageDays,
      }));
    } else if (reportType === 'mismatched_invoices' && Array.isArray(reportData)) {
      sheetRows = reportData.map((r) => ({
        เลขที่ใบเสร็จ: r.invoiceNo,
        เลขที่PO: r.poDocNo,
        ร้านค้า: r.supplierName,
        ยอดใบเสร็จ: r.invoiceAmount,
        ยอดรับของจริง: r.expectedAmount,
        ส่วนต่าง: r.diffAmount,
        สถานะ: r.matchStatus,
      }));
    } else if (reportType === 'purchases' && reportData && typeof reportData === 'object') {
      const p = reportData as {
        bySupplier: Array<{ supplierName: string; poCount: number; totalAmount: number }>;
        byCategory: Array<{ categoryName: string; itemCount: number; totalAmount: number }>;
      };
      const ws1 = XLSX.utils.json_to_sheet(
        p.bySupplier.map((s) => ({
          ร้านค้า: s.supplierName,
          จำนวนPO: s.poCount,
          'ยอดซื้อรวม (บาท)': s.totalAmount,
        }))
      );
      const ws2 = XLSX.utils.json_to_sheet(
        p.byCategory.map((c) => ({
          หมวดวัสดุ: c.categoryName,
          จำนวนรายการ: c.itemCount,
          'ยอดซื้อรวม (บาท)': c.totalAmount,
        }))
      );
      XLSX.utils.book_append_sheet(wb, ws1, 'แยกตามร้านค้า');
      XLSX.utils.book_append_sheet(wb, ws2, 'แยกตามหมวดวัสดุ');
      XLSX.writeFile(wb, `รายงานยอดซื้อ_${new Date().toISOString().slice(0, 10)}.xlsx`);
      return;
    } else if (reportType === 'approvals' && Array.isArray(reportData)) {
      sheetRows = reportData.map((r) => ({
        เอกสาร: r.docType,
        เลขที่: r.docNo,
        ขั้น: r.step,
        การดำเนินการ: r.action,
        ผู้ดำเนินการ: r.actorName,
        ความเห็น: r.comment,
        วันเวลา: formatThaiDateTime(r.at),
      }));
    }

    const ws = XLSX.utils.json_to_sheet(sheetRows);
    XLSX.utils.book_append_sheet(wb, ws, 'Report');
    XLSX.writeFile(wb, `รายงาน_${reportType}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  // CSV / XLSX Bulk Import for Materials / Suppliers / Opening Stock
  const handleBulkMasterImport = async (
    kind: 'materials' | 'suppliers' | 'opening_stock',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });

      const mapped = rawRows.map((r) => {
        if (kind === 'materials') {
          return {
            code: r['รหัส'] || r['code'] || r['Code'],
            name: r['ชื่อวัสดุ'] || r['รายการ'] || r['name'] || r['Name'],
            unit: r['หน่วย'] || r['unit'] || 'หน่วย',
            category: r['หมวดหมู่'] || r['category'] || '',
            stdPrice: r['ราคามาตรฐาน'] || r['ราคา'] || r['stdPrice'] || 0,
            reorderPoint: r['จุดสั่งซื้อ'] || r['reorderPoint'] || 0,
            openingStock: r['สต๊อกตั้งต้น'] || r['openingStock'] || 0,
          };
        }
        if (kind === 'suppliers') {
          return {
            name: r['ชื่อร้านค้า'] || r['ร้านค้า'] || r['name'],
            phone: r['เบอร์โทร'] || r['phone'] || '',
            taxId: r['เลขผู้เสียภาษี'] || r['taxId'] || '',
            address: r['ที่อยู่'] || r['address'] || '',
          };
        }
        return {
          code: r['รหัส'] || r['code'],
          qty: r['จำนวน'] || r['สต๊อกตั้งต้น'] || r['qty'] || 0,
          note: r['หมายเหตุ'] || r['note'] || 'นำเข้าสต๊อกตั้งต้น',
        };
      });

      const res = await apiRequest<{ inserted: number; updated: number }>('/import/master', {
        method: 'POST',
        body: JSON.stringify({ kind, rows: mapped }),
      });
      notify(`นำเข้าสำเร็จ: เพิ่มใหม่ ${res.inserted} รายการ · อัปเดต ${res.updated} รายการ`);
      await onRefresh();
    } catch (err) {
      notifyErr(err);
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Section Switcher */}
      <div className="no-print flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 w-fit">
        {perms.canViewCostReports && (
          <button
            type="button"
            onClick={() => setSection('reports')}
            className={`min-h-[38px] rounded-lg px-4 text-xs font-medium whitespace-nowrap ${
              section === 'reports' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            รายงาน (6 รายงาน)
          </button>
        )}
        {(perms.canManageMasterAndBOQ || perms.canManageSuppliers) && (
          <button
            type="button"
            onClick={() => setSection('master')}
            className={`min-h-[38px] rounded-lg px-4 text-xs font-medium whitespace-nowrap ${
              section === 'master' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            ทะเบียนหลัก &amp; ตั้งค่า
          </button>
        )}
        {perms.canViewAuditLog && (
          <button
            type="button"
            onClick={() => setSection('audit')}
            className={`min-h-[38px] rounded-lg px-4 text-xs font-medium whitespace-nowrap ${
              section === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            ประวัติระบบ (Audit Log)
          </button>
        )}
      </div>

      {feedback && (
        <div className="no-print rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="no-print rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
          {errorMsg}
        </div>
      )}

      {/* SECTION 1: 6 REPORTS + EXCEL/PDF EXPORT */}
      {section === 'reports' && (
        <div className="space-y-4 print-full">
          <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportType)}
              aria-label="เลือกรายงาน"
              className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900"
            >
              <option value="cost_vs_boq">1. ต้นทุนวัสดุต่อแปลง เทียบงบ BOQ (% ใช้ไป)</option>
              <option value="stock">2. สต๊อกคงเหลือ และรายการต่ำกว่าจุดสั่งซื้อ</option>
              <option value="pending">3. PR/PO ค้างอนุมัติ ค้างรับของ นานเกินกำหนด</option>
              <option value="mismatched_invoices">4. ใบเสร็จที่ยอดไม่ตรง PO (3-Way Match)</option>
              <option value="purchases">5. ยอดซื้อแยกตามร้านค้า และหมวดวัสดุ</option>
              <option value="approvals">6. ประวัติการอนุมัติ (ใคร ทำอะไร เมื่อไหร่)</option>
            </select>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exportReportExcel}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
                <span>ส่งออก Excel</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Printer className="h-4 w-4" />
                <span>พิมพ์ / PDF</span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 overflow-x-auto print-full">
            {loadingReport ? (
              <p className="text-sm text-slate-500">กำลังประมวลผลรายงาน...</p>
            ) : !reportData ? (
              <p className="text-sm text-slate-500">ไม่พบข้อมูลรายงาน</p>
            ) : (
              <>
                {reportType === 'cost_vs_boq' && Array.isArray(reportData) && (
                  <table className="w-full text-xs">
                    <thead className="border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-2 text-left">แปลง</th>
                        <th className="py-2 text-left">Type บ้าน</th>
                        <th className="py-2 text-right">งบวัสดุ BOQ</th>
                        <th className="py-2 text-right">เบิกใช้จริง</th>
                        <th className="py-2 text-right">คงเหลือ</th>
                        <th className="py-2 text-right">% ใช้ไป</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reportData.map((r) => (
                        <tr key={r.plotId}>
                          <td className="py-2.5 font-medium text-slate-900">{r.plotName}</td>
                          <td className="py-2.5 text-slate-600">{r.houseTypeName}</td>
                          <td className="py-2.5 text-right tabular-nums">
                            {formatQty(r.boqMatBudget)}
                          </td>
                          <td className="py-2.5 text-right tabular-nums">
                            {formatQty(r.actualMatCost)}
                          </td>
                          <td className="py-2.5 text-right tabular-nums">
                            {formatQty(r.variance)}
                          </td>
                          <td
                            className={`py-2.5 text-right font-semibold tabular-nums ${
                              r.isOverBudget ? 'text-red-700' : 'text-slate-900'
                            }`}
                          >
                            {Number(r.pctUsed).toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {reportType === 'stock' && Array.isArray(reportData) && (
                  <table className="w-full text-xs">
                    <thead className="border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-2 text-left">รหัส</th>
                        <th className="py-2 text-left">วัสดุ</th>
                        <th className="py-2 text-left">หมวดหมู่</th>
                        <th className="py-2 text-right">คงเหลือ</th>
                        <th className="py-2 text-right">จุดสั่งซื้อ</th>
                        <th className="py-2 text-right">แนะนำสั่ง</th>
                        <th className="py-2 text-right">มูลค่า (บาท)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reportData.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 font-mono-num text-slate-600">{r.code}</td>
                          <td className="py-2 font-medium text-slate-900">{r.name}</td>
                          <td className="py-2 text-slate-500">{r.categoryName}</td>
                          <td
                            className={`py-2 text-right font-semibold tabular-nums ${
                              r.isLowStock ? 'text-red-700' : 'text-slate-900'
                            }`}
                          >
                            {formatQty(r.currentStock)} {r.unit}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {formatQty(r.reorderPoint)}
                          </td>
                          <td className="py-2 text-right tabular-nums text-sky-700">
                            {r.suggestedPrQty > 0 ? formatQty(r.suggestedPrQty) : '-'}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {formatQty(r.stockValue)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {reportType === 'pending' && Array.isArray(reportData) && (
                  <table className="w-full text-xs">
                    <thead className="border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-2 text-left">เลขที่</th>
                        <th className="py-2 text-left">สถานะ</th>
                        <th className="py-2 text-left">ผู้ขอ / ร้านค้า</th>
                        <th className="py-2 text-right">ยอดเงิน</th>
                        <th className="py-2 text-right">ค้าง (วัน)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reportData.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 font-mono-num font-semibold text-slate-900">
                            {r.docNo}
                          </td>
                          <td className="py-2 text-slate-700">
                            {r.docType === 'PR'
                              ? PR_STATUS_LABELS[r.status] ?? r.status
                              : PO_STATUS_LABELS[r.status] ?? r.status}
                          </td>
                          <td className="py-2 text-slate-600">{r.ownerName}</td>
                          <td className="py-2 text-right tabular-nums">
                            {formatQty(r.amount)}
                          </td>
                          <td
                            className={`py-2 text-right font-semibold tabular-nums ${
                              r.isOverdue ? 'text-red-700' : 'text-slate-700'
                            }`}
                          >
                            {r.ageDays} วัน {r.isOverdue ? '(เกินกำหนด)' : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {reportType === 'mismatched_invoices' && Array.isArray(reportData) && (
                  <table className="w-full text-xs">
                    <thead className="border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-2 text-left">เลขที่ใบเสร็จ</th>
                        <th className="py-2 text-left">PO</th>
                        <th className="py-2 text-left">ร้านค้า</th>
                        <th className="py-2 text-right">ยอดใบเสร็จ</th>
                        <th className="py-2 text-right">ยอดรับของ</th>
                        <th className="py-2 text-right">ส่วนต่าง</th>
                        <th className="py-2 text-left pl-3">สถานะ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reportData.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 font-mono-num font-medium">{r.invoiceNo}</td>
                          <td className="py-2 font-mono-num">{r.poDocNo}</td>
                          <td className="py-2">{r.supplierName}</td>
                          <td className="py-2 text-right tabular-nums">
                            {formatQty(r.invoiceAmount)}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {formatQty(r.expectedAmount)}
                          </td>
                          <td className="py-2 text-right font-semibold text-red-700 tabular-nums">
                            {formatQty(r.diffAmount)}
                          </td>
                          <td className="py-2 pl-3">
                            {r.matchStatus === 'acknowledged'
                              ? `รับทราบแล้ว (${r.acknowledgedByName})`
                              : 'ยอดไม่ตรง'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {reportType === 'purchases' &&
                  reportData &&
                  typeof reportData === 'object' &&
                  'bySupplier' in reportData &&
                  'byCategory' in reportData && (
                    <div className="grid gap-6 md:grid-cols-2">
                      <div>
                        <h4 className="mb-2 text-xs font-semibold text-slate-800">
                          ยอดซื้อแยกตามร้านค้า
                        </h4>
                        <table className="w-full text-xs">
                          <thead className="border-b border-slate-200 text-slate-500">
                            <tr>
                              <th className="py-2 text-left">ร้านค้า</th>
                              <th className="py-2 text-right">จำนวน PO</th>
                              <th className="py-2 text-right">ยอดรวม (บาท)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {(
                              reportData as {
                                bySupplier: Array<{
                                  supplierName: string;
                                  poCount: number;
                                  totalAmount: number;
                                }>;
                              }
                            ).bySupplier.map((s, idx) => (
                              <tr key={idx}>
                                <td className="py-2 font-medium">{s.supplierName}</td>
                                <td className="py-2 text-right tabular-nums">{s.poCount}</td>
                                <td className="py-2 text-right font-semibold tabular-nums">
                                  {formatQty(s.totalAmount)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div>
                        <h4 className="mb-2 text-xs font-semibold text-slate-800">
                          ยอดซื้อแยกตามหมวดวัสดุ
                        </h4>
                        <table className="w-full text-xs">
                          <thead className="border-b border-slate-200 text-slate-500">
                            <tr>
                              <th className="py-2 text-left">หมวดวัสดุ</th>
                              <th className="py-2 text-right">รายการ</th>
                              <th className="py-2 text-right">ยอดรวม (บาท)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {(
                              reportData as {
                                byCategory: Array<{
                                  categoryName: string;
                                  itemCount: number;
                                  totalAmount: number;
                                }>;
                              }
                            ).byCategory.map((c, idx) => (
                              <tr key={idx}>
                                <td className="py-2 font-medium">{c.categoryName}</td>
                                <td className="py-2 text-right tabular-nums">{c.itemCount}</td>
                                <td className="py-2 text-right font-semibold tabular-nums">
                                  {formatQty(c.totalAmount)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                {reportType === 'approvals' && Array.isArray(reportData) && (
                  <table className="w-full text-xs">
                    <thead className="border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-2 text-left">เอกสาร</th>
                        <th className="py-2 text-left">ขั้น</th>
                        <th className="py-2 text-left">ผล</th>
                        <th className="py-2 text-left">ผู้ดำเนินการ</th>
                        <th className="py-2 text-left">ความเห็น</th>
                        <th className="py-2 text-left">วันเวลา</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reportData.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 font-mono-num font-medium">{r.docNo}</td>
                          <td className="py-2 tabular-nums">{r.step}</td>
                          <td className="py-2">{r.action}</td>
                          <td className="py-2">{r.actorName}</td>
                          <td className="py-2 text-slate-500">{r.comment || '-'}</td>
                          <td className="py-2 text-slate-500 whitespace-nowrap">
                            {formatThaiDateTime(r.at)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* SECTION 2: MASTER DATA */}
      {section === 'master' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {[
              ...(perms.canManageMasterAndBOQ
                ? [{ id: 'materials' as const, label: 'สินค้า/วัสดุ' }]
                : []),
              ...(perms.canManageSuppliers
                ? [{ id: 'suppliers' as const, label: 'ร้านค้า' }]
                : []),
              ...(perms.canManageMasterAndBOQ
                ? [
                    { id: 'phases' as const, label: 'งวดงาน' },
                    { id: 'plots' as const, label: 'โครงการ/Type/แปลง' },
                    { id: 'users' as const, label: 'ผู้ใช้และสิทธิ์' },
                    { id: 'settings' as const, label: 'ตั้งค่าวงเงิน' },
                  ]
                : []),
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setMasterTab(t.id)}
                className={`min-h-[40px] rounded-xl border px-3.5 text-xs font-medium whitespace-nowrap ${
                  masterTab === t.id
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Materials & Categories */}
          {masterTab === 'materials' && perms.canManageMasterAndBOQ && (
            <div className="grid gap-4 lg:grid-cols-12">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/materials', {
                      method: 'POST',
                      body: JSON.stringify({
                        code: matCode,
                        name: matName,
                        unit: matUnit,
                        categoryId: matCategoryId || null,
                        stdPrice: Number(matStdPrice),
                        reorderPoint: Number(matReorder),
                        openingStock: Number(matOpening),
                      }),
                    });
                    setMatCode('');
                    setMatName('');
                    setMatOpening('0');
                    notify('เพิ่มรายการวัสดุเรียบร้อย');
                    await onRefresh();
                  } catch (err) {
                    notifyErr(err);
                  }
                }}
                className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-4 space-y-3"
              >
                <h3 className="text-sm font-semibold text-slate-900">เพิ่มวัสดุใหม่</h3>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    value={matCode}
                    onChange={(e) => setMatCode(e.target.value)}
                    placeholder="รหัสวัสดุ เช่น MAT-001"
                    className="min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                  <input
                    required
                    value={matUnit}
                    onChange={(e) => setMatUnit(e.target.value)}
                    placeholder="หน่วย (ถุง, เส้น)"
                    className="min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <input
                  required
                  value={matName}
                  onChange={(e) => setMatName(e.target.value)}
                  placeholder="ชื่อวัสดุ"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
                <select
                  value={matCategoryId}
                  onChange={(e) => setMatCategoryId(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                >
                  <option value="">-- ไม่ระบุหมวดหมู่ --</option>
                  {master.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500">ราคามาตรฐาน</label>
                    <input
                      type="number"
                      step="0.01"
                      value={matStdPrice}
                      onChange={(e) => setMatStdPrice(e.target.value)}
                      className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 px-2.5 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">จุดสั่งซื้อ</label>
                    <input
                      type="number"
                      step="0.01"
                      value={matReorder}
                      onChange={(e) => setMatReorder(e.target.value)}
                      className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 px-2.5 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">สต๊อกตั้งต้น</label>
                    <input
                      type="number"
                      step="0.01"
                      value={matOpening}
                      onChange={(e) => setMatOpening(e.target.value)}
                      className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 px-2.5 text-sm tabular-nums"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="min-h-[44px] w-full rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800"
                >
                  บันทึกวัสดุ
                </button>

                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <p className="text-xs font-semibold text-slate-700">
                    นำเข้า CSV/XLSX (รายชื่อวัสดุ / สต๊อกตั้งต้น)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <label className="min-h-[40px] inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50">
                      <Upload className="h-3.5 w-3.5" />
                      <span>นำเข้าวัสดุ (.xlsx/.csv)</span>
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        onChange={(e) => handleBulkMasterImport('materials', e)}
                        className="hidden"
                      />
                    </label>
                    <label className="min-h-[40px] inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50">
                      <Upload className="h-3.5 w-3.5" />
                      <span>นำเข้าสต๊อกตั้งต้น</span>
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        onChange={(e) => handleBulkMasterImport('opening_stock', e)}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              </form>

              <div className="lg:col-span-7 space-y-4">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await apiRequest('/categories', {
                          method: 'POST',
                          body: JSON.stringify({ name: newCatName }),
                        });
                        setNewCatName('');
                        notify('เพิ่มหมวดหมู่เรียบร้อย');
                        await onRefresh();
                      } catch (err) {
                        notifyErr(err);
                      }
                    }}
                    className="flex gap-2"
                  >
                    <input
                      required
                      value={newCatName}
                      onChange={(e) => setNewCatName(e.target.value)}
                      placeholder="เพิ่มหมวดหมู่วัสดุใหม่..."
                      className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 text-sm"
                    />
                    <button
                      type="submit"
                      className="min-h-[44px] inline-flex items-center gap-1 rounded-xl bg-slate-900 px-4 text-xs font-medium text-white whitespace-nowrap shrink-0"
                    >
                      <Plus className="h-4 w-4" />
                      <span>เพิ่มหมวด</span>
                    </button>
                  </form>

                  <div className="border-t border-slate-100 pt-2">
                    <p className="text-xs font-semibold text-slate-700 mb-1.5">
                      หมวดหมู่วัสดุ ({master.categories.length})
                    </p>
                    <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 text-xs">
                      {master.categories.map((cat) => (
                        <div key={cat.id} className="flex items-center justify-between py-1.5 gap-2">
                          <span className="font-medium text-slate-800">{cat.name}</span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setEditCategory({ ...cat })}
                              title="แก้ไขหมวดหมู่"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDeleteConfirm({
                                  title: `ลบหมวดหมู่ "${cat.name}"`,
                                  description:
                                    'วัสดุในหมวดหมู่นี้จะถูกเปลี่ยนเป็น "ไม่ระบุหมวดหมู่" และจะไม่ถูกลบออกจากระบบ',
                                  onConfirm: async () => {
                                    await apiRequest(`/categories/${cat.id}`, {
                                      method: 'DELETE',
                                    });
                                    notify(`ลบหมวดหมู่ "${cat.name}" เรียบร้อย`);
                                    await onRefresh();
                                  },
                                })
                              }
                              title="ลบหมวดหมู่"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <h4 className="text-sm font-semibold text-slate-900">
                      รายการวัสดุทั้งหมด ({filteredMaterials.length} / {master.materials.length})
                    </h4>
                    <div className="relative sm:w-64">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        type="search"
                        value={matSearch}
                        onChange={(e) => setMatSearch(e.target.value)}
                        placeholder="ค้นหารหัส หรือชื่อวัสดุ..."
                        className="min-h-[38px] w-full rounded-xl border border-slate-300 pl-8 pr-3 text-xs"
                      />
                    </div>
                  </div>
                  <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 text-xs">
                    {filteredMaterials.map((m) => (
                      <div key={m.id} className="flex items-center justify-between py-2.5 gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-slate-900 truncate">
                            <span className="font-mono-num text-slate-500">{m.code}</span> · {m.name}
                          </p>
                          <p className="text-slate-500 tabular-nums">
                            {m.categoryId ? `${categoryMap.get(m.categoryId) ?? '-'} · ` : ''}
                            ราคา {formatQty(m.stdPrice)} บ./{m.unit} · ขั้นต่ำ {formatQty(m.reorderPoint)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setEditMaterial({
                                id: m.id,
                                code: m.code,
                                name: m.name,
                                unit: m.unit,
                                categoryId: m.categoryId ?? '',
                                stdPrice: String(m.stdPrice),
                                reorderPoint: String(m.reorderPoint),
                                active: m.active,
                                version: m.version,
                              })
                            }
                            title="แก้ไขข้อมูลวัสดุ"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiRequest(`/materials/${m.id}`, {
                                  method: 'PUT',
                                  body: JSON.stringify({ active: !m.active, version: m.version }),
                                });
                                await onRefresh();
                              } catch (err) {
                                notifyErr(err);
                              }
                            }}
                            className={`min-h-[36px] rounded-lg border px-2.5 text-xs whitespace-nowrap ${
                              m.active
                                ? 'border-emerald-200 text-emerald-700'
                                : 'border-slate-200 text-slate-500'
                            }`}
                          >
                            {m.active ? 'ใช้งาน' : 'ปิดใช้งาน'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteConfirm({
                                title: `ลบวัสดุ "${m.code} · ${m.name}"`,
                                description:
                                  'หากวัสดุนี้ยังไม่เคยถูกใช้งานใน PR / PO / รับของ / เบิกใช้ / BOQ ระบบจะลบออกถาวร',
                                onConfirm: async () => {
                                  await apiRequest(`/materials/${m.id}`, {
                                    method: 'DELETE',
                                  });
                                  notify(`ลบวัสดุ "${m.name}" เรียบร้อย`);
                                  await onRefresh();
                                },
                              })
                            }
                            title="ลบวัสดุ"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Suppliers */}
          {masterTab === 'suppliers' && perms.canManageSuppliers && (
            <div className="grid gap-4 lg:grid-cols-12">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/suppliers', {
                      method: 'POST',
                      body: JSON.stringify({
                        name: supName,
                        phone: supPhone,
                        taxId: supTaxId,
                        address: supAddress,
                      }),
                    });
                    setSupName('');
                    setSupPhone('');
                    setSupTaxId('');
                    setSupAddress('');
                    notify('เพิ่มร้านค้าเรียบร้อย');
                    await onRefresh();
                  } catch (err) {
                    notifyErr(err);
                  }
                }}
                className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-4 space-y-3"
              >
                <h3 className="text-sm font-semibold text-slate-900">เพิ่มร้านค้า/ผู้ขาย</h3>
                <input
                  required
                  value={supName}
                  onChange={(e) => setSupName(e.target.value)}
                  placeholder="ชื่อร้านค้า / บริษัท"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={supPhone}
                    onChange={(e) => setSupPhone(e.target.value)}
                    placeholder="เบอร์โทรศัพท์"
                    className="min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                  <input
                    value={supTaxId}
                    onChange={(e) => setSupTaxId(e.target.value)}
                    placeholder="เลขผู้เสียภาษี"
                    className="min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <input
                  value={supAddress}
                  onChange={(e) => setSupAddress(e.target.value)}
                  placeholder="ที่อยู่"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
                <button
                  type="submit"
                  className="min-h-[44px] w-full rounded-xl bg-slate-900 text-sm font-medium text-white"
                >
                  บันทึกร้านค้า
                </button>
                {perms.canManageMasterAndBOQ && (
                  <label className="min-h-[40px] inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    <Upload className="h-3.5 w-3.5" />
                    <span>นำเข้าร้านค้า CSV/XLSX</span>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={(e) => handleBulkMasterImport('suppliers', e)}
                      className="hidden"
                    />
                  </label>
                )}
              </form>

              <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <h4 className="text-sm font-semibold text-slate-900">
                    ทะเบียนร้านค้า ({filteredSuppliers.length} / {master.suppliers.length})
                  </h4>
                  <div className="relative sm:w-56">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      value={supSearch}
                      onChange={(e) => setSupSearch(e.target.value)}
                      placeholder="ค้นหาชื่อ หรือเบอร์โทร..."
                      className="min-h-[38px] w-full rounded-xl border border-slate-300 pl-8 pr-3 text-xs"
                    />
                  </div>
                </div>
                <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 text-xs">
                  {filteredSuppliers.map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-slate-900 truncate">{s.name}</p>
                        <p className="text-slate-500 truncate">
                          {s.phone || '-'} · Tax: {s.taxId || '-'} · {s.address || '-'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditSupplier({ ...s })}
                          title="แก้ไขร้านค้า"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiRequest(`/suppliers/${s.id}`, {
                                method: 'PUT',
                                body: JSON.stringify({ active: !s.active }),
                              });
                              await onRefresh();
                            } catch (err) {
                              notifyErr(err);
                            }
                          }}
                          className={`min-h-[36px] rounded-lg border px-2.5 text-xs whitespace-nowrap ${
                            s.active
                              ? 'border-emerald-200 text-emerald-700'
                              : 'border-slate-200 text-slate-500'
                          }`}
                        >
                          {s.active ? 'ใช้งาน' : 'ปิด'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteConfirm({
                              title: `ลบร้านค้า "${s.name}"`,
                              description:
                                'หากร้านค้านี้ยังไม่มีใบสั่งซื้อ (PO) อ้างอิง ระบบจะลบออกถาวร',
                              onConfirm: async () => {
                                await apiRequest(`/suppliers/${s.id}`, {
                                  method: 'DELETE',
                                });
                                notify(`ลบร้านค้า "${s.name}" เรียบร้อย`);
                                await onRefresh();
                              },
                            })
                          }
                          title="ลบร้านค้า"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Phases */}
          {masterTab === 'phases' && perms.canManageMasterAndBOQ && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/phases', {
                      method: 'POST',
                      body: JSON.stringify({ seq: Number(phaseSeq), name: phaseName }),
                    });
                    setPhaseSeq('');
                    setPhaseName('');
                    notify('เพิ่มงวดงานเรียบร้อย');
                    await onRefresh();
                  } catch (err) {
                    notifyErr(err);
                  }
                }}
                className="flex flex-wrap gap-2"
              >
                <input
                  type="number"
                  required
                  value={phaseSeq}
                  onChange={(e) => setPhaseSeq(e.target.value)}
                  placeholder="งวดที่ (เช่น 11)"
                  className="min-h-[44px] w-32 rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                />
                <input
                  required
                  value={phaseName}
                  onChange={(e) => setPhaseName(e.target.value)}
                  placeholder="ชื่องวดงาน"
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 text-sm"
                />
                <button
                  type="submit"
                  className="min-h-[44px] rounded-xl bg-slate-900 px-4 text-xs font-medium text-white whitespace-nowrap"
                >
                  เพิ่มงวดงาน
                </button>
              </form>

              <div className="divide-y divide-slate-100 text-sm">
                {master.phases.map((ph) => (
                  <div key={ph.id} className="flex items-center justify-between py-2.5 gap-3">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span className="font-mono-num text-xs text-slate-500 w-16 shrink-0">
                        งวด {ph.seq}
                      </span>
                      <span className="font-medium text-slate-900 truncate">{ph.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setEditPhase({ id: ph.id, seq: String(ph.seq), name: ph.name })
                        }
                        title="แก้ไขงวดงาน"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteConfirm({
                            title: `ลบงวดงาน "งวด ${ph.seq} · ${ph.name}"`,
                            description:
                              'หากงวดงานนี้ยังไม่ถูกผูกใน BOQ / PR / ใบเบิกใช้ ระบบจะลบออกถาวร',
                            onConfirm: async () => {
                              await apiRequest(`/phases/${ph.id}`, {
                                method: 'DELETE',
                              });
                              notify(`ลบงวดงาน "${ph.name}" เรียบร้อย`);
                              await onRefresh();
                            },
                          })
                        }
                        title="ลบงวดงาน"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Projects, House Types, Plots */}
          {masterTab === 'plots' && perms.canManageMasterAndBOQ && (
            <div className="grid gap-4 lg:grid-cols-3">
              {/* Projects */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <h4 className="text-sm font-semibold text-slate-900">โครงการ</h4>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiRequest('/projects', {
                        method: 'POST',
                        body: JSON.stringify({ name: projName, location: projLocation }),
                      });
                      setProjName('');
                      setProjLocation('');
                      notify('เพิ่มโครงการแล้ว');
                      await onRefresh();
                    } catch (err) {
                      notifyErr(err);
                    }
                  }}
                  className="space-y-2"
                >
                  <input
                    required
                    value={projName}
                    onChange={(e) => setProjName(e.target.value)}
                    placeholder="ชื่อโครงการ"
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                  />
                  <div className="flex gap-2">
                    <input
                      value={projLocation}
                      onChange={(e) => setProjLocation(e.target.value)}
                      placeholder="ทำเล/ที่ตั้ง (ไม่บังคับ)"
                      className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 text-sm"
                    />
                    <button
                      type="submit"
                      className="min-h-[44px] rounded-xl bg-slate-900 px-4 text-xs font-medium text-white whitespace-nowrap"
                    >
                      เพิ่ม
                    </button>
                  </div>
                </form>
                <ul className="divide-y divide-slate-100 text-xs">
                  {master.projects.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-slate-800 truncate">
                          {p.name} {!p.active && <span className="text-slate-400">(ปิด)</span>}
                        </p>
                        {p.location && (
                          <p className="text-[11px] text-slate-500 truncate">{p.location}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditProject({ ...p })}
                          title="แก้ไขโครงการ"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteConfirm({
                              title: `ลบโครงการ "${p.name}"`,
                              description: 'ลบได้เฉพาะโครงการที่ยังไม่มีแปลงบ้านผูกอยู่',
                              onConfirm: async () => {
                                await apiRequest(`/projects/${p.id}`, { method: 'DELETE' });
                                notify(`ลบโครงการ "${p.name}" เรียบร้อย`);
                                await onRefresh();
                              },
                            })
                          }
                          title="ลบโครงการ"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              {/* House Types */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <h4 className="text-sm font-semibold text-slate-900">แบบบ้าน (Type)</h4>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiRequest('/house-types', {
                        method: 'POST',
                        body: JSON.stringify({
                          name: htName,
                          overheadPct: Number(htOverhead),
                        }),
                      });
                      setHtName('');
                      notify('เพิ่ม Type บ้านแล้ว');
                      await onRefresh();
                    } catch (err) {
                      notifyErr(err);
                    }
                  }}
                  className="space-y-2"
                >
                  <div className="flex gap-2">
                    <input
                      required
                      value={htName}
                      onChange={(e) => setHtName(e.target.value)}
                      placeholder="เช่น Type A บ้านเดี่ยว 2 ชั้น"
                      className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 text-sm"
                    />
                    <input
                      type="number"
                      step="0.5"
                      value={htOverhead}
                      onChange={(e) => setHtOverhead(e.target.value)}
                      title="ค่าดำเนินการ %"
                      className="min-h-[44px] w-20 rounded-xl border border-slate-300 px-2 text-right text-sm tabular-nums"
                    />
                  </div>
                  <button
                    type="submit"
                    className="min-h-[40px] w-full rounded-xl bg-slate-900 text-xs font-medium text-white"
                  >
                    เพิ่ม Type บ้าน
                  </button>
                </form>
                <ul className="divide-y divide-slate-100 text-xs">
                  {master.houseTypes.map((ht) => (
                    <li key={ht.id} className="flex items-center justify-between gap-2 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-slate-800 truncate">{ht.name}</p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          ค่าดำเนินการ {ht.overheadPct}%
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setEditHouseType({
                              id: ht.id,
                              name: ht.name,
                              overheadPct: String(ht.overheadPct),
                            })
                          }
                          title="แก้ไข Type บ้าน"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteConfirm({
                              title: `ลบแบบบ้าน "${ht.name}"`,
                              description:
                                'ลบได้เฉพาะแบบบ้านที่ยังไม่มีแปลงบ้านใช้งานอยู่ (BOQ ที่ผูกกับแบบบ้านนี้จะถูกลบด้วย)',
                              onConfirm: async () => {
                                await apiRequest(`/house-types/${ht.id}`, {
                                  method: 'DELETE',
                                });
                                notify(`ลบแบบบ้าน "${ht.name}" เรียบร้อย`);
                                await onRefresh();
                              },
                            })
                          }
                          title="ลบ Type บ้าน"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Plots */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <h4 className="text-sm font-semibold text-slate-900">แปลง / บ้าน</h4>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiRequest('/plots', {
                        method: 'POST',
                        body: JSON.stringify({
                          name: plotName,
                          houseTypeId: plotHtId,
                          projectId: plotProjId || null,
                        }),
                      });
                      setPlotName('');
                      notify('เพิ่มแปลงบ้านแล้ว');
                      await onRefresh();
                    } catch (err) {
                      notifyErr(err);
                    }
                  }}
                  className="space-y-2"
                >
                  <input
                    required
                    value={plotName}
                    onChange={(e) => setPlotName(e.target.value)}
                    placeholder="เลขที่แปลง เช่น แปลง A-01"
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                  />
                  <select
                    required
                    value={plotHtId}
                    onChange={(e) => setPlotHtId(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  >
                    <option value="">-- เลือก Type บ้าน --</option>
                    {master.houseTypes.map((ht) => (
                      <option key={ht.id} value={ht.id}>
                        {ht.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={plotProjId}
                    onChange={(e) => setPlotProjId(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  >
                    <option value="">-- เลือกโครงการ (ไม่บังคับ) --</option>
                    {master.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="min-h-[40px] w-full rounded-xl bg-slate-900 text-xs font-medium text-white"
                  >
                    เพิ่มแปลงบ้าน
                  </button>
                </form>
                <ul className="divide-y divide-slate-100 text-xs">
                  {master.plots.map((pl) => (
                    <li key={pl.id} className="flex items-center justify-between gap-2 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-slate-800 truncate">
                          {pl.name} {!pl.active && <span className="text-slate-400">(ปิด)</span>}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {master.houseTypes.find((h) => h.id === pl.houseTypeId)?.name ?? '-'}
                          {pl.projectId
                            ? ` · ${master.projects.find((pr) => pr.id === pl.projectId)?.name ?? ''}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setEditPlot({
                              id: pl.id,
                              name: pl.name,
                              houseTypeId: pl.houseTypeId,
                              projectId: pl.projectId ?? '',
                              active: pl.active,
                            })
                          }
                          title="แก้ไขแปลงบ้าน"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteConfirm({
                              title: `ลบแปลงบ้าน "${pl.name}"`,
                              description:
                                'ลบได้เฉพาะแปลงบ้านที่ยังไม่มี PR หรือใบเบิกใช้วัสดุ',
                              onConfirm: async () => {
                                await apiRequest(`/plots/${pl.id}`, { method: 'DELETE' });
                                notify(`ลบแปลงบ้าน "${pl.name}" เรียบร้อย`);
                                await onRefresh();
                              },
                            })
                          }
                          title="ลบแปลงบ้าน"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* Users & Roles */}
          {masterTab === 'users' && perms.canManageMasterAndBOQ && (
            <div className="grid gap-4 lg:grid-cols-12">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/users', {
                      method: 'POST',
                      body: JSON.stringify({
                        email: newUserEmail,
                        fullName: newUserName,
                        role: newUserRole,
                      }),
                    });
                    setNewUserEmail('');
                    setNewUserName('');
                    notify('เพิ่มผู้ใช้เรียบร้อย (เมื่อผู้ใช้ล็อกอินด้วยอีเมลนี้จะได้สิทธิ์ตามที่กำหนดทันที)');
                    await loadUsers();
                  } catch (err) {
                    notifyErr(err);
                  }
                }}
                className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-4 space-y-3"
              >
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Shield className="h-4 w-4 text-sky-700" />
                  <span>เพิ่มผู้ใช้งานและกำหนดสิทธิ์</span>
                </h3>
                <input
                  type="email"
                  required
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  placeholder="อีเมล Google ของพนักงาน"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
                <input
                  required
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  placeholder="ชื่อ-นามสกุล"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
                <select
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as AppRole)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                >
                  {Object.entries(ROLE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="min-h-[44px] w-full rounded-xl bg-slate-900 text-sm font-medium text-white"
                >
                  บันทึกผู้ใช้งาน
                </button>
              </form>

              <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-4">
                <h4 className="text-sm font-semibold text-slate-900 mb-3">
                  ผู้ใช้งานทั้งหมด ({usersList.length})
                </h4>
                <div className="divide-y divide-slate-100 text-xs">
                  {usersList.map((u) => (
                    <div
                      key={u.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                    >
                      <div>
                        <p className="font-medium text-slate-900">{u.fullName}</p>
                        <p className="text-slate-500">{u.email}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setEditUser({
                              id: u.id,
                              email: u.email,
                              fullName: u.fullName,
                              role: u.role,
                              active: u.active,
                            })
                          }
                          title="แก้ไขชื่อและสิทธิ์"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <select
                          value={u.role}
                          onChange={async (e) => {
                            try {
                              await apiRequest(`/users/${u.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ role: e.target.value }),
                              });
                              notify('อัปเดตบทบาทผู้ใช้แล้ว');
                              await loadUsers();
                            } catch (err) {
                              notifyErr(err);
                            }
                          }}
                          className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                        >
                          {Object.entries(ROLE_LABELS).map(([k, label]) => (
                            <option key={k} value={k}>
                              {label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiRequest(`/users/${u.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ active: !u.active }),
                              });
                              await loadUsers();
                            } catch (err) {
                              notifyErr(err);
                            }
                          }}
                          className={`min-h-[36px] rounded-lg border px-2.5 text-xs whitespace-nowrap ${
                            u.active
                              ? 'border-emerald-200 text-emerald-700'
                              : 'border-red-200 text-red-700'
                          }`}
                        >
                          {u.active ? 'ใช้งานอยู่' : 'ปิดใช้งาน'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Settings */}
          {masterTab === 'settings' && perms.canManageMasterAndBOQ && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiRequest('/settings', {
                    method: 'PUT',
                    body: JSON.stringify({
                      approvalLimit: Number(approvalLimitInput),
                      overheadDefault: Number(overheadDefaultInput),
                    }),
                  });
                  notify('บันทึกการตั้งค่าวงเงินอนุมัติเรียบร้อย');
                  await onRefresh();
                } catch (err) {
                  notifyErr(err);
                }
              }}
              className="max-w-lg rounded-2xl border border-slate-200 bg-white p-5 space-y-4"
            >
              <h3 className="text-base font-semibold text-slate-900">
                ตั้งค่าวงเงินอนุมัติและค่าดำเนินการ
              </h3>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  วงเงินอนุมัติ PR/PO ขั้นที่ 1 (บาท)
                </label>
                <p className="text-[11px] text-slate-500">
                  ยอดรวม ≤ วงเงินนี้ ผ่านผู้จัดการโครงการ 1 ขั้น · เกินวงเงินนี้ ต้องผ่านผู้บริหารขั้นที่ 2
                </p>
                <input
                  type="number"
                  min="0"
                  required
                  value={approvalLimitInput}
                  onChange={(e) => setApprovalLimitInput(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  ค่าดำเนินการ BOQ เริ่มต้น (%)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  required
                  value={overheadDefaultInput}
                  onChange={(e) => setOverheadDefaultInput(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                />
              </div>
              <button
                type="submit"
                className="min-h-[44px] rounded-xl bg-slate-900 px-5 text-sm font-medium text-white hover:bg-slate-800"
              >
                บันทึกการตั้งค่า
              </button>
            </form>
          )}
        </div>
      )}

      {/* SECTION 3: AUDIT LOG (Admin & Executive ONLY) */}
      {section === 'audit' && perms.canViewAuditLog && (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="ค้นหาการกระทำ ชื่อผู้ใช้ หรือรหัสอ้างอิง..."
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm"
              />
            </div>
            <select
              value={auditTable}
              onChange={(e) => setAuditTable(e.target.value)}
              className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="">ทุกตารางข้อมูล</option>
              <option value="purchase_requests">ขอซื้อ (PR)</option>
              <option value="purchase_orders">สั่งซื้อ (PO)</option>
              <option value="goods_receipts">รับของ (GR)</option>
              <option value="invoices">ใบเสร็จ</option>
              <option value="issues">เบิกใช้</option>
              <option value="stock_movements">เคลื่อนไหวสต๊อก</option>
              <option value="boq_versions">BOQ</option>
              <option value="materials">วัสดุ</option>
              <option value="categories">หมวดหมู่วัสดุ</option>
              <option value="suppliers">ร้านค้า</option>
              <option value="phases">งวดงาน</option>
              <option value="projects">โครงการ</option>
              <option value="house_types">Type บ้าน</option>
              <option value="plots">แปลงบ้าน</option>
              <option value="users">ผู้ใช้งาน</option>
              <option value="settings">ตั้งค่า</option>
            </select>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="divide-y divide-slate-100">
              {auditLogs.length === 0 ? (
                <p className="p-6 text-center text-sm text-slate-500">
                  ไม่พบประวัติรายการตามเงื่อนไขที่ค้นหา
                </p>
              ) : (
                auditLogs.map((log) => (
                  <div key={log.id} className="p-4 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono-num font-semibold text-slate-900">
                        {log.action} · {log.tableName}
                      </span>
                      <span className="text-slate-500">{formatThaiDateTime(log.at)}</span>
                    </div>
                    <p className="text-slate-600">
                      ผู้ทำรายการ: {log.user?.fullName ?? '-'} ({log.user?.email ?? '-'}) ·
                      Record: <span className="font-mono-num">{log.recordId}</span>
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      {/* Edit Material Modal */}
      {editMaterial && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setModalBusy(true);
              try {
                await apiRequest(`/materials/${editMaterial.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    code: editMaterial.code,
                    name: editMaterial.name,
                    unit: editMaterial.unit,
                    categoryId: editMaterial.categoryId || null,
                    stdPrice: Number(editMaterial.stdPrice),
                    reorderPoint: Number(editMaterial.reorderPoint),
                    active: editMaterial.active,
                    version: editMaterial.version,
                  }),
                });
                setEditMaterial(null);
                notify('แก้ไขข้อมูลวัสดุเรียบร้อย');
                await onRefresh();
              } catch (err) {
                notifyErr(err);
              } finally {
                setModalBusy(false);
              }
            }}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">แก้ไขข้อมูลวัสดุ</h3>
              <button
                type="button"
                onClick={() => setEditMaterial(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500">รหัสวัสดุ</label>
                <input
                  required
                  value={editMaterial.code}
                  onChange={(e) => setEditMaterial({ ...editMaterial, code: e.target.value })}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500">หน่วยนับ</label>
                <input
                  required
                  value={editMaterial.unit}
                  onChange={(e) => setEditMaterial({ ...editMaterial, unit: e.target.value })}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">ชื่อวัสดุ</label>
              <input
                required
                value={editMaterial.name}
                onChange={(e) => setEditMaterial({ ...editMaterial, name: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">หมวดหมู่</label>
              <select
                value={editMaterial.categoryId}
                onChange={(e) => setEditMaterial({ ...editMaterial, categoryId: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">-- ไม่ระบุหมวดหมู่ --</option>
                {master.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500">ราคามาตรฐาน (บาท)</label>
                <input
                  type="number"
                  step="0.01"
                  value={editMaterial.stdPrice}
                  onChange={(e) => setEditMaterial({ ...editMaterial, stdPrice: e.target.value })}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500">จุดสั่งซื้อขั้นต่ำ</label>
                <input
                  type="number"
                  step="0.01"
                  value={editMaterial.reorderPoint}
                  onChange={(e) =>
                    setEditMaterial({ ...editMaterial, reorderPoint: e.target.value })
                  }
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
              <input
                type="checkbox"
                checked={editMaterial.active}
                onChange={(e) => setEditMaterial({ ...editMaterial, active: e.target.checked })}
                className="h-4 w-4"
              />
              <span>เปิดใช้งาน</span>
            </label>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditMaterial(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white disabled:opacity-50"
              >
                {modalBusy ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Category Modal */}
      {editCategory && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setModalBusy(true);
              try {
                await apiRequest(`/categories/${editCategory.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({ name: editCategory.name }),
                });
                setEditCategory(null);
                notify('แก้ไขหมวดหมู่เรียบร้อย');
                await onRefresh();
              } catch (err) {
                notifyErr(err);
              } finally {
                setModalBusy(false);
              }
            }}
            className="w-full max-w-sm rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">แก้ไขหมวดหมู่วัสดุ</h3>
              <button
                type="button"
                onClick={() => setEditCategory(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              required
              value={editCategory.name}
              onChange={(e) => setEditCategory({ ...editCategory, name: e.target.value })}
              placeholder="ชื่อหมวดหมู่"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setEditCategory(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white disabled:opacity-50"
              >
                {modalBusy ? 'กำลังบันทึก...' : 'บันทึก'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Supplier Modal */}
      {editSupplier && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setModalBusy(true);
              try {
                await apiRequest(`/suppliers/${editSupplier.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    name: editSupplier.name,
                    phone: editSupplier.phone,
                    taxId: editSupplier.taxId,
                    address: editSupplier.address,
                    note: editSupplier.note,
                    active: editSupplier.active,
                  }),
                });
                setEditSupplier(null);
                notify('แก้ไขข้อมูลร้านค้าเรียบร้อย');
                await onRefresh();
              } catch (err) {
                notifyErr(err);
              } finally {
                setModalBusy(false);
              }
            }}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">แก้ไขข้อมูลร้านค้า</h3>
              <button
                type="button"
                onClick={() => setEditSupplier(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">ชื่อร้านค้า / บริษัท</label>
              <input
                required
                value={editSupplier.name}
                onChange={(e) => setEditSupplier({ ...editSupplier, name: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500">เบอร์โทรศัพท์</label>
                <input
                  value={editSupplier.phone}
                  onChange={(e) => setEditSupplier({ ...editSupplier, phone: e.target.value })}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500">เลขผู้เสียภาษี</label>
                <input
                  value={editSupplier.taxId}
                  onChange={(e) => setEditSupplier({ ...editSupplier, taxId: e.target.value })}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">ที่อยู่</label>
              <input
                value={editSupplier.address}
                onChange={(e) => setEditSupplier({ ...editSupplier, address: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">หมายเหตุ</label>
              <input
                value={editSupplier.note}
                onChange={(e) => setEditSupplier({ ...editSupplier, note: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={editSupplier.active}
                onChange={(e) => setEditSupplier({ ...editSupplier, active: e.target.checked })}
                className="h-4 w-4"
              />
              <span>เปิดใช้งาน</span>
            </label>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditSupplier(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white disabled:opacity-50"
              >
                {modalBusy ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Phase Modal */}
      {editPhase && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setModalBusy(true);
              try {
                await apiRequest(`/phases/${editPhase.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    seq: Number(editPhase.seq),
                    name: editPhase.name,
                  }),
                });
                setEditPhase(null);
                notify('แก้ไขงวดงานเรียบร้อย');
                await onRefresh();
              } catch (err) {
                notifyErr(err);
              } finally {
                setModalBusy(false);
              }
            }}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">แก้ไขงวดงาน</h3>
              <button
                type="button"
                onClick={() => setEditPhase(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">ลำดับงวด</label>
              <input
                type="number"
                required
                value={editPhase.seq}
                onChange={(e) => setEditPhase({ ...editPhase, seq: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">ชื่องวดงาน</label>
              <input
                required
                value={editPhase.name}
                onChange={(e) => setEditPhase({ ...editPhase, name: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditPhase(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white disabled:opacity-50"
              >
                {modalBusy ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Project Modal */}
      {editProject && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setModalBusy(true);
              try {
                await apiRequest(`/projects/${editProject.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    name: editProject.name,
                    location: editProject.location,
                    active: editProject.active,
                  }),
                });
                setEditProject(null);
                notify('แก้ไขโครงการเรียบร้อย');
                await onRefresh();
              } catch (err) {
                notifyErr(err);
              } finally {
                setModalBusy(false);
              }
            }}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">แก้ไขโครงการ</h3>
              <button
                type="button"
                onClick={() => setEditProject(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">ชื่อโครงการ</label>
              <input
                required
                value={editProject.name}
                onChange={(e) => setEditProject({ ...editProject, name: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">ทำเล / ที่ตั้ง</label>
              <input
                value={editProject.location}
                onChange={(e) => setEditProject({ ...editProject, location: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={editProject.active}
                onChange={(e) => setEditProject({ ...editProject, active: e.target.checked })}
                className="h-4 w-4"
              />
              <span>เปิดใช้งาน</span>
            </label>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditProject(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white disabled:opacity-50"
              >
                {modalBusy ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit HouseType Modal */}
      {editHouseType && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setModalBusy(true);
              try {
                await apiRequest(`/house-types/${editHouseType.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    name: editHouseType.name,
                    overheadPct: Number(editHouseType.overheadPct),
                  }),
                });
                setEditHouseType(null);
                notify('แก้ไข Type บ้านเรียบร้อย');
                await onRefresh();
              } catch (err) {
                notifyErr(err);
              } finally {
                setModalBusy(false);
              }
            }}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">แก้ไขแบบบ้าน (Type)</h3>
              <button
                type="button"
                onClick={() => setEditHouseType(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">ชื่อ Type บ้าน</label>
              <input
                required
                value={editHouseType.name}
                onChange={(e) => setEditHouseType({ ...editHouseType, name: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">ค่าดำเนินการ (%)</label>
              <input
                type="number"
                step="0.5"
                required
                value={editHouseType.overheadPct}
                onChange={(e) =>
                  setEditHouseType({ ...editHouseType, overheadPct: e.target.value })
                }
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
              />
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditHouseType(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white disabled:opacity-50"
              >
                {modalBusy ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Plot Modal */}
      {editPlot && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setModalBusy(true);
              try {
                await apiRequest(`/plots/${editPlot.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    name: editPlot.name,
                    houseTypeId: editPlot.houseTypeId,
                    projectId: editPlot.projectId || null,
                    active: editPlot.active,
                  }),
                });
                setEditPlot(null);
                notify('แก้ไขแปลงบ้านเรียบร้อย');
                await onRefresh();
              } catch (err) {
                notifyErr(err);
              } finally {
                setModalBusy(false);
              }
            }}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">แก้ไขแปลงบ้าน</h3>
              <button
                type="button"
                onClick={() => setEditPlot(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">เลขที่แปลง / ชื่อแปลง</label>
              <input
                required
                value={editPlot.name}
                onChange={(e) => setEditPlot({ ...editPlot, name: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">Type บ้าน</label>
              <select
                required
                value={editPlot.houseTypeId}
                onChange={(e) => setEditPlot({ ...editPlot, houseTypeId: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                {master.houseTypes.map((ht) => (
                  <option key={ht.id} value={ht.id}>
                    {ht.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">โครงการ</label>
              <select
                value={editPlot.projectId}
                onChange={(e) => setEditPlot({ ...editPlot, projectId: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">-- ไม่ระบุโครงการ --</option>
                {master.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={editPlot.active}
                onChange={(e) => setEditPlot({ ...editPlot, active: e.target.checked })}
                className="h-4 w-4"
              />
              <span>เปิดใช้งาน</span>
            </label>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditPlot(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white disabled:opacity-50"
              >
                {modalBusy ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit User Modal */}
      {editUser && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setModalBusy(true);
              try {
                await apiRequest(`/users/${editUser.id}`, {
                  method: 'PATCH',
                  body: JSON.stringify({
                    fullName: editUser.fullName,
                    role: editUser.role,
                    active: editUser.active,
                  }),
                });
                setEditUser(null);
                notify('แก้ไขข้อมูลผู้ใช้เรียบร้อย');
                await loadUsers();
              } catch (err) {
                notifyErr(err);
              } finally {
                setModalBusy(false);
              }
            }}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">แก้ไขข้อมูลผู้ใช้งาน</h3>
              <button
                type="button"
                onClick={() => setEditUser(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">{editUser.email}</p>
            <div>
              <label className="block text-[11px] text-slate-500">ชื่อ-นามสกุล</label>
              <input
                required
                value={editUser.fullName}
                onChange={(e) => setEditUser({ ...editUser, fullName: e.target.value })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">บทบาท</label>
              <select
                value={editUser.role}
                onChange={(e) => setEditUser({ ...editUser, role: e.target.value as AppRole })}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                {Object.entries(ROLE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={editUser.active}
                onChange={(e) => setEditUser({ ...editUser, active: e.target.checked })}
                className="h-4 w-4"
              />
              <span>เปิดใช้งานบัญชีนี้</span>
            </label>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditUser(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white disabled:opacity-50"
              >
                {modalBusy ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Generic Delete Confirmation Modal */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-base font-semibold text-slate-900">{deleteConfirm.title}</h3>
            <p className="text-xs text-slate-600">{deleteConfirm.description}</p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={modalBusy}
                onClick={() => setDeleteConfirm(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={modalBusy}
                onClick={async () => {
                  setModalBusy(true);
                  try {
                    await deleteConfirm.onConfirm();
                    setDeleteConfirm(null);
                  } catch (err) {
                    setDeleteConfirm(null);
                    notifyErr(err);
                  } finally {
                    setModalBusy(false);
                  }
                }}
                className="flex-1 min-h-[44px] rounded-xl bg-red-700 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50"
              >
                {modalBusy ? 'กำลังลบ...' : 'ยืนยันการลบ'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
