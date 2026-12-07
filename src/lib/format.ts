import type { AppRole } from './api.ts';

export const ROLE_LABELS: Record<AppRole, string> = {
  foreman: 'โฟร์แมน',
  manager: 'ผู้จัดการโครงการ',
  purchaser: 'จัดซื้อ',
  executive: 'ผู้บริหาร',
  admin: 'แอดมิน',
};

export const PR_STATUS_LABELS: Record<string, string> = {
  draft: 'ร่าง',
  pending_approval: 'รออนุมัติ (ขั้น 1)',
  pending_step2: 'รออนุมัติ (ขั้น 2)',
  approved: 'อนุมัติแล้ว',
  po_issued: 'ออก PO แล้ว',
  rejected: 'ไม่อนุมัติ',
  cancelled: 'ยกเลิก',
};

export const PO_STATUS_LABELS: Record<string, string> = {
  pending_approval: 'รออนุมัติ (ขั้น 1)',
  pending_step2: 'รออนุมัติ (ขั้น 2)',
  waiting_gr: 'รอรับของ',
  partial_gr: 'รับบางส่วน',
  completed_gr: 'รับครบ',
  rejected: 'ไม่อนุมัติ',
  cancelled: 'ยกเลิก',
};

export function formatNumber(val: number | string | null | undefined, decimals = 2): string {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('th-TH', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatQty(val: number | string | null | undefined): string {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return '0';
  const hasFraction = Math.abs(num - Math.round(num)) > 0.0001;
  return num.toLocaleString('th-TH', {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

export function formatCurrency(val: number | string | null | undefined): string {
  return `${formatNumber(val, 2)} บาท`;
}

// Format date in Thai Buddhist Era (พ.ศ.) per Section 7
export function formatThaiDate(dateInput: string | Date | null | undefined): string {
  if (!dateInput) return '-';
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('th-TH-u-ca-buddhist', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatThaiDateTime(dateInput: string | Date | null | undefined): string {
  if (!dateInput) return '-';
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('th-TH-u-ca-buddhist', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getPermissions(role: AppRole | undefined) {
  return {
    canViewStockAndBoq: Boolean(role),
    canCreatePR: role === 'foreman' || role === 'manager' || role === 'admin',
    canApprovePRStep1: role === 'manager',
    canApprovePRStep2: role === 'executive',
    canCreatePO: role === 'purchaser' || role === 'admin',
    canApprovePO: role === 'manager' || role === 'executive',
    canReceiveGR:
      role === 'foreman' || role === 'manager' || role === 'purchaser' || role === 'admin',
    canAttachInvoice: role === 'purchaser' || role === 'admin',
    canAcknowledgeInvoice: role === 'manager' || role === 'executive' || role === 'admin',
    canIssueMaterial: role === 'foreman' || role === 'manager' || role === 'admin',
    canManageMasterAndBOQ: role === 'admin',
    canManageSuppliers: role === 'admin' || role === 'purchaser',
    canViewCostReports:
      role === 'manager' || role === 'purchaser' || role === 'executive' || role === 'admin',
    canViewAuditLog: role === 'admin' || role === 'executive',
  };
}
