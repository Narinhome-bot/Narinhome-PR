import { Router } from 'express';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  approvals,
  boqLines,
  boqVersions,
  categories,
  houseTypes,
  invoices,
  issueItems,
  issues,
  materials,
  materialStockView,
  phases,
  plots,
  poItems,
  purchaseOrders,
  purchaseRequests,
  stockMovements,
  suppliers,
  users,
  auditLog,
} from '../db/schema.ts';
import { AuthRequest, requireRoles } from '../middleware/auth.ts';
import { getNextDocNo, recordAudit } from '../services/audit.ts';

const router = Router();

// List Material Issues (เบิกใช้)
router.get('/issues', async (_req: AuthRequest, res) => {
  try {
    const [issueRows, itemRows, plotRows, phaseRows, userRows, matRows] = await Promise.all([
      db.select().from(issues).orderBy(desc(issues.issuedAt)),
      db.select().from(issueItems),
      db.select().from(plots),
      db.select().from(phases),
      db.select().from(users),
      db.select().from(materials),
    ]);

    const plotMap = new Map(plotRows.map((p) => [p.id, p]));
    const phaseMap = new Map(phaseRows.map((ph) => [ph.id, ph]));
    const userMap = new Map(userRows.map((u) => [u.id, u]));
    const matMap = new Map(matRows.map((m) => [m.id, m]));

    const result = issueRows.map((iss) => {
      const items = itemRows
        .filter((i) => i.issueId === iss.id)
        .map((i) => ({
          ...i,
          qty: Number(i.qty),
          unitCost: Number(i.unitCost),
          lineTotal: Number(i.qty) * Number(i.unitCost),
          material: matMap.get(i.materialId) ?? null,
        }));

      const totalCost = items.reduce((sum, i) => sum + i.lineTotal, 0);

      return {
        ...iss,
        plot: plotMap.get(iss.plotId) ?? null,
        phase: phaseMap.get(iss.phaseId) ?? null,
        issuer: userMap.get(iss.issuedBy) ?? null,
        items,
        totalCost,
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error listing issues:', err);
    res.status(500).json({ error: 'ไม่สามารถโหลดรายการเบิกใช้วัสดุได้' });
  }
});

// Create Material Issue (Foreman, Manager, Admin)
// Rule 2: Cannot exceed stock (or requires special permission manager/admin), uses FOR UPDATE lock inside transaction
router.post(
  '/issues',
  requireRoles(['foreman', 'manager', 'admin']),
  async (req: AuthRequest, res) => {
    try {
      const { plotId, phaseId, note, forceOverStock, items } = req.body as {
        plotId: string;
        phaseId: string;
        note?: string;
        forceOverStock?: boolean;
        items: Array<{ materialId: string; qty: number }>;
      };

      if (!plotId || !phaseId || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'กรุณาเลือกแปลงบ้าน งวดงาน และรายการวัสดุที่ต้องการเบิก' });
      }

      // Combine duplicate materialIds if any
      const qtyByMat = new Map<string, number>();
      for (const it of items) {
        const q = Number(it.qty);
        if (!Number.isFinite(q) || q <= 0) {
          return res.status(400).json({ error: 'จำนวนเบิกต้องมากกว่า 0' });
        }
        qtyByMat.set(it.materialId, (qtyByMat.get(it.materialId) ?? 0) + q);
      }

      const sortedMatIds = Array.from(qtyByMat.keys()).sort();

      const result = await db.transaction(async (tx) => {
        const [plot] = await tx.select().from(plots).where(eq(plots.id, plotId)).limit(1);
        if (!plot) return { status: 404 as const, error: 'ไม่พบแปลงบ้านที่เลือก' };

        const [phase] = await tx.select().from(phases).where(eq(phases.id, phaseId)).limit(1);
        if (!phase) return { status: 404 as const, error: 'ไม่พบงวดงานที่เลือก' };

        // Lock material rows in deterministic order to prevent concurrent double-issue race conditions
        const lockedMats = await tx
          .select()
          .from(materials)
          .where(inArray(materials.id, sortedMatIds))
          .orderBy(asc(materials.id))
          .for('update');

        if (lockedMats.length !== sortedMatIds.length) {
          return { status: 400 as const, error: 'พบรายการวัสดุที่ไม่ถูกต้องในระบบ' };
        }

        const stockRows = await tx
          .select()
          .from(materialStockView)
          .where(inArray(materialStockView.materialId, sortedMatIds));
        const stockMap = new Map(stockRows.map((s) => [s.materialId, Number(s.currentStock ?? 0)]));

        const canOverrideStock =
          Boolean(forceOverStock) && ['manager', 'admin'].includes(req.dbUser!.role);

        for (const mat of lockedMats) {
          const reqQty = qtyByMat.get(mat.id) ?? 0;
          const avail = stockMap.get(mat.id) ?? 0;
          if (reqQty > avail + 0.0001) {
            if (!canOverrideStock) {
              return {
                status: 400 as const,
                code: 'INSUFFICIENT_STOCK',
                error: `วัสดุ "${mat.name}" คงเหลือ ${avail} ${mat.unit} ไม่พอเบิก ${reqQty} ${mat.unit}`,
              };
            }
            if (!note?.trim()) {
              return {
                status: 400 as const,
                error: 'การเบิกเกินสต๊อกด้วยสิทธิ์พิเศษต้องระบุเหตุผลในช่องหมายเหตุ',
              };
            }
          }
        }

        // Determine unit cost per material at issue time (latest PO unit_price or std_price fallback - Rule 9)
        const latestPoPrices = await tx
          .select({
            materialId: poItems.materialId,
            unitPrice: poItems.unitPrice,
          })
          .from(poItems)
          .innerJoin(purchaseOrders, eq(poItems.poId, purchaseOrders.id))
          .where(
            and(
              inArray(poItems.materialId, sortedMatIds),
              inArray(purchaseOrders.status, ['waiting_gr', 'partial_gr', 'completed_gr'])
            )
          )
          .orderBy(desc(purchaseOrders.createdAt));

        const latestCostMap = new Map<string, number>();
        for (const row of latestPoPrices) {
          if (!latestCostMap.has(row.materialId)) {
            latestCostMap.set(row.materialId, Number(row.unitPrice));
          }
        }

        const docNo = await getNextDocNo(tx, 'issue_doc_seq', 'ISS');
        const [issue] = await tx
          .insert(issues)
          .values({
            docNo,
            plotId,
            phaseId,
            issuedBy: req.dbUser!.id,
            note: note?.trim() || '',
            status: 'active',
            createdBy: req.dbUser!.id,
          })
          .returning();

        const preparedItems = lockedMats.map((mat) => {
          const qty = qtyByMat.get(mat.id)!;
          const unitCost = latestCostMap.get(mat.id) ?? Number(mat.stdPrice ?? 0);
          return {
            materialId: mat.id,
            qty,
            unitCost,
          };
        });

        await tx.insert(issueItems).values(
          preparedItems.map((pi) => ({
            issueId: issue.id,
            materialId: pi.materialId,
            qty: String(pi.qty.toFixed(4)),
            unitCost: String(pi.unitCost.toFixed(2)),
            createdBy: req.dbUser!.id,
          }))
        );

        // Deduct stock strictly via stock_movements (negative qty)
        await tx.insert(stockMovements).values(
          preparedItems.map((pi) => ({
            materialId: pi.materialId,
            type: 'issue',
            qty: String((-pi.qty).toFixed(4)),
            refType: 'issue',
            refId: issue.id,
            note: `เบิกใช้ ${docNo} แปลง ${plot.name} (${phase.name})`,
            createdBy: req.dbUser!.id,
          }))
        );

        // Check BOQ material budget warning (Rule 8)
        const [currentBoqVer] = await tx
          .select()
          .from(boqVersions)
          .where(
            and(
              eq(boqVersions.houseTypeId, plot.houseTypeId),
              eq(boqVersions.isCurrent, true)
            )
          )
          .limit(1);

        let boqMatBudget = 0;
        if (currentBoqVer) {
          boqMatBudget = Number(currentBoqVer.totalMat);
        } else {
          const boqRows = await tx
            .select()
            .from(boqLines)
            .where(eq(boqLines.houseTypeId, plot.houseTypeId));
          boqMatBudget = boqRows.reduce(
            (sum, l) => sum + Number(l.qty) * Number(l.matPrice),
            0
          );
        }

        const plotIssues = await tx
          .select()
          .from(issues)
          .where(and(eq(issues.plotId, plotId), eq(issues.status, 'active')));
        const plotIssueIds = plotIssues.map((i) => i.id);
        const allPlotIssueItems =
          plotIssueIds.length > 0
            ? await tx
                .select()
                .from(issueItems)
                .where(inArray(issueItems.issueId, plotIssueIds))
            : [];
        const actualPlotMatCost = allPlotIssueItems.reduce(
          (sum, ii) => sum + Number(ii.qty) * Number(ii.unitCost),
          0
        );

        const budgetPct = boqMatBudget > 0 ? (actualPlotMatCost / boqMatBudget) * 100 : 0;
        const budgetWarning =
          boqMatBudget > 0 && actualPlotMatCost > boqMatBudget
            ? `ต้นทุนวัสดุแปลง ${plot.name} เกินงบ BOQ แล้ว (${budgetPct.toFixed(1)}%)`
            : null;

        await recordAudit(tx, {
          userId: req.dbUser!.id,
          action: 'CREATE_ISSUE',
          tableName: 'issues',
          recordId: issue.id,
          after: { issue, items: preparedItems, budgetPct },
        });

        return {
          status: 201 as const,
          data: {
            issue,
            budgetWarning,
            actualPlotMatCost,
            boqMatBudget,
            budgetPct,
          },
        };
      });

      if (result.status !== 201) {
        return res.status(result.status).json({
          error: result.error,
          code: (result as { code?: string }).code,
        });
      }
      res.status(201).json(result.data);
    } catch (err) {
      console.error('Error creating issue:', err);
      res.status(500).json({ error: 'ไม่สามารถบันทึกการเบิกใช้วัสดุได้' });
    }
  }
);

// Void Issue (Manager, Admin - Rule 7)
router.post(
  '/issues/:id/void',
  requireRoles(['manager', 'admin']),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      const reason = String(req.body?.reason ?? '').trim();
      if (!reason) return res.status(400).json({ error: 'กรุณาระบุเหตุผลในการยกเลิกใบเบิก' });

      const result = await db.transaction(async (tx) => {
        const [issue] = await tx.select().from(issues).where(eq(issues.id, id)).limit(1);
        if (!issue) return { status: 404 as const, error: 'ไม่พบใบเบิกวัสดุ' };
        if (issue.status === 'void') {
          return { status: 400 as const, error: 'ใบเบิกนี้ถูกยกเลิกไปแล้ว' };
        }

        const items = await tx.select().from(issueItems).where(eq(issueItems.issueId, id));

        const [after] = await tx
          .update(issues)
          .set({
            status: 'void',
            voidReason: reason,
            updatedAt: new Date(),
          })
          .where(eq(issues.id, id))
          .returning();

        // Return stock via compensating adjust movement
        if (items.length > 0) {
          await tx.insert(stockMovements).values(
            items.map((it) => ({
              materialId: it.materialId,
              type: 'adjust',
              qty: String(Number(it.qty).toFixed(4)),
              refType: 'issue_void',
              refId: id,
              note: `คืนสต๊อกจากการยกเลิกใบเบิก ${issue.docNo}: ${reason}`,
              createdBy: req.dbUser!.id,
            }))
          );
        }

        await recordAudit(tx, {
          userId: req.dbUser!.id,
          action: 'VOID_ISSUE',
          tableName: 'issues',
          recordId: id,
          before: issue,
          after,
        });

        return { status: 200 as const, data: after };
      });

      if (result.status !== 200) return res.status(result.status).json({ error: result.error });
      res.json(result.data);
    } catch (err) {
      console.error('Error voiding issue:', err);
      res.status(500).json({ error: 'ไม่สามารถยกเลิกใบเบิกได้' });
    }
  }
);

