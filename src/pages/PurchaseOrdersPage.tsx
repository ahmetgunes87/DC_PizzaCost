import { useCallback, useEffect, useMemo, useState } from 'react';
import { useBranchIngredients } from '../lib/branchStock';
import { useSearchParams } from 'react-router-dom';
import {
  Ban, CheckCircle2, ClipboardCopy, Download, MessageCircle, PackageCheck, Printer, RefreshCw, Save, Send, ShoppingBasket, Trash2, Truck,
} from 'lucide-react';
import { clsx } from 'clsx';
import { useStore } from '../store';
import { api } from '../lib/api';
import { useCan } from '../lib/auth';
import { fmtStock } from '../lib/stock';
import { fmtDate, money, today } from '../lib/format';
import { exportSheetsXlsx } from '../lib/excel';
import { groupBySupplier, orderText, suggestOrders, waPhone, type Suggestion } from '../lib/reorder';
import {
  Badge, Button, Card, EmptyState, Field, IconButton, Input, Modal, NumInput, PageHeader, ReadOnly, Select, Stat, Tabs, Toggle, tableCls, useConfirm, useToast,
} from '../components/ui';
import type { Ingredient, PoStatus, PurchaseOrder, PurchaseOrderItem, Supplier, UsageRow } from '../types';

type Tab = 'suggest' | 'orders';
const STATUS: Record<PoStatus, { label: string; tone: 'slate' | 'blue' | 'green' | 'red' }> = {
  draft: { label: 'Taslak', tone: 'slate' }, ordered: { label: 'Verildi', tone: 'blue' }, received: { label: 'Teslim alındı', tone: 'green' }, cancelled: { label: 'İptal', tone: 'red' },
};
const URGENCY = { out: { label: 'Stok yok', tone: 'red' }, urgent: { label: 'Acil', tone: 'amber' }, soon: { label: 'Yakında', tone: 'slate' } } as const;

/** "25 kg", "750 g", "1 adet" */
export const packLabel = (size: number, unit: string) => (size === 1 ? unit : fmtStock(size, unit));
const orderTotal = (o: Pick<PurchaseOrder, 'items'>) => o.items.reduce((a, i) => a + i.packages * (i.packagePrice ?? 0), 0);

