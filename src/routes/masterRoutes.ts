import { Router } from 'express';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  boqLines,
  boqVersions,
  categories,
  grItems,
  houseTypes,
  issueItems,
  issues,
  materials,
  materialStockView,
  phases,
  plots,
  poItems,
  prItems,
  projects,
  purchaseOrders,
  purchaseRequests,
  settings,
  stockMovements,
  suppliers,
  users,
} from '../db/schema.ts';
import { AppRole, getAllUsers } from '../db/users.ts';
import { AuthRequest, requireRoles } from '../middleware/auth.ts';
import { recordAudit } from '../services/audit.ts';

const router = Router();

// Current user & permissions
router.get('/me', async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const settingsRows = await db.select().from(settings);
    const settingsMap: Record<string, string> = {};
    for (const s of settingsRows) settingsMap[s.key] = s.value;

    res.json({
      user: dbUser,
      settings: settingsMap,
    });
  } catch (err) {
    console.error('Error in /me:', err);
    res.status(500).json({ error: 'ไม่สามารถโหลดข้อมูลผู้ใช้ได้' });
  }
});

// Master data bundle for fast initial load (<3s on 4G)
router.get('/master', async (_req: AuthRequest, res) => {
  try {
    const [
      categoryList,
      materialList,
      stockRows,
      supplierList,
      phaseList,
      projectList,
      houseTypeList,
      plotList,
      settingList,
    ] = await Promise.all([
      db.select().from(categories).orderBy(asc(categories.name)),
      db.select().from(materials).orderBy(asc(materials.code)),
      db.select().from(materialStockView),
      db.select().from(suppliers).orderBy(asc(suppliers.name)),
      db.select().from(phases).orderBy(asc(phases.seq)),
      db.select().from(projects).orderBy(asc(projects.name)),
      db.select().from(houseTypes).orderBy(asc(houseTypes.name)),
      db.select().from(plots).orderBy(asc(plots.name)),
      db.select().from(settings),
    ]);

    const stockMap = new Map<string, number>();
    for (const row of stockRows) {
      stockMap.set(row.materialId, Number(row.currentStock ?? 0));
    }

    const enrichedMaterials = materialList.map((m) => {
      const currentStock = stockMap.get(m.id) ?? 0;
      const reorderPoint = Number(m.reorderPoint ?? 0);
      const suggestedPrQty = Math.max(0, 2 * reorderPoint - currentStock);
      return {
        ...m,
        stdPrice: Number(m.stdPrice),
        reorderPoint,
        openingStock: Number(m.openingStock),
        currentStock,
        isLowStock: m.active && currentStock < reorderPoint,
        suggestedPrQty,
      };
    });

    res.json({
      categories: categoryList,
      materials: enrichedMaterials,
      suppliers: supplierList,
      phases: phaseList,
      projects: projectList,
      houseTypes: houseTypeList,
      plots: plotList,
      settings: settingList,
    });
  } catch (err) {
    console.error('Error loading master data:', err);
    res.status(500).json({ error: 'ไม่สามารถโหลดข้อมูลทะเบียนหลักได้' });
  }
});

// Users Management (Admin only for mutations; Manager/Executive/Admin can view list)
router.get('/users', requireRoles(['admin', 'executive', 'manager']), async (_req, res) => {
  try {
    const list = await getAllUsers();
    res.json(list);
  } catch (err) {
    console.error('Error fetching users:', err);
    res.status(500).json({ error: 'ไม่สามารถโหลดรายชื่อผู้ใช้ได้' });
  }
});

router.post('/users', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const { email, fullName, role } = req.body as {
      email?: string;
      fullName?: string;
      role?: AppRole;
    };
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'กรุณาระบุอีเมลให้ถูกต้อง' });
    }
    const validRoles: AppRole[] = ['foreman', 'manager', 'purchaser', 'executive', 'admin'];
    const targetRole: AppRole = validRoles.includes(role as AppRole) ? (role as AppRole) : 'foreman';
    const normalizedEmail = email.trim().toLowerCase();

    const created = await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (existing.length > 0) {
        throw new Error('DUPLICATE_EMAIL');
      }
      const [row] = await tx
        .insert(users)
        .values({
          email: normalizedEmail,
          fullName: fullName?.trim() || normalizedEmail.split('@')[0],
          role: targetRole,
          active: true,
          createdBy: req.dbUser!.id,
        })
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'CREATE_USER',
        tableName: 'users',
        recordId: row.id,
        after: row,
      });
      return row;
    });

    res.status(201).json(created);
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'DUPLICATE_EMAIL') {
      return res.status(409).json({ error: 'อีเมลนี้มีอยู่ในระบบแล้ว' });
    }
    console.error('Error creating user:', err);
    res.status(500).json({ error: 'ไม่สามารถเพิ่มผู้ใช้ได้' });
  }
});

router.patch('/users/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { fullName, role, active } = req.body as {
      fullName?: string;
      role?: AppRole;
      active?: boolean;
    };
    const validRoles: AppRole[] = ['foreman', 'manager', 'purchaser', 'executive', 'admin'];

    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(users).where(eq(users.id, id)).limit(1);
      if (!before) return null;

      if (before.id === req.dbUser!.id && active === false) {
        throw new Error('SELF_DEACTIVATE');
      }

      const [after] = await tx
        .update(users)
        .set({
          fullName: fullName !== undefined ? fullName.trim() : before.fullName,
          role: role && validRoles.includes(role) ? role : before.role,
          active: active !== undefined ? Boolean(active) : before.active,
          updatedAt: new Date(),
        })
        .where(eq(users.id, id))
        .returning();

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'UPDATE_USER',
        tableName: 'users',
        recordId: id,
        before,
        after,
      });
      return after;
    });

    if (!updated) return res.status(404).json({ error: 'ไม่พบผู้ใช้' });
    res.json(updated);
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'SELF_DEACTIVATE') {
      return res.status(400).json({ error: 'ไม่สามารถปิดการใช้งานบัญชีของตนเองได้' });
    }
    console.error('Error updating user:', err);
    res.status(500).json({ error: 'ไม่สามารถแก้ไขผู้ใช้ได้' });
  }
});

