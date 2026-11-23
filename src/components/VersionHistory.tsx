import { useEffect, useState } from 'react';
import { GitCompare, History, RotateCcw } from 'lucide-react';
import { api, type HistoryEntry } from '../lib/api';
import { useCan } from '../lib/auth';
import { CostEngine } from '../lib/calc';
import { fmtDate, money, qty } from '../lib/format';
import { useStore } from '../store';
import type { Product, RecipeLine, SubRecipe } from '../types';
import { Badge, Button, Card, Modal, tableCls, useConfirm, useToast } from './ui';

const fmtAt = (iso: string | null) => (iso ? `${fmtDate(iso.slice(0, 10))} ${new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}` : '—');
const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v).slice(0, 60) : String(v));

/**
 * Reçete sürüm geçmişi: her kaydedilen hal listelenir; eski sürüm görüntülenip geri alınabilir.
 * Geri alma reçeteyi taslağa yazar; Kaydet ile onaylanınca yeni bir sürüm olarak kaydedilir (geçmiş silinmez).
 */
export function VersionHistory({ kind, id }: { kind: 'products' | 'subRecipes'; id: string }) {
  const toast = useToast();
  const [list, setList] = useState<HistoryEntry[] | null>(null);
  const [view, setView] = useState<{ id: number; version: number } | null>(null);
  const version = useStore((s) => (kind === 'products' ? s.products.find((p) => p.id === id) : s.subRecipes.find((x) => x.id === id)));
  useEffect(() => { api.history(kind, id).then(setList).catch((e) => { toast((e as Error).message, 'err'); setList([]); }); }, [kind, id, toast, version]);
  return (
    <Card title={<span className="flex items-center gap-2"><History className="h-4 w-4" /> Reçete sürümleri</span>} padded={false}>
      {list === null ? <p className="p-4 text-sm text-slate-500">Yükleniyor…</p> : list.length ? (
        <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-sm dark:divide-slate-800">
          {list.map((h, k) => (
            <li key={h.id} className="flex items-start gap-2 px-4 py-2">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2"><b>Sürüm {h.version}</b>{k === 0 && <Badge tone="green">Güncel</Badge>}</p>
                <p className="text-xs text-slate-500">{fmtAt(h.at)} · {h.by || '—'}</p>
                {h.changes.length > 0 && <p className="mt-0.5 truncate text-xs text-slate-500" title={h.changes.map((c) => c.f).join(', ')}>{h.changes.map((c) => c.f).slice(0, 4).join(', ')}{h.changes.length > 4 ? '…' : ''}</p>}
                {h.first && <p className="text-xs text-slate-400">İlk kayıtlı hal</p>}
              </div>
              {k > 0 && <Button size="sm" keepEnabled onClick={() => setView({ id: h.id, version: h.version })}>Görüntüle</Button>}
            </li>
          ))}
        </ul>
      ) : <p className="p-4 text-sm text-slate-500">Reçete kaydedildikçe sürümler burada listelenir.</p>}
      {view !== null && <VersionModal kind={kind} id={id} rowId={view.id} version={view.version} onClose={() => setView(null)} />}
    </Card>
  );
}