// Report 1: Cost vs BOQ per Plot & Phase (Manager, Purchaser, Executive, Admin)
router.get(
  '/reports/cost-vs-boq',
  requireRoles(['manager', 'purchaser', 'executive', 'admin']),
  async (_req: AuthRequest, res) => {
    try {
      const [
        plotRows,
        houseTypeRows,
        phaseRows,
        boqVerRows,
        boqLineRows,
        issueRows,
        issueItemRows,
      ] = await Promise.all([
        db.select().from(plots).orderBy(asc(plots.name)),
        db.select().from(houseTypes),
        db.select().from(phases).orderBy(asc(phases.seq)),
        db.select().from(boqVersions).where(eq(boqVersions.isCurrent, true)),
        db.select().from(boqLines),
        db.select().from(issues).where(eq(issues.status, 'active')),
        db.select().from(issueItems),
      ]);

      const htMap = new Map(houseTypeRows.map((h) => [h.id, h]));
      const curVerByHt = new Map(boqVerRows.map((v) => [v.houseTypeId, v.id]));

      const report = plotRows.map((plot) => {
        const ht = htMap.get(plot.houseTypeId) ?? null;
        const activeVerId = curVerByHt.get(plot.houseTypeId);
        const plotBoqLines = boqLineRows.filter(
          (l) =>
            l.houseTypeId === plot.houseTypeId &&
            (!activeVerId || l.boqVersionId === activeVerId)
        );

        const boqMatTotal = plotBoqLines.reduce(
          (s, l) => s + Number(l.qty) * Number(l.matPrice),
          0
        );

        const plotIssues = issueRows.filter((i) => i.plotId === plot.id);
        const plotIssueIdSet = new Set(plotIssues.map((i) => i.id));
        const issuePhaseById = new Map(plotIssues.map((i) => [i.id, i.phaseId]));

        const actualByPhase = new Map<string, number>();
        let actualMatTotal = 0;

        for (const ii of issueItemRows) {
          if (!plotIssueIdSet.has(ii.issueId)) continue;
          const cost = Number(ii.qty) * Number(ii.unitCost);
          actualMatTotal += cost;
          const phId = issuePhaseById.get(ii.issueId);
          if (phId) {
            actualByPhase.set(phId, (actualByPhase.get(phId) ?? 0) + cost);
          }
        }

        const boqByPhase = new Map<string, number>();
        let unassignedBoqMat = 0;
        for (const l of plotBoqLines) {
          const lineMat = Number(l.qty) * Number(l.matPrice);
          if (l.phaseId) {
            boqByPhase.set(l.phaseId, (boqByPhase.get(l.phaseId) ?? 0) + lineMat);
          } else {
            unassignedBoqMat += lineMat;
          }
        }

        const phasesBreakdown = phaseRows.map((ph) => {
          const boqBudget = boqByPhase.get(ph.id) ?? 0;
          const actualCost = actualByPhase.get(ph.id) ?? 0;
          const pctUsed = boqBudget > 0 ? (actualCost / boqBudget) * 100 : actualCost > 0 ? 100 : 0;
          return {
            phaseId: ph.id,
            seq: ph.seq,
            phaseName: ph.name,
            boqBudget,
            actualCost,
            pctUsed,
            isOverBudget: boqBudget > 0 ? actualCost > boqBudget : actualCost > 0,
          };
        });

        const pctUsed = boqMatTotal > 0 ? (actualMatTotal / boqMatTotal) * 100 : 0;

        return {
          plotId: plot.id,
          plotName: plot.name,
          houseTypeName: ht?.name ?? '-',
          boqMatBudget: boqMatTotal,
          unassignedBoqMat,
          actualMatCost: actualMatTotal,
          variance: boqMatTotal - actualMatTotal,
          pctUsed,
          isOverBudget: boqMatTotal > 0 && actualMatTotal > boqMatTotal,
          phasesBreakdown,
        };
      });

      res.json(report);
    } catch (err) {
      console.error('Error generating cost vs BOQ report:', err);
      res.status(500).json({ error: 'ไม่สามารถสร้างรายงานต้นทุนเทียบ BOQ ได้' });
    }
  }
);

