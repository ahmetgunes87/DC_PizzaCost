import { posKey } from './pos';
import type { Ingredient, PurchaseOrder, Settings, Supplier, SupplierItem, UsageRow } from '../types';

/**
 * Otomatik sipariş önerisi.
 * Günlük tüketim = son N gündeki (satış + fire) / N  (takip yeni başladıysa ilk kullanımdan bugüne gün sayısı).
 * Sipariş noktası = günlük × (tedarik süresi + emniyet günü) + minimum stok.
 * Stok + siparişteki miktar sipariş noktasının altındaysa:
 *   hedef = sipariş noktası + günlük × kaç günlük,  öneri = ⌈(hedef − stok − siparişte) / paket⌉ paket.
 */

export type Urgency = 'out' | 'urgent' | 'soon';
export interface SupplierChoice { supplier: Supplier | null; price: number | null; reason: 'preferred' | 'cheapest' | 'none' }
export interface Suggestion {
  ing: Ingredient;
  stock: number;
  onOrder: number;
  daily: number;
  daysLeft: number | null;
  leadDays: number;
  reorderPoint: number;
  target: number;
  packages: number;
  packagePrice: number | null;
  urgency: Urgency;
  choice: SupplierChoice;
}
export interface SupplierGroup { key: string; supplier: Supplier | null; items: Suggestion[]; total: number }

const DAY = 86400000;

/** Hammaddenin tedarikçisi: hammaddede yazılı tedarikçi (ad eşleşmesi) → yoksa fiyat karşılaştırmasındaki en ucuz */
export function chooseSupplier(ing: Ingredient, suppliers: Supplier[], items: SupplierItem[]): SupplierChoice {
  const linked = items.filter((i) => i.ingredientId === ing.id);
  const priceAt = (sid: string) => {
    const p = linked.map((i) => i.prices[sid]).filter((v): v is number => typeof v === 'number' && v > 0);
    return p.length ? Math.min(...p) : null;
  };
  if (ing.supplier?.trim()) {
    const k = posKey(ing.supplier);
    const s = suppliers.find((x) => posKey(x.name) === k);
    if (s) return { supplier: s, price: priceAt(s.id), reason: 'preferred' };
  }
  let best: { s: Supplier; p: number } | null = null;
  for (const s of suppliers) {
    const p = priceAt(s.id);
    if (p !== null && (!best || p < best.p)) best = { s, p };
  }
  return best ? { supplier: best.s, price: best.p, reason: 'cheapest' } : { supplier: null, price: null, reason: 'none' };
}

/** Açık (taslak + verilmiş) siparişlerdeki miktar, temel birimde */
export function onOrderMap(orders: PurchaseOrder[]) {
  const m = new Map<string, number>();
  for (const o of orders) {
    if (o.status !== 'draft' && o.status !== 'ordered') continue;
    for (const i of o.items) m.set(i.ingredientId, (m.get(i.ingredientId) ?? 0) + i.packages * i.packageSize);
  }
  return m;
}

