import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  PackageMinus,
  Pencil,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiRequest,
  HouseType,
  IssueRecord,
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
import { useLocalDraft } from '../hooks/usePWA.ts';

interface BoqLineDTO {
  id?: string;
  groupName: string;
  itemName: string;
  materialId: string | null;
  unit: string;
  qty: number;
  matPrice: number;
  laborPrice: number;
  phaseId: string | null;
}

interface BoqVersionDTO {
  id: string;
  versionNo: number;
  overheadPct: string;
  totalMat: string;
  totalLabor: string;
  grandTotal: string;
  note: string;
  isCurrent: boolean;
  createdAt: string;
}

interface PlotCostReportRow {
  plotId: string;
  plotName: string;
  houseTypeName: string;
  boqMatBudget: number;
  unassignedBoqMat: number;
  actualMatCost: number;
  variance: number;
  pctUsed: number;
  isOverBudget: boolean;
  phasesBreakdown: Array<{
    phaseId: string;
    seq: number;
    phaseName: string;
    boqBudget: number;
    actualCost: number;
    pctUsed: number;
    isOverBudget: boolean;
  }>;
}

interface IssueDraft {
  plotId: string;
  phaseId: string;
  note: string;
  items: Array<{ materialId: string; qty: string }>;
}

interface BOQAndCostViewProps {
  master: MasterDataBundle;
  user: UserProfile;
  issues: IssueRecord[];
  initialIssueMaterial: Material | null;
  onClearInitialIssueMaterial: () => void;
  onRefresh: () => Promise<void>;
}

