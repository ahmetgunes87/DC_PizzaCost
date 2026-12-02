import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, Beaker, Box, ChefHat, Coins, Plus, Repeat, Trash2 } from 'lucide-react';
import { clsx } from 'clsx';
import type { LineType, RecipeLine } from '../types';
import { CostEngine } from '../lib/calc';
import { money, pct, qty as fmtQty, trIncludes, uid } from '../lib/format';
import { useStore } from '../store';
import { Badge, Button, IconButton, Modal, NumInput, SearchInput, Tabs, tableCls, useReadOnly } from './ui';

export const typeMeta: Record<LineType, { label: string; icon: typeof Box; tone: 'slate' | 'blue' | 'purple' | 'amber' }> = {
  ingredient: { label: 'Hammadde', icon: Box, tone: 'slate' },
  sub: { label: 'Ara reçete', icon: Beaker, tone: 'blue' },
  product: { label: 'Ürün', icon: ChefHat, tone: 'purple' },
  fixed: { label: 'Sabit', icon: Coins, tone: 'amber' },
};

export function refLink(l: RecipeLine) {
  if (!l.refId) return null;
  if (l.type === 'ingredient') return `/hammaddeler?id=${l.refId}`;
  if (l.type === 'sub') return `/ara-receteler/${l.refId}`;
  if (l.type === 'product') return `/urunler/${l.refId}`;
  return null;
}

export interface PickResult {
  type: LineType;
  refId?: string;
  name: string;
}

export function RefPicker({ open, onClose, onPick, engine, excludeId, allowProducts = true, allowFixed = true }: {
  open: boolean; onClose: () => void; onPick: (r: PickResult) => void; engine: CostEngine; excludeId?: string;
  allowProducts?: boolean; allowFixed?: boolean;
}) {
  const ingredients = useStore((s) => s.ingredients);
  const subs = useStore((s) => s.subRecipes);
  const products = useStore((s) => s.products);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'all' | LineType>('all');
  // her açılışta arama boş başlar
  useEffect(() => { if (open) setQ(''); }, [open]);
  const pick = (r: PickResult) => { setQ(''); onPick(r); };

  const results = useMemo(() => {
    const out: (PickResult & { sub: string; cost: string })[] = [];
    if (tab === 'all' || tab === 'ingredient')
      ingredients.forEach((i) => trIncludes(i.name + ' ' + i.group, q) && out.push({
        type: 'ingredient', refId: i.id, name: i.name, sub: i.group, cost: `${money(engine.ingredientUnitCost(i.id) * (i.unit === 'g' || i.unit === 'ml' ? 1000 : 1))} / ${i.unit === 'g' ? 'kg' : i.unit === 'ml' ? 'lt' : i.unit}`,
      }));
    if (tab === 'all' || tab === 'sub')
      subs.forEach((s) => s.id !== excludeId && trIncludes(s.name, q) && out.push({
        type: 'sub', refId: s.id, name: s.name, sub: `${fmtQty(s.yieldQty)} ${s.yieldUnit} çıkar`, cost: `${money(engine.subUnitCost(s.id) * (s.yieldUnit === 'g' ? 1000 : 1))} / ${s.yieldUnit === 'g' ? 'kg' : s.yieldUnit}`,
      }));
    if (allowProducts && (tab === 'all' || tab === 'product'))
      products.forEach((p) => p.id !== excludeId && trIncludes(p.name, q) && out.push({
        type: 'product', refId: p.id, name: p.name, sub: 'Ürün (porsiyon)', cost: money(engine.productCost(p.id)),
      }));
    return out.slice(0, 120);
  }, [q, tab, ingredients, subs, products, engine, excludeId, allowProducts]);

  const tabs: { value: 'all' | LineType; label: string }[] = [
    { value: 'all', label: 'Tümü' }, { value: 'ingredient', label: 'Hammadde' }, { value: 'sub', label: 'Ara reçete' },
  ];
  if (allowProducts) tabs.push({ value: 'product', label: 'Ürün' });

  return (
    <Modal open={open} onClose={onClose} title="Kalem seç" size="lg">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} className="min-w-[220px] flex-1" placeholder="Hammadde, ara reçete veya ürün ara…" />
        <Tabs value={tab} onChange={setTab} items={tabs} />
      </div>
      <div className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200 dark:divide-slate-800 dark:ring-slate-800">
        {allowFixed && tab === 'all' && !q && (
          <button className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800" onClick={() => pick({ type: 'fixed', name: 'Sabit maliyet' })}>
            <Coins className="h-4 w-4 text-amber-500" />
            <div className="flex-1"><p className="text-sm font-medium">Sabit maliyet</p><p className="text-xs text-slate-500">Ambalaj, enerji, servis gibi tutar bazlı kalem</p></div>
          </button>
        )}
        {results.map((r) => {
          const M = typeMeta[r.type];
          return (
            <button key={r.type + r.refId} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800" onClick={() => pick(r)}>
              <M.icon className="h-4 w-4 text-slate-400" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{r.name}</p>
                <p className="text-xs text-slate-500">{r.sub}</p>
              </div>
              <span className="text-xs tabular-nums text-slate-500">{r.cost}</span>
            </button>
          );
        })}
        {!results.length && <p className="p-6 text-center text-sm text-slate-500">Sonuç yok</p>}
      </div>
    </Modal>
  );
}