// Report 2: Stock & Below Reorder Point
router.get('/reports/stock', async (_req: AuthRequest, res) => {
  try {
    const [matRows, stockRows, catRows] = await Promise.all([
      db.select().from(materials).where(eq(materials.active, true)).orderBy(asc(materials.code)),
      db.select().from(materialStockView),
      db.select().from(categories),
    ]);
    const stockMap = new Map(stockRows.map((s) => [s.materialId, Number(s.currentStock ?? 0)]));
    const catMap = new Map(catRows.map((c) => [c.id, c.name]));

    const rows = matRows.map((m) => {
      const currentStock = stockMap.get(m.id) ?? 0;
      const reorderPoint = Number(m.reorderPoint);
      const stdPrice = Number(m.stdPrice);
      return {
        id: m.id,
        code: m.code,
        name: m.name,
        unit: m.unit,
        categoryName: m.categoryId ? catMap.get(m.categoryId) ?? '-' : '-',
        currentStock,
        reorderPoint,
        stdPrice,
        stockValue: currentStock * stdPrice,
        isLowStock: currentStock < reorderPoint,
        suggestedPrQty: Math.max(0, 2 * reorderPoint - currentStock),
      };
    });
    res.json(rows);
  } catch (err) {
    console.error('Error generating stock report:', err);
    res.status(500).json({ error: 'ไม่สามารถสร้างรายงานสต๊อกได้' });
  }
});

