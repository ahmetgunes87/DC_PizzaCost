import type { AppData, SalesOrder, StockMovement, StockRow } from '../types';

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('Sunucuya ulaşılamadı. API sunucusunun çalıştığından emin olun.', 0);
  }
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* JSON değil */ }
  if (!res.ok) {
    const msg = (json as { error?: string } | null)?.error ?? `${res.status} ${res.statusText}`;
    throw new ApiError(msg, res.status);
  }
  return json as T;
}

export const api = {
  health: () => request<{ ok: boolean; database: string; server: string }>('GET', '/api/health'),
  load: () => request<AppData>('GET', '/api/data'),
  put: (url: string, body: unknown) => request<{ ok: boolean }>('PUT', url, body),
  del: (url: string) => request<{ ok: boolean }>('DELETE', url),
  importAll: (d: AppData) => request<AppData>('POST', '/api/import', d),
  reset: () => request<AppData>('POST', '/api/reset'),
  backup: () => request<AppData & { salesOrders: SalesOrder[]; stockMovements: StockMovement[] }>('GET', '/api/backup'),

  stock: () => request<StockRow[]>('GET', '/api/stock'),
  movements: (q: { ingredientId?: string; from?: string; to?: string; type?: string; limit?: number } = {}) =>
    request<StockMovement[]>('GET', `/api/stock/movements?${qs(q)}`),
  addMovements: (list: Omit<StockMovement, 'id' | 'orderId'>[]) => request<{ added: number }>('POST', '/api/stock/movements', list),
  stockCount: (body: { date: string; note?: string; counts: { ingredientId: string; counted: number }[] }) =>
    request<{ added: number }>('POST', '/api/stock/count', body),
  deleteMovement: (id: string) => request<{ ok: boolean }>('DELETE', `/api/stock/movements/${encodeURIComponent(id)}`),

  orders: (q: { from?: string; to?: string; limit?: number } = {}) => request<SalesOrder[]>('GET', `/api/orders?${qs(q)}`),
  createOrder: (o: Omit<SalesOrder, 'id' | 'createdAt'> & { id?: string }) => request<{ id: string; movements: number }>('POST', '/api/orders', o),
  deleteOrder: (id: string) => request<{ ok: boolean }>('DELETE', `/api/orders/${encodeURIComponent(id)}`),
};

function qs(q: Record<string, unknown>) {
  return Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
}