function VersionModal({ kind, id, rowId, version, onClose }: { kind: 'products' | 'subRecipes'; id: string; rowId: number; version: number; onClose: () => void }) {
  const data = useStore();
  const toast = useToast();
  const canEdit = useCan('recipes');
  const { confirm, dialog } = useConfirm();
  const [v, setV] = useState<{ at: string; by: string; value: Product | SubRecipe } | null>(null);
  useEffect(() => { api.historyVersion<Product | SubRecipe>(kind, id, rowId).then(setV).catch((e) => { toast((e as Error).message, 'err'); onClose(); }); }, [kind, id, rowId, toast, onClose]);
  const current = kind === 'products' ? data.products.find((p) => p.id === id) : data.subRecipes.find((s) => s.id === id);
  if (!v || !current) return null;
  // eski sürümün bugünkü fiyatlarla maliyeti
  const engine = new CostEngine(data);
  const oldEngine = new CostEngine(kind === 'products'
    ? { ...data, products: data.products.map((p) => (p.id === id ? (v.value as Product) : p)) }
    : { ...data, subRecipes: data.subRecipes.map((s) => (s.id === id ? (v.value as SubRecipe) : s)) });
  const costNow = kind === 'products' ? engine.productCost(id) : engine.subUnitCost(id);
  const costOld = kind === 'products' ? oldEngine.productCost(id) : oldEngine.subUnitCost(id);
  const lineName = (l: RecipeLine) => l.label || engine.lineRefName(l);
  const curKeys = new Set(current.lines.map((l) => `${l.type}:${l.refId}:${l.qty}`));
  const restore = async () => {
    if (!(await confirm(`Reçete sürüm ${version} haline döndürülsün mü? Değişiklik alttaki Kaydet ile onaylanınca yeni sürüm olarak kaydedilir; geçmiş silinmez.`))) return;
    const st = useStore.getState();
    const old = v.value;
    if (kind === 'products') {
      const p = old as Product;
      st.updateProduct(id, { name: p.name, portions: p.portions, notes: p.notes, card: p.card ?? null, imageUrl: p.imageUrl });
      st.setLines({ kind: 'product', id }, p.lines);
    } else {
      const s = old as SubRecipe;
      st.updateSubRecipe(id, { name: s.name, yieldQty: s.yieldQty, yieldUnit: s.yieldUnit, costFactor: s.costFactor, notes: s.notes, card: s.card ?? null, imageUrl: s.imageUrl });
      st.setLines({ kind: 'sub', id }, s.lines);
    }
    toast(`Sürüm ${version} taslağa alındı. Kaydet ile onaylayın.`);
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={`${v.value.name} · sürüm ${version}`} size="lg" footer={<>
      <span className="mr-auto text-xs text-slate-500">{fmtAt(v.at)} · {v.by || '—'}</span>
      <Button onClick={onClose}>Kapat</Button>
      {canEdit && <Button variant="primary" icon={<RotateCcw className="h-4 w-4" />} onClick={restore}>Bu sürüme geri dön</Button>}
    </>}>
      <div className="mb-3 grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60"><p className="text-xs text-slate-500">Bu sürümün bugünkü fiyatlarla maliyeti</p><p className="text-lg font-semibold tabular-nums">{money(costOld)}</p></div>
        <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60"><p className="text-xs text-slate-500">Güncel reçetenin maliyeti</p><p className="text-lg font-semibold tabular-nums">{money(costNow)}</p></div>
      </div>
      <p className="mb-2 flex items-center gap-1.5 text-xs text-slate-500"><GitCompare className="h-3.5 w-3.5" /> Güncel reçetede farklı olan satırlar sarı işaretli</p>
      <table className={tableCls}>
        <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500"><th className="px-3 py-2">Kalem</th><th className="px-3 py-2 text-right">Miktar</th><th className="px-3 py-2 text-right">Verim %</th></tr></thead>
        <tbody>
          {v.value.lines.map((l) => (
            <tr key={l.id} className={curKeys.has(`${l.type}:${l.refId}:${l.qty}`) ? '' : 'bg-amber-50 dark:bg-amber-950/30'}>
              <td>{lineName(l)}</td>
              <td className="text-right tabular-nums">{l.type === 'fixed' ? money(l.amount ?? 0) : `${qty(l.qty)} ${engine.lineUnit(l)}`}</td>
              <td className="text-right tabular-nums">{l.type === 'fixed' ? '—' : l.yieldPct}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {'portions' in v.value && v.value.portions !== (current as Product).portions && <p className="mt-2 text-xs text-slate-500">Porsiyon: {show(v.value.portions)} (güncel {show((current as Product).portions)})</p>}
      {dialog}
    </Modal>
  );
}