// Settings (Admin only)
router.put('/settings', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const { approvalLimit, overheadDefault } = req.body as {
      approvalLimit?: number;
      overheadDefault?: number;
    };

    const result = await db.transaction(async (tx) => {
      const updates: Array<{ key: string; value: string }> = [];
      if (approvalLimit !== undefined) {
        const num = Number(approvalLimit);
        if (!Number.isFinite(num) || num < 0) {
          throw new Error('วงเงินอนุมัติต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป');
        }
        updates.push({ key: 'approval_limit', value: String(num) });
      }
      if (overheadDefault !== undefined) {
        const num = Number(overheadDefault);
        if (!Number.isFinite(num) || num < 0 || num > 100) {
          throw new Error('ค่าดำเนินการต้องอยู่ระหว่าง 0-100%');
        }
        updates.push({ key: 'overhead_default', value: String(num) });
      }

      for (const item of updates) {
        const [before] = await tx
          .select()
          .from(settings)
          .where(eq(settings.key, item.key))
          .limit(1);
        const [after] = await tx
          .insert(settings)
          .values({
            key: item.key,
            value: item.value,
            createdBy: req.dbUser!.id,
          })
          .onConflictDoUpdate({
            target: settings.key,
            set: {
              value: item.value,
              version: sql`${settings.version} + 1`,
              updatedAt: new Date(),
            },
          })
          .returning();
        await recordAudit(tx, {
          userId: req.dbUser!.id,
          action: 'UPDATE_SETTING',
          tableName: 'settings',
          recordId: after.id,
          before,
          after,
        });
      }

      return tx.select().from(settings);
    });

    res.json(result);
  } catch (err: unknown) {
    console.error('Error updating settings:', err);
    res.status(400).json({
      error: err instanceof Error ? err.message : 'ไม่สามารถบันทึกการตั้งค่าได้',
    });
  }
});

// Categories (Admin only)
router.post('/categories', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const name = String(req.body?.name ?? '').trim();
    if (!name) return res.status(400).json({ error: 'กรุณาระบุชื่อหมวดหมู่' });

    const [created] = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(categories)
        .values({ name, createdBy: req.dbUser!.id })
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'CREATE_CATEGORY',
        tableName: 'categories',
        recordId: row.id,
        after: row,
      });
      return [row];
    });
    res.status(201).json(created);
  } catch (err) {
    console.error('Error creating category:', err);
    res.status(400).json({ error: 'ไม่สามารถเพิ่มหมวดหมู่ได้ (อาจมีชื่อซ้ำ)' });
  }
});

router.put('/categories/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const name = String(req.body?.name ?? '').trim();
    if (!name) return res.status(400).json({ error: 'กรุณาระบุชื่อหมวดหมู่' });

    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(categories).where(eq(categories.id, id)).limit(1);
      if (!before) return null;
      const [after] = await tx
        .update(categories)
        .set({ name, updatedAt: new Date() })
        .where(eq(categories.id, id))
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'UPDATE_CATEGORY',
        tableName: 'categories',
        recordId: id,
        before,
        after,
      });
      return after;
    });
    if (!updated) return res.status(404).json({ error: 'ไม่พบหมวดหมู่' });
    res.json(updated);
  } catch (err) {
    console.error('Error updating category:', err);
    res.status(400).json({ error: 'ไม่สามารถแก้ไขหมวดหมู่ได้ (อาจมีชื่อซ้ำ)' });
  }
});

router.delete('/categories/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const deleted = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(categories).where(eq(categories.id, id)).limit(1);
      if (!before) return null;
      await tx
        .update(materials)
        .set({ categoryId: null, updatedAt: new Date() })
        .where(eq(materials.categoryId, id));
      await tx.delete(categories).where(eq(categories.id, id));
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'DELETE_CATEGORY',
        tableName: 'categories',
        recordId: id,
        before,
      });
      return before;
    });
    if (!deleted) return res.status(404).json({ error: 'ไม่พบหมวดหมู่' });
    res.json({ ok: true });
  } catch (err) {
    console.error('Error deleting category:', err);
    res.status(500).json({ error: 'ไม่สามารถลบหมวดหมู่ได้' });
  }
});

// Materials (Admin only) - Rule 1: Opening stock creates stock_movements
router.post('/materials', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const { code, name, unit, categoryId, stdPrice, reorderPoint, openingStock } = req.body as {
      code?: string;
      name?: string;
      unit?: string;
      categoryId?: string | null;
      stdPrice?: number;
      reorderPoint?: number;
      openingStock?: number;
    };

    if (!code?.trim() || !name?.trim() || !unit?.trim()) {
      return res.status(400).json({ error: 'กรุณากรอกรหัสวัสดุ ชื่อวัสดุ และหน่วยนับ' });
    }

    const opening = Number(openingStock ?? 0);
    if (!Number.isFinite(opening) || opening < 0) {
      return res.status(400).json({ error: 'สต๊อกตั้งต้นต้องไม่ติดลบ' });
    }

    const created = await db.transaction(async (tx) => {
      const [mat] = await tx
        .insert(materials)
        .values({
          code: code.trim(),
          name: name.trim(),
          unit: unit.trim(),
          categoryId: categoryId || null,
          stdPrice: String(Number(stdPrice ?? 0).toFixed(2)),
          reorderPoint: String(Number(reorderPoint ?? 0).toFixed(2)),
          openingStock: String(opening.toFixed(2)),
          active: true,
          createdBy: req.dbUser!.id,
        })
        .returning();

      if (opening > 0) {
        await tx.insert(stockMovements).values({
          materialId: mat.id,
          type: 'opening',
          qty: String(opening.toFixed(4)),
          refType: 'material_opening',
          refId: mat.id,
          note: 'สต๊อกตั้งต้น',
          createdBy: req.dbUser!.id,
        });
      }

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'CREATE_MATERIAL',
        tableName: 'materials',
        recordId: mat.id,
        after: mat,
      });
      return mat;
    });

    res.status(201).json(created);
  } catch (err) {
    console.error('Error creating material:', err);
    res.status(400).json({ error: 'ไม่สามารถเพิ่มวัสดุได้ (รหัสวัสดุอาจซ้ำ)' });
  }
});

