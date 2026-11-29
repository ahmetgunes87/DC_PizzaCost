import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Şube bağlamı: her istek bir şubede çalışır (istemci X-Branch başlığıyla seçer).
 * Stok, satış, sayım, hazırlık, sipariş, fatura ve minimum stok şubeye aittir; kullanıcının rolü şubeye göre değişebilir.
 * Reçete, hammadde ve fiyatlar ortaktır; her şubenin kendi menüsü olabilir (menüde gizleme menüye özeldir).
 */
export const MAIN = 'main';
export const BRANCH_TABLES = new Set(['StockMovements', 'SalesOrders', 'SubStockMovements', 'PurchaseOrders', 'Invoices']);
const als = new AsyncLocalStorage();

export const branchId = () => als.getStore()?.branch ?? MAIN;
export const runInBranch = (branch, fn) => als.run({ branch: branch || MAIN }, fn);