export function LineEditor({ lines, onChange, engine, excludeId, total, allowProducts = true }: {
  lines: RecipeLine[]; onChange: (l: RecipeLine[]) => void; engine: CostEngine; excludeId?: string; total: number; allowProducts?: boolean;
}) {
  const [picker, setPicker] = useState<{ mode: 'add' } | { mode: 'replace'; id: string } | null>(null);
  const readOnly = useReadOnly();
  const upd = (id: string, p: Partial<RecipeLine>) => onChange(lines.map((l) => (l.id === id ? { ...l, ...p } : l)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= lines.length) return;
    const n = [...lines];
    [n[i], n[j]] = [n[j], n[i]];
    onChange(n);
  };
  const onPick = (r: PickResult) => {
    if (picker?.mode === 'replace') {
      upd(picker.id, { type: r.type, refId: r.refId, ...(r.type === 'fixed' ? { amount: 0, qty: 1 } : {}) });
    } else {
      onChange([...lines, { id: uid('l'), type: r.type, refId: r.refId, label: r.type === 'fixed' ? 'Sabit maliyet' : r.name, qty: r.type === 'fixed' ? 1 : 0, yieldPct: 100, ...(r.type === 'fixed' ? { amount: 0 } : {}) }]);
    }
    setPicker(null);
  };

  return (
    <div>
      <div className="overflow-x-auto">
        <table className={clsx(tableCls, 'min-w-[720px] table-fixed')}>
          <colgroup>
            <col style={{ width: 32 }} />
            <col />
            <col style={{ width: 120 }} />
            <col style={{ width: 76 }} />
            <col style={{ width: 108 }} />
            <col style={{ width: 92 }} />
            <col style={{ width: 48 }} />
            <col style={{ width: 120 }} />
          </colgroup>
          <thead>
            <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2"></th>
              <th className="px-3 py-2">Kalem / satır adı</th>
              <th className="px-3 py-2 text-right">Miktar</th>
              <th className="px-3 py-2 text-right" title="Kullanılabilir oran. 100 = fire yok, 90 = %10 fire">Verim %</th>
              <th className="px-3 py-2 text-right">Birim maliyet</th>
              <th className="px-3 py-2 text-right">Maliyet</th>
              <th className="px-3 py-2 text-right">Pay</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const M = typeMeta[l.type];
              const unit = engine.lineUnit(l);
              const cost = engine.lineCost(l);
              const unitCost = engine.lineUnitCost(l);
              const link = refLink(l);
              const missing = l.type !== 'fixed' && !engine[l.type === 'ingredient' ? 'ingredient' : l.type === 'sub' ? 'sub' : 'product'](l.refId);
              const bigUnit = unit === 'g' || unit === 'ml';
              return (
                <tr key={l.id} className={clsx(missing && 'bg-rose-50 dark:bg-rose-950/30')}>
                  <td><M.icon className={clsx('h-4 w-4', l.type === 'sub' ? 'text-sky-500' : l.type === 'product' ? 'text-violet-500' : l.type === 'fixed' ? 'text-amber-500' : 'text-slate-400')} /></td>
                  <td title={`${M.label}: ${engine.lineRefName(l)}`}>
                    <div className="truncate">
                      {link ? <Link to={link} className="font-medium hover:text-brand-700 hover:underline">{engine.lineRefName(l)}</Link>
                        : <span className="font-medium">{engine.lineRefName(l)}</span>}
                    </div>
                    <input value={l.label} disabled={readOnly} onChange={(e) => upd(l.id, { label: e.target.value })} placeholder="Satır adı / not"
                      className="mt-0.5 w-full rounded border-0 bg-transparent px-0 py-0 text-xs text-slate-500 ring-0 placeholder:text-slate-300 hover:text-slate-700 focus:ring-1 focus:ring-brand-500 dark:hover:text-slate-300" />
                    {missing && <Badge tone="red">Kayıt silinmiş</Badge>}
                  </td>
                  <td>
                    {l.type === 'fixed' ? (
                      <NumInput compact value={l.amount ?? 0} onChange={(v) => upd(l.id, { amount: v ?? 0 })} suffix="₺" />
                    ) : (
                      <NumInput compact value={l.qty} onChange={(v) => upd(l.id, { qty: v ?? 0 })} digits={3} suffix={unit} />
                    )}
                  </td>
                  <td>{l.type !== 'fixed' && <NumInput compact value={l.yieldPct} onChange={(v) => upd(l.id, { yieldPct: v && v > 0 ? v : 100 })} digits={1} />}</td>
                  <td className="whitespace-nowrap text-right text-xs tabular-nums text-slate-500">
                    {l.type === 'fixed' ? '—' : bigUnit ? `${money(unitCost * 1000)}/${unit === 'g' ? 'kg' : 'lt'}` : `${money(unitCost)}/${unit}`}
                  </td>
                  <td className="whitespace-nowrap text-right font-semibold tabular-nums">{money(cost)}</td>
                  <td className="text-right tabular-nums text-slate-500">{total ? pct((cost / total) * 100, 0) : '—'}</td>
                  <td className="sticky right-0 bg-white shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.25)] dark:bg-slate-900">
                    <div className="flex justify-end">
                      <IconButton title="Yukarı" onClick={() => move(i, -1)} disabled={i === 0}><ArrowUp className="h-3.5 w-3.5" /></IconButton>
                      <IconButton title="Aşağı" onClick={() => move(i, 1)} disabled={i === lines.length - 1}><ArrowDown className="h-3.5 w-3.5" /></IconButton>
                      <IconButton title="Kalemi değiştir" onClick={() => setPicker({ mode: 'replace', id: l.id })}><Repeat className="h-3.5 w-3.5" /></IconButton>
                      <IconButton title="Kalemi listeden sil" onClick={() => onChange(lines.filter((x) => x.id !== l.id))} className="!text-rose-500 hover:bg-rose-50 hover:!text-rose-700 dark:hover:bg-rose-950"><Trash2 className="h-3.5 w-3.5" /></IconButton>
                    </div>
                  </td>
                </tr>
              );
            })}
            {!lines.length && (
              <tr><td colSpan={8} className="py-8 text-center text-slate-500">Henüz kalem yok. "Kalem ekle" ile hammadde, ara reçete veya ürün ekleyin.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex items-center justify-between">
        <Button icon={<Plus className="h-4 w-4" />} onClick={() => setPicker({ mode: 'add' })}>Kalem ekle</Button>
        <p className="text-sm text-slate-500">Toplam: <span className="font-semibold text-slate-900 dark:text-white">{money(lines.reduce((a, l) => a + engine.lineCost(l), 0))}</span></p>
      </div>
      <RefPicker open={!!picker} onClose={() => setPicker(null)} onPick={onPick} engine={engine} excludeId={excludeId} allowProducts={allowProducts} />
    </div>
  );
}