export function suggestOrders(p: {
  ingredients: Ingredient[]; suppliers: Supplier[]; supplierItems: SupplierItem[]; settings: Settings;
  stock: Map<string, number>; usage: UsageRow[]; openOrders: PurchaseOrder[]; today: string;
  avgDays?: 7 | 14 | 28; coverDays?: number; safetyDays?: number;
}): Suggestion[] {
  const avg = p.avgDays ?? p.settings.orderAvgDays ?? 14;
  const cover = p.coverDays ?? p.settings.orderCoverDays ?? 7;
  const defLead = p.settings.defaultLeadDays ?? 1;
  const safety = Math.max(0, p.safetyDays ?? p.settings.orderSafetyDays ?? 2);
  const use = new Map(p.usage.map((u) => [u.ingredientId, u]));
  const onOrder = onOrderMap(p.openOrders);
  const todayMs = new Date(`${p.today}T00:00:00Z`).getTime();
  const out: Suggestion[] = [];

  for (const ing of p.ingredients) {
    const u = use.get(ing.id);
    const used = u ? Math.max(0, avg === 7 ? u.d7 : avg === 14 ? u.d14 : u.d28) : 0;
    // takip yeni başladıysa ortalamayı ilk kullanımdan bugüne olan günlere böl
    const since = u?.firstUse ? Math.floor((todayMs - new Date(`${u.firstUse}T00:00:00Z`).getTime()) / DAY) + 1 : avg;
    const days = Math.max(1, Math.min(avg, since));
    const daily = used / days;
    const min = Math.max(0, ing.minStock ?? 0);
    if (daily <= 0 && min <= 0) continue;

    const choice = chooseSupplier(ing, p.suppliers, p.supplierItems);
    const leadDays = choice.supplier?.leadDays ?? defLead;
    const stock = p.stock.get(ing.id) ?? 0;
    const ordered = onOrder.get(ing.id) ?? 0;
    const reorderPoint = daily * (leadDays + safety) + min;
    if (stock + ordered > reorderPoint) continue;

    const target = reorderPoint + daily * cover;
    const size = ing.packageSize > 0 ? ing.packageSize : 1;
    const packages = Math.ceil((target - stock - ordered) / size - 1e-9);
    if (packages <= 0) continue;
    const daysLeft = daily > 0 ? Math.max(0, stock) / daily : null;
    out.push({
      ing, stock, onOrder: ordered, daily, daysLeft, leadDays, reorderPoint, target, packages,
      packagePrice: choice.price ?? (ing.packagePrice > 0 ? ing.packagePrice : null),
      urgency: stock <= 0 ? 'out' : daysLeft !== null && daysLeft <= leadDays ? 'urgent' : 'soon',
      choice,
    });
  }
  const rank: Record<Urgency, number> = { out: 0, urgent: 1, soon: 2 };
  return out.sort((a, b) => rank[a.urgency] - rank[b.urgency] || (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || a.ing.name.localeCompare(b.ing.name, 'tr'));
}

/** Tedarikçiye göre gruplar; tedarikçisi olmayanlar en sonda */
export function groupBySupplier(list: Suggestion[], packagesOf: (s: Suggestion) => number = (s) => s.packages): SupplierGroup[] {
  const m = new Map<string, SupplierGroup>();
  for (const s of list) {
    const key = s.choice.supplier?.id ?? '';
    const g = m.get(key) ?? { key, supplier: s.choice.supplier, items: [], total: 0 };
    g.items.push(s);
    g.total += packagesOf(s) * (s.packagePrice ?? 0);
    m.set(key, g);
  }
  return [...m.values()].sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : (a.supplier!.name).localeCompare(b.supplier!.name, 'tr')));
}

/** Tedarikçiye gönderilecek sipariş metni (WhatsApp / e-posta) */
export function orderText(o: Pick<PurchaseOrder, 'number' | 'supplierName' | 'expectedDate' | 'note' | 'items'>, business: string, unitLabel: (it: PurchaseOrder['items'][number]) => string) {
  const lines = [
    `Merhaba${o.supplierName ? ` ${o.supplierName}` : ''},`,
    `${business} sipariş #${o.number}:`,
    '',
    ...o.items.map((i) => `• ${i.name}: ${fmtN(i.packages)} × ${unitLabel(i)}${i.note ? ` (${i.note})` : ''}`),
  ];
  if (o.expectedDate) lines.push('', `Teslim: ${o.expectedDate.split('-').reverse().join('.')}`);
  if (o.note) lines.push('', o.note);
  lines.push('', 'Teşekkürler.');
  return lines.join('\n');
}

const fmtN = (v: number) => v.toLocaleString('tr-TR', { maximumFractionDigits: 2 });

/** wa.me için telefon: yalnızca rakam, Türkiye için 0 ile başlıyorsa 90 eklenir */
export function waPhone(phone?: string) {
  let d = (phone ?? '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('0')) d = '90' + d.slice(1);
  else if (d.length === 10 && d.startsWith('5')) d = '90' + d;
  return d;
}
