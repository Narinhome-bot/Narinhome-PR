import { auth } from './firebase.ts';

export type AppRole = 'foreman' | 'manager' | 'purchaser' | 'executive' | 'admin';

export interface UserProfile {
  id: string;
  uid: string | null;
  email: string;
  fullName: string;
  role: AppRole;
  active: boolean;
  createdAt: string;
}

export interface Category {
  id: string;
  name: string;
}

export interface Material {
  id: string;
  code: string;
  name: string;
  unit: string;
  categoryId: string | null;
  stdPrice: number;
  reorderPoint: number;
  openingStock: number;
  currentStock: number;
  isLowStock: boolean;
  suggestedPrQty: number;
  active: boolean;
  version: number;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  taxId: string;
  address: string;
  note: string;
  active: boolean;
}

export interface Phase {
  id: string;
  seq: number;
  name: string;
}

export interface Project {
  id: string;
  name: string;
  location: string;
  active: boolean;
}

export interface HouseType {
  id: string;
  name: string;
  overheadPct: string;
  currentVersion: number;
}

export interface Plot {
  id: string;
  name: string;
  houseTypeId: string;
  projectId: string | null;
  active: boolean;
}

export interface MasterDataBundle {
  categories: Category[];
  materials: Material[];
  suppliers: Supplier[];
  phases: Phase[];
  projects: Project[];
  houseTypes: HouseType[];
  plots: Plot[];
  settings: Array<{ id: string; key: string; value: string; description: string; version: number }>;
}

export interface PurchaseRequestRecord {
  id: string;
  docNo: string;
  plotId: string | null;
  phaseId: string | null;
  status: string;
  estTotal: number;
  needSteps: number;
  requestedBy: string;
  note: string;
  voidReason: string | null;
  version: number;
  createdAt: string;
  requester: UserProfile | null;
  plot: Plot | null;
  phase: Phase | null;
  items: Array<{
    id: string;
    materialId: string;
    qty: number;
    estPrice: number;
    material: Material | null;
  }>;
  approvals: Array<{
    id: string;
    step: number;
    action: string;
    at: string;
    comment: string;
    user: UserProfile | null;
  }>;
}

export interface PurchaseOrderRecord {
  id: string;
  docNo: string;
  prId: string;
  supplierId: string;
  status: string;
  total: number;
  needSteps: number;
  note: string;
  voidReason: string | null;
  version: number;
  createdAt: string;
  createdBy: string | null;
  pr: { id: string; docNo: string } | null;
  supplier: Supplier | null;
  creator: UserProfile | null;
  items: Array<{
    id: string;
    materialId: string;
    qty: number;
    unitPrice: number;
    receivedQty: number;
    material: Material | null;
  }>;
  approvals: Array<{
    id: string;
    step: number;
    action: string;
    at: string;
    comment: string;
    user: UserProfile | null;
  }>;
  receipts: Array<{
    id: string;
    docNo: string;
    receivedAt: string;
    note: string;
    overQtyConfirmed: boolean;
    overQtyReason: string;
    receiver: UserProfile | null;
    items: Array<{
      id: string;
      materialId: string;
      qty: number;
      material: Material | null;
    }>;
  }>;
  invoices: Array<{
    id: string;
    invoiceNo: string;
    grId: string | null;
    amount: number;
    expectedAmount: number;
    fileName: string;
    fileMime: string;
    signedFileUrl: string | null;
    matchStatus: string;
    acknowledgedAt: string | null;
    acknowledgeNote: string | null;
    acknowledger: UserProfile | null;
    createdAt: string;
  }>;
}

export interface IssueRecord {
  id: string;
  docNo: string;
  plotId: string;
  phaseId: string;
  issuedAt: string;
  note: string;
  status: string;
  voidReason: string | null;
  plot: Plot | null;
  phase: Phase | null;
  issuer: UserProfile | null;
  totalCost: number;
  items: Array<{
    id: string;
    materialId: string;
    qty: number;
    unitCost: number;
    lineTotal: number;
    material: Material | null;
  }>;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('กรุณาเข้าสู่ระบบก่อนดำเนินการ');
  }
  const idToken = await currentUser.getIdToken();

  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${idToken}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`/api${path}`, {
    ...options,
    headers,
  });

  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const parsedError =
      json && typeof json === 'object' && 'error' in json
        ? String((json as { error: unknown }).error)
        : '';
    const errMsg = parsedError || `เกิดข้อผิดพลาด (${res.status})`;
    const err = new Error(errMsg) as Error & { code?: string; status?: number };
    err.status = res.status;
    if (json && typeof json === 'object' && 'code' in json) {
      err.code = String((json as { code: unknown }).code);
    }
    throw err;
  }

  return json as T;
}