// Report 3: Pending Approval & Pending GR Aging
router.get(
  '/reports/pending',
  requireRoles(['manager', 'purchaser', 'executive', 'admin']),
  async (_req: AuthRequest, res) => {
    try {
      const now = Date.now();
      const [prs, pos, usersList, supList] = await Promise.all([
        db
          .select()
          .from(purchaseRequests)
          .where(inArray(purchaseRequests.status, ['pending_approval', 'pending_step2']))
          .orderBy(asc(purchaseRequests.createdAt)),
        db
          .select()
          .from(purchaseOrders)
          .where(
            inArray(purchaseOrders.status, [
              'pending_approval',
              'pending_step2',
              'waiting_gr',
              'partial_gr',
            ])
          )
          .orderBy(asc(purchaseOrders.createdAt)),
        db.select().from(users),
        db.select().from(suppliers),
      ]);
      const userMap = new Map(usersList.map((u) => [u.id, u.fullName]));
      const supMap = new Map(supList.map((s) => [s.id, s.name]));

      const pendingPrs = prs.map((p) => {
        const ageDays = Math.floor((now - new Date(p.createdAt).getTime()) / 86400000);
        return {
          docType: 'PR',
          id: p.id,
          docNo: p.docNo,
          status: p.status,
          amount: Number(p.estTotal),
          ownerName: userMap.get(p.requestedBy) ?? '-',
          createdAt: p.createdAt,
          ageDays,
          isOverdue: ageDays >= 3,
        };
      });

      const pendingPos = pos.map((p) => {
        const ageDays = Math.floor((now - new Date(p.createdAt).getTime()) / 86400000);
        return {
          docType: 'PO',
          id: p.id,
          docNo: p.docNo,
          status: p.status,
          amount: Number(p.total),
          ownerName: `${supMap.get(p.supplierId) ?? '-'}`,
          createdAt: p.createdAt,
          ageDays,
          isOverdue: ageDays >= 3,
        };
      });

      res.json([...pendingPrs, ...pendingPos]);
    } catch (err) {
      console.error('Error generating pending report:', err);
      res.status(500).json({ error: 'ไม่สามารถสร้างรายงานเอกสารค้างดำเนินการได้' });
    }
  }
);