export const BOQAndCostView: React.FC<BOQAndCostViewProps> = ({
  master,
  user,
  issues,
  initialIssueMaterial,
  onClearInitialIssueMaterial,
  onRefresh,
}) => {
  const perms = getPermissions(user.role);
  const [subTab, setSubTab] = useState<'cost' | 'issue' | 'boq'>('cost');

  // Cost vs BOQ
  const [costRows, setCostRows] = useState<PlotCostReportRow[]>([]);
  const [selectedPlotId, setSelectedPlotId] = useState<string>('');
  const [loadingCost, setLoadingCost] = useState(false);

  // Issue Modal
  const [showIssueModal, setShowIssueModal] = useState(false);
  const [issuePlotId, setIssuePlotId] = useState('');
  const [issuePhaseId, setIssuePhaseId] = useState('');
  const [issueNote, setIssueNote] = useState('');
  const [forceOverStock, setForceOverStock] = useState(false);
  const [issueItems, setIssueItems] = useState<Array<{ materialId: string; qty: string }>>([
    { materialId: '', qty: '1' },
  ]);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [issueAlert, setIssueAlert] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Void issue modal
  const [voidIssue, setVoidIssue] = useState<IssueRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');

  // BOQ Management
  const [selectedHouseTypeId, setSelectedHouseTypeId] = useState<string>(
    master.houseTypes[0]?.id ?? ''
  );
  const [selectedVersionId, setSelectedVersionId] = useState<string>('');
  const [boqData, setBoqData] = useState<{
    houseType: HouseType;
    versions: BoqVersionDTO[];
    activeVersion: BoqVersionDTO | null;
    lines: BoqLineDTO[];
  } | null>(null);
  const [loadingBoq, setLoadingBoq] = useState(false);

  // BOQ Excel Import preview state
  const [importPreview, setImportPreview] = useState<{
    fileName: string;
    overheadPct: number;
    autoCreateMaterials: boolean;
    lines: Array<
      BoqLineDTO & {
        matchedName?: string | null;
        matchedCode?: string | null;
      }
    >;
  } | null>(null);
  const [importMessage, setImportMessage] = useState<string | null>(null);

  // BOQ Line Add/Edit & Delete modals (shared between Active BOQ & Import Preview)
  const [boqLineEditor, setBoqLineEditor] = useState<{
    target: 'active' | 'preview';
    editIdx: number | null;
    groupName: string;
    itemName: string;
    materialId: string;
    unit: string;
    qty: string;
    matPrice: string;
    laborPrice: string;
    phaseId: string;
  } | null>(null);
  const [deleteBoqTarget, setDeleteBoqTarget] = useState<{
    origIdx: number;
    itemName: string;
    groupName: string;
  } | null>(null);

  const { hasSavedDraft, loadDraft, saveDraft, clearDraft } = useLocalDraft<IssueDraft>(
    `issue_draft_${user.id}`,
    { plotId: '', phaseId: '', note: '', items: [] }
  );

  const matMap = useMemo(
    () => new Map(master.materials.map((m) => [m.id, m])),
    [master.materials]
  );
  const phaseMap = useMemo(
    () => new Map(master.phases.map((p) => [p.id, p])),
    [master.phases]
  );

  const loadCostReport = useCallback(async () => {
    if (!perms.canViewCostReports) return;
    setLoadingCost(true);
    try {
      const data = await apiRequest<PlotCostReportRow[]>('/reports/cost-vs-boq');
      setCostRows(data);
      if (data.length > 0 && !selectedPlotId) {
        setSelectedPlotId(data[0].plotId);
      }
    } catch {
      setCostRows([]);
    } finally {
      setLoadingCost(false);
    }
  }, [perms.canViewCostReports, selectedPlotId]);

  const loadBoq = useCallback(
    async (htId: string, verId?: string) => {
      if (!htId) return;
      setLoadingBoq(true);
      try {
        const q = verId ? `?versionId=${encodeURIComponent(verId)}` : '';
        const data = await apiRequest<{
          houseType: HouseType;
          versions: BoqVersionDTO[];
          activeVersion: BoqVersionDTO | null;
          lines: BoqLineDTO[];
        }>(`/boq/${htId}${q}`);
        setBoqData(data);
      } catch {
        setBoqData(null);
      } finally {
        setLoadingBoq(false);
      }
    },
    []
  );

  useEffect(() => {
    loadCostReport();
  }, [loadCostReport, issues.length]);

  useEffect(() => {
    if (!selectedHouseTypeId && master.houseTypes.length > 0) {
      setSelectedHouseTypeId(master.houseTypes[0].id);
    }
  }, [master.houseTypes, selectedHouseTypeId]);

  useEffect(() => {
    if (selectedHouseTypeId) {
      loadBoq(selectedHouseTypeId, selectedVersionId || undefined);
    }
  }, [selectedHouseTypeId, selectedVersionId, loadBoq]);

  // Quick Issue from StockView
  useEffect(() => {
    if (initialIssueMaterial) {
      setSubTab('issue');
      setIssuePlotId(master.plots[0]?.id ?? '');
      setIssuePhaseId(master.phases[0]?.id ?? '');
      setIssueNote('');
      setForceOverStock(false);
      setIssueItems([{ materialId: initialIssueMaterial.id, qty: '1' }]);
      setIssueError(null);
      setShowIssueModal(true);
      onClearInitialIssueMaterial();
    }
  }, [initialIssueMaterial, master.plots, master.phases, onClearInitialIssueMaterial]);

  useEffect(() => {
    if (showIssueModal && issueItems.some((i) => i.materialId)) {
      saveDraft({
        plotId: issuePlotId,
        phaseId: issuePhaseId,
        note: issueNote,
        items: issueItems,
      });
    }
  }, [showIssueModal, issuePlotId, issuePhaseId, issueNote, issueItems, saveDraft]);

  const openIssueModal = (restore = false) => {
    setIssueError(null);
    setForceOverStock(false);
    if (restore) {
      const saved = loadDraft();
      if (saved && saved.items.length > 0) {
        setIssuePlotId(saved.plotId);
        setIssuePhaseId(saved.phaseId);
        setIssueNote(saved.note);
        setIssueItems(saved.items);
        setShowIssueModal(true);
        return;
      }
    }
    setIssuePlotId(master.plots[0]?.id ?? '');
    setIssuePhaseId(master.phases[0]?.id ?? '');
    setIssueNote('');
    const firstMat = master.materials.find((m) => m.active);
    setIssueItems([{ materialId: firstMat?.id ?? '', qty: '1' }]);
    setShowIssueModal(true);
  };

  const handleIssueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setIssueError(null);
    try {
      const payload = {
        plotId: issuePlotId,
        phaseId: issuePhaseId,
        note: issueNote,
        forceOverStock,
        items: issueItems
          .filter((i) => i.materialId && Number(i.qty) > 0)
          .map((i) => ({ materialId: i.materialId, qty: Number(i.qty) })),
      };
      const res = await apiRequest<{ budgetWarning?: string | null }>('/issues', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      clearDraft();
      setShowIssueModal(false);
      if (res.budgetWarning) {
        setIssueAlert(res.budgetWarning);
      }
      await onRefresh();
      await loadCostReport();
    } catch (err) {
      setIssueError(err instanceof Error ? err.message : 'ไม่สามารถเบิกวัสดุได้');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVoidIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidIssue) return;
    setSubmitting(true);
    try {
      await apiRequest(`/issues/${voidIssue.id}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: voidReason }),
      });
      setVoidIssue(null);
      setVoidReason('');
      await onRefresh();
      await loadCostReport();
    } catch (err) {
      setIssueError(err instanceof Error ? err.message : 'ไม่สามารถยกเลิกใบเบิกได้');
    } finally {
      setSubmitting(false);
    }
  };

  // Excel BOQ Parser (Section 10)
  const handleBoqExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportMessage(null);

    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });

    // Locate header row containing 'รายการ'
    let headerIdx = -1;
    let colItem = 1;
    let colQty = 2;
    let colUnit = 3;
    let colMatPrice = 4;
    let colLaborPrice = 5;

    for (let r = 0; r < Math.min(25, rows.length); r++) {
      const row = rows[r].map((c) => String(c ?? '').trim());
      const itemIdx = row.findIndex((c) => c.includes('รายการ'));
      if (itemIdx >= 0) {
        headerIdx = r;
        colItem = itemIdx;
        const qtyIdx = row.findIndex((c) => c.includes('ปริมาณ') || c.includes('จำนวน'));
        const unitIdx = row.findIndex((c) => c.includes('หน่วย'));
        const matIdx = row.findIndex((c) => c.includes('วัสดุ'));
        const laborIdx = row.findIndex((c) => c.includes('ค่าแรง'));
        if (qtyIdx >= 0) colQty = qtyIdx;
        if (unitIdx >= 0) colUnit = unitIdx;
        if (matIdx >= 0) colMatPrice = matIdx;
        if (laborIdx >= 0) colLaborPrice = laborIdx;
        break;
      }
    }

    const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;
    let currentGroup = 'หมวดทั่วไป';
    const parsedLines: BoqLineDTO[] = [];
    let detectedOverhead = Number(boqData?.houseType.overheadPct ?? 15);

    const parseNum = (val: unknown) => {
      if (typeof val === 'number') return val;
      const cleaned = String(val ?? '').replace(/,/g, '').trim();
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : 0;
    };

    for (let r = startRow; r < rows.length; r++) {
      const row = rows[r];
      if (!row || row.length === 0) continue;

      const cell0 = String(row[0] ?? '').trim();
      const rawItem = String(row[colItem] ?? '').trim() || cell0;
      const itemLower = rawItem.toLowerCase();

      if (!rawItem) continue;

      // Capture overhead percentage if listed in summary row
      if (rawItem.includes('ค่าดำเนินการ')) {
        const pctMatch = rawItem.match(/(\d+(?:\.\d+)?)\s*%/);
        if (pctMatch) detectedOverhead = Number(pctMatch[1]);
        continue;
      }

      // Skip summary rows
      if (
        itemLower.startsWith('รวม') ||
        itemLower.includes('ราคารวม') ||
        itemLower.includes('รวมทั้งสิ้น') ||
        itemLower.includes('grand total')
      ) {
        continue;
      }

      const qty = parseNum(row[colQty]);
      const unit = String(row[colUnit] ?? '').trim();
      const matPrice = parseNum(row[colMatPrice]);
      const laborPrice = parseNum(row[colLaborPrice]);

      // Group header row: e.g. "1.1.4 งานไม้แบบ" where qty is 0 and prices are 0
      if (qty === 0 && matPrice === 0 && laborPrice === 0) {
        currentGroup = cell0 && cell0 !== rawItem ? `${cell0} ${rawItem}` : rawItem;
        continue;
      }

      // Skip rows with qty = 0 per Section 10
      if (qty <= 0) continue;

      parsedLines.push({
        groupName: currentGroup,
        itemName: rawItem,
        materialId: null,
        unit: unit || 'หน่วย',
        qty,
        matPrice,
        laborPrice,
        phaseId: null,
      });
    }

    if (parsedLines.length === 0) {
      setImportMessage('ไม่พบรายการที่มีปริมาณงาน > 0 ในไฟล์ Excel กรุณาตรวจสอบหัวคอลัมน์');
      return;
    }

    // Match existing materials by name via backend
    const matNames = parsedLines.filter((l) => l.matPrice > 0).map((l) => l.itemName);
    const matchRes = await apiRequest<
      Array<{
        itemName: string;
        materialId: string | null;
        materialCode: string | null;
        materialName: string | null;
      }>
    >('/boq/match-materials', {
      method: 'POST',
      body: JSON.stringify({ names: matNames }),
    });
    const matchMap = new Map(matchRes.map((m) => [m.itemName, m]));

    setImportPreview({
      fileName: file.name,
      overheadPct: detectedOverhead,
      autoCreateMaterials: true,
      lines: parsedLines.map((l) => {
        const m = matchMap.get(l.itemName);
        return {
          ...l,
          materialId: m?.materialId ?? null,
          matchedCode: m?.materialCode ?? null,
          matchedName: m?.materialName ?? null,
        };
      }),
    });
    e.target.value = '';
  };

  const confirmBoqImport = async () => {
    if (!importPreview || !selectedHouseTypeId) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        totalMat: number;
        totalLabor: number;
        grandTotal: number;
        lineCount: number;
        createdMaterialsCount: number;
      }>(`/boq/${selectedHouseTypeId}/save`, {
        method: 'POST',
        body: JSON.stringify({
          overheadPct: importPreview.overheadPct,
          note: `นำเข้าจากไฟล์ ${importPreview.fileName}`,
          autoCreateMaterials: importPreview.autoCreateMaterials,
          lines: importPreview.lines,
        }),
      });
      setImportMessage(
        `นำเข้าสำเร็จ ${res.lineCount} รายการ · วัสดุ ${formatCurrency(res.totalMat)} + ค่าแรง ${formatCurrency(res.totalLabor)} = รวมสุทธิ (รวมค่าดำเนินการ) ${formatCurrency(res.grandTotal)} (สร้างวัสดุใหม่ ${res.createdMaterialsCount} รายการ)`
      );
      setImportPreview(null);
      setSelectedVersionId('');
      await onRefresh();
      await loadBoq(selectedHouseTypeId);
      await loadCostReport();
    } catch (err) {
      setImportMessage(err instanceof Error ? err.message : 'ไม่สามารถบันทึก BOQ ได้');
    } finally {
      setSubmitting(false);
    }
  };

  const downloadSampleBoqExcel = () => {
    const sampleRows = [
      ['ลำดับ', 'รายการ', 'ปริมาณงาน', 'หน่วย', 'ราคาวัสดุ/หน่วย', 'ค่าแรง/หน่วย'],
      ['1.1.1', 'งานโครงสร้างและฐานราก', '', '', '', ''],
      ['1', 'คอนกรีตผสมเสร็จ 240 ksc', 28, 'ลบ.ม.', 2150, 350],
      ['2', 'เหล็กเส้นข้ออ้อย DB12', 120, 'เส้น', 245, 45],
      ['1.1.4', 'งานไม้แบบ', '', '', '', ''],
      ['3', 'ไม้แบบก่อสร้าง 1x8 นิ้ว', 45, 'ตร.ม.', 320, 140],
      ['4', 'รายการที่ไม่ใช้ (ข้าม)', 0, 'ตร.ม.', 100, 50],
      ['', 'ค่าดำเนินการ 15%', '', '', '', ''],
      ['', 'ราคารวมทั้งหมด', '', '', '', ''],
    ];
    const ws = XLSX.utils.aoa_to_sheet(sampleRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BOQ');
    XLSX.writeFile(wb, 'ตัวอย่าง_BOQ_บ้านจัดสรร.xlsx');
  };

  const updateGroupPhase = async (groupName: string, newPhaseId: string) => {
    if (!boqData || !perms.canManageMasterAndBOQ) return;
    const updatedLines = boqData.lines.map((l) =>
      l.groupName === groupName ? { ...l, phaseId: newPhaseId || null } : l
    );
    await saveCurrentBoqLines(updatedLines, `กำหนดงวดงานหมวด ${groupName}`);
  };

  const saveCurrentBoqLines = async (lines: BoqLineDTO[], note: string) => {
    if (!selectedHouseTypeId) return;
    setSubmitting(true);
    try {
      await apiRequest(`/boq/${selectedHouseTypeId}/save`, {
        method: 'POST',
        body: JSON.stringify({
          overheadPct: Number(boqData?.houseType.overheadPct ?? 15),
          note,
          autoCreateMaterials: false,
          lines,
        }),
      });
      setSelectedVersionId('');
      await loadBoq(selectedHouseTypeId);
      await loadCostReport();
    } finally {
      setSubmitting(false);
    }
  };

  // Grouping BOQ lines (preserving original array index for accurate row edit/delete)
  const groupedBoq = useMemo(() => {
    if (!boqData) return [];
    const groups = new Map<string, Array<{ line: BoqLineDTO; origIdx: number }>>();
    boqData.lines.forEach((l, origIdx) => {
      const arr = groups.get(l.groupName) ?? [];
      arr.push({ line: l, origIdx });
      groups.set(l.groupName, arr);
    });
    return Array.from(groups.entries());
  }, [boqData]);

  const openBoqLineEditor = (
    target: 'active' | 'preview',
    editIdx: number | null,
    existing?: BoqLineDTO
  ) => {
    setBoqLineEditor({
      target,
      editIdx,
      groupName: existing?.groupName ?? (groupedBoq[0]?.[0] ?? '1.1 งานทั่วไป'),
      itemName: existing?.itemName ?? '',
      materialId: existing?.materialId ?? '',
      unit: existing?.unit ?? 'หน่วย',
      qty: existing ? String(existing.qty) : '1',
      matPrice: existing ? String(existing.matPrice) : '0',
      laborPrice: existing ? String(existing.laborPrice) : '0',
      phaseId: existing?.phaseId ?? '',
    });
  };

  const handleSaveBoqLineEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!boqLineEditor) return;
    const qtyNum = Number(boqLineEditor.qty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) return;

    const matchedMat = boqLineEditor.materialId
      ? matMap.get(boqLineEditor.materialId) ?? null
      : null;

    const newLine: BoqLineDTO = {
      groupName: boqLineEditor.groupName.trim() || 'ทั่วไป',
      itemName: boqLineEditor.itemName.trim(),
      materialId: boqLineEditor.materialId || null,
      unit: boqLineEditor.unit.trim() || 'หน่วย',
      qty: qtyNum,
      matPrice: Math.max(0, Number(boqLineEditor.matPrice) || 0),
      laborPrice: Math.max(0, Number(boqLineEditor.laborPrice) || 0),
      phaseId: boqLineEditor.phaseId || null,
    };

    if (boqLineEditor.target === 'preview' && importPreview) {
      const nextLines = [...importPreview.lines];
      const previewRow = {
        ...newLine,
        matchedCode: matchedMat?.code ?? null,
        matchedName: matchedMat?.name ?? null,
      };
      if (boqLineEditor.editIdx !== null) {
        nextLines[boqLineEditor.editIdx] = previewRow;
      } else {
        nextLines.push(previewRow);
      }
      setImportPreview({ ...importPreview, lines: nextLines });
      setBoqLineEditor(null);
      return;
    }

    const baseLines = boqData?.lines ?? [];
    const nextLines = [...baseLines];
    if (boqLineEditor.editIdx !== null) {
      nextLines[boqLineEditor.editIdx] = {
        ...nextLines[boqLineEditor.editIdx],
        ...newLine,
      };
    } else {
      nextLines.push(newLine);
    }

    const actionNote =
      boqLineEditor.editIdx !== null
        ? `แก้ไขรายการ BOQ: ${newLine.itemName}`
        : `เพิ่มรายการ BOQ: ${newLine.itemName}`;
    try {
      await saveCurrentBoqLines(nextLines, actionNote);
      setImportMessage(`บันทึกเวอร์ชันใหม่เรียบร้อย (${actionNote})`);
      setBoqLineEditor(null);
    } catch (err) {
      setImportMessage(err instanceof Error ? err.message : 'ไม่สามารถบันทึก BOQ ได้');
    }
  };

  const boqSummary = useMemo(() => {
    if (!boqData) return { mat: 0, labor: 0, oh: 0, grand: 0 };
    const mat = boqData.lines.reduce((s, l) => s + l.qty * l.matPrice, 0);
    const labor = boqData.lines.reduce((s, l) => s + l.qty * l.laborPrice, 0);
    const pct = Number(boqData.activeVersion?.overheadPct ?? boqData.houseType.overheadPct ?? 15);
    const oh = (mat + labor) * (pct / 100);
    return { mat, labor, oh, grand: mat + labor + oh, pct };
  }, [boqData]);

  const boqPhaseSummary = useMemo(() => {
    if (!boqData) return [];
    const byPhase = new Map<string, { name: string; mat: number; labor: number }>();
    for (const l of boqData.lines) {
      const key = l.phaseId ?? 'unassigned';
      const name = l.phaseId ? phaseMap.get(l.phaseId)?.name ?? 'งวดอื่น' : 'ยังไม่ระบุงวดงาน';
      const cur = byPhase.get(key) ?? { name, mat: 0, labor: 0 };
      cur.mat += l.qty * l.matPrice;
      cur.labor += l.qty * l.laborPrice;
      byPhase.set(key, cur);
    }
    return Array.from(byPhase.values());
  }, [boqData, phaseMap]);

  const importPreviewTotals = useMemo(() => {
    if (!importPreview) return { mat: 0, labor: 0, base: 0, oh: 0, grand: 0 };
    const mat = importPreview.lines.reduce((s, l) => s + l.qty * l.matPrice, 0);
    const labor = importPreview.lines.reduce((s, l) => s + l.qty * l.laborPrice, 0);
    const base = mat + labor;
    const oh = base * (importPreview.overheadPct / 100);
    return { mat, labor, base, oh, grand: base + oh };
  }, [importPreview]);

  const activePlotReport = useMemo(
    () => costRows.find((r) => r.plotId === selectedPlotId) ?? costRows[0] ?? null,
    [costRows, selectedPlotId]
  );

  return (
    <div className="space-y-5">
      {/* Top Sub-tab & Action Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setSubTab('cost')}
            className={`min-h-[38px] rounded-lg px-3.5 text-xs font-medium whitespace-nowrap ${
              subTab === 'cost' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            ต้นทุนต่อแปลงเทียบ BOQ
          </button>
          <button
            type="button"
            onClick={() => setSubTab('issue')}
            className={`min-h-[38px] rounded-lg px-3.5 text-xs font-medium whitespace-nowrap ${
              subTab === 'issue' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            ใบเบิกใช้วัสดุ ({issues.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('boq')}
            className={`min-h-[38px] rounded-lg px-3.5 text-xs font-medium whitespace-nowrap ${
              subTab === 'boq' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            BOQ ตาม Type บ้าน
          </button>
        </div>

        {perms.canIssueMaterial && (
          <div className="flex flex-wrap items-center gap-2">
            {hasSavedDraft && (
              <button
                type="button"
                onClick={() => openIssueModal(true)}
                className="min-h-[44px] rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-medium text-amber-900"
              >
                กู้ร่างใบเบิก
              </button>
            )}
            <button
              type="button"
              onClick={() => openIssueModal(false)}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <PackageMinus className="h-4 w-4" />
              <span>เบิกใช้วัสดุ</span>
            </button>
          </div>
        )}
      </div>

      {issueAlert && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs font-medium text-red-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{issueAlert}</span>
          </div>
          <button type="button" onClick={() => setIssueAlert(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* SUB-TAB 1: COST VS BOQ */}
      {subTab === 'cost' && (
        <div className="space-y-4">
          {!perms.canViewCostReports ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              รายงานต้นทุนต่อแปลงเปิดดูได้เฉพาะ ผู้จัดการโครงการ จัดซื้อ ผู้บริหาร และแอดมิน
            </div>
          ) : loadingCost ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              กำลังคำนวณต้นทุนจริงเทียบ BOQ...
            </div>
          ) : costRows.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
              <p className="text-sm font-medium text-slate-700">ยังไม่มีข้อมูลแปลงบ้านหรือ BOQ</p>
              <p className="mt-1 text-xs text-slate-500">
                แอดมินสามารถเพิ่ม Type บ้าน แปลง และนำเข้า BOQ ได้
              </p>
            </div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {costRows.map((row) => (
                  <button
                    key={row.plotId}
                    type="button"
                    onClick={() => setSelectedPlotId(row.plotId)}
                    className={`text-left rounded-2xl border p-4 transition-colors ${
                      activePlotReport?.plotId === row.plotId
                        ? 'border-sky-600 bg-white ring-1 ring-sky-600'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-slate-900">{row.plotName}</p>
                        <p className="text-xs text-slate-500">{row.houseTypeName}</p>
                      </div>
                      <span
                        className={`text-sm font-bold tabular-nums ${
                          row.isOverBudget ? 'text-red-700' : 'text-sky-700'
                        }`}
                      >
                        {row.pctUsed.toFixed(1)}%
                      </span>
                    </div>

                    <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full ${
                          row.isOverBudget ? 'bg-red-600' : 'bg-sky-700'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(2, row.pctUsed))}%` }}
                      />
                    </div>

                    <div className="mt-2.5 flex items-center justify-between text-xs text-slate-600 tabular-nums">
                      <span>ใช้จริง {formatQty(row.actualMatCost)} บ.</span>
                      <span>งบ {formatQty(row.boqMatBudget)} บ.</span>
                    </div>

                    {row.isOverBudget && (
                      <p className="mt-1.5 flex items-center gap-1 text-xs font-semibold text-red-700">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>เกินงบ BOQ 100%</span>
                      </p>
                    )}
                  </button>
                ))}
              </div>

              {activePlotReport && (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">
                        รายละเอียดต้นทุนแยกตามงวดงาน · {activePlotReport.plotName} (
                        {activePlotReport.houseTypeName})
                      </h3>
                      <p className="text-xs text-slate-500">
                        เทียบต้นทุนวัสดุที่เบิกจริงกับงบวัสดุใน BOQ ปัจจุบัน
                        {activePlotReport.unassignedBoqMat > 0 &&
                          ` (มีงบ BOQ ที่ยังไม่ผูกงวดงาน ${formatCurrency(activePlotReport.unassignedBoqMat)})`}
                      </p>
                    </div>
                    <div className="text-sm font-bold text-slate-900 tabular-nums">
                      คงเหลืองบ: {formatCurrency(activePlotReport.variance)}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="py-2 text-left font-medium">งวดงาน</th>
                          <th className="py-2 text-right font-medium">งบวัสดุ BOQ</th>
                          <th className="py-2 text-right font-medium">เบิกใช้จริง</th>
                          <th className="py-2 text-right font-medium">% ใช้ไป</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {activePlotReport.phasesBreakdown.map((pb) => (
                          <tr key={pb.phaseId}>
                            <td className="py-2.5 pr-2 font-medium text-slate-800">
                              {pb.phaseName}
                            </td>
                            <td className="py-2.5 text-right tabular-nums">
                              {formatQty(pb.boqBudget)}
                            </td>
                            <td className="py-2.5 text-right font-medium tabular-nums">
                              {formatQty(pb.actualCost)}
                            </td>
                            <td
                              className={`py-2.5 text-right font-semibold tabular-nums ${
                                pb.isOverBudget ? 'text-red-700' : 'text-slate-700'
                              }`}
                            >
                              {pb.pctUsed.toFixed(1)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* SUB-TAB 2: ISSUES LIST */}
      {subTab === 'issue' && (
        <div className="space-y-3">
          {issues.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
              <p className="text-sm font-medium text-slate-700">ยังไม่มีรายการเบิกใช้วัสดุ</p>
              <p className="mt-1 text-xs text-slate-500">
                กดปุ่ม &ldquo;เบิกใช้วัสดุ&rdquo; เพื่อตัดสต๊อกเข้าแปลงและงวดงาน
              </p>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {issues.map((iss) => (
                <div
                  key={iss.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-num text-sm font-bold text-slate-900">
                          {iss.docNo}
                        </span>
                        <span className="text-xs text-slate-400">·</span>
                        <span
                          className={`text-xs font-semibold ${
                            iss.status === 'void' ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {iss.status === 'void' ? 'ยกเลิกแล้ว' : 'ตัดสต๊อกแล้ว'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        แปลง: <strong>{iss.plot?.name ?? '-'}</strong> ·{' '}
                        {iss.phase?.name ?? '-'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        ผู้เบิก: {iss.issuer?.fullName ?? '-'} · {formatThaiDateTime(iss.issuedAt)}
                      </p>
                    </div>
                    <p className="text-base font-bold text-slate-900 tabular-nums shrink-0">
                      {formatCurrency(iss.totalCost)}
                    </p>
                  </div>

                  <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
                    {iss.items.map((it) => (
                      <div
                        key={it.id}
                        className="flex items-center justify-between py-1.5 text-xs text-slate-700"
                      >
                        <span>{it.material?.name ?? '-'}</span>
                        <span className="font-mono-num tabular-nums">
                          {formatQty(it.qty)} {it.material?.unit ?? ''} × {formatQty(it.unitCost)} บ.
                        </span>
                      </div>
                    ))}
                  </div>

                  {iss.voidReason && (
                    <p className="text-xs text-red-700">เหตุผลยกเลิก: {iss.voidReason}</p>
                  )}

                  {iss.status === 'active' &&
                    (user.role === 'manager' || user.role === 'admin') && (
                      <div className="flex justify-end border-t border-slate-100 pt-2">
                        <button
                          type="button"
                          onClick={() => {
                            setVoidIssue(iss);
                            setVoidReason('');
                          }}
                          className="min-h-[38px] inline-flex items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-slate-500 hover:bg-red-50 hover:text-red-700"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          <span>ยกเลิกใบเบิก (คืนสต๊อก)</span>
                        </button>
                      </div>
                    )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: BOQ BY HOUSE TYPE & EXCEL IMPORT */}
      {subTab === 'boq' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedHouseTypeId}
                onChange={(e) => {
                  setSelectedHouseTypeId(e.target.value);
                  setSelectedVersionId('');
                }}
                aria-label="เลือก Type บ้าน"
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900"
              >
                {master.houseTypes.length === 0 ? (
                  <option value="">-- ยังไม่มี Type บ้าน --</option>
                ) : (
                  master.houseTypes.map((ht) => (
                    <option key={ht.id} value={ht.id}>
                      {ht.name} (ค่าดำเนินการ {ht.overheadPct}%)
                    </option>
                  ))
                )}
              </select>

              {boqData && boqData.versions.length > 0 && (
                <select
                  value={selectedVersionId || boqData.activeVersion?.id || ''}
                  onChange={(e) => setSelectedVersionId(e.target.value)}
                  aria-label="เลือกเวอร์ชัน BOQ"
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-700"
                >
                  {boqData.versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      เวอร์ชัน {v.versionNo} {v.isCurrent ? '(ปัจจุบัน)' : ''} ·{' '}
                      {formatThaiDateTime(v.createdAt)}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {perms.canManageMasterAndBOQ && (
              <div className="flex flex-wrap items-center gap-2">
                {selectedHouseTypeId &&
                  (boqData?.activeVersion?.isCurrent || !boqData || boqData.lines.length === 0) && (
                    <button
                      type="button"
                      onClick={() => openBoqLineEditor('active', null)}
                      className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <Plus className="h-4 w-4" />
                      <span>เพิ่มรายการ BOQ</span>
                    </button>
                  )}
                <button
                  type="button"
                  onClick={downloadSampleBoqExcel}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-4 w-4" />
                  <span>ไฟล์ตัวอย่าง BOQ</span>
                </button>
                <label className="min-h-[44px] inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800">
                  <Upload className="h-4 w-4" />
                  <span>นำเข้า BOQ (Excel)</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleBoqExcelUpload}
                    className="hidden"
                  />
                </label>
              </div>
            )}
          </div>

          {importMessage && (
            <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-medium text-emerald-900">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{importMessage}</span>
              </div>
              <button type="button" onClick={() => setImportMessage(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Excel Import Confirmation Preview (Section 10) */}
          {importPreview && (
            <div className="rounded-2xl border border-sky-300 bg-white p-5 space-y-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                    <FileSpreadsheet className="h-5 w-5 text-sky-700" />
                    <span>ตรวจสอบยอดก่อนบันทึก BOQ: {importPreview.fileName}</span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    ข้ามแถวปริมาณ = 0 และแถวสรุปแล้ว พบรายการจริง {importPreview.lines.length} รายการ
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setImportPreview(null)}
                  className="self-end text-xs text-slate-500 hover:text-slate-800"
                >
                  ยกเลิกการนำเข้า
                </button>
              </div>

              {/* Totals verification against original Excel */}
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-4 text-xs">
                <div>
                  <p className="text-slate-500">รวมค่าวัสดุ</p>
                  <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                    {formatCurrency(importPreviewTotals.mat)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">รวมค่าแรง</p>
                  <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                    {formatCurrency(importPreviewTotals.labor)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">วัสดุ + ค่าแรง</p>
                  <p className="mt-1 text-base font-bold text-sky-800 tabular-nums">
                    {formatCurrency(importPreviewTotals.base)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">
                    รวมสุทธิ (+ดำเนินการ {importPreview.overheadPct}%)
                  </p>
                  <p className="mt-1 text-base font-bold text-emerald-800 tabular-nums">
                    {formatCurrency(importPreviewTotals.grand)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <label className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={importPreview.autoCreateMaterials}
                    onChange={(e) =>
                      setImportPreview({
                        ...importPreview,
                        autoCreateMaterials: e.target.checked,
                      })
                    }
                    className="h-4 w-4"
                  />
                  <span>
                    สร้างรายการวัสดุใหม่ในทะเบียนหลักอัตโนมัติ สำหรับรายการที่มีราคาวัสดุ &gt; 0 และยังไม่เคยบันทึก
                  </span>
                </label>

                <div className="flex items-center gap-2">
                  <span>ค่าดำเนินการ (%):</span>
                  <input
                    type="number"
                    step="0.5"
                    value={importPreview.overheadPct}
                    onChange={(e) =>
                      setImportPreview({
                        ...importPreview,
                        overheadPct: Number(e.target.value),
                      })
                    }
                    className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-right tabular-nums"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => openBoqLineEditor('preview', null)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>เพิ่มรายการในตัวอย่าง</span>
                </button>
              </div>

              <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left">หมวดงาน</th>
                      <th className="px-3 py-2 text-left">รายการ</th>
                      <th className="px-3 py-2 text-left">จับคู่วัสดุ</th>
                      <th className="px-3 py-2 text-right">ปริมาณ</th>
                      <th className="px-3 py-2 text-right">วัสดุ/หน่วย</th>
                      <th className="px-3 py-2 text-right">ค่าแรง/หน่วย</th>
                      <th className="px-3 py-2 text-right">จัดการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {importPreview.lines.map((l, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 text-slate-500">{l.groupName}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">{l.itemName}</td>
                        <td className="px-3 py-2">
                          {l.matPrice <= 0 ? (
                            <span className="text-slate-400">ค่าแรงล้วน</span>
                          ) : l.matchedCode ? (
                            <span className="text-emerald-700 font-mono-num">
                              จับคู่แล้ว ({l.matchedCode})
                            </span>
                          ) : (
                            <span className="text-amber-700">สร้างวัสดุใหม่</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {formatQty(l.qty)} {l.unit}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {formatQty(l.matPrice)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {formatQty(l.laborPrice)}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openBoqLineEditor('preview', idx, l)}
                              title="แก้ไขรายการ"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setImportPreview({
                                  ...importPreview,
                                  lines: importPreview.lines.filter((_, i) => i !== idx),
                                })
                              }
                              title="ลบรายการออกจากตัวอย่าง"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setImportPreview(null)}
                  className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-sm font-medium text-slate-700"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={confirmBoqImport}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 text-sm font-medium text-white hover:bg-slate-800"
                >
                  <Save className="h-4 w-4" />
                  <span>{submitting ? 'กำลังบันทึก...' : 'ยืนยันบันทึกเป็น BOQ เวอร์ชันใหม่'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Active BOQ Display */}
          {loadingBoq ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              กำลังโหลดข้อมูล BOQ...
            </div>
          ) : !boqData || boqData.lines.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
              <p className="text-sm font-medium text-slate-700">
                ยังไม่มีรายการ BOQ สำหรับ Type บ้านนี้
              </p>
              <p className="mt-1 text-xs text-slate-500">
                แอดมินสามารถกด &ldquo;นำเข้า BOQ (Excel)&rdquo; เพื่ออัปโหลดไฟล์ BOQ เดิมของบริษัทได้ทันที
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Summary Row */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">รวมค่าวัสดุ</p>
                  <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {formatCurrency(boqSummary.mat)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">รวมค่าแรง</p>
                  <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {formatCurrency(boqSummary.labor)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">ค่าดำเนินการ ({boqSummary.pct}%)</p>
                  <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {formatCurrency(boqSummary.oh)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">ราคารวมสุทธิต่อหลัง</p>
                  <p className="mt-1 text-lg font-bold text-sky-800 tabular-nums">
                    {formatCurrency(boqSummary.grand)}
                  </p>
                </div>
              </div>

              {/* Phase Summary */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <h4 className="text-xs font-semibold text-slate-700">สรุปงบประมาณตามงวดงาน</h4>
                <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {boqPhaseSummary.map((ps, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between border-b border-slate-100 py-1.5 text-xs"
                    >
                      <span className="truncate pr-2 text-slate-700">{ps.name}</span>
                      <span className="font-semibold text-slate-900 tabular-nums shrink-0">
                        {formatQty(ps.mat + ps.labor)} บ.
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Grouped BOQ Lines */}
              {groupedBoq.map(([groupName, groupRows]) => (
                <div
                  key={groupName}
                  className="overflow-hidden rounded-2xl border border-slate-200 bg-white"
                >
                  <div className="flex flex-col gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <h4 className="text-sm font-semibold text-slate-900">{groupName}</h4>
                    {perms.canManageMasterAndBOQ && boqData.activeVersion?.isCurrent && (
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-slate-500">กำหนดงวดงานทั้งหมวด:</span>
                        <select
                          value={groupRows[0]?.line.phaseId ?? ''}
                          onChange={(e) => updateGroupPhase(groupName, e.target.value)}
                          className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                        >
                          <option value="">-- ยังไม่กำหนด --</option>
                          {master.phases.map((ph) => (
                            <option key={ph.id} value={ph.id}>
                              {ph.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-slate-100 text-slate-500">
                        <tr>
                          <th className="px-4 py-2 text-left font-medium">รายการ</th>
                          <th className="px-4 py-2 text-left font-medium">งวดงาน</th>
                          <th className="px-4 py-2 text-right font-medium">ปริมาณ</th>
                          <th className="px-4 py-2 text-right font-medium">วัสดุ/หน่วย</th>
                          <th className="px-4 py-2 text-right font-medium">ค่าแรง/หน่วย</th>
                          <th className="px-4 py-2 text-right font-medium">รวม</th>
                          {perms.canManageMasterAndBOQ && boqData.activeVersion?.isCurrent && (
                            <th className="px-4 py-2 text-right font-medium">จัดการ</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {groupRows.map(({ line: l, origIdx }) => (
                          <tr key={l.id ?? origIdx}>
                            <td className="px-4 py-2.5 font-medium text-slate-800">
                              {l.itemName}
                            </td>
                            <td className="px-4 py-2.5 text-slate-500">
                              {l.phaseId ? phaseMap.get(l.phaseId)?.name ?? '-' : '-'}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                              {formatQty(l.qty)} {l.unit}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums">
                              {formatQty(l.matPrice)}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums">
                              {formatQty(l.laborPrice)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap">
                              {formatQty(l.qty * (l.matPrice + l.laborPrice))}
                            </td>
                            {perms.canManageMasterAndBOQ && boqData.activeVersion?.isCurrent && (
                              <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openBoqLineEditor('active', origIdx, l)}
                                    title="แก้ไขรายการ BOQ"
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDeleteBoqTarget({
                                        origIdx,
                                        itemName: l.itemName,
                                        groupName: l.groupName,
                                      })
                                    }
                                    title="ลบรายการ BOQ"
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Material Issue Modal */}
      {showIssueModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleIssueSubmit}
            className="w-full max-w-xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  เบิกใช้วัสดุเข้าแปลงบ้าน
                </h3>
                <p className="text-xs text-slate-500">
                  ระบบตัดสต๊อกแบบ Transaction และล็อกต้นทุน ณ วันที่เบิก
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowIssueModal(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {issueError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  {issueError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">แปลง/บ้าน</label>
                  <select
                    required
                    value={issuePlotId}
                    onChange={(e) => setIssuePlotId(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  >
                    <option value="">-- เลือกแปลงบ้าน --</option>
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
                    required
                    value={issuePhaseId}
                    onChange={(e) => setIssuePhaseId(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  >
                    <option value="">-- เลือกงวดงาน --</option>
                    {master.phases.map((ph) => (
                      <option key={ph.id} value={ph.id}>
                        {ph.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">รายการเบิก</span>
                  <button
                    type="button"
                    onClick={() => setIssueItems([...issueItems, { materialId: '', qty: '1' }])}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-xs font-medium text-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>เพิ่มรายการ</span>
                  </button>
                </div>

                {issueItems.map((row, idx) => {
                  const mat = row.materialId ? matMap.get(row.materialId) : null;
                  return (
                    <div
                      key={idx}
                      className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5"
                    >
                      <select
                        required
                        value={row.materialId}
                        onChange={(e) => {
                          const next = [...issueItems];
                          next[idx] = { ...next[idx], materialId: e.target.value };
                          setIssueItems(next);
                        }}
                        className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-2.5 text-sm"
                      >
                        <option value="">-- เลือกวัสดุ --</option>
                        {master.materials
                          .filter((m) => m.active)
                          .map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.code} · {m.name} (คงเหลือ {formatQty(m.currentStock)} {m.unit})
                            </option>
                          ))}
                      </select>

                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        value={row.qty}
                        onChange={(e) => {
                          const next = [...issueItems];
                          next[idx] = { ...next[idx], qty: e.target.value };
                          setIssueItems(next);
                        }}
                        placeholder="จำนวน"
                        className="min-h-[44px] w-24 rounded-xl border border-slate-300 bg-white px-2.5 text-right text-sm tabular-nums"
                      />
                      <span className="text-xs text-slate-500 w-10 truncate">
                        {mat?.unit ?? ''}
                      </span>

                      {issueItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setIssueItems(issueItems.filter((_, i) => i !== idx))}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">หมายเหตุ / ช่างผู้รับ</label>
                <input
                  type="text"
                  value={issueNote}
                  onChange={(e) => setIssueNote(e.target.value)}
                  placeholder="ชื่อทีมช่าง หรือจุดที่นำไปใช้"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>

              {(user.role === 'manager' || user.role === 'admin') && (
                <label className="flex items-center gap-2 text-xs text-amber-800">
                  <input
                    type="checkbox"
                    checked={forceOverStock}
                    onChange={(e) => setForceOverStock(e.target.checked)}
                    className="h-4 w-4"
                  />
                  <span>
                    อนุญาตเบิกเกินสต๊อกชั่วคราวด้วยสิทธิ์พิเศษ (ต้องระบุหมายเหตุ)
                  </span>
                </label>
              )}
            </div>

            <div className="flex gap-2 border-t border-slate-200 p-4">
              <button
                type="button"
                onClick={() => setShowIssueModal(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {submitting ? 'กำลังตัดสต๊อก...' : 'ยืนยันเบิกใช้วัสดุ'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Void Issue Modal */}
      {voidIssue && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleVoidIssue}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900">
              ยกเลิกใบเบิก {voidIssue.docNo}
            </h3>
            <p className="text-xs text-slate-500">
              ระบบจะคืนยอดวัสดุกลับเข้าสต๊อกผ่านบัญชีเคลื่อนไหวโดยอัตโนมัติ
            </p>
            <input
              type="text"
              required
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="ระบุเหตุผลที่ยกเลิกใบเบิก (บังคับ)"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setVoidIssue(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ปิด
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] rounded-xl bg-red-700 text-sm font-medium text-white"
              >
                ยืนยันยกเลิก
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit BOQ Line Modal */}
      {boqLineEditor && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveBoqLineEditor}
            className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {boqLineEditor.editIdx !== null ? 'แก้ไขรายการ BOQ' : 'เพิ่มรายการ BOQ'}
                </h3>
                {boqLineEditor.target === 'active' && (
                  <p className="text-[11px] text-slate-500">
                    ระบบจะบันทึกเป็น BOQ เวอร์ชันใหม่โดยอัตโนมัติ (ไม่กระทบต้นทุนที่เบิกไปแล้ว)
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setBoqLineEditor(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500">หมวดงาน (เช่น 1.1.4 งานไม้แบบ)</label>
              <input
                required
                value={boqLineEditor.groupName}
                onChange={(e) =>
                  setBoqLineEditor({ ...boqLineEditor, groupName: e.target.value })
                }
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-500">ชื่อรายการ</label>
              <input
                required
                value={boqLineEditor.itemName}
                onChange={(e) =>
                  setBoqLineEditor({ ...boqLineEditor, itemName: e.target.value })
                }
                placeholder="เช่น คอนกรีตผสมเสร็จ 240 ksc"
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-500">
                เชื่อมทะเบียนวัสดุ (เว้นว่างได้หากเป็นค่าแรงล้วน)
              </label>
              <select
                value={boqLineEditor.materialId}
                onChange={(e) => {
                  const mat = e.target.value ? matMap.get(e.target.value) : null;
                  setBoqLineEditor({
                    ...boqLineEditor,
                    materialId: e.target.value,
                    itemName: boqLineEditor.itemName || mat?.name || '',
                    unit: mat ? mat.unit : boqLineEditor.unit,
                    matPrice:
                      mat && Number(boqLineEditor.matPrice) === 0
                        ? String(mat.stdPrice)
                        : boqLineEditor.matPrice,
                  });
                }}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">-- ไม่ผูกวัสดุ (ค่าแรงล้วน/ยังไม่ระบุ) --</option>
                {master.materials
                  .filter((m) => m.active)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.code} · {m.name} ({m.unit})
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div>
                <label className="block text-[11px] text-slate-500">ปริมาณ</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={boqLineEditor.qty}
                  onChange={(e) => setBoqLineEditor({ ...boqLineEditor, qty: e.target.value })}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-2.5 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500">หน่วย</label>
                <input
                  required
                  value={boqLineEditor.unit}
                  onChange={(e) => setBoqLineEditor({ ...boqLineEditor, unit: e.target.value })}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500">วัสดุ/หน่วย</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={boqLineEditor.matPrice}
                  onChange={(e) =>
                    setBoqLineEditor({ ...boqLineEditor, matPrice: e.target.value })
                  }
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-2.5 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500">ค่าแรง/หน่วย</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={boqLineEditor.laborPrice}
                  onChange={(e) =>
                    setBoqLineEditor({ ...boqLineEditor, laborPrice: e.target.value })
                  }
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-2.5 text-sm tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500">งวดงาน (ไม่บังคับ)</label>
              <select
                value={boqLineEditor.phaseId}
                onChange={(e) =>
                  setBoqLineEditor({ ...boqLineEditor, phaseId: e.target.value })
                }
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">-- ยังไม่กำหนดงวดงาน --</option>
                {master.phases.map((ph) => (
                  <option key={ph.id} value={ph.id}>
                    งวด {ph.seq} · {ph.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBoqLineEditor(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white disabled:opacity-50"
              >
                {submitting ? 'กำลังบันทึก...' : 'บันทึก'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete BOQ Line Confirmation Modal */}
      {deleteBoqTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              ลบรายการ BOQ &ldquo;{deleteBoqTarget.itemName}&rdquo;
            </h3>
            <p className="text-xs text-slate-600">
              หมวด {deleteBoqTarget.groupName} — ระบบจะสร้าง BOQ เวอร์ชันใหม่โดยไม่มีรายการนี้
              (เวอร์ชันเดิมยังถูกเก็บไว้ในประวัติ)
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setDeleteBoqTarget(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  if (!boqData) return;
                  const nextLines = boqData.lines.filter((_, i) => i !== deleteBoqTarget.origIdx);
                  try {
                    await saveCurrentBoqLines(
                      nextLines,
                      `ลบรายการ BOQ: ${deleteBoqTarget.itemName}`
                    );
                    setImportMessage(
                      `ลบรายการ "${deleteBoqTarget.itemName}" และบันทึกเป็น BOQ เวอร์ชันใหม่แล้ว`
                    );
                    setDeleteBoqTarget(null);
                  } catch (err) {
                    setDeleteBoqTarget(null);
                    setImportMessage(
                      err instanceof Error ? err.message : 'ไม่สามารถลบรายการ BOQ ได้'
                    );
                  }
                }}
                className="flex-1 min-h-[44px] rounded-xl bg-red-700 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50"
              >
                {submitting ? 'กำลังลบ...' : 'ยืนยันการลบ'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
