import { Router } from 'express';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  approvals,
  goodsReceipts,
  grItems,
  invoices,
  materials,
  phases,
  plots,
  poItems,
  prItems,
  purchaseOrders,
  purchaseRequests,
  stockMovements,
  suppliers,
  users,
} from '../db/schema.ts';
import { AuthRequest, requireRoles } from '../middleware/auth.ts';
import { getApprovalLimit, getNextDocNo, recordAudit } from '../services/audit.ts';
import { createSignedFileToken, savePrivateReceiptFile } from '../services/receiptStorage.ts';

const router = Router();

// List Purchase Requests with items, requester, plot, phase, approvals
router.get('/prs', async (_req: AuthRequest, res) => {
  try {
    const [prRows, itemRows, approvalRows, userRows, plotRows, phaseRows, matRows] =
      await Promise.all([
        db.select().from(purchaseRequests).orderBy(desc(purchaseRequests.createdAt)),
        db.select().from(prItems),
        db
          .select()
          .from(approvals)
          .where(eq(approvals.docType, 'PR'))
          .orderBy(approvals.at),
        db.select().from(users),
        db.select().from(plots),
        db.select().from(phases),
        db.select().from(materials),
      ]);

    const userMap = new Map(userRows.map((u) => [u.id, u]));
    const plotMap = new Map(plotRows.map((p) => [p.id, p]));
    const phaseMap = new Map(phaseRows.map((ph) => [ph.id, ph]));
    const matMap = new Map(matRows.map((m) => [m.id, m]));

    const result = prRows.map((pr) => ({
      ...pr,
      estTotal: Number(pr.estTotal),
      requester: userMap.get(pr.requestedBy) ?? null,
      plot: pr.plotId ? plotMap.get(pr.plotId) ?? null : null,
      phase: pr.phaseId ? phaseMap.get(pr.phaseId) ?? null : null,
      items: itemRows
        .filter((i) => i.prId === pr.id)
        .map((i) => ({
          ...i,
          qty: Number(i.qty),
          estPrice: Number(i.estPrice),
          material: matMap.get(i.materialId) ?? null,
        })),
      approvals: approvalRows
        .filter((a) => a.docId === pr.id)
        .map((a) => ({
          ...a,
          user: userMap.get(a.byUser) ?? null,
        })),
    }));

    res.json(result);
  } catch (err) {
    console.error('Error listing PRs:', err);
    res.status(500).json({ error: 'ไม่สามารถโหลดรายการขอซื้อ (PR) ได้' });
  }
});

// Create PR (Foreman, Manager, Admin)
router.post('/prs', requireRoles(['foreman', 'manager', 'admin']), async (req: AuthRequest, res) => {
  try {
    const { plotId, phaseId, note, submitNow, items } = req.body as {
      plotId?: string | null;
      phaseId?: string | null;
      note?: string;
      submitNow?: boolean;
      items: Array<{ materialId: string; qty: number; estPrice?: number }>;
    };

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'กรุณาเพิ่มรายการวัสดุอย่างน้อย 1 รายการ' });
    }

    const created = await db.transaction(async (tx) => {
      const matIds = items.map((i) => i.materialId);
      const matRows = await tx.select().from(materials).where(inArray(materials.id, matIds));
      const matMap = new Map(matRows.map((m) => [m.id, m]));

      let estTotal = 0;
      const cleanItems: Array<{ materialId: string; qty: number; estPrice: number }> = [];

      for (const item of items) {
        const mat = matMap.get(item.materialId);
        if (!mat) throw new Error('MATERIAL_NOT_FOUND');
        const qty = Number(item.qty);
        if (!Number.isFinite(qty) || qty <= 0) throw new Error('INVALID_QTY');
        const estPrice =
          item.estPrice !== undefined ? Number(item.estPrice) : Number(mat.stdPrice);
        if (!Number.isFinite(estPrice) || estPrice < 0) throw new Error('INVALID_PRICE');

        estTotal += qty * estPrice;
        cleanItems.push({ materialId: item.materialId, qty, estPrice });
      }

      const approvalLimit = await getApprovalLimit(tx);
      const needSteps = estTotal > approvalLimit ? 2 : 1;
      const docNo = await getNextDocNo(tx, 'pr_doc_seq', 'PR');
      const status = submitNow === false ? 'draft' : 'pending_approval';

      const [pr] = await tx
        .insert(purchaseRequests)
        .values({
          docNo,
          plotId: plotId || null,
          phaseId: phaseId || null,
          status,
          estTotal: String(estTotal.toFixed(2)),
          needSteps,
          requestedBy: req.dbUser!.id,
          note: note?.trim() || '',
          createdBy: req.dbUser!.id,
        })
        .returning();

      await tx.insert(prItems).values(
        cleanItems.map((ci) => ({
          prId: pr.id,
          materialId: ci.materialId,
          qty: String(ci.qty.toFixed(4)),
          estPrice: String(ci.estPrice.toFixed(2)),
          createdBy: req.dbUser!.id,
        }))
      );

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'CREATE_PR',
        tableName: 'purchase_requests',
        recordId: pr.id,
        after: { pr, items: cleanItems },
      });

      return pr;
    });

    res.status(201).json(created);
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'MATERIAL_NOT_FOUND') {
      return res.status(400).json({ error: 'ไม่พบวัสดุที่เลือก' });
    }
    if (err instanceof Error && (err.message === 'INVALID_QTY' || err.message === 'INVALID_PRICE')) {
      return res.status(400).json({ error: 'จำนวนหรือราคาไม่ถูกต้อง' });
    }
    console.error('Error creating PR:', err);
    res.status(500).json({ error: 'ไม่สามารถสร้างใบขอซื้อ (PR) ได้' });
  }
});