// Report 4: Mismatched Invoices
router.get(
  '/reports/mismatched-invoices',
  requireRoles(['manager', 'purchaser', 'executive', 'admin']),
  async (_req: AuthRequest, res) => {
    try {
      const [invRows, poRows, supRows, userRows] = await Promise.all([
        db
          .select()
          .from(invoices)
          .where(inArray(invoices.matchStatus, ['mismatch', 'acknowledged']))
          .orderBy(desc(invoices.createdAt)),
        db.select().from(purchaseOrders),
        db.select().from(suppliers),
        db.select().from(users),
      ]);
      const poMap = new Map(poRows.map((p) => [p.id, p]));
      const supMap = new Map(supRows.map((s) => [s.id, s.name]));
      const userMap = new Map(userRows.map((u) => [u.id, u.fullName]));

      res.json(
        invRows.map((inv) => {
          const po = poMap.get(inv.poId);
          return {
            id: inv.id,
            invoiceNo: inv.invoiceNo,
            poDocNo: po?.docNo ?? '-',
            supplierName: po ? supMap.get(po.supplierId) ?? '-' : '-',
            invoiceAmount: Number(inv.amount),
            expectedAmount: Number(inv.expectedAmount),
            diffAmount: Number(inv.amount) - Number(inv.expectedAmount),
            matchStatus: inv.matchStatus,
            acknowledgedByName: inv.acknowledgedBy ? userMap.get(inv.acknowledgedBy) ?? '-' : null,
            acknowledgeNote: inv.acknowledgeNote,
            createdAt: inv.createdAt,
          };
        })
      );
    } catch (err) {
      console.error('Error generating mismatched invoice report:', err);
      res.status(500).json({ error: 'ไม่สามารถสร้างรายงานใบเสร็จยอดไม่ตรงได้' });
    }
  }
);