router.put('/materials/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { code, name, unit, categoryId, stdPrice, reorderPoint, active, version } = req.body as {
      code?: string;
      name?: string;
      unit?: string;
      categoryId?: string | null;
      stdPrice?: number;
      reorderPoint?: number;
      active?: boolean;
      version?: number;
    };

    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(materials).where(eq(materials.id, id)).limit(1);
      if (!before) return { notFound: true as const };

      if (version !== undefined && before.version !== version) {
        return { conflict: true as const };
      }

      const [after] = await tx
        .update(materials)
        .set({
          code: code !== undefined ? code.trim() : before.code,
          name: name !== undefined ? name.trim() : before.name,
          unit: unit !== undefined ? unit.trim() : before.unit,
          categoryId: categoryId !== undefined ? categoryId || null : before.categoryId,
          stdPrice:
            stdPrice !== undefined ? String(Number(stdPrice).toFixed(2)) : before.stdPrice,
          reorderPoint:
            reorderPoint !== undefined
              ? String(Number(reorderPoint).toFixed(2))
              : before.reorderPoint,
          active: active !== undefined ? Boolean(active) : before.active,
          version: before.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(materials.id, id), eq(materials.version, before.version)))
        .returning();

      if (!after) return { conflict: true as const };

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'UPDATE_MATERIAL',
        tableName: 'materials',
        recordId: id,
        before,
        after,
      });

      return { data: after };
    });

    if ('notFound' in updated) return res.status(404).json({ error: 'ไม่พบวัสดุ' });
    if ('conflict' in updated) {
      return res.status(409).json({
        error: 'ข้อมูลวัสดุถูกแก้ไขโดยผู้อื่นแล้ว กรุณารีเฟรชและลองใหม่',
      });
    }
    res.json(updated.data);
  } catch (err) {
    console.error('Error updating material:', err);
    res.status(400).json({ error: 'ไม่สามารถแก้ไขข้อมูลวัสดุได้' });
  }
});

router.delete('/materials/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(materials).where(eq(materials.id, id)).limit(1);
      if (!before) return { status: 404 as const, error: 'ไม่พบวัสดุ' };

      const [hasPr, hasPo, hasGr, hasIss, hasBoq, movs] = await Promise.all([
        tx.select({ id: prItems.id }).from(prItems).where(eq(prItems.materialId, id)).limit(1),
        tx.select({ id: poItems.id }).from(poItems).where(eq(poItems.materialId, id)).limit(1),
        tx.select({ id: grItems.id }).from(grItems).where(eq(grItems.materialId, id)).limit(1),
        tx.select({ id: issueItems.id }).from(issueItems).where(eq(issueItems.materialId, id)).limit(1),
        tx.select({ id: boqLines.id }).from(boqLines).where(eq(boqLines.materialId, id)).limit(1),
        tx.select().from(stockMovements).where(eq(stockMovements.materialId, id)),
      ]);

      const hasNonOpeningMovements = movs.some((m) => m.type !== 'opening');
      if (
        hasPr.length > 0 ||
        hasPo.length > 0 ||
        hasGr.length > 0 ||
        hasIss.length > 0 ||
        hasBoq.length > 0 ||
        hasNonOpeningMovements
      ) {
        return {
          status: 409 as const,
          error:
            'วัสดุนี้ถูกใช้งานในเอกสาร PR/PO/รับของ/เบิกใช้/BOQ แล้ว ไม่สามารถลบถาวรได้ กรุณาใช้ "ปิดใช้งาน" แทน',
        };
      }

      await tx.delete(stockMovements).where(eq(stockMovements.materialId, id));
      await tx.delete(materials).where(eq(materials.id, id));
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'DELETE_MATERIAL',
        tableName: 'materials',
        recordId: id,
        before,
      });
      return { status: 200 as const };
    });

    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    res.json({ ok: true });
  } catch (err) {
    console.error('Error deleting material:', err);
    res.status(500).json({ error: 'ไม่สามารถลบวัสดุได้' });
  }
});

// Stock Adjustment (Admin only) - Rule 1: Always via stock_movements, never edit stock directly
router.post('/materials/:id/adjust', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const materialId = String(req.params.id);
    const { deltaQty, note } = req.body as { deltaQty?: number; note?: string };
    const qty = Number(deltaQty);
    if (!Number.isFinite(qty) || qty === 0) {
      return res.status(400).json({ error: 'กรุณาระบุจำนวนปรับยอดที่ไม่ใช่ 0' });
    }
    if (!note?.trim()) {
      return res.status(400).json({ error: 'กรุณาระบุเหตุผลในการปรับยอดสต๊อก' });
    }

    const movement = await db.transaction(async (tx) => {
      const locked = await tx.execute<{ id: string }>(
        sql`SELECT id FROM materials WHERE id = ${materialId} FOR UPDATE`
      );
      if (locked.rows.length === 0) {
        throw new Error('NOT_FOUND');
      }

      const [stockRow] = await tx
        .select({ currentStock: materialStockView.currentStock })
        .from(materialStockView)
        .where(eq(materialStockView.materialId, materialId));
      const current = Number(stockRow?.currentStock ?? 0);
      if (current + qty < 0) {
        throw new Error(`ADJUST_NEGATIVE:${current}`);
      }

      const [mov] = await tx
        .insert(stockMovements)
        .values({
          materialId,
          type: 'adjust',
          qty: String(qty.toFixed(4)),
          refType: 'manual_adjust',
          refId: materialId,
          note: note.trim(),
          createdBy: req.dbUser!.id,
        })
        .returning();

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'ADJUST_STOCK',
        tableName: 'stock_movements',
        recordId: mov.id,
        before: { currentStock: current },
        after: { movement: mov, newStock: current + qty },
      });
      return mov;
    });

    res.status(201).json(movement);
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      return res.status(404).json({ error: 'ไม่พบรายการวัสดุ' });
    }
    if (err instanceof Error && err.message.startsWith('ADJUST_NEGATIVE:')) {
      const curr = err.message.split(':')[1];
      return res.status(400).json({ error: `ปรับลดไม่ได้ ยอดคงเหลือปัจจุบันคือ ${curr}` });
    }
    console.error('Error adjusting stock:', err);
    res.status(500).json({ error: 'ไม่สามารถปรับยอดสต๊อกได้' });
  }
});