// Update PR (Draft or Rejected; recalculates needSteps from settings - Rule 4)
router.put('/prs/:id', requireRoles(['foreman', 'manager', 'admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { plotId, phaseId, note, submitNow, version, items } = req.body as {
      plotId?: string | null;
      phaseId?: string | null;
      note?: string;
      submitNow?: boolean;
      version?: number;
      items: Array<{ materialId: string; qty: number; estPrice: number }>;
    };

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'กรุณาระบุรายการวัสดุ' });
    }

    const updated = await db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(purchaseRequests)
        .where(eq(purchaseRequests.id, id))
        .limit(1);
      if (!before) return { status: 404 as const, error: 'ไม่พบใบขอซื้อ' };

      if (!['draft', 'rejected', 'pending_approval'].includes(before.status)) {
        return {
          status: 400 as const,
          error: 'ไม่สามารถแก้ไข PR ที่อนุมัติหรือออก PO แล้วได้',
        };
      }
      if (version !== undefined && before.version !== version) {
        return {
          status: 409 as const,
          error: 'เอกสาร PR ถูกแก้ไขโดยผู้อื่นแล้ว กรุณารีเฟรช',
        };
      }

      let estTotal = 0;
      for (const it of items) {
        const qty = Number(it.qty);
        const price = Number(it.estPrice);
        if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) {
          return { status: 400 as const, error: 'จำนวนหรือราคาไม่ถูกต้อง' };
        }
        estTotal += qty * price;
      }

      const approvalLimit = await getApprovalLimit(tx);
      const needSteps = estTotal > approvalLimit ? 2 : 1;
      const nextStatus = submitNow ? 'pending_approval' : before.status === 'rejected' ? 'draft' : before.status;

      const [after] = await tx
        .update(purchaseRequests)
        .set({
          plotId: plotId !== undefined ? plotId || null : before.plotId,
          phaseId: phaseId !== undefined ? phaseId || null : before.phaseId,
          note: note !== undefined ? note.trim() : before.note,
          estTotal: String(estTotal.toFixed(2)),
          needSteps,
          status: nextStatus,
          version: before.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(purchaseRequests.id, id), eq(purchaseRequests.version, before.version)))
        .returning();

      if (!after) {
        return { status: 409 as const, error: 'เอกสารถูกแก้ไขโดยผู้อื่นแล้ว' };
      }

      await tx.delete(prItems).where(eq(prItems.prId, id));
      await tx.insert(prItems).values(
        items.map((it) => ({
          prId: id,
          materialId: it.materialId,
          qty: String(Number(it.qty).toFixed(4)),
          estPrice: String(Number(it.estPrice).toFixed(2)),
          createdBy: req.dbUser!.id,
        }))
      );

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'UPDATE_PR',
        tableName: 'purchase_requests',
        recordId: id,
        before,
        after,
      });

      return { status: 200 as const, data: after };
    });

    if (updated.status !== 200) {
      return res.status(updated.status).json({ error: updated.error });
    }
    res.json(updated.data);
  } catch (err) {
    console.error('Error updating PR:', err);
    res.status(500).json({ error: 'ไม่สามารถแก้ไข PR ได้' });
  }
});

