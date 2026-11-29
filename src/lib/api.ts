import type { InvoiceMapping, ParsedInvoice } from './invoice';
import type { PdfTemplate } from './pdfInvoice';
import type { AppData, InvoiceRecord, PosMapping, PosTemplate, PurchaseOrder, SalesOrder, StockMovement, StockRow, UsageRow, VarianceRow } from '../types';
import type { Role, RoleDef, User } from './perms';

export interface NutritionSuggestion {
  id: string; allergens: string[]; kcal: number | null; protein: number | null; fat: number | null; carbs: number | null;
  confidence: 'high' | 'medium' | 'low'; note: string;
}

export interface HistoryEntry {
  version: number; id: number; at: string | null; by: string; name: string; lines: number; first: boolean;
  changes: { f: string; from?: unknown; to?: unknown }[];
}

export interface Branch { id: string; name: string; menuId: string | null; address: string; active: boolean; sortOrder: number }
export interface BranchCompare {
  branchId: string; name: string; active: boolean; orders: number; days: number; revenue: number; cost: number; qty: number; counts: number;
  ingredients: { ingredientId: string; waste: number; loss: number; purchased: number; purchaseUnits: number; transfer: number }[];
}

export interface Budget { month: string; revenue: number | null; foodCostPct: number | null; purchases: number | null }
export interface BudgetProgress {
  month: string; daysInMonth: number; elapsed: number; salesDays: number;
  target: { revenue: number | null; foodCostPct: number | null; purchases: number | null } | null;
  actual: { revenue: number; cost: number; foodCostPct: number | null; purchases: number };
  forecast: { revenue: number; purchases: number; foodCostPct: number | null } | null;
  products: { productId: string; name: string; qty: number; revenue: number; cost: number }[];
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly details?: Record<string, unknown>) {
    super(message);
  }
}

/** Oturum düştüğünde (401) haber verilecek dinleyici — auth store bağlanır */
let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

/** Seçili şube: stok, satış, sayım, hazırlık, sipariş ve fatura istekleri bu şubede çalışır */
let requestBranch = '';
export const setRequestBranch = (b: string) => { requestBranch = b; };

async function request<T>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        // CSRF koruması: sunucu veri değiştiren isteklerde bu başlığı ister
        'X-CostApp': '1',
        ...(requestBranch ? { 'X-Branch': requestBranch } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('Sunucuya ulaşılamadı. Bağlantınızı ve sunucunun çalıştığını kontrol edin.', 0);
  }
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* JSON değil */ }
  if (!res.ok) {
    const j = json as { error?: string; details?: Record<string, unknown> } | null;
    if (res.status === 401 && !url.startsWith('/api/auth/')) onUnauthorized?.();
    throw new ApiError(j?.error ?? `${res.status} ${res.statusText}`, res.status, j?.details);
  }
  return json as T;
}

export interface AuditEntry {
  id: number;
  at: string;
  userId: string | null;
  userName: string | null;
  action: string;
  entity: string;
  entityLabel: string;
  entityId: string | null;
  entityName: string | null;
  changes: { f: string; from?: unknown; to?: unknown }[] | null;
}

export type LoadedData = AppData & { versions?: Record<string, number> };