// Suppliers (Admin & Purchaser)
router.post('/suppliers', requireRoles(['admin', 'purchaser']), async (req: AuthRequest, res) => {
  try {
    const { name, phone, taxId, address, note } = req.body as Record<string, string>;
    if (!name?.trim()) return res.status(400).json({ error: 'กรุณาระบุชื่อร้านค้า' });

    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(suppliers)
        .values({
          name: name.trim(),
          phone: phone?.trim() || '',
          taxId: taxId?.trim() || '',
          address: address?.trim() || '',
          note: note?.trim() || '',
          active: true,
          createdBy: req.dbUser!.id,
        })
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'CREATE_SUPPLIER',
        tableName: 'suppliers',
        recordId: row.id,
        after: row,
      });
      return row;
    });
    res.status(201).json(created);
  } catch (err) {
    console.error('Error creating supplier:', err);
    res.status(500).json({ error: 'ไม่สามารถเพิ่มร้านค้าได้' });
  }
});

router.put('/suppliers/:id', requireRoles(['admin', 'purchaser']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { name, phone, taxId, address, note, active } = req.body as {
      name?: string;
      phone?: string;
      taxId?: string;
      address?: string;
      note?: string;
      active?: boolean;
    };

    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
      if (!before) return null;
      const [after] = await tx
        .update(suppliers)
        .set({
          name: name !== undefined ? name.trim() : before.name,
          phone: phone !== undefined ? phone.trim() : before.phone,
          taxId: taxId !== undefined ? taxId.trim() : before.taxId,
          address: address !== undefined ? address.trim() : before.address,
          note: note !== undefined ? note.trim() : before.note,
          active: active !== undefined ? Boolean(active) : before.active,
          updatedAt: new Date(),
        })
        .where(eq(suppliers.id, id))
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'UPDATE_SUPPLIER',
        tableName: 'suppliers',
        recordId: id,
        before,
        after,
      });
      return after;
    });
    if (!updated) return res.status(404).json({ error: 'ไม่พบร้านค้า' });
    res.json(updated);
  } catch (err) {
    console.error('Error updating supplier:', err);
    res.status(500).json({ error: 'ไม่สามารถแก้ไขร้านค้าได้' });
  }
});

router.delete(
  '/suppliers/:id',
  requireRoles(['admin', 'purchaser']),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      const result = await db.transaction(async (tx) => {
        const [before] = await tx.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
        if (!before) return { status: 404 as const, error: 'ไม่พบร้านค้า' };

        const pos = await tx
          .select({ id: purchaseOrders.id })
          .from(purchaseOrders)
          .where(eq(purchaseOrders.supplierId, id))
          .limit(1);
        if (pos.length > 0) {
          return {
            status: 409 as const,
            error: 'ร้านค้านี้มีใบสั่งซื้อ (PO) อ้างอิงอยู่ ไม่สามารถลบถาวรได้ กรุณาปิดใช้งานแทน',
          };
        }

        await tx.delete(suppliers).where(eq(suppliers.id, id));
        await recordAudit(tx, {
          userId: req.dbUser!.id,
          action: 'DELETE_SUPPLIER',
          tableName: 'suppliers',
          recordId: id,
          before,
        });
        return { status: 200 as const };
      });
      if (result.status !== 200) return res.status(result.status).json({ error: result.error });
      res.json({ ok: true });
    } catch (err) {
      console.error('Error deleting supplier:', err);
      res.status(500).json({ error: 'ไม่สามารถลบร้านค้าได้' });
    }
  }
);

// Phases (Admin only)
router.post('/phases', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const { seq, name } = req.body as { seq?: number; name?: string };
    if (!seq || !name?.trim()) {
      return res.status(400).json({ error: 'กรุณาระบุลำดับงวดและชื่องวดงาน' });
    }
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(phases)
        .values({ seq: Number(seq), name: name.trim(), createdBy: req.dbUser!.id })
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'CREATE_PHASE',
        tableName: 'phases',
        recordId: row.id,
        after: row,
      });
      return row;
    });
    res.status(201).json(created);
  } catch (err) {
    console.error('Error creating phase:', err);
    res.status(400).json({ error: 'ไม่สามารถเพิ่มงวดงานได้ (ลำดับงวดอาจซ้ำ)' });
  }
});

router.put('/phases/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { seq, name } = req.body as { seq?: number; name?: string };
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(phases).where(eq(phases.id, id)).limit(1);
      if (!before) return null;
      const [after] = await tx
        .update(phases)
        .set({
          seq: seq !== undefined ? Number(seq) : before.seq,
          name: name !== undefined ? name.trim() : before.name,
          updatedAt: new Date(),
        })
        .where(eq(phases.id, id))
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'UPDATE_PHASE',
        tableName: 'phases',
        recordId: id,
        before,
        after,
      });
      return after;
    });
    if (!updated) return res.status(404).json({ error: 'ไม่พบงวดงาน' });
    res.json(updated);
  } catch (err) {
    console.error('Error updating phase:', err);
    res.status(400).json({ error: 'ไม่สามารถแก้ไขงวดงานได้' });
  }
});