// Submit Draft PR
router.post('/prs/:id/submit', requireRoles(['foreman', 'manager', 'admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { version } = req.body as { version?: number };

    const result = await db.transaction(async (tx) => {
      const [pr] = await tx
        .select()
        .from(purchaseRequests)
        .where(eq(purchaseRequests.id, id))
        .limit(1);
      if (!pr) return { status: 404 as const, error: 'ไม่พบใบขอซื้อ' };
      if (pr.status !== 'draft' && pr.status !== 'rejected') {
        return { status: 400 as const, error: 'สถานะเอกสารไม่พร้อมส่งอนุมัติ' };
      }
      if (version !== undefined && pr.version !== version) {
        return { status: 409 as const, error: 'เอกสารถูกแก้ไขโดยผู้อื่นแล้ว' };
      }

      const approvalLimit = await getApprovalLimit(tx);
      const needSteps = Number(pr.estTotal) > approvalLimit ? 2 : 1;

      const [after] = await tx
        .update(purchaseRequests)
        .set({
          status: 'pending_approval',
          needSteps,
          version: pr.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(purchaseRequests.id, id), eq(purchaseRequests.version, pr.version)))
        .returning();

      if (!after) return { status: 409 as const, error: 'เอกสารถูกแก้ไขโดยผู้อื่นแล้ว' };

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'SUBMIT_PR',
        tableName: 'purchase_requests',
        recordId: id,
        before: pr,
        after,
      });
      return { status: 200 as const, data: after };
    });

    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    res.json(result.data);
  } catch (err) {
    console.error('Error submitting PR:', err);
    res.status(500).json({ error: 'ไม่สามารถส่งขออนุมัติ PR ได้' });
  }
});

// Approve / Reject PR (Strict Role + Separation of Duties)
router.post('/prs/:id/decide', requireRoles(['manager', 'executive']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { action, comment, version } = req.body as {
      action: 'approve' | 'reject';
      comment?: string;
      version?: number;
    };
    if (action !== 'approve' && action !== 'reject') {
      return res.status(400).json({ error: 'คำสั่งไม่ถูกต้อง' });
    }

    const result = await db.transaction(async (tx) => {
      const [pr] = await tx
        .select()
        .from(purchaseRequests)
        .where(eq(purchaseRequests.id, id))
        .limit(1);
      if (!pr) return { status: 404 as const, error: 'ไม่พบใบขอซื้อ' };

      // Rule: Separation of duties - requester cannot approve/reject own PR
      if (pr.requestedBy === req.dbUser!.id) {
        return {
          status: 403 as const,
          error: 'ผู้เปิด PR ห้ามอนุมัติ PR ของตนเอง (กฎแยกหน้าที่)',
        };
      }

      if (version !== undefined && pr.version !== version) {
        return { status: 409 as const, error: 'เอกสารถูกแก้ไขโดยผู้อื่นแล้ว กรุณารีเฟรช' };
      }

      const role = req.dbUser!.role;
      let step = 1;
      let nextStatus = pr.status;

      if (pr.status === 'pending_approval') {
        if (role !== 'manager') {
          return {
            status: 403 as const,
            error: 'การอนุมัติ PR ขั้นที่ 1 ต้องดำเนินการโดยผู้จัดการโครงการเท่านั้น',
          };
        }
        step = 1;
        if (action === 'reject') {
          nextStatus = 'rejected';
        } else {
          // Recalculate against current approval_limit setting just in case
          const limit = await getApprovalLimit(tx);
          const needSteps = Number(pr.estTotal) > limit ? 2 : 1;
          nextStatus = needSteps === 2 ? 'pending_step2' : 'approved';
        }
      } else if (pr.status === 'pending_step2') {
        if (role !== 'executive') {
          return {
            status: 403 as const,
            error: 'การอนุมัติ PR ขั้นที่ 2 (เกินวงเงิน) ต้องดำเนินการโดยผู้บริหารเท่านั้น',
          };
        }
        step = 2;
        nextStatus = action === 'reject' ? 'rejected' : 'approved';
      } else {
        return { status: 400 as const, error: 'เอกสาร PR ไม่อยู่ในสถานะรออนุมัติ' };
      }

      const [after] = await tx
        .update(purchaseRequests)
        .set({
          status: nextStatus,
          version: pr.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(purchaseRequests.id, id), eq(purchaseRequests.version, pr.version)))
        .returning();

      if (!after) return { status: 409 as const, error: 'เอกสารถูกแก้ไขโดยผู้อื่นแล้ว' };

      await tx.insert(approvals).values({
        docType: 'PR',
        docId: id,
        step,
        action,
        byUser: req.dbUser!.id,
        comment: comment?.trim() || '',
        createdBy: req.dbUser!.id,
      });

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: `PR_${action.toUpperCase()}_STEP_${step}`,
        tableName: 'purchase_requests',
        recordId: id,
        before: pr,
        after,
      });

      return { status: 200 as const, data: after };
    });

    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    res.json(result.data);
  } catch (err) {
    console.error('Error deciding PR:', err);
    res.status(500).json({ error: 'ไม่สามารถบันทึกผลการอนุมัติ PR ได้' });
  }
});