export default function PurchaseOrdersPage() {
  const data = useStore();
  const toast = useToast();
  const canEdit = useCan('stock');
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'suggest';
  const setTab = (t: Tab) => setParams((p) => { p.set('tab', t); return p; }, { replace: true });

  const [stock, setStock] = useState<Map<string, number> | null>(null);
  const [usage, setUsage] = useState<UsageRow[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[] | null>(null);
  const load = useCallback(async () => {
    try {
      const [s, u, o] = await Promise.all([api.stock(), api.usage(), api.purchaseOrders()]);
      setStock(new Map(s.map((r) => [r.ingredientId, r.qty]))); setUsage(u); setOrders(o);
    } catch (e) { toast((e as Error).message, 'err'); setStock(new Map()); setOrders([]); }
  }, [toast]);
  useEffect(() => { void load(); }, [load]);

  const [openId, setOpenId] = useState<string | null>(null);
  const open = orders?.find((o) => o.id === openId) ?? null;
  const openCount = (orders ?? []).filter((o) => o.status === 'draft' || o.status === 'ordered').length;

  return (
    <div>
      <PageHeader title="Sipariş" subtitle="Tüketim hızına, minimum stoğa ve tedarik süresine göre ne zaman ne kadar sipariş verileceğini önerir; siparişi tedarikçiye gönderip teslim alınca stoğa işler."
        actions={<Button icon={<RefreshCw className="h-4 w-4" />} onClick={load}>Yenile</Button>} />
      <div className="mb-4">
        <Tabs value={tab} onChange={setTab} items={[
          { value: 'suggest', label: 'Sipariş önerisi' },
          { value: 'orders', label: `Siparişler${openCount ? ` (${openCount} açık)` : ''}` },
        ]} />
      </div>
      <ReadOnly when={!canEdit}>
        {tab === 'suggest'
          ? <SuggestTab stock={stock} usage={usage} orders={orders ?? []} onCreated={async (o) => { await load(); setTab('orders'); setOpenId(o.id); }} />
          : <OrdersTab orders={orders} onOpen={setOpenId} />}
      </ReadOnly>
      {open && <OrderModal key={open.id} order={open} ingredients={data.ingredients} supplier={data.suppliers.find((s) => s.id === open.supplierId) ?? null}
        canEdit={canEdit} onClose={() => setOpenId(null)} onChanged={load} />}
    </div>
  );
}

// ===================================================================== öneri
function SuggestTab({ stock, usage, orders, onCreated }: { stock: Map<string, number> | null; usage: UsageRow[]; orders: PurchaseOrder[]; onCreated: (o: PurchaseOrder) => Promise<void> }) {
  const data = useStore();
  const branchIngs = useBranchIngredients(); // minimum stok seçili şubeye özel
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const s = data.settings;
  const [avg, setAvg] = useState<7 | 14 | 28>(s.orderAvgDays ?? 14);
  const [cover, setCover] = useState<number | null>(s.orderCoverDays ?? 7);
  const [safety, setSafety] = useState<number | null>(s.orderSafetyDays ?? 2);
  const [qty, setQty] = useState<Map<string, number>>(new Map());
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [supOverride, setSupOverride] = useState<Map<string, string>>(new Map());
  const [editSup, setEditSup] = useState<Supplier | null>(null);
  const [busy, setBusy] = useState('');
  const canSettings = useCan('settings');

  const list = useMemo(() => stock ? suggestOrders({
    ingredients: branchIngs, suppliers: data.suppliers, supplierItems: data.supplierItems, settings: s,
    stock, usage, openOrders: orders, today: today(), avgDays: avg, coverDays: cover ?? 7, safetyDays: safety ?? 0,
  }).map((x) => {
    const sid = supOverride.get(x.ing.id);
    if (sid === undefined) return x;
    const sup = data.suppliers.find((y) => y.id === sid) ?? null;
    return { ...x, choice: { supplier: sup, price: x.packagePrice, reason: 'preferred' as const } };
  }) : null, [branchIngs, data.suppliers, data.supplierItems, s, stock, usage, orders, avg, cover, safety, supOverride]);

  const pk = useCallback((x: Suggestion) => qty.get(x.ing.id) ?? x.packages, [qty]);
  const groups = useMemo(() => groupBySupplier((list ?? []).filter((x) => !skip.has(x.ing.id)), pk), [list, skip, pk]);
  const skipped = (list ?? []).filter((x) => skip.has(x.ing.id));
  const grand = groups.reduce((a, g) => a + g.total, 0);

  const create = async (key: string, status: 'draft' | 'ordered') => {
    const g = groups.find((x) => x.key === key);
    if (!g) return;
    const items: PurchaseOrderItem[] = g.items.filter((x) => pk(x) > 0).map((x) => ({
      ingredientId: x.ing.id, name: x.ing.name, packages: pk(x), packageSize: x.ing.packageSize || 1, packagePrice: x.packagePrice,
    }));
    if (!items.length) return;
    if (status === 'ordered' && !(await confirm(`${g.supplier?.name ?? 'Tedarikçisiz'} için ${items.length} kalemlik sipariş "verildi" olarak kaydedilsin mi? (${money(g.total, s.currency, 0)})`, { title: 'Sipariş ver', okLabel: 'Sipariş verildi', tone: 'primary' }))) return;
    setBusy(key);
    try {
      const lead = g.supplier?.leadDays ?? s.defaultLeadDays ?? 1;
      const o = await api.createPurchaseOrder({
        supplierId: g.supplier?.id ?? null, supplierName: g.supplier?.name ?? '', items, status,
        expectedDate: new Date(Date.now() + lead * 86400000).toISOString().slice(0, 10),
      });
      toast(`Sipariş #${o.number} oluşturuldu`);
      setQty(new Map());
      await onCreated(o);
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };

  if (!list) return <p className="p-8 text-center text-sm text-slate-500">Hesaplanıyor…</p>;
  const tracked = usage.length;

  return (
    <div>
      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Tüketim hızı">
            <Tabs value={String(avg) as '7' | '14' | '28'} onChange={(v) => setAvg(Number(v) as 7 | 14 | 28)} items={[
              { value: '7', label: 'Son 7 gün' }, { value: '14', label: 'Son 14 gün' }, { value: '28', label: 'Son 28 gün' },
            ]} />
          </Field>
          <Field label="Kaç günlük sipariş" className="w-36"><NumInput keepEnabled value={cover} onChange={(v) => setCover(v && v > 0 ? Math.min(v, 90) : 1)} suffix="gün" /></Field>
          <Field label="Emniyet payı" className="w-32"><NumInput keepEnabled value={safety} onChange={(v) => setSafety(Math.max(0, Math.min(v ?? 0, 30)))} suffix="gün" /></Field>
          {(avg !== (s.orderAvgDays ?? 14) || cover !== (s.orderCoverDays ?? 7) || safety !== (s.orderSafetyDays ?? 2)) && canSettings && (
            <Button size="sm" variant="ghost" onClick={() => { useStore.getState().updateSettings({ orderAvgDays: avg, orderCoverDays: cover ?? 7, orderSafetyDays: safety ?? 0 }); toast('Varsayılan olarak ayarlandı — Kaydet ile onaylayın'); }}>Varsayılan yap</Button>
          )}
          <div className="grid flex-1 grid-cols-3 gap-3">
            <Stat label="Sipariş gereken" value={`${list.length - skipped.length} kalem`} hint={`${list.filter((x) => x.urgency !== 'soon').length} acil / stok yok`} tone={list.some((x) => x.urgency === 'out') ? 'bad' : undefined} />
            <Stat label="Tedarikçi" value={groups.filter((g) => g.key).length} hint={groups.some((g) => !g.key) ? 'Tedarikçisi belli olmayan kalemler var' : undefined} />
            <Stat label="Tahmini tutar" value={money(grand, s.currency, 0)} hint="KDV hariç paket fiyatlarıyla" />
          </div>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Sipariş noktası = günlük tüketim × (tedarik süresi + {safety ?? 0} gün emniyet) + minimum stok. Stok + açık siparişler bu noktanın altına inince, bu seviyeye ek {cover ?? 7} günlük ihtiyaç tam paket olarak önerilir.
          Tedarik süresi tedarikçide yoksa {s.defaultLeadDays ?? 1} gün sayılır. {tracked ? `Son 28 günde ${tracked} hammaddenin tüketimi var.` : 'Henüz satış veya fire kaydı yok; yalnızca minimum stoğun altındakiler önerilir.'}
        </p>
      </Card>

      {!groups.length ? (
        <EmptyState title="Şu an sipariş gereken hammadde yok" icon={<CheckCircle2 className="h-8 w-8 text-emerald-500" />}>
          Stoklar ve açık siparişler tedarik süresi boyunca yetiyor. Hammaddelere minimum stok girerek ve satış/sayım kayıtlarını düzenli tutarak öneriyi iyileştirebilirsiniz.
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <Card key={g.key || 'none'} padded={false}
              title={<span className="flex items-center gap-2">
                <Truck className="h-4 w-4 text-slate-400" />{g.supplier?.name ?? 'Tedarikçisi belli değil'}
                {g.supplier && <button type="button" className="text-xs font-normal text-slate-500 hover:text-brand-700 hover:underline" onClick={() => setEditSup(g.supplier)}>
                  tedarik {g.supplier.leadDays ?? s.defaultLeadDays ?? 1} gün{g.supplier.phone ? ` · ${g.supplier.phone}` : ' · telefon ekle'}
                </button>}
              </span>}
              actions={<>
                <span className="text-sm font-semibold tabular-nums">{money(g.total, s.currency, 0)}</span>
                <Button size="sm" icon={<Save className="h-3.5 w-3.5" />} disabled={!!busy} onClick={() => create(g.key, 'draft')}>Taslak oluştur</Button>
                <Button size="sm" variant="primary" icon={<Send className="h-3.5 w-3.5" />} disabled={!!busy} onClick={() => create(g.key, 'ordered')}>Sipariş ver</Button>
              </>}>
              <div className="overflow-x-auto">
                <table className={clsx(tableCls, 'min-w-[980px]')}>
                  <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2">Hammadde</th><th className="px-3 py-2 text-right">Stok</th><th className="px-3 py-2 text-right">Siparişte</th>
                    <th className="px-3 py-2 text-right">Günlük</th><th className="px-3 py-2 text-right">Kalan</th><th className="px-3 py-2 text-right">Min.</th>
                    <th className="w-36 px-3 py-2">Paket</th><th className="px-3 py-2 text-right">Tutar</th><th className="w-40 px-3 py-2">Tedarikçi</th><th></th>
                  </tr></thead>
                  <tbody>
                    {g.items.map((x) => {
                      const u = x.ing.unit;
                      return (
                        <tr key={x.ing.id}>
                          <td>
                            <span className="font-medium">{x.ing.name}</span> <Badge tone={URGENCY[x.urgency].tone}>{URGENCY[x.urgency].label}</Badge>
                            <span className="block text-xs text-slate-500">{x.ing.group} · paket {packLabel(x.ing.packageSize || 1, u)}{x.choice.reason === 'cheapest' ? ' · en ucuz tedarikçi' : ''}</span>
                          </td>
                          <td className={clsx('text-right tabular-nums', x.stock <= 0 && 'font-semibold text-rose-600')}>{fmtStock(x.stock, u)}</td>
                          <td className="text-right tabular-nums text-slate-500">{x.onOrder ? fmtStock(x.onOrder, u) : '—'}</td>
                          <td className="text-right tabular-nums">{x.daily ? fmtStock(x.daily, u) : '—'}</td>
                          <td className="text-right tabular-nums">{x.daysLeft === null ? '—' : `${x.daysLeft.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} gün`}</td>
                          <td className="text-right tabular-nums text-slate-500">{x.ing.minStock ? fmtStock(x.ing.minStock, u) : '—'}</td>
                          <td>
                            <div className="flex items-center gap-2">
                              <NumInput value={pk(x)} digits={0} className="w-16" onChange={(v) => setQty((m) => new Map(m).set(x.ing.id, Math.max(0, Math.round(v ?? 0))))} />
                              <span className="whitespace-nowrap text-xs text-slate-500">= {packLabel(pk(x) * (x.ing.packageSize || 1), u)}</span>
                            </div>
                          </td>
                          <td className="text-right tabular-nums">{x.packagePrice ? money(pk(x) * x.packagePrice, s.currency, 0) : '—'}</td>
                          <td>
                            <Select value={x.choice.supplier?.id ?? ''} onChange={(e) => setSupOverride((m) => new Map(m).set(x.ing.id, e.target.value))} className="h-8 text-xs">
                              <option value="">— seçin —</option>
                              {data.suppliers.map((sp) => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
                            </Select>
                          </td>
                          <td><Button size="sm" variant="ghost" onClick={() => setSkip((m) => new Set(m).add(x.ing.id))}>Çıkar</Button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          ))}
          {skipped.length > 0 && (
            <p className="text-xs text-slate-500">Listeden çıkarılan: {skipped.map((x) => x.ing.name).join(', ')} · <button type="button" className="text-brand-700 hover:underline" onClick={() => setSkip(new Set())}>geri al</button></p>
          )}
        </div>
      )}
      {editSup && <SupplierModal supplier={editSup} onClose={() => setEditSup(null)} />}
      {dialog}
    </div>
  );
}

/** Tedarikçinin telefonu ve tedarik süresi (taslak; Kaydet ile onaylanır) */
function SupplierModal({ supplier, onClose }: { supplier: Supplier; onClose: () => void }) {
  const toast = useToast();
  const [phone, setPhone] = useState(supplier.phone ?? '');
  const [lead, setLead] = useState<number | null>(supplier.leadDays ?? null);
  return (
    <Modal open onClose={onClose} title={supplier.name} size="sm" footer={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" onClick={() => {
        useStore.getState().updateSupplier(supplier.id, { phone: phone.trim() || undefined, leadDays: lead === null ? undefined : Math.max(0, Math.round(lead)) });
        toast('Tedarikçi güncellendi — Kaydet ile onaylayın'); onClose();
      }}>Uygula</Button>
    </>}>
      <div className="space-y-3">
        <Field label="Telefon (WhatsApp)"><Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0532 123 45 67" /></Field>
        <Field label="Tedarik süresi" hint="Sipariş verildikten kaç gün sonra teslim edilir"><NumInput value={lead} onChange={setLead} allowEmpty digits={0} suffix="gün" /></Field>
      </div>
    </Modal>
  );
}

// ===================================================================== siparişler
function OrdersTab({ orders, onOpen }: { orders: PurchaseOrder[] | null; onOpen: (id: string) => void }) {
  const currency = useStore((s) => s.settings.currency);
  const [f, setF] = useState<'open' | 'all'>('open');
  if (!orders) return <p className="p-8 text-center text-sm text-slate-500">Yükleniyor…</p>;
  const list = orders.filter((o) => f === 'all' || o.status === 'draft' || o.status === 'ordered');
  return (
    <Card padded={false} title="Satın alma siparişleri" actions={<Tabs value={f} onChange={setF} items={[{ value: 'open', label: 'Açık' }, { value: 'all', label: `Tümü (${orders.length})` }]} />}>
      {list.length ? (
        <table className={tableCls}>
          <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="px-3 py-2">No</th><th className="px-3 py-2">Tedarikçi</th><th className="px-3 py-2">Durum</th><th className="px-3 py-2">Sipariş</th>
            <th className="px-3 py-2">Teslim</th><th className="px-3 py-2 text-right">Kalem</th><th className="px-3 py-2 text-right">Tutar</th><th className="px-3 py-2">Oluşturan</th>
          </tr></thead>
          <tbody>
            {list.map((o) => {
              const late = o.status === 'ordered' && o.expectedDate && o.expectedDate < today();
              return (
                <tr key={o.id} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" onClick={() => onOpen(o.id)}>
                  <td className="font-semibold tabular-nums">#{o.number}</td>
                  <td className="font-medium">{o.supplierName || '—'}</td>
                  <td><Badge tone={STATUS[o.status].tone}>{STATUS[o.status].label}</Badge>{late && <Badge tone="amber" className="ml-1">Gecikti</Badge>}</td>
                  <td className="tabular-nums text-slate-500">{o.orderDate ? fmtDate(o.orderDate) : '—'}</td>
                  <td className="tabular-nums text-slate-500">{o.receivedDate ? fmtDate(o.receivedDate) : o.expectedDate ? `beklenen ${fmtDate(o.expectedDate)}` : '—'}</td>
                  <td className="text-right tabular-nums">{o.items.length}</td>
                  <td className="text-right tabular-nums">{money(orderTotal(o), currency, 0)}</td>
                  <td className="text-xs text-slate-500">{o.createdBy}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : <EmptyState title={f === 'open' ? 'Açık sipariş yok' : 'Henüz sipariş yok'} icon={<ShoppingBasket className="h-8 w-8 text-slate-400" />}>"Sipariş önerisi" sekmesinden tek tıkla tedarikçi bazında sipariş oluşturabilirsiniz.</EmptyState>}
    </Card>
  );
}

function OrderModal({ order, ingredients, supplier, canEdit, onClose, onChanged }: {
  order: PurchaseOrder; ingredients: Ingredient[]; supplier: Supplier | null; canEdit: boolean; onClose: () => void; onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const s = useStore((x) => x.settings);
  const [items, setItems] = useState(order.items);
  const [note, setNote] = useState(order.note);
  const [expected, setExpected] = useState(order.expectedDate ?? '');
  const [receive, setReceive] = useState(false);
  const editable = canEdit && (order.status === 'draft' || order.status === 'ordered');
  const dirty = JSON.stringify(items) !== JSON.stringify(order.items) || note !== order.note || (expected || null) !== order.expectedDate;
  const ingOf = (id: string) => ingredients.find((i) => i.id === id);
  const unit = (it: PurchaseOrderItem) => ingOf(it.ingredientId)?.unit ?? '';
  const label = (it: PurchaseOrderItem) => packLabel(it.packageSize, unit(it));
  const draft = { ...order, items, note, expectedDate: expected || null };
  const text = orderText(draft, s.businessName, label);

  const run = async (fn: () => Promise<unknown>, msg: string, close = false) => {
    try { await fn(); toast(msg); await onChanged(); if (close) onClose(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  const save = (status?: PoStatus) => run(() => api.updatePurchaseOrder(order.id, { items: items.filter((i) => i.packages > 0), note, expectedDate: expected || null, ...(status ? { status } : {}) }),
    status === 'ordered' ? 'Sipariş verildi olarak işaretlendi' : status === 'cancelled' ? 'Sipariş iptal edildi' : 'Sipariş kaydedildi', status === 'cancelled');

  const print = () => {
    const w = window.open('', '_blank', 'width=800,height=900');
    if (!w) { toast('Açılır pencere engellendi', 'err'); return; }
    const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    w.document.write(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>Sipariş #${order.number}</title>
      <style>body{font:14px system-ui,sans-serif;margin:32px;color:#111}h1{font-size:20px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:16px}
      th,td{border-bottom:1px solid #ddd;padding:6px 4px;text-align:left}td.n,th.n{text-align:right}.m{color:#555}</style></head><body>
      <h1>${esc(s.businessName)} — Sipariş #${order.number}</h1>
      <div class="m">Tedarikçi: <b>${esc(order.supplierName || '—')}</b>${supplier?.phone ? ` · ${esc(supplier.phone)}` : ''}<br>
      Tarih: ${fmtDate(order.orderDate ?? today())}${expected ? ` · Teslim: ${fmtDate(expected)}` : ''}</div>
      <table><thead><tr><th>Ürün</th><th class="n">Adet</th><th>Paket</th><th class="n">Birim fiyat</th><th class="n">Tutar</th></tr></thead><tbody>
      ${items.map((i) => `<tr><td>${esc(i.name)}</td><td class="n">${i.packages}</td><td>${esc(label(i))}</td><td class="n">${i.packagePrice ? money(i.packagePrice) : ''}</td><td class="n">${i.packagePrice ? money(i.packages * i.packagePrice) : ''}</td></tr>`).join('')}
      </tbody><tfoot><tr><th colspan="4">Toplam (KDV hariç)</th><th class="n">${money(orderTotal(draft))}</th></tr></tfoot></table>
      ${note ? `<p>${esc(note)}</p>` : ''}<script>onload=()=>print()</script></body></html>`);
    w.document.close();
  };
  const xlsx = () => exportSheetsXlsx(`Sipariş ${order.number} ${order.supplierName}`, [{
    name: 'Sipariş', rows: items.map((i) => ({ Ürün: i.name, Adet: i.packages, Paket: label(i), 'Paket fiyatı': i.packagePrice ?? '', Tutar: i.packagePrice ? Math.round(i.packages * i.packagePrice * 100) / 100 : '' })),
  }]);
  const wa = waPhone(supplier?.phone);

  return (
    <Modal open onClose={onClose} size="lg" title={<span className="flex items-center gap-2">Sipariş #{order.number} · {order.supplierName || 'Tedarikçisiz'} <Badge tone={STATUS[order.status].tone}>{STATUS[order.status].label}</Badge></span>}
      footer={<>
        {canEdit && order.status !== 'received' && <Button variant="ghost" className="mr-auto text-rose-600" icon={<Trash2 className="h-4 w-4" />} onClick={async () => {
          if (await confirm(`Sipariş #${order.number} silinsin mi?`, { tone: 'danger', okLabel: 'Sil' })) await run(() => api.deletePurchaseOrder(order.id), 'Sipariş silindi', true);
        }}>Sil</Button>}
        {editable && <Button icon={<Ban className="h-4 w-4" />} onClick={async () => { if (await confirm(`Sipariş #${order.number} iptal edilsin mi?`)) await save('cancelled'); }}>İptal et</Button>}
        {editable && dirty && <Button icon={<Save className="h-4 w-4" />} onClick={() => save()}>Kaydet</Button>}
        {editable && order.status === 'draft' && <Button variant="primary" icon={<Send className="h-4 w-4" />} onClick={() => save('ordered')}>Sipariş verildi</Button>}
        {editable && order.status === 'ordered' && <Button variant="primary" icon={<PackageCheck className="h-4 w-4" />} disabled={dirty} title={dirty ? 'Önce değişiklikleri kaydedin' : undefined} onClick={() => setReceive(true)}>Teslim al</Button>}
      </>}>
      <ReadOnly when={!editable}>
        <div className="mb-3 grid gap-3 sm:grid-cols-3">
          <Field label="Beklenen teslim"><Input type="date" value={expected} onChange={(e) => setExpected(e.target.value)} /></Field>
          <Field label="Not" className="sm:col-span-2"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="ör. sabah 9'dan önce teslim" /></Field>
        </div>
        <table className={tableCls}>
          <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="px-3 py-2">Ürün</th><th className="w-32 px-3 py-2">Paket adedi</th><th className="px-3 py-2">Paket</th><th className="w-36 px-3 py-2">Paket fiyatı</th>
            <th className="px-3 py-2 text-right">Tutar</th>{order.status === 'received' && <th className="px-3 py-2 text-right">Gelen</th>}<th></th>
          </tr></thead>
          <tbody>
            {items.map((it, k) => (
              <tr key={it.ingredientId}>
                <td className="font-medium">{it.name}</td>
                <td><NumInput value={it.packages} digits={2} onChange={(v) => setItems((l) => l.map((x, j) => (j === k ? { ...x, packages: Math.max(0, v ?? 0) } : x)))} /></td>
                <td className="text-slate-500">{label(it)}</td>
                <td><NumInput value={it.packagePrice} allowEmpty suffix="₺" onChange={(v) => setItems((l) => l.map((x, j) => (j === k ? { ...x, packagePrice: v } : x)))} /></td>
                <td className="text-right tabular-nums">{it.packagePrice ? money(it.packages * it.packagePrice, s.currency, 0) : '—'}</td>
                {order.status === 'received' && <td className="text-right tabular-nums">{fmtStock(it.receivedQty ?? 0, unit(it))}</td>}
                <td>{editable && <IconButton title="Kalemi çıkar" className="hover:text-rose-600" onClick={() => setItems((l) => l.filter((_, j) => j !== k))}><Trash2 className="h-3.5 w-3.5" /></IconButton>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={4} className="text-right font-semibold">Toplam (KDV hariç)</td><td className="text-right font-semibold tabular-nums">{money(orderTotal(draft), s.currency, 0)}</td><td colSpan={2}></td></tr></tfoot>
        </table>
      </ReadOnly>

      <div className="mt-4 rounded-lg bg-slate-50 p-3 dark:bg-slate-900/60">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <p className="mr-auto text-xs font-semibold uppercase tracking-wide text-slate-500">Tedarikçiye gönder</p>
          <Button size="sm" keepEnabled icon={<ClipboardCopy className="h-3.5 w-3.5" />} onClick={() => { void navigator.clipboard?.writeText(text).then(() => toast('Sipariş metni kopyalandı'), () => toast('Kopyalanamadı', 'err')); }}>Metni kopyala</Button>
          <a href={`https://wa.me/${wa}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer noopener" className={clsx(!wa && 'pointer-events-none opacity-50')} title={wa ? undefined : 'Tedarikçinin telefonu tanımlı değil'}>
            <Button size="sm" keepEnabled icon={<MessageCircle className="h-3.5 w-3.5" />}>WhatsApp</Button>
          </a>
          <Button size="sm" keepEnabled icon={<Printer className="h-3.5 w-3.5" />} onClick={print}>Yazdır / PDF</Button>
          <Button size="sm" keepEnabled icon={<Download className="h-3.5 w-3.5" />} onClick={xlsx}>Excel</Button>
        </div>
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-xs text-slate-600 dark:text-slate-300">{text}</pre>
      </div>
      {order.createdBy && <p className="mt-2 text-xs text-slate-400">Oluşturan: {order.createdBy} · {fmtDate(order.createdAt.slice(0, 10))}{order.receivedDate ? ` · teslim ${fmtDate(order.receivedDate)}` : ''}</p>}
      {receive && <ReceiveModal order={order} unit={unit} label={label} onClose={() => setReceive(false)} onDone={async () => { setReceive(false); await onChanged(); onClose(); }} />}
      {dialog}
    </Modal>
  );
}

/** Teslim alma: gelen miktar ve fiyat → stok girişi; fiyatı değişenler isteğe bağlı hammaddeye işlenir */
function ReceiveModal({ order, unit, label, onClose, onDone }: {
  order: PurchaseOrder; unit: (i: PurchaseOrderItem) => string; label: (i: PurchaseOrderItem) => string; onClose: () => void; onDone: () => Promise<void>;
}) {
  const toast = useToast();
  const ingredients = useStore((s) => s.ingredients);
  const [date, setDate] = useState(today());
  const [rows, setRows] = useState(order.items.map((i) => ({ ...i, got: i.packages as number | null })));
  const [updatePrice, setUpdatePrice] = useState(true);
  const [busy, setBusy] = useState(false);
  const changed = rows.filter((r) => { const ing = ingredients.find((i) => i.id === r.ingredientId); return ing && r.packagePrice && r.packageSize === ing.packageSize && Math.abs(r.packagePrice - ing.packagePrice) > 0.004; });
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.receivePurchaseOrder(order.id, { date, lines: rows.map((x) => ({ ingredientId: x.ingredientId, receivedQty: (x.got ?? 0) * x.packageSize, packagePrice: x.packagePrice })) });
      if (updatePrice && changed.length) {
        const st = useStore.getState();
        changed.forEach((x) => st.setIngredientPrice(x.ingredientId, x.packagePrice!, `Sipariş #${order.number}${order.supplierName ? ` · ${order.supplierName}` : ''}`, date));
      }
      toast(`Teslim alındı: ${r.movements} kalem stoğa girdi${updatePrice && changed.length ? `; ${changed.length} fiyat değişikliği Kaydet ile onaylanacak` : ''}`);
      await onDone();
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Sipariş #${order.number} teslim al`} footer={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" icon={<PackageCheck className="h-4 w-4" />} disabled={busy} onClick={submit}>{busy ? 'Kaydediliyor…' : 'Teslim al ve stoğa ekle'}</Button>
    </>}>
      <Field label="Teslim tarihi" className="mb-3 w-44"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
      <table className={tableCls}>
        <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <th className="px-3 py-2">Ürün</th><th className="px-3 py-2 text-right">Sipariş</th><th className="w-32 px-3 py-2">Gelen paket</th><th className="w-36 px-3 py-2">Paket fiyatı</th>
        </tr></thead>
        <tbody>
          {rows.map((r, k) => (
            <tr key={r.ingredientId}>
              <td className="font-medium">{r.name}<span className="block text-xs text-slate-500">{label(r)} · {fmtStock((r.got ?? 0) * r.packageSize, unit(r))} stoğa girer</span></td>
              <td className="text-right tabular-nums text-slate-500">{r.packages}</td>
              <td><NumInput value={r.got} allowEmpty digits={2} onChange={(v) => setRows((l) => l.map((x, j) => (j === k ? { ...x, got: v } : x)))} /></td>
              <td><NumInput value={r.packagePrice} allowEmpty suffix="₺" onChange={(v) => setRows((l) => l.map((x, j) => (j === k ? { ...x, packagePrice: v } : x)))} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3"><Toggle checked={updatePrice} onChange={setUpdatePrice} label={`Fiyatı değişen ${changed.length} kalemi hammadde fiyatına işle (fiyat geçmişine eklenir)`} /></div>
    </Modal>
  );
}