router.delete('/phases/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(phases).where(eq(phases.id, id)).limit(1);
      if (!before) return { status: 404 as const, error: 'ไม่พบงวดงาน' };

      const [hasBoq, hasPr, hasIss] = await Promise.all([
        tx.select({ id: boqLines.id }).from(boqLines).where(eq(boqLines.phaseId, id)).limit(1),
        tx
          .select({ id: purchaseRequests.id })
          .from(purchaseRequests)
          .where(eq(purchaseRequests.phaseId, id))
          .limit(1),
        tx.select({ id: issues.id }).from(issues).where(eq(issues.phaseId, id)).limit(1),
      ]);
      if (hasBoq.length > 0 || hasPr.length > 0 || hasIss.length > 0) {
        return {
          status: 409 as const,
          error: 'งวดงานนี้ถูกอ้างอิงใน BOQ / PR / ใบเบิกใช้แล้ว ไม่สามารถลบได้',
        };
      }

      await tx.delete(phases).where(eq(phases.id, id));
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'DELETE_PHASE',
        tableName: 'phases',
        recordId: id,
        before,
      });
      return { status: 200 as const };
    });
    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    res.json({ ok: true });
  } catch (err) {
    console.error('Error deleting phase:', err);
    res.status(500).json({ error: 'ไม่สามารถลบงวดงานได้' });
  }
});

// Projects (Admin only)
router.post('/projects', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const { name, location } = req.body as { name?: string; location?: string };
    if (!name?.trim()) return res.status(400).json({ error: 'กรุณาระบุชื่อโครงการ' });
    const [created] = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(projects)
        .values({
          name: name.trim(),
          location: location?.trim() || '',
          createdBy: req.dbUser!.id,
        })
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'CREATE_PROJECT',
        tableName: 'projects',
        recordId: row.id,
        after: row,
      });
      return [row];
    });
    res.status(201).json(created);
  } catch (err) {
    console.error('Error creating project:', err);
    res.status(500).json({ error: 'ไม่สามารถเพิ่มโครงการได้' });
  }
});

router.put('/projects/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { name, location, active } = req.body as {
      name?: string;
      location?: string;
      active?: boolean;
    };
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (!before) return null;
      const [after] = await tx
        .update(projects)
        .set({
          name: name !== undefined ? name.trim() : before.name,
          location: location !== undefined ? location.trim() : before.location,
          active: active !== undefined ? Boolean(active) : before.active,
          updatedAt: new Date(),
        })
        .where(eq(projects.id, id))
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'UPDATE_PROJECT',
        tableName: 'projects',
        recordId: id,
        before,
        after,
      });
      return after;
    });
    if (!updated) return res.status(404).json({ error: 'ไม่พบโครงการ' });
    res.json(updated);
  } catch (err) {
    console.error('Error updating project:', err);
    res.status(400).json({ error: 'ไม่สามารถแก้ไขโครงการได้' });
  }
});

router.delete('/projects/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (!before) return { status: 404 as const, error: 'ไม่พบโครงการ' };
      const linkedPlots = await tx
        .select({ id: plots.id })
        .from(plots)
        .where(eq(plots.projectId, id))
        .limit(1);
      if (linkedPlots.length > 0) {
        return {
          status: 409 as const,
          error: 'โครงการนี้มีแปลงบ้านผูกอยู่ ไม่สามารถลบได้ กรุณาลบหรือย้ายแปลงบ้านก่อน',
        };
      }
      await tx.delete(projects).where(eq(projects.id, id));
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'DELETE_PROJECT',
        tableName: 'projects',
        recordId: id,
        before,
      });
      return { status: 200 as const };
    });
    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    res.json({ ok: true });
  } catch (err) {
    console.error('Error deleting project:', err);
    res.status(500).json({ error: 'ไม่สามารถลบโครงการได้' });
  }
});

// House Types (Admin only)
router.post('/house-types', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const { name, overheadPct } = req.body as { name?: string; overheadPct?: number };
    if (!name?.trim()) return res.status(400).json({ error: 'กรุณาระบุชื่อแบบบ้าน (Type)' });
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(houseTypes)
        .values({
          name: name.trim(),
          overheadPct: String(Number(overheadPct ?? 15).toFixed(2)),
          currentVersion: 1,
          createdBy: req.dbUser!.id,
        })
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'CREATE_HOUSE_TYPE',
        tableName: 'house_types',
        recordId: row.id,
        after: row,
      });
      return row;
    });
    res.status(201).json(created);
  } catch (err) {
    console.error('Error creating house type:', err);
    res.status(400).json({ error: 'ไม่สามารถเพิ่ม Type บ้านได้ (ชื่ออาจซ้ำ)' });
  }
});

router.put('/house-types/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { name, overheadPct } = req.body as { name?: string; overheadPct?: number };
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(houseTypes).where(eq(houseTypes.id, id)).limit(1);
      if (!before) return null;
      const [after] = await tx
        .update(houseTypes)
        .set({
          name: name !== undefined ? name.trim() : before.name,
          overheadPct:
            overheadPct !== undefined
              ? String(Number(overheadPct).toFixed(2))
              : before.overheadPct,
          updatedAt: new Date(),
        })
        .where(eq(houseTypes.id, id))
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'UPDATE_HOUSE_TYPE',
        tableName: 'house_types',
        recordId: id,
        before,
        after,
      });
      return after;
    });
    if (!updated) return res.status(404).json({ error: 'ไม่พบ Type บ้าน' });
    res.json(updated);
  } catch (err) {
    console.error('Error updating house type:', err);
    res.status(400).json({ error: 'ไม่สามารถแก้ไข Type บ้านได้' });
  }
});