// Void PR (Rule 7: Never delete approved docs, void with reason)
router.post('/prs/:id/void', requireRoles(['foreman', 'manager', 'admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const reason = String(req.body?.reason ?? '').trim();
    if (!reason) return res.status(400).json({ error: 'กรุณาระบุเหตุผลในการยกเลิกเอกสาร' });

    const result = await db.transaction(async (tx) => {
      const [pr] = await tx
        .select()
        .from(purchaseRequests)
        .where(eq(purchaseRequests.id, id))
        .limit(1);
      if (!pr) return { status: 404 as const, error: 'ไม่พบใบขอซื้อ' };
      if (pr.status === 'po_issued') {
        return { status: 400 as const, error: 'ไม่สามารถยกเลิก PR ที่ออก PO แล้วได้' };
      }
      if (pr.status === 'cancelled') {
        return { status: 400 as const, error: 'เอกสารถูกยกเลิกไปแล้ว' };
      }
      if (req.dbUser!.role === 'foreman' && pr.requestedBy !== req.dbUser!.id) {
        return { status: 403 as const, error: 'โฟร์แมนยกเลิกได้เฉพาะเอกสารที่ตนเองเปิด' };
      }

      const [after] = await tx
        .update(purchaseRequests)
        .set({
          status: 'cancelled',
          voidReason: reason,
          version: pr.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(purchaseRequests.id, id))
        .returning();

      await tx.insert(approvals).values({
        docType: 'PR',
        docId: id,
        step: 0,
        action: 'void',
        byUser: req.dbUser!.id,
        comment: reason,
        createdBy: req.dbUser!.id,
      });

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'VOID_PR',
        tableName: 'purchase_requests',
        recordId: id,
        before: pr,
        after,
      });

      return { status: 200 as const, data: after };
    });

    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    res.json(result.data);
  } catch (err) {
    console.error('Error voiding PR:', err);
    res.status(500).json({ error: 'ไม่สามารถยกเลิก PR ได้' });
  }
});

