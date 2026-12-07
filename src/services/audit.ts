import { eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { auditLog, settings } from '../db/schema.ts';

type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function recordAudit(
  executor: DbOrTx,
  params: {
    userId: string | null;
    action: string;
    tableName: string;
    recordId: string;
    before?: unknown;
    after?: unknown;
  }
) {
  await executor.insert(auditLog).values({
    userId: params.userId,
    action: params.action,
    tableName: params.tableName,
    recordId: params.recordId,
    before: params.before ?? null,
    after: params.after ?? null,
  });
}

export async function getNextDocNo(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  seqName: 'pr_doc_seq' | 'po_doc_seq' | 'gr_doc_seq' | 'issue_doc_seq',
  prefix: 'PR' | 'PO' | 'GR' | 'ISS'
): Promise<string> {
  const result = await tx.execute<{ val: string }>(
    sql.raw(`SELECT nextval('${seqName}')::text AS val`)
  );
  const num = Number(result.rows[0]?.val ?? '1');
  return `${prefix}-${String(num).padStart(4, '0')}`;
}

export async function getApprovalLimit(executor: DbOrTx): Promise<number> {
  const rows = await executor
    .select()
    .from(settings)
    .where(eq(settings.key, 'approval_limit'))
    .limit(1);
  const parsed = Number(rows[0]?.value ?? '50000');
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 50000;
}