export const api = {
  health: () => request<{ ok: boolean }>('GET', '/api/health'),
  system: () => request<{ database: string; server: string }>('GET', '/api/system'),
  load: () => request<LoadedData>('GET', '/api/data'),
  put: (url: string, body: unknown, version?: number, force = false) =>
    request<{ ok: boolean; version?: number }>('PUT', url, body, { ...(version !== undefined ? { 'If-Match': String(version) } : {}), ...(force ? { 'X-Force': '1' } : {}) }),
  del: (url: string, version?: number, force = false) =>
    request<{ ok: boolean }>('DELETE', url, undefined, { ...(version !== undefined ? { 'If-Match': String(version) } : {}), ...(force ? { 'X-Force': '1' } : {}) }),
  importAll: (d: AppData) => request<LoadedData>('POST', '/api/import', d),
  reset: () => request<LoadedData>('POST', '/api/reset'),
  backup: () => request<AppData & { salesOrders: SalesOrder[]; stockMovements: StockMovement[] }>('GET', '/api/backup'),

  stock: () => request<StockRow[]>('GET', '/api/stock'),
  minStocks: () => request<Record<string, number>>('GET', '/api/stock/min'),
  setMinStock: (ingredientId: string, minStock: number | null) => request<Record<string, number>>('PUT', '/api/stock/min', { ingredientId, minStock }),
  movements: (q: { ingredientId?: string; from?: string; to?: string; type?: string; limit?: number } = {}) =>
    request<StockMovement[]>('GET', `/api/stock/movements?${qs(q)}`),
  addMovements: (list: Omit<StockMovement, 'id' | 'orderId'>[]) => request<{ added: number }>('POST', '/api/stock/movements', list),
  stockCount: (body: { date: string; note?: string; counts: { ingredientId: string; counted: number }[] }) =>
    request<{ added: number }>('POST', '/api/stock/count', body),
  uploadImage: (img: { mimeType: string; data: string; width: number; height: number }) => request<{ id: string; url: string }>('POST', '/api/images', img),
  history: (collection: 'products' | 'subRecipes', id: string) => request<HistoryEntry[]>('GET', `/api/history/${collection}/${encodeURIComponent(id)}`),
  historyVersion: <T,>(collection: 'products' | 'subRecipes', id: string, rowId: number) =>
    request<{ id: number; at: string; by: string; value: T }>('GET', `/api/history/${collection}/${encodeURIComponent(id)}/${rowId}`),
  prepForecast: (date: string, weeks: number) => request<{ date: string; weekday: number; weeks: number; days: string[]; daysWithSales: string[]; products: { productId: string; name: string; avg: number; samples: Record<string, number> }[] }>('GET', `/api/prep/forecast?${qs({ date, weeks })}`),
  prepStock: () => request<{ subRecipeId: string; qty: number; lastMove: string; lastProduction: string | null }[]>('GET', '/api/prep/stock'),
  prepMoves: (q: { subRecipeId?: string; from?: string; to?: string; limit?: number } = {}) =>
    request<{ id: string; date: string; type: string; subRecipeId: string; qty: number; orderId: string | null; batchId: string | null; note: string; createdBy: string }[]>('GET', `/api/prep/moves?${qs(q)}`),
  prepProduction: (b: { date: string; note?: string; items: { subRecipeId: string; qty: number; consumption: { ingredientId: string; qty: number }[]; subConsumption: { subRecipeId: string; qty: number }[] }[] }) =>
    request<{ produced: number; ingredientMoves: number }>('POST', '/api/prep/production', b),
  prepCount: (b: { date: string; counts: { subRecipeId: string; counted: number }[] }) => request<{ added: number }>('POST', '/api/prep/count', b),
  prepWaste: (b: { date: string; note?: string; items: { subRecipeId: string; qty: number }[] }) => request<{ added: number }>('POST', '/api/prep/waste', b),
  deletePrepMove: (id: string) => request<{ deleted: number }>('DELETE', `/api/prep/moves/${encodeURIComponent(id)}`),
  branches: () => request<{ current: string; branches: Branch[] }>('GET', '/api/branches'),
  saveBranch: (b: Partial<Branch> & { name: string }) => (b.id ? request<Branch>('PUT', `/api/branches/${encodeURIComponent(b.id)}`, b) : request<Branch>('POST', '/api/branches', b)),
  deleteBranch: (id: string) => request<{ ok: true }>('DELETE', `/api/branches/${encodeURIComponent(id)}`),
  compareBranches: (from: string, to: string) => request<BranchCompare[]>('GET', `/api/branches/compare?${qs({ from, to })}`),
  transfer: (b: { date: string; toBranch: string; note?: string; items: { ingredientId: string; qty: number }[] }) => request<{ batchId: string; items: number; to: string }>('POST', '/api/stock/transfer', b),
  deleteTransfer: (batchId: string) => request<{ deleted: number }>('DELETE', `/api/stock/transfers/${encodeURIComponent(batchId)}`),
  budgets: (year: string) => request<Budget[]>('GET', `/api/budget?${qs({ year })}`),
  saveBudget: (b: Budget) => request<Budget>('PUT', '/api/budget', b),
  budgetProgress: (month?: string) => request<BudgetProgress>('GET', `/api/budget/progress?${qs({ month })}`),
  countTemplates: () => request<{ id: string; name: string; items: { ingredientId: string; section?: string }[] }[]>('GET', '/api/count-templates'),
  saveCountTemplate: (t: { id?: string; name: string; items: { ingredientId: string; section?: string }[] }) =>
    (t.id ? request<{ id: string; name: string; items: { ingredientId: string; section?: string }[] }>('PUT', `/api/count-templates/${encodeURIComponent(t.id)}`, t)
      : request<{ id: string; name: string; items: { ingredientId: string; section?: string }[] }>('POST', '/api/count-templates', t)),
  deleteCountTemplate: (id: string) => request<{ ok: true }>('DELETE', `/api/count-templates/${encodeURIComponent(id)}`),
  assistantConfig: () => request<{ enabled: boolean; privacy: Record<string, boolean>; tools: { name: string; needs: string[] }[] }>('GET', '/api/assistant/config'),
  assistantAsk: (messages: { role: 'user' | 'assistant'; content: string }[]) =>
    request<{ answer: string; tools: { name: string; input: unknown }[]; usage: { input: number; output: number } }>('POST', '/api/assistant/ask', { messages }),
  assistantReports: () => request<{ id: number; at: string | null; text: string; createdBy: string }[]>('GET', '/api/assistant/reports'),
  assistantNewReport: () => request<{ id: number; text: string }>('POST', '/api/assistant/reports'),
  aiStatus: () => request<{ enabled: boolean }>('GET', '/api/ai/status'),
  suggestNutrition: (items: { id: string; name: string; group: string; basis: string }[]) =>
    request<{ items: NutritionSuggestion[]; model: string }>('POST', '/api/ai/nutrition', { items }),
  deleteMovement: (id: string) => request<{ ok: boolean; deleted?: number }>('DELETE', `/api/stock/movements/${encodeURIComponent(id)}`),

  orders: (q: { from?: string; to?: string; limit?: number } = {}) => request<SalesOrder[]>('GET', `/api/orders?${qs(q)}`),
  createOrder: (o: Omit<SalesOrder, 'id' | 'createdAt'> & { id?: string }) => request<{ id: string; movements: number }>('POST', '/api/orders', o),
  deleteOrder: (id: string) => request<{ ok: boolean }>('DELETE', `/api/orders/${encodeURIComponent(id)}`),

  countDates: () => request<{ date: string; items: number }[]>('GET', '/api/stock/count-dates'),
  variance: (from: string, to: string) => request<VarianceRow[]>('GET', `/api/stock/variance?${qs({ from, to })}`),

  usage: () => request<UsageRow[]>('GET', '/api/stock/usage'),
  purchaseOrders: (status?: string) => request<PurchaseOrder[]>('GET', `/api/purchase-orders?${qs({ status })}`),
  createPurchaseOrder: (o: Pick<PurchaseOrder, 'supplierId' | 'supplierName' | 'items'> & { status?: 'draft' | 'ordered'; expectedDate?: string | null; note?: string }) =>
    request<PurchaseOrder>('POST', '/api/purchase-orders', o),
  updatePurchaseOrder: (id: string, o: Partial<Pick<PurchaseOrder, 'status' | 'expectedDate' | 'note' | 'items'>>) =>
    request<PurchaseOrder>('PUT', `/api/purchase-orders/${encodeURIComponent(id)}`, o),
  receivePurchaseOrder: (id: string, b: { date: string; lines: { ingredientId: string; receivedQty: number; packagePrice: number | null }[] }) =>
    request<{ order: PurchaseOrder; movements: number }>('POST', `/api/purchase-orders/${encodeURIComponent(id)}/receive`, b),
  deletePurchaseOrder: (id: string) => request<{ ok: boolean }>('DELETE', `/api/purchase-orders/${encodeURIComponent(id)}`),

  invoiceConfig: () => request<{ ai: boolean; mappings: InvoiceMapping[]; pdfTemplates: PdfTemplate[] }>('GET', '/api/invoices/config'),
  savePdfTemplate: (t: PdfTemplate) => request<PdfTemplate>('PUT', '/api/invoices/pdf-templates', t),
  invoices: () => request<InvoiceRecord[]>('GET', '/api/invoices'),
  findInvoice: (no: string, supplier: string) => request<{ id: string; date: string; createdAt: string; createdBy: string } | null>('GET', `/api/invoices/find?${qs({ no, supplier })}`),
  extractInvoice: (b: { mimeType: string; data: string }) => request<ParsedInvoice & { model: string; usage: { input: number; output: number } }>('POST', '/api/invoices/extract', b),
  saveInvoice: (b: {
    invoiceNo: string | null; date: string; supplierId: string | null; supplierName: string; subtotal: number | null; total: number | null;
    source: 'xml' | 'pdf' | 'ai' | 'manual'; force?: boolean; file: { name: string; mimeType: string; data: string } | null;
    lines: { name: string; quantity: number; unit: string | null; ingredientId: string | null; factor: number | null; baseQty: number; packagePrice: number | null; lineTotal: number | null; vatPct: number | null }[];
    mappings: InvoiceMapping[];
  }) => request<{ id: string; movements: number }>('POST', '/api/invoices', b),
  deleteInvoice: (id: string) => request<{ movements: number }>('DELETE', `/api/invoices/${encodeURIComponent(id)}`),

  notifications: () => request<{ items: Notification[]; unread: number }>('GET', '/api/notifications'),
  readNotifications: (b: { ids?: number[]; all?: boolean }) => request<{ ok: boolean }>('POST', '/api/notifications/read', b),
  prefs: () => request<NotifyPrefs>('GET', '/api/me/prefs'),
  savePrefs: (b: Pick<NotifyPrefs, 'email' | 'kinds' | 'emailMode'>) => request<NotifyPrefs>('PUT', '/api/me/prefs', b),
  uiPrefs: () => request<Record<string, unknown>>('GET', '/api/me/ui'),
  saveUiPrefs: (b: Record<string, unknown>) => request<Record<string, unknown>>('PUT', '/api/me/ui', b),
  testEmail: () => request<{ ok: boolean }>('POST', '/api/me/test-email'),
  runAlerts: () => request<{ created: number; smtp: boolean }>('POST', '/api/alerts/run'),
  mailSettings: () => request<MailSettings>('GET', '/api/settings/mail'),
  saveMailSettings: (b: MailSettingsInput) => request<MailSettings>('PUT', '/api/settings/mail', b),
  testMailSettings: (to: string) => request<{ ok: boolean }>('POST', '/api/settings/mail/test', { to }),

  // ---- POS aktarımı
  posConfig: () => request<{ mappings: PosMapping[]; templates: PosTemplate[] }>('GET', '/api/pos/config'),
  posExisting: (dates: string[]) => request<{ id: string; date: string; sourceRef: string; createdAt: string; items: number; qty: number }[]>('GET', `/api/pos/existing?dates=${dates.join(',')}`),
  savePosMappings: (list: PosMapping[]) => request<{ ok: boolean }>('PUT', '/api/pos/mappings', list),
  deletePosMapping: (key: string) => request<{ ok: boolean }>('DELETE', `/api/pos/mappings/${encodeURIComponent(key)}`),
  savePosTemplate: (t: PosTemplate) => request<{ ok: boolean }>('PUT', `/api/pos/templates/${encodeURIComponent(t.id)}`, { name: t.name, config: t.config }),
  deletePosTemplate: (id: string) => request<{ ok: boolean }>('DELETE', `/api/pos/templates/${encodeURIComponent(id)}`),
  posImport: (b: { orders: (Omit<SalesOrder, 'id' | 'createdAt'>)[]; replaceIds: string[]; mappings: PosMapping[] }) =>
    request<{ created: { id: string; movements: number }[]; removed: number }>('POST', '/api/pos/import', b),

  // ---- oturum ve kullanıcılar
  authStatus: () => request<{ setupRequired: boolean; user: User | null; roles: RoleDef[] }>('GET', '/api/auth/status'),
  login: (username: string, password: string) => request<{ user: User; roles: RoleDef[] }>('POST', '/api/auth/login', { username, password }),
  logout: () => request<{ ok: boolean }>('POST', '/api/auth/logout'),
  setup: (b: { code: string; username: string; displayName: string; password: string }) => request<{ user: User; roles: RoleDef[] }>('POST', '/api/auth/setup', b),
  changePassword: (current: string, password: string) => request<{ ok: boolean }>('POST', '/api/auth/change-password', { current, password }),
  users: () => request<User[]>('GET', '/api/users'),
  createUser: (b: { username: string; displayName: string; role: Role; password: string }) => request<User>('POST', '/api/users', b),
  updateUser: (id: string, b: Partial<Pick<User, 'displayName' | 'role' | 'active' | 'branches' | 'branchRoles'>>) => request<User>('PUT', `/api/users/${encodeURIComponent(id)}`, b),
  resetPassword: (id: string, password: string) => request<{ ok: boolean }>('POST', `/api/users/${encodeURIComponent(id)}/password`, { password }),
  roles: () => request<RoleDef[]>('GET', '/api/roles'),
  createRole: (b: Pick<RoleDef, 'label' | 'description' | 'perms'>) => request<RoleDef[]>('POST', '/api/roles', b),
  updateRole: (id: string, b: Partial<Pick<RoleDef, 'label' | 'description' | 'perms'>>) => request<RoleDef[]>('PUT', `/api/roles/${encodeURIComponent(id)}`, b),
  deleteRole: (id: string) => request<RoleDef[]>('DELETE', `/api/roles/${encodeURIComponent(id)}`),
  audit: (q: { entity?: string; entityId?: string; user?: string; from?: string; to?: string; q?: string; limit?: number } = {}) =>
    request<AuditEntry[]>('GET', `/api/audit?${qs(q)}`),
};

export interface Notification { id: number; at: string; kind: string; severity: string; title: string; body: string; link: string; read: boolean }
/** Alarm/bildirim e-postalarının SMTP ayarları (yalnızca yönetici; şifre hiçbir zaman geri gönderilmez) */
export interface MailSettings {
  host: string; port: number; security: 'auto' | 'ssl' | 'starttls' | 'none'; username: string; from: string; appUrl: string;
  passwordSet: boolean;
  /** etkin kaynak: bu ekran | sunucu ortam değişkenleri (SMTP_*) | yok */
  source: 'settings' | 'env' | 'none';
  envHost: string | null;
}
/** password: verilmezse eskisi kalır, boş metin silinir */
export type MailSettingsInput = Omit<MailSettings, 'passwordSet' | 'source' | 'envHost'> & { password?: string };

export interface NotifyPrefs { email: string; kinds: string[]; allowed: string[]; emailMode: 'off' | 'instant' | 'daily' | 'weekly'; smtp: boolean }

function qs(q: Record<string, unknown>) {
  return Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
}