router.delete('/house-types/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(houseTypes).where(eq(houseTypes.id, id)).limit(1);
      if (!before) return { status: 404 as const, error: 'ไม่พบ Type บ้าน' };

      const linkedPlots = await tx
        .select({ id: plots.id })
        .from(plots)
        .where(eq(plots.houseTypeId, id))
        .limit(1);
      if (linkedPlots.length > 0) {
        return {
          status: 409 as const,
          error: 'Type บ้านนี้มีแปลงบ้านใช้งานอยู่ ไม่สามารถลบได้',
        };
      }

      await tx.delete(boqLines).where(eq(boqLines.houseTypeId, id));
      await tx.delete(boqVersions).where(eq(boqVersions.houseTypeId, id));
      await tx.delete(houseTypes).where(eq(houseTypes.id, id));
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'DELETE_HOUSE_TYPE',
        tableName: 'house_types',
        recordId: id,
        before,
      });
      return { status: 200 as const };
    });
    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    res.json({ ok: true });
  } catch (err) {
    console.error('Error deleting house type:', err);
    res.status(500).json({ error: 'ไม่สามารถลบ Type บ้านได้' });
  }
});

// Plots (Admin only)
router.post('/plots', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const { name, houseTypeId, projectId } = req.body as {
      name?: string;
      houseTypeId?: string;
      projectId?: string | null;
    };
    if (!name?.trim() || !houseTypeId) {
      return res.status(400).json({ error: 'กรุณาระบุชื่อแปลง และ Type บ้าน' });
    }
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(plots)
        .values({
          name: name.trim(),
          houseTypeId,
          projectId: projectId || null,
          active: true,
          createdBy: req.dbUser!.id,
        })
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'CREATE_PLOT',
        tableName: 'plots',
        recordId: row.id,
        after: row,
      });
      return row;
    });
    res.status(201).json(created);
  } catch (err) {
    console.error('Error creating plot:', err);
    res.status(400).json({ error: 'ไม่สามารถเพิ่มแปลงบ้านได้ (ชื่อแปลงอาจซ้ำ)' });
  }
});

router.put('/plots/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { name, houseTypeId, projectId, active } = req.body as {
      name?: string;
      houseTypeId?: string;
      projectId?: string | null;
      active?: boolean;
    };
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(plots).where(eq(plots.id, id)).limit(1);
      if (!before) return null;
      const [after] = await tx
        .update(plots)
        .set({
          name: name !== undefined ? name.trim() : before.name,
          houseTypeId: houseTypeId ?? before.houseTypeId,
          projectId: projectId !== undefined ? projectId || null : before.projectId,
          active: active !== undefined ? Boolean(active) : before.active,
          updatedAt: new Date(),
        })
        .where(eq(plots.id, id))
        .returning();
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'UPDATE_PLOT',
        tableName: 'plots',
        recordId: id,
        before,
        after,
      });
      return after;
    });
    if (!updated) return res.status(404).json({ error: 'ไม่พบแปลงบ้าน' });
    res.json(updated);
  } catch (err) {
    console.error('Error updating plot:', err);
    res.status(400).json({ error: 'ไม่สามารถแก้ไขแปลงบ้านได้' });
  }
});

router.delete('/plots/:id', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(plots).where(eq(plots.id, id)).limit(1);
      if (!before) return { status: 404 as const, error: 'ไม่พบแปลงบ้าน' };

      const [hasPr, hasIss] = await Promise.all([
        tx
          .select({ id: purchaseRequests.id })
          .from(purchaseRequests)
          .where(eq(purchaseRequests.plotId, id))
          .limit(1),
        tx.select({ id: issues.id }).from(issues).where(eq(issues.plotId, id)).limit(1),
      ]);
      if (hasPr.length > 0 || hasIss.length > 0) {
        return {
          status: 409 as const,
          error: 'แปลงบ้านนี้มีเอกสาร PR หรือใบเบิกใช้แล้ว ไม่สามารถลบถาวรได้ กรุณาปิดใช้งานแทน',
        };
      }

      await tx.delete(plots).where(eq(plots.id, id));
      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'DELETE_PLOT',
        tableName: 'plots',
        recordId: id,
        before,
      });
      return { status: 200 as const };
    });
    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    res.json({ ok: true });
  } catch (err) {
    console.error('Error deleting plot:', err);
    res.status(500).json({ error: 'ไม่สามารถลบแปลงบ้านได้' });
  }
});

