import type { AppData } from '../types';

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
};