// List Purchase Orders with items, PR, supplier, approvals, receipts, invoices (with signed temporary URLs)
router.get('/pos', async (_req: AuthRequest, res) => {
  try {
    const [
      poRows,
      poItemRows,
      prRows,
      supplierRows,
      userRows,
      matRows,
      approvalRows,
      grRows,
      grItemRows,
      invoiceRows,
    ] = await Promise.all([
      db.select().from(purchaseOrders).orderBy(desc(purchaseOrders.createdAt)),
      db.select().from(poItems),
      db.select().from(purchaseRequests),
      db.select().from(suppliers),
      db.select().from(users),
      db.select().from(materials),
      db.select().from(approvals).where(eq(approvals.docType, 'PO')).orderBy(approvals.at),
      db.select().from(goodsReceipts).orderBy(desc(goodsReceipts.receivedAt)),
      db.select().from(grItems),
      db.select().from(invoices).orderBy(desc(invoices.createdAt)),
    ]);

    const prMap = new Map(prRows.map((p) => [p.id, p]));
    const supMap = new Map(supplierRows.map((s) => [s.id, s]));
    const userMap = new Map(userRows.map((u) => [u.id, u]));
    const matMap = new Map(matRows.map((m) => [m.id, m]));

    const result = poRows.map((po) => {
      const thisReceipts = grRows
        .filter((g) => g.poId === po.id)
        .map((g) => ({
          ...g,
          receiver: userMap.get(g.receivedBy) ?? null,
          items: grItemRows
            .filter((gi) => gi.grId === g.id)
            .map((gi) => ({
              ...gi,
              qty: Number(gi.qty),
              material: matMap.get(gi.materialId) ?? null,
            })),
        }));

      const receivedQtyByMat = new Map<string, number>();
      for (const r of thisReceipts) {
        for (const gi of r.items) {
          receivedQtyByMat.set(
            gi.materialId,
            (receivedQtyByMat.get(gi.materialId) ?? 0) + gi.qty
          );
        }
      }

      const items = poItemRows
        .filter((i) => i.poId === po.id)
        .map((i) => ({
          ...i,
          qty: Number(i.qty),
          unitPrice: Number(i.unitPrice),
          receivedQty: receivedQtyByMat.get(i.materialId) ?? 0,
          material: matMap.get(i.materialId) ?? null,
        }));

      const thisInvoices = invoiceRows
        .filter((inv) => inv.poId === po.id)
        .map((inv) => ({
          ...inv,
          amount: Number(inv.amount),
          expectedAmount: Number(inv.expectedAmount),
          signedFileUrl: inv.fileUrl
            ? `/api/receipts/file?token=${encodeURIComponent(createSignedFileToken(inv.fileUrl))}`
            : null,
          acknowledger: inv.acknowledgedBy ? userMap.get(inv.acknowledgedBy) ?? null : null,
        }));

      return {
        ...po,
        total: Number(po.total),
        pr: prMap.get(po.prId) ?? null,
        supplier: supMap.get(po.supplierId) ?? null,
        creator: po.createdBy ? userMap.get(po.createdBy) ?? null : null,
        items,
        approvals: approvalRows
          .filter((a) => a.docId === po.id)
          .map((a) => ({
            ...a,
            user: userMap.get(a.byUser) ?? null,
          })),
        receipts: thisReceipts,
        invoices: thisInvoices,
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error listing POs:', err);
    res.status(500).json({ error: 'ไม่สามารถโหลดรายการสั่งซื้อ (PO) ได้' });
  }
});

// Create PO from Approved PR (Purchaser, Admin)
router.post('/pos', requireRoles(['purchaser', 'admin']), async (req: AuthRequest, res) => {
  try {
    const { prId, supplierId, note, items } = req.body as {
      prId: string;
      supplierId: string;
      note?: string;
      items: Array<{ materialId: string; qty: number; unitPrice: number }>;
    };

    if (!prId || !supplierId || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'กรุณาเลือก PR, ร้านค้า และรายการวัสดุให้ครบถ้วน' });
    }

    const created = await db.transaction(async (tx) => {
      const [pr] = await tx
        .select()
        .from(purchaseRequests)
        .where(eq(purchaseRequests.id, prId))
        .limit(1);
      if (!pr) throw new Error('PR_NOT_FOUND');
      if (pr.status !== 'approved') {
        throw new Error('PR_NOT_APPROVED');
      }

      const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, supplierId)).limit(1);
      if (!sup) throw new Error('SUPPLIER_NOT_FOUND');

      let total = 0;
      for (const it of items) {
        const q = Number(it.qty);
        const p = Number(it.unitPrice);
        if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(p) || p < 0) {
          throw new Error('INVALID_ITEM');
        }
        total += q * p;
      }

      const approvalLimit = await getApprovalLimit(tx);
      const needSteps = total > approvalLimit ? 2 : 1;
      const docNo = await getNextDocNo(tx, 'po_doc_seq', 'PO');

      const [po] = await tx
        .insert(purchaseOrders)
        .values({
          docNo,
          prId,
          supplierId,
          status: 'pending_approval',
          total: String(total.toFixed(2)),
          needSteps,
          note: note?.trim() || '',
          createdBy: req.dbUser!.id,
        })
        .returning();

      await tx.insert(poItems).values(
        items.map((it) => ({
          poId: po.id,
          materialId: it.materialId,
          qty: String(Number(it.qty).toFixed(4)),
          unitPrice: String(Number(it.unitPrice).toFixed(2)),
          createdBy: req.dbUser!.id,
        }))
      );

      await tx
        .update(purchaseRequests)
        .set({
          status: 'po_issued',
          version: pr.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(purchaseRequests.id, prId));

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'CREATE_PO',
        tableName: 'purchase_orders',
        recordId: po.id,
        after: { po, items },
      });

      return po;
    });

    res.status(201).json(created);
  } catch (err: unknown) {
    if (err instanceof Error) {
      if (err.message === 'PR_NOT_FOUND') return res.status(404).json({ error: 'ไม่พบ PR' });
      if (err.message === 'PR_NOT_APPROVED') {
        return res.status(400).json({ error: 'PR นี้ไม่อยู่ในสถานะ "อนุมัติแล้ว"' });
      }
      if (err.message === 'SUPPLIER_NOT_FOUND') {
        return res.status(404).json({ error: 'ไม่พบร้านค้า' });
      }
      if (err.message === 'INVALID_ITEM') {
        return res.status(400).json({ error: 'จำนวนหรือราคาต่อหน่วยไม่ถูกต้อง' });
      }
    }
    console.error('Error creating PO:', err);
    res.status(500).json({ error: 'ไม่สามารถออกใบสั่งซื้อ (PO) ได้' });
  }
});