// Bulk CSV/XLSX Import for Materials, Suppliers, and Opening Stock (Section 10)
router.post('/import/master', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const { kind, rows } = req.body as {
      kind: 'materials' | 'suppliers' | 'opening_stock';
      rows: Array<Record<string, unknown>>;
    };
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'ไม่มีข้อมูลสำหรับนำเข้า' });
    }

    const summary = await db.transaction(async (tx) => {
      let inserted = 0;
      let updated = 0;

      if (kind === 'suppliers') {
        for (const r of rows) {
          const name = String(r.name ?? '').trim();
          if (!name) continue;
          await tx.insert(suppliers).values({
            name,
            phone: String(r.phone ?? '').trim(),
            taxId: String(r.taxId ?? '').trim(),
            address: String(r.address ?? '').trim(),
            note: String(r.note ?? '').trim(),
            createdBy: req.dbUser!.id,
          });
          inserted++;
        }
      } else if (kind === 'materials') {
        const existingCats = await tx.select().from(categories);
        const catByName = new Map(existingCats.map((c) => [c.name.toLowerCase(), c.id]));

        for (const r of rows) {
          const code = String(r.code ?? '').trim();
          const name = String(r.name ?? '').trim();
          const unit = String(r.unit ?? 'หน่วย').trim() || 'หน่วย';
          if (!code || !name) continue;

          let catId: string | null = null;
          const catName = String(r.category ?? '').trim();
          if (catName) {
            const found = catByName.get(catName.toLowerCase());
            if (found) {
              catId = found;
            } else {
              const [newCat] = await tx
                .insert(categories)
                .values({ name: catName, createdBy: req.dbUser!.id })
                .returning();
              catByName.set(catName.toLowerCase(), newCat.id);
              catId = newCat.id;
            }
          }

          const opening = Math.max(0, Number(r.openingStock ?? 0) || 0);
          const stdPrice = Math.max(0, Number(r.stdPrice ?? 0) || 0);
          const reorderPoint = Math.max(0, Number(r.reorderPoint ?? 0) || 0);

          const existingMat = await tx
            .select()
            .from(materials)
            .where(eq(materials.code, code))
            .limit(1);

          if (existingMat.length > 0) {
            await tx
              .update(materials)
              .set({
                name,
                unit,
                categoryId: catId ?? existingMat[0].categoryId,
                stdPrice: String(stdPrice.toFixed(2)),
                reorderPoint: String(reorderPoint.toFixed(2)),
                version: existingMat[0].version + 1,
                updatedAt: new Date(),
              })
              .where(eq(materials.id, existingMat[0].id));
            updated++;
          } else {
            const [mat] = await tx
              .insert(materials)
              .values({
                code,
                name,
                unit,
                categoryId: catId,
                stdPrice: String(stdPrice.toFixed(2)),
                reorderPoint: String(reorderPoint.toFixed(2)),
                openingStock: String(opening.toFixed(2)),
                createdBy: req.dbUser!.id,
              })
              .returning();
            if (opening > 0) {
              await tx.insert(stockMovements).values({
                materialId: mat.id,
                type: 'opening',
                qty: String(opening.toFixed(4)),
                refType: 'import_opening',
                refId: mat.id,
                note: 'นำเข้าสต๊อกตั้งต้นจากไฟล์',
                createdBy: req.dbUser!.id,
              });
            }
            inserted++;
          }
        }
      } else if (kind === 'opening_stock') {
        const allMats = await tx.select().from(materials);
        const byCode = new Map(allMats.map((m) => [m.code.toLowerCase(), m]));
        for (const r of rows) {
          const code = String(r.code ?? '').trim().toLowerCase();
          const qty = Number(r.qty ?? 0);
          const mat = byCode.get(code);
          if (!mat || !Number.isFinite(qty) || qty === 0) continue;

          await tx.insert(stockMovements).values({
            materialId: mat.id,
            type: qty > 0 ? 'opening' : 'adjust',
            qty: String(qty.toFixed(4)),
            refType: 'import_stock',
            refId: mat.id,
            note: String(r.note ?? 'นำเข้าสต๊อกตั้งต้น CSV/XLSX'),
            createdBy: req.dbUser!.id,
          });
          inserted++;
        }
      }

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: `IMPORT_${kind.toUpperCase()}`,
        tableName: kind,
        recordId: 'bulk',
        after: { inserted, updated, rowCount: rows.length },
      });

      return { inserted, updated };
    });

    res.json(summary);
  } catch (err) {
    console.error('Error importing master rows:', err);
    res.status(500).json({ error: 'เกิดข้อผิดพลาดในการนำเข้าข้อมูล' });
  }
});

// BOQ View (All roles can view; returns current version + history versions)
router.get('/boq/:houseTypeId', async (req: AuthRequest, res) => {
  try {
    const houseTypeId = String(req.params.houseTypeId);
    const versionIdQuery = req.query.versionId ? String(req.query.versionId) : null;

    const [ht] = await db
      .select()
      .from(houseTypes)
      .where(eq(houseTypes.id, houseTypeId))
      .limit(1);
    if (!ht) return res.status(404).json({ error: 'ไม่พบ Type บ้าน' });

    const versions = await db
      .select()
      .from(boqVersions)
      .where(eq(boqVersions.houseTypeId, houseTypeId))
      .orderBy(desc(boqVersions.versionNo));

    const targetVersion = versionIdQuery
      ? versions.find((v) => v.id === versionIdQuery)
      : versions.find((v) => v.isCurrent) ?? versions[0];

    const lines = targetVersion
      ? await db
          .select()
          .from(boqLines)
          .where(
            and(
              eq(boqLines.houseTypeId, houseTypeId),
              eq(boqLines.boqVersionId, targetVersion.id)
            )
          )
          .orderBy(asc(boqLines.seq))
      : await db
          .select()
          .from(boqLines)
          .where(eq(boqLines.houseTypeId, houseTypeId))
          .orderBy(asc(boqLines.seq));

    res.json({
      houseType: ht,
      versions,
      activeVersion: targetVersion ?? null,
      lines: lines.map((l) => ({
        ...l,
        qty: Number(l.qty),
        matPrice: Number(l.matPrice),
        laborPrice: Number(l.laborPrice),
      })),
    });
  } catch (err) {
    console.error('Error loading BOQ:', err);
    res.status(500).json({ error: 'ไม่สามารถโหลดข้อมูล BOQ ได้' });
  }
});