// Report 5: Purchases by Supplier & Material Category
router.get(
  '/reports/purchases',
  requireRoles(['manager', 'purchaser', 'executive', 'admin']),
  async (_req: AuthRequest, res) => {
    try {
      const [poRows, poItemRows, supRows, matRows, catRows] = await Promise.all([
        db
          .select()
          .from(purchaseOrders)
          .where(inArray(purchaseOrders.status, ['waiting_gr', 'partial_gr', 'completed_gr'])),
        db.select().from(poItems),
        db.select().from(suppliers),
        db.select().from(materials),
        db.select().from(categories),
      ]);

      const supMap = new Map(supRows.map((s) => [s.id, s.name]));
      const matMap = new Map(matRows.map((m) => [m.id, m]));
      const catMap = new Map(catRows.map((c) => [c.id, c.name]));

      const bySupplierMap = new Map<string, { supplierName: string; poCount: number; totalAmount: number }>();
      const validPoIds = new Set<string>();

      for (const po of poRows) {
        validPoIds.add(po.id);
        const cur = bySupplierMap.get(po.supplierId) ?? {
          supplierName: supMap.get(po.supplierId) ?? '-',
          poCount: 0,
          totalAmount: 0,
        };
        cur.poCount += 1;
        cur.totalAmount += Number(po.total);
        bySupplierMap.set(po.supplierId, cur);
      }

      const byCategoryMap = new Map<string, { categoryName: string; itemCount: number; totalAmount: number }>();
      for (const pi of poItemRows) {
        if (!validPoIds.has(pi.poId)) continue;
        const mat = matMap.get(pi.materialId);
        const catId = mat?.categoryId ?? 'uncategorized';
        const catName = mat?.categoryId ? catMap.get(mat.categoryId) ?? 'อื่นๆ' : 'ไม่ระบุหมวดหมู่';
        const cur = byCategoryMap.get(catId) ?? {
          categoryName: catName,
          itemCount: 0,
          totalAmount: 0,
        };
        cur.itemCount += 1;
        cur.totalAmount += Number(pi.qty) * Number(pi.unitPrice);
        byCategoryMap.set(catId, cur);
      }

      res.json({
        bySupplier: Array.from(bySupplierMap.values()).sort((a, b) => b.totalAmount - a.totalAmount),
        byCategory: Array.from(byCategoryMap.values()).sort((a, b) => b.totalAmount - a.totalAmount),
      });
    } catch (err) {
      console.error('Error generating purchases report:', err);
      res.status(500).json({ error: 'ไม่สามารถสร้างรายงานยอดซื้อได้' });
    }
  }
);

