import { relations, eq, sql } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgSequence,
  pgTable,
  pgView,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// Roles enum matching Section 2 & 5 of specification
export const roleEnum = pgEnum('user_role', [
  'foreman',
  'manager',
  'purchaser',
  'executive',
  'admin',
]);

// Sequences for atomic sequential document numbering (Rule 3: never use max+1 in app code)
export const prDocSeq = pgSequence('pr_doc_seq', { startWith: 1, increment: 1 });
export const poDocSeq = pgSequence('po_doc_seq', { startWith: 1, increment: 1 });
export const grDocSeq = pgSequence('gr_doc_seq', { startWith: 1, increment: 1 });
export const issueDocSeq = pgSequence('issue_doc_seq', { startWith: 1, increment: 1 });

// 1. Users / Profiles
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  uid: text('uid').unique(),
  email: text('email').notNull().unique(),
  fullName: text('full_name').notNull(),
  role: roleEnum('role').notNull().default('foreman'),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 2. Categories
export const categories = pgTable('categories', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 3. Materials
export const materials = pgTable('materials', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  unit: text('unit').notNull(),
  categoryId: uuid('category_id').references(() => categories.id),
  stdPrice: numeric('std_price', { precision: 14, scale: 2 }).notNull().default('0'),
  reorderPoint: numeric('reorder_point', { precision: 14, scale: 2 }).notNull().default('0'),
  openingStock: numeric('opening_stock', { precision: 14, scale: 2 }).notNull().default('0'),
  active: boolean('active').notNull().default(true),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 4. Suppliers
export const suppliers = pgTable('suppliers', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  phone: text('phone').default(''),
  taxId: text('tax_id').default(''),
  address: text('address').default(''),
  note: text('note').default(''),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 5. Phases (งวดงาน 1..n, default 10, editable)
export const phases = pgTable('phases', {
  id: uuid('id').defaultRandom().primaryKey(),
  seq: integer('seq').notNull().unique(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 6. Projects
export const projects = pgTable('projects', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  location: text('location').default(''),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 7. House Types
export const houseTypes = pgTable('house_types', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull().unique(),
  overheadPct: numeric('overhead_pct', { precision: 5, scale: 2 }).notNull().default('15'),
  currentVersion: integer('current_version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 8. BOQ Versions (Rule 10: Admin edits BOQ and keeps version snapshots)
export const boqVersions = pgTable('boq_versions', {
  id: uuid('id').defaultRandom().primaryKey(),
  houseTypeId: uuid('house_type_id')
    .references(() => houseTypes.id)
    .notNull(),
  versionNo: integer('version_no').notNull(),
  overheadPct: numeric('overhead_pct', { precision: 5, scale: 2 }).notNull().default('15'),
  totalMat: numeric('total_mat', { precision: 14, scale: 2 }).notNull().default('0'),
  totalLabor: numeric('total_labor', { precision: 14, scale: 2 }).notNull().default('0'),
  grandTotal: numeric('grand_total', { precision: 14, scale: 2 }).notNull().default('0'),
  note: text('note').default(''),
  isCurrent: boolean('is_current').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 9. Plots (แปลง/บ้าน)
export const plots = pgTable('plots', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull().unique(),
  houseTypeId: uuid('house_type_id')
    .references(() => houseTypes.id)
    .notNull(),
  projectId: uuid('project_id').references(() => projects.id),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 10. BOQ Lines
export const boqLines = pgTable('boq_lines', {
  id: uuid('id').defaultRandom().primaryKey(),
  houseTypeId: uuid('house_type_id')
    .references(() => houseTypes.id)
    .notNull(),
  boqVersionId: uuid('boq_version_id').references(() => boqVersions.id),
  groupName: text('group_name').notNull(),
  itemName: text('item_name').notNull(),
  materialId: uuid('material_id').references(() => materials.id),
  unit: text('unit').notNull(),
  qty: numeric('qty', { precision: 14, scale: 4 }).notNull().default('0'),
  matPrice: numeric('mat_price', { precision: 14, scale: 2 }).notNull().default('0'),
  laborPrice: numeric('labor_price', { precision: 14, scale: 2 }).notNull().default('0'),
  phaseId: uuid('phase_id').references(() => phases.id),
  seq: integer('seq').notNull().default(0),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 11. Purchase Requests (PR)
export const purchaseRequests = pgTable('purchase_requests', {
  id: uuid('id').defaultRandom().primaryKey(),
  docNo: text('doc_no').notNull().unique(),
  plotId: uuid('plot_id').references(() => plots.id),
  phaseId: uuid('phase_id').references(() => phases.id),
  status: text('status').notNull().default('pending_approval'),
  // draft | pending_approval | pending_step2 | approved | po_issued | rejected | cancelled
  estTotal: numeric('est_total', { precision: 14, scale: 2 }).notNull().default('0'),
  needSteps: integer('need_steps').notNull().default(1),
  requestedBy: uuid('requested_by')
    .references(() => users.id)
    .notNull(),
  note: text('note').default(''),
  voidReason: text('void_reason'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 12. PR Items
export const prItems = pgTable('pr_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  prId: uuid('pr_id')
    .references(() => purchaseRequests.id, { onDelete: 'cascade' })
    .notNull(),
  materialId: uuid('material_id')
    .references(() => materials.id)
    .notNull(),
  qty: numeric('qty', { precision: 14, scale: 4 }).notNull(),
  estPrice: numeric('est_price', { precision: 14, scale: 2 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 13. Purchase Orders (PO)
export const purchaseOrders = pgTable('purchase_orders', {
  id: uuid('id').defaultRandom().primaryKey(),
  docNo: text('doc_no').notNull().unique(),
  prId: uuid('pr_id')
    .references(() => purchaseRequests.id)
    .notNull(),
  supplierId: uuid('supplier_id')
    .references(() => suppliers.id)
    .notNull(),
  status: text('status').notNull().default('pending_approval'),
  // pending_approval | pending_step2 | waiting_gr | partial_gr | completed_gr | rejected | cancelled
  total: numeric('total', { precision: 14, scale: 2 }).notNull().default('0'),
  needSteps: integer('need_steps').notNull().default(1),
  note: text('note').default(''),
  voidReason: text('void_reason'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 14. PO Items
export const poItems = pgTable('po_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  poId: uuid('po_id')
    .references(() => purchaseOrders.id, { onDelete: 'cascade' })
    .notNull(),
  materialId: uuid('material_id')
    .references(() => materials.id)
    .notNull(),
  qty: numeric('qty', { precision: 14, scale: 4 }).notNull(),
  unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 15. Approvals
export const approvals = pgTable('approvals', {
  id: uuid('id').defaultRandom().primaryKey(),
  docType: text('doc_type').notNull(), // PR | PO
  docId: uuid('doc_id').notNull(),
  step: integer('step').notNull().default(1),
  action: text('action').notNull(), // approve | reject | void
  byUser: uuid('by_user')
    .references(() => users.id)
    .notNull(),
  at: timestamp('at').defaultNow().notNull(),
  comment: text('comment').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 16. Goods Receipts (GR)
export const goodsReceipts = pgTable('goods_receipts', {
  id: uuid('id').defaultRandom().primaryKey(),
  docNo: text('doc_no').notNull().unique(),
  poId: uuid('po_id')
    .references(() => purchaseOrders.id)
    .notNull(),
  receivedBy: uuid('received_by')
    .references(() => users.id)
    .notNull(),
  receivedAt: timestamp('received_at').defaultNow().notNull(),
  note: text('note').default(''),
  overQtyConfirmed: boolean('over_qty_confirmed').notNull().default(false),
  overQtyReason: text('over_qty_reason').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 17. GR Items
export const grItems = pgTable('gr_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  grId: uuid('gr_id')
    .references(() => goodsReceipts.id, { onDelete: 'cascade' })
    .notNull(),
  materialId: uuid('material_id')
    .references(() => materials.id)
    .notNull(),
  qty: numeric('qty', { precision: 14, scale: 4 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 18. Invoices (3-Way Matching: PO - GR - Invoice)
export const invoices = pgTable('invoices', {
  id: uuid('id').defaultRandom().primaryKey(),
  poId: uuid('po_id')
    .references(() => purchaseOrders.id)
    .notNull(),
  grId: uuid('gr_id').references(() => goodsReceipts.id),
  invoiceNo: text('invoice_no').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  expectedAmount: numeric('expected_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  fileUrl: text('file_url').default(''),
  fileName: text('file_name').default(''),
  fileMime: text('file_mime').default(''),
  matchStatus: text('match_status').notNull().default('matched'), // matched | mismatch | acknowledged
  acknowledgedBy: uuid('acknowledged_by').references(() => users.id),
  acknowledgedAt: timestamp('acknowledged_at'),
  acknowledgeNote: text('acknowledge_note'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 19. Issues (เบิกใช้)
export const issues = pgTable('issues', {
  id: uuid('id').defaultRandom().primaryKey(),
  docNo: text('doc_no').notNull().unique(),
  plotId: uuid('plot_id')
    .references(() => plots.id)
    .notNull(),
  phaseId: uuid('phase_id')
    .references(() => phases.id)
    .notNull(),
  issuedBy: uuid('issued_by')
    .references(() => users.id)
    .notNull(),
  issuedAt: timestamp('issued_at').defaultNow().notNull(),
  note: text('note').default(''),
  status: text('status').notNull().default('active'), // active | void
  voidReason: text('void_reason'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 20. Issue Items (Unit cost locked at issue time)
export const issueItems = pgTable('issue_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  issueId: uuid('issue_id')
    .references(() => issues.id, { onDelete: 'cascade' })
    .notNull(),
  materialId: uuid('material_id')
    .references(() => materials.id)
    .notNull(),
  qty: numeric('qty', { precision: 14, scale: 4 }).notNull(),
  unitCost: numeric('unit_cost', { precision: 14, scale: 2 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 21. Stock Movements (Rule 1: Stock calculated strictly from stock_movements)
export const stockMovements = pgTable('stock_movements', {
  id: uuid('id').defaultRandom().primaryKey(),
  materialId: uuid('material_id')
    .references(() => materials.id)
    .notNull(),
  type: text('type').notNull(), // opening | receive | issue | adjust
  qty: numeric('qty', { precision: 14, scale: 4 }).notNull(), // signed: +opening/+receive/-issue/+/-adjust
  refType: text('ref_type').notNull(),
  refId: uuid('ref_id'),
  note: text('note').default(''),
  at: timestamp('at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 22. Audit Log (Append-only, read-only for admin/executive)
export const auditLog = pgTable('audit_log', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').references(() => users.id),
  action: text('action').notNull(),
  tableName: text('table_name').notNull(),
  recordId: text('record_id').notNull(),
  before: jsonb('before'),
  after: jsonb('after'),
  at: timestamp('at').defaultNow().notNull(),
});

// 23. Settings
export const settings = pgTable('settings', {
  id: uuid('id').defaultRandom().primaryKey(),
  key: text('key').notNull().unique(),
  value: text('value').notNull(),
  description: text('description').default(''),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// PostgreSQL View for Material Stock Calculation (Rule 1)
export const materialStockView = pgView('v_material_stock').as((qb) =>
  qb
    .select({
      materialId: materials.id,
      currentStock: sql<string>`COALESCE(SUM(${stockMovements.qty}), 0)`.as('current_stock'),
    })
    .from(materials)
    .leftJoin(stockMovements, eq(materials.id, stockMovements.materialId))
    .groupBy(materials.id)
);

// Relations
export const materialsRelations = relations(materials, ({ one, many }) => ({
  category: one(categories, {
    fields: [materials.categoryId],
    references: [categories.id],
  }),
  movements: many(stockMovements),
}));

export const plotsRelations = relations(plots, ({ one }) => ({
  houseType: one(houseTypes, {
    fields: [plots.houseTypeId],
    references: [houseTypes.id],
  }),
  project: one(projects, {
    fields: [plots.projectId],
    references: [projects.id],
  }),
}));

export const prRelations = relations(purchaseRequests, ({ one, many }) => ({
  plot: one(plots, {
    fields: [purchaseRequests.plotId],
    references: [plots.id],
  }),
  phase: one(phases, {
    fields: [purchaseRequests.phaseId],
    references: [phases.id],
  }),
  requester: one(users, {
    fields: [purchaseRequests.requestedBy],
    references: [users.id],
  }),
  items: many(prItems),
}));

export const prItemsRelations = relations(prItems, ({ one }) => ({
  pr: one(purchaseRequests, {
    fields: [prItems.prId],
    references: [purchaseRequests.id],
  }),
  material: one(materials, {
    fields: [prItems.materialId],
    references: [materials.id],
  }),
}));

export const poRelations = relations(purchaseOrders, ({ one, many }) => ({
  pr: one(purchaseRequests, {
    fields: [purchaseOrders.prId],
    references: [purchaseRequests.id],
  }),
  supplier: one(suppliers, {
    fields: [purchaseOrders.supplierId],
    references: [suppliers.id],
  }),
  creator: one(users, {
    fields: [purchaseOrders.createdBy],
    references: [users.id],
  }),
  items: many(poItems),
  receipts: many(goodsReceipts),
  invoices: many(invoices),
}));

export const poItemsRelations = relations(poItems, ({ one }) => ({
  po: one(purchaseOrders, {
    fields: [poItems.poId],
    references: [purchaseOrders.id],
  }),
  material: one(materials, {
    fields: [poItems.materialId],
    references: [materials.id],
  }),
}));