// Approve / Reject PO (Rule: Separation of Duties; Rejection reverts PR to 'approved')
router.post('/pos/:id/decide', requireRoles(['manager', 'executive']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { action, comment, version } = req.body as {
      action: 'approve' | 'reject';
      comment?: string;
      version?: number;
    };
    if (action !== 'approve' && action !== 'reject') {
      return res.status(400).json({ error: 'คำสั่งไม่ถูกต้อง' });
    }

    const result = await db.transaction(async (tx) => {
      const [po] = await tx
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, id))
        .limit(1);
      if (!po) return { status: 404 as const, error: 'ไม่พบใบสั่งซื้อ (PO)' };

      if (po.createdBy === req.dbUser!.id) {
        return {
          status: 403 as const,
          error: 'ผู้ออก PO ห้ามอนุมัติ PO ของตนเอง (กฎแยกหน้าที่)',
        };
      }

      if (version !== undefined && po.version !== version) {
        return { status: 409 as const, error: 'เอกสารถูกแก้ไขโดยผู้อื่นแล้ว กรุณารีเฟรช' };
      }

      const role = req.dbUser!.role;
      let step = 1;
      let nextStatus = po.status;

      if (po.status === 'pending_approval') {
        step = 1;
        const limit = await getApprovalLimit(tx);
        const needSteps = Number(po.total) > limit ? 2 : 1;

        if (needSteps === 2 && role !== 'manager') {
          return {
            status: 403 as const,
            error: 'PO เกินวงเงิน ต้องให้ผู้จัดการโครงการอนุมัติขั้นที่ 1 ก่อน',
          };
        }
        if (action === 'reject') {
          nextStatus = 'rejected';
        } else {
          nextStatus = needSteps === 2 ? 'pending_step2' : 'waiting_gr';
        }
      } else if (po.status === 'pending_step2') {
        if (role !== 'executive') {
          return {
            status: 403 as const,
            error: 'การอนุมัติ PO ขั้นที่ 2 ต้องดำเนินการโดยผู้บริหารเท่านั้น',
          };
        }
        step = 2;
        nextStatus = action === 'reject' ? 'rejected' : 'waiting_gr';
      } else {
        return { status: 400 as const, error: 'เอกสาร PO ไม่อยู่ในสถานะรออนุมัติ' };
      }

      const [after] = await tx
        .update(purchaseOrders)
        .set({
          status: nextStatus,
          version: po.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.version, po.version)))
        .returning();

      if (!after) return { status: 409 as const, error: 'เอกสารถูกแก้ไขโดยผู้อื่นแล้ว' };

      // Rule: Rejection of PO must revert PR status back to 'approved' so a new PO can be issued
      if (action === 'reject') {
        await tx
          .update(purchaseRequests)
          .set({ status: 'approved', updatedAt: new Date() })
          .where(eq(purchaseRequests.id, po.prId));
      }

      await tx.insert(approvals).values({
        docType: 'PO',
        docId: id,
        step,
        action,
        byUser: req.dbUser!.id,
        comment: comment?.trim() || '',
        createdBy: req.dbUser!.id,
      });

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: `PO_${action.toUpperCase()}_STEP_${step}`,
        tableName: 'purchase_orders',
        recordId: id,
        before: po,
        after,
      });

      return { status: 200 as const, data: after };
    });

    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    res.json(result.data);
  } catch (err) {
    console.error('Error deciding PO:', err);
    res.status(500).json({ error: 'ไม่สามารถบันทึกผลการอนุมัติ PO ได้' });
  }
});

// Void PO (Rule 7: Void with reason; revert PR if no GR exists)
router.post('/pos/:id/void', requireRoles(['purchaser', 'manager', 'admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const reason = String(req.body?.reason ?? '').trim();
    if (!reason) return res.status(400).json({ error: 'กรุณาระบุเหตุผลในการยกเลิก PO' });

    const result = await db.transaction(async (tx) => {
      const [po] = await tx
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, id))
        .limit(1);
      if (!po) return { status: 404 as const, error: 'ไม่พบใบสั่งซื้อ (PO)' };

      const grs = await tx.select().from(goodsReceipts).where(eq(goodsReceipts.poId, id));
      if (grs.length > 0) {
        return {
          status: 400 as const,
          error: 'ไม่สามารถยกเลิก PO ที่มีการรับของเข้าสต๊อกแล้วได้',
        };
      }

      const [after] = await tx
        .update(purchaseOrders)
        .set({
          status: 'cancelled',
          voidReason: reason,
          version: po.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(purchaseOrders.id, id))
        .returning();

      await tx
        .update(purchaseRequests)
        .set({ status: 'approved', updatedAt: new Date() })
        .where(eq(purchaseRequests.id, po.prId));

      await tx.insert(approvals).values({
        docType: 'PO',
        docId: id,
        step: 0,
        action: 'void',
        byUser: req.dbUser!.id,
        comment: reason,
        createdBy: req.dbUser!.id,
      });

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'VOID_PO',
        tableName: 'purchase_orders',
        recordId: id,
        before: po,
        after,
      });
      return { status: 200 as const, data: after };
    });

    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    res.json(result.data);
  } catch (err) {
    console.error('Error voiding PO:', err);
    res.status(500).json({ error: 'ไม่สามารถยกเลิก PO ได้' });
  }
});