// Report 6: Approval History
router.get(
  '/reports/approvals',
  requireRoles(['manager', 'purchaser', 'executive', 'admin']),
  async (_req: AuthRequest, res) => {
    try {
      const [appRows, userRows, prRows, poRows] = await Promise.all([
        db.select().from(approvals).orderBy(desc(approvals.at)),
        db.select().from(users),
        db.select().from(purchaseRequests),
        db.select().from(purchaseOrders),
      ]);
      const userMap = new Map(userRows.map((u) => [u.id, u]));
      const prMap = new Map(prRows.map((p) => [p.id, p.docNo]));
      const poMap = new Map(poRows.map((p) => [p.id, p.docNo]));

      res.json(
        appRows.map((a) => ({
          id: a.id,
          docType: a.docType,
          docNo: a.docType === 'PR' ? prMap.get(a.docId) ?? a.docId : poMap.get(a.docId) ?? a.docId,
          step: a.step,
          action: a.action,
          actorName: userMap.get(a.byUser)?.fullName ?? '-',
          actorRole: userMap.get(a.byUser)?.role ?? '-',
          comment: a.comment,
          at: a.at,
        }))
      );
    } catch (err) {
      console.error('Error generating approval history report:', err);
      res.status(500).json({ error: 'ไม่สามารถสร้างรายงานประวัติการอนุมัติได้' });
    }
  }
);

// Audit Log (Read-only, Admin & Executive ONLY - Section 4 & 8)
router.get(
  '/audit-log',
  requireRoles(['admin', 'executive']),
  async (req: AuthRequest, res) => {
    try {
      const tableFilter = req.query.tableName ? String(req.query.tableName) : '';
      const userFilter = req.query.userId ? String(req.query.userId) : '';
      const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';

      const [logs, userRows] = await Promise.all([
        db.select().from(auditLog).orderBy(desc(auditLog.at)).limit(300),
        db.select().from(users),
      ]);
      const userMap = new Map(userRows.map((u) => [u.id, u]));

      const filtered = logs
        .filter((l) => (!tableFilter ? true : l.tableName === tableFilter))
        .filter((l) => (!userFilter ? true : l.userId === userFilter))
        .map((l) => ({
          ...l,
          user: l.userId ? userMap.get(l.userId) ?? null : null,
        }))
        .filter((l) => {
          if (!search) return true;
          return (
            l.action.toLowerCase().includes(search) ||
            l.tableName.toLowerCase().includes(search) ||
            l.recordId.toLowerCase().includes(search) ||
            (l.user?.fullName ?? '').toLowerCase().includes(search) ||
            (l.user?.email ?? '').toLowerCase().includes(search)
          );
        });

      res.json(filtered);
    } catch (err) {
      console.error('Error loading audit log:', err);
      res.status(500).json({ error: 'ไม่สามารถโหลดประวัติการใช้งาน (Audit Log) ได้' });
    }
  }
);

// Stock Movements ledger for a specific material
router.get('/materials/:id/movements', async (req: AuthRequest, res) => {
  try {
    const materialId = String(req.params.id);
    const [movs, userRows] = await Promise.all([
      db
        .select()
        .from(stockMovements)
        .where(eq(stockMovements.materialId, materialId))
        .orderBy(desc(stockMovements.at))
        .limit(100),
      db.select().from(users),
    ]);
    const userMap = new Map(userRows.map((u) => [u.id, u]));
    res.json(
      movs.map((m) => ({
        ...m,
        qty: Number(m.qty),
        actor: m.createdBy ? userMap.get(m.createdBy)?.fullName ?? '-' : '-',
      }))
    );
  } catch (err) {
    console.error('Error fetching movements:', err);
    res.status(500).json({ error: 'ไม่สามารถโหลดประวัติเคลื่อนไหวสต๊อกได้' });
  }
});

export default router;