// BOQ Save / Import with Versioning (Admin only - Rule 10)
router.post('/boq/:houseTypeId/save', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const houseTypeId = String(req.params.houseTypeId);
    const { overheadPct, note, lines, autoCreateMaterials } = req.body as {
      overheadPct?: number;
      note?: string;
      autoCreateMaterials?: boolean;
      lines: Array<{
        groupName: string;
        itemName: string;
        materialId?: string | null;
        unit: string;
        qty: number;
        matPrice: number;
        laborPrice: number;
        phaseId?: string | null;
      }>;
    };

    if (!Array.isArray(lines)) {
      return res.status(400).json({ error: 'รูปแบบรายการ BOQ ไม่ถูกต้อง' });
    }

    const saved = await db.transaction(async (tx) => {
      const [ht] = await tx
        .select()
        .from(houseTypes)
        .where(eq(houseTypes.id, houseTypeId))
        .limit(1);
      if (!ht) throw new Error('HOUSE_TYPE_NOT_FOUND');

      const existingMats = await tx.select().from(materials);
      const matByName = new Map(existingMats.map((m) => [m.name.trim().toLowerCase(), m]));
      let matSeqCounter = existingMats.length + 1;

      const resolvedLines: Array<{
        groupName: string;
        itemName: string;
        materialId: string | null;
        unit: string;
        qty: number;
        matPrice: number;
        laborPrice: number;
        phaseId: string | null;
      }> = [];

      let totalMat = 0;
      let totalLabor = 0;
      let createdMaterialsCount = 0;

      for (const l of lines) {
        const qty = Number(l.qty ?? 0);
        const matPrice = Number(l.matPrice ?? 0);
        const laborPrice = Number(l.laborPrice ?? 0);
        if (!l.itemName?.trim() || qty <= 0) continue;

        let materialId = l.materialId || null;
        if (!materialId && matPrice > 0) {
          const matched = matByName.get(l.itemName.trim().toLowerCase());
          if (matched) {
            materialId = matched.id;
          } else if (autoCreateMaterials) {
            const generatedCode = `MAT-${String(matSeqCounter++).padStart(4, '0')}`;
            const [newMat] = await tx
              .insert(materials)
              .values({
                code: generatedCode,
                name: l.itemName.trim(),
                unit: l.unit?.trim() || 'หน่วย',
                stdPrice: String(matPrice.toFixed(2)),
                reorderPoint: '0',
                openingStock: '0',
                active: true,
                createdBy: req.dbUser!.id,
              })
              .returning();
            matByName.set(newMat.name.toLowerCase(), newMat);
            materialId = newMat.id;
            createdMaterialsCount++;
          }
        }

        totalMat += qty * matPrice;
        totalLabor += qty * laborPrice;

        resolvedLines.push({
          groupName: l.groupName?.trim() || 'ทั่วไป',
          itemName: l.itemName.trim(),
          materialId,
          unit: l.unit?.trim() || 'หน่วย',
          qty,
          matPrice,
          laborPrice,
          phaseId: l.phaseId || null,
        });
      }

      const ohPct = overheadPct !== undefined ? Number(overheadPct) : Number(ht.overheadPct);
      const baseCost = totalMat + totalLabor;
      const grandTotal = baseCost + baseCost * (ohPct / 100);

      // Compute next version number
      const prevVersions = await tx
        .select()
        .from(boqVersions)
        .where(eq(boqVersions.houseTypeId, houseTypeId))
        .orderBy(desc(boqVersions.versionNo));
      const nextVersionNo = (prevVersions[0]?.versionNo ?? 0) + 1;

      if (prevVersions.length > 0) {
        await tx
          .update(boqVersions)
          .set({ isCurrent: false })
          .where(eq(boqVersions.houseTypeId, houseTypeId));
      }

      const [newVersion] = await tx
        .insert(boqVersions)
        .values({
          houseTypeId,
          versionNo: nextVersionNo,
          overheadPct: String(ohPct.toFixed(2)),
          totalMat: String(totalMat.toFixed(2)),
          totalLabor: String(totalLabor.toFixed(2)),
          grandTotal: String(grandTotal.toFixed(2)),
          note: note?.trim() || `เวอร์ชัน ${nextVersionNo}`,
          isCurrent: true,
          createdBy: req.dbUser!.id,
        })
        .returning();

      await tx
        .update(houseTypes)
        .set({
          overheadPct: String(ohPct.toFixed(2)),
          currentVersion: nextVersionNo,
          updatedAt: new Date(),
        })
        .where(eq(houseTypes.id, houseTypeId));

      if (resolvedLines.length > 0) {
        await tx.insert(boqLines).values(
          resolvedLines.map((rl, idx) => ({
            houseTypeId,
            boqVersionId: newVersion.id,
            groupName: rl.groupName,
            itemName: rl.itemName,
            materialId: rl.materialId,
            unit: rl.unit,
            qty: String(rl.qty.toFixed(4)),
            matPrice: String(rl.matPrice.toFixed(2)),
            laborPrice: String(rl.laborPrice.toFixed(2)),
            phaseId: rl.phaseId,
            seq: idx + 1,
            createdBy: req.dbUser!.id,
          }))
        );
      }

      await recordAudit(tx, {
        userId: req.dbUser!.id,
        action: 'SAVE_BOQ_VERSION',
        tableName: 'boq_versions',
        recordId: newVersion.id,
        after: {
          versionNo: nextVersionNo,
          lineCount: resolvedLines.length,
          totalMat,
          totalLabor,
          grandTotal,
          createdMaterialsCount,
        },
      });

      return {
        version: newVersion,
        totalMat,
        totalLabor,
        grandTotal,
        lineCount: resolvedLines.length,
        createdMaterialsCount,
      };
    });

    res.status(201).json(saved);
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'HOUSE_TYPE_NOT_FOUND') {
      return res.status(404).json({ error: 'ไม่พบ Type บ้าน' });
    }
    console.error('Error saving BOQ:', err);
    res.status(500).json({ error: 'ไม่สามารถบันทึก BOQ ได้' });
  }
});

// Helper: Match material names for BOQ Excel preview before saving
router.post('/boq/match-materials', requireRoles(['admin']), async (req: AuthRequest, res) => {
  try {
    const names = (req.body?.names ?? []) as string[];
    const allMats = await db.select().from(materials).where(inArray(materials.active, [true]));
    const byName = new Map(allMats.map((m) => [m.name.trim().toLowerCase(), m]));

    const matches = names.map((name) => {
      const m = byName.get(String(name).trim().toLowerCase());
      return {
        itemName: name,
        materialId: m?.id ?? null,
        materialCode: m?.code ?? null,
        materialName: m?.name ?? null,
      };
    });
    res.json(matches);
  } catch (err) {
    console.error('Error matching BOQ materials:', err);
    res.status(500).json({ error: 'ไม่สามารถจับคู่วัสดุได้' });
  }
});

export default router;