// Goods Receipt (GR) - Partial / Multiple receipts + Over-qty confirmation (Rule 6)
router.post(
  '/pos/:id/receive',
  requireRoles(['foreman', 'manager', 'purchaser', 'admin']),
  async (req: AuthRequest, res) => {
    try {
      const poId = String(req.params.id);
      const { note, overQtyConfirmed, overQtyReason, items } = req.body as {
        note?: string;
        overQtyConfirmed?: boolean;
        overQtyReason?: string;
        items: Array<{ materialId: string; qty: number }>;
      };

      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'กรุณาระบุจำนวนวัสดุที่รับเข้า' });
      }

      const result = await db.transaction(async (tx) => {
        const [po] = await tx
          .select()
          .from(purchaseOrders)
          .where(eq(purchaseOrders.id, poId))
          .limit(1);
        if (!po) return { status: 404 as const, error: 'ไม่พบใบสั่งซื้อ (PO)' };
        if (!['waiting_gr', 'partial_gr'].includes(po.status)) {
          return {
            status: 400 as const,
            error: 'PO นี้ไม่อยู่ในสถานะรอรับของ',
          };
        }

        const poItemRows = await tx.select().from(poItems).where(eq(poItems.poId, poId));
        const poItemMap = new Map(poItemRows.map((i) => [i.materialId, Number(i.qty)]));

        const prevGrs = await tx
          .select()
          .from(goodsReceipts)
          .where(eq(goodsReceipts.poId, poId));
        const prevGrIds = prevGrs.map((g) => g.id);
        const prevGrItems =
          prevGrIds.length > 0
            ? await tx.select().from(grItems).where(inArray(grItems.grId, prevGrIds))
            : [];

        const receivedMap = new Map<string, number>();
        for (const gi of prevGrItems) {
          receivedMap.set(gi.materialId, (receivedMap.get(gi.materialId) ?? 0) + Number(gi.qty));
        }

        let hasOverQty = false;
        const cleanItems: Array<{ materialId: string; qty: number }> = [];

        for (const it of items) {
          const qty = Number(it.qty);
          if (!Number.isFinite(qty) || qty <= 0) continue;
          const orderedQty = poItemMap.get(it.materialId);
          if (orderedQty === undefined) {
            return { status: 400 as const, error: 'พบรายการวัสดุที่ไม่อยู่ใน PO' };
          }
          const newTotal = (receivedMap.get(it.materialId) ?? 0) + qty;
          if (newTotal > orderedQty + 0.0001) {
            hasOverQty = true;
          }
          receivedMap.set(it.materialId, newTotal);
          cleanItems.push({ materialId: it.materialId, qty });
        }

        if (cleanItems.length === 0) {
          return { status: 400 as const, error: 'กรุณาระบุจำนวนรับมากกว่า 0 อย่างน้อย 1 รายการ' };
        }

        if (hasOverQty && (!overQtyConfirmed || !overQtyReason?.trim())) {
          return {
            status: 400 as const,
            code: 'OVER_QTY_CONFIRMATION_REQUIRED',
            error: 'จำนวนรับเกินกว่ายอดใน PO กรุณายืนยันและระบุเหตุผล',
          };
        }

        const docNo = await getNextDocNo(tx, 'gr_doc_seq', 'GR');
        const [gr] = await tx
          .insert(goodsReceipts)
          .values({
            docNo,
            poId,
            receivedBy: req.dbUser!.id,
            note: note?.trim() || '',
            overQtyConfirmed: hasOverQty ? true : false,
            overQtyReason: hasOverQty ? overQtyReason!.trim() : '',
            createdBy: req.dbUser!.id,
          })
          .returning();

        await tx.insert(grItems).values(
          cleanItems.map((ci) => ({
            grId: gr.id,
            materialId: ci.materialId,
            qty: String(ci.qty.toFixed(4)),
            createdBy: req.dbUser!.id,
          }))
        );

        // Rule 1: Increase stock strictly via stock_movements
        await tx.insert(stockMovements).values(
          cleanItems.map((ci) => ({
            materialId: ci.materialId,
            type: 'receive',
            qty: String(ci.qty.toFixed(4)),
            refType: 'goods_receipt',
            refId: gr.id,
            note: `รับของ ${docNo} (อ้างอิง ${po.docNo})`,
            createdBy: req.dbUser!.id,
          }))
        );

        // Determine if PO is partial_gr or completed_gr
        let allCompleted = true;
        for (const pi of poItemRows) {
          const rec = receivedMap.get(pi.materialId) ?? 0;
          if (rec + 0.0001 < Number(pi.qty)) {
            allCompleted = false;
            break;
          }
        }
        const nextPoStatus = allCompleted ? 'completed_gr' : 'partial_gr';

        await tx
          .update(purchaseOrders)
          .set({
            status: nextPoStatus,
            version: po.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(purchaseOrders.id, poId));

        await recordAudit(tx, {
          userId: req.dbUser!.id,
          action: 'CREATE_GR',
          tableName: 'goods_receipts',
          recordId: gr.id,
          after: { gr, items: cleanItems, nextPoStatus },
        });

        return { status: 201 as const, data: { gr, nextPoStatus } };
      });

      if (result.status !== 201) {
        return res.status(result.status).json({ error: result.error, code: (result as { code?: string }).code });
      }
      res.status(201).json(result.data);
    } catch (err) {
      console.error('Error creating GR:', err);
      res.status(500).json({ error: 'ไม่สามารถบันทึกการรับของ (GR) ได้' });
    }
  }
);

// Attach Invoice + 3-Way Matching (Purchaser, Admin)
router.post(
  '/pos/:id/invoices',
  requireRoles(['purchaser', 'admin']),
  async (req: AuthRequest, res) => {
    try {
      const poId = String(req.params.id);
      const { grId, invoiceNo, amount, fileBase64, fileName, fileMime } = req.body as {
        grId?: string | null;
        invoiceNo: string;
        amount: number;
        fileBase64?: string;
        fileName?: string;
        fileMime?: string;
      };

      const invoiceAmount = Number(amount);
      if (!invoiceNo?.trim() || !Number.isFinite(invoiceAmount) || invoiceAmount <= 0) {
        return res.status(400).json({ error: 'กรุณากรอกเลขที่ใบเสร็จและยอดเงินให้ถูกต้อง' });
      }

      let storedFile: { storedName: string; safeOriginalName: string; mimeType: string } | null =
        null;
      if (fileBase64 && fileMime) {
        storedFile = savePrivateReceiptFile(fileBase64, fileName || 'receipt', fileMime);
      }

      const result = await db.transaction(async (tx) => {
        const [po] = await tx
          .select()
          .from(purchaseOrders)
          .where(eq(purchaseOrders.id, poId))
          .limit(1);
        if (!po) return { status: 404 as const, error: 'ไม่พบใบสั่งซื้อ (PO)' };

        const poItemRows = await tx.select().from(poItems).where(eq(poItems.poId, poId));
        const priceByMat = new Map(poItemRows.map((i) => [i.materialId, Number(i.unitPrice)]));

        let targetGrIds: string[] = [];
        if (grId) {
          targetGrIds = [grId];
        } else {
          const grRows = await tx
            .select()
            .from(goodsReceipts)
            .where(eq(goodsReceipts.poId, poId));
          targetGrIds = grRows.map((g) => g.id);
        }

        const receivedItems =
          targetGrIds.length > 0
            ? await tx.select().from(grItems).where(inArray(grItems.grId, targetGrIds))
            : [];

        // Rule 5: 3-way matching compares invoice amount vs (received_qty * PO unit price)
        let expectedAmount = 0;
        for (const gi of receivedItems) {
          const unitPrice = priceByMat.get(gi.materialId) ?? 0;
          expectedAmount += Number(gi.qty) * unitPrice;
        }

        const diff = Math.abs(invoiceAmount - expectedAmount);
        const matchStatus = diff > 1 ? 'mismatch' : 'matched';

        const [inv] = await tx
          .insert(invoices)
          .values({
            poId,
            grId: grId || null,
            invoiceNo: invoiceNo.trim(),
            amount: String(invoiceAmount.toFixed(2)),
            expectedAmount: String(expectedAmount.toFixed(2)),
            fileUrl: storedFile?.storedName || '',
            fileName: storedFile?.safeOriginalName || '',
            fileMime: storedFile?.mimeType || '',
            matchStatus,
            createdBy: req.dbUser!.id,
          })
          .returning();

        await recordAudit(tx, {
          userId: req.dbUser!.id,
          action: 'ATTACH_INVOICE',
          tableName: 'invoices',
          recordId: inv.id,
          after: {
            invoiceNo: inv.invoiceNo,
            amount: invoiceAmount,
            expectedAmount,
            matchStatus,
          },
        });

        return { status: 201 as const, data: inv };
      });

      if (result.status !== 201) return res.status(result.status).json({ error: result.error });
      res.status(201).json(result.data);
    } catch (err: unknown) {
      console.error('Error attaching invoice:', err);
      res.status(400).json({
        error: err instanceof Error ? err.message : 'ไม่สามารถแนบใบเสร็จได้',
      });
    }
  }
);

// Acknowledge 3-way mismatch (Manager, Executive, Admin - Rule 5)
router.post(
  '/invoices/:id/acknowledge',
  requireRoles(['manager', 'executive', 'admin']),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      const note = String(req.body?.note ?? '').trim();
      if (!note) return res.status(400).json({ error: 'กรุณาระบุหมายเหตุการรับทราบยอดไม่ตรง' });

      const updated = await db.transaction(async (tx) => {
        const [before] = await tx.select().from(invoices).where(eq(invoices.id, id)).limit(1);
        if (!before) return null;

        const [after] = await tx
          .update(invoices)
          .set({
            matchStatus: 'acknowledged',
            acknowledgedBy: req.dbUser!.id,
            acknowledgedAt: new Date(),
            acknowledgeNote: note,
            version: before.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(invoices.id, id))
          .returning();

        await recordAudit(tx, {
          userId: req.dbUser!.id,
          action: 'ACKNOWLEDGE_INVOICE_MISMATCH',
          tableName: 'invoices',
          recordId: id,
          before,
          after,
        });
        return after;
      });

      if (!updated) return res.status(404).json({ error: 'ไม่พบใบเสร็จ' });
      res.json(updated);
    } catch (err) {
      console.error('Error acknowledging invoice mismatch:', err);
      res.status(500).json({ error: 'ไม่สามารถยืนยันรับทราบยอดไม่ตรงได้' });
    }
  }
);

export default router;
