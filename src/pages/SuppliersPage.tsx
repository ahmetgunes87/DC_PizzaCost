import { useMemo, useState } from 'react';
import { Link2, Plus, Trash2, UserPlus, Wand2 } from 'lucide-react';
import { clsx } from 'clsx';
import { useStore } from '../store';
import { fmtDate, money, pct, trIncludes } from '../lib/format';
import { Badge, Button, Card, IconButton, Modal, NumInput, PageHeader, SearchInput, Stat, TextInlineEdit, tableCls, useConfirm, useToast } from '../components/ui';
import { IngredientPicker, suggestIngredient } from '../components/IngredientPicker';
import type { Ingredient, SupplierItem } from '../types';

export default function SuppliersPage() {
  const data = useStore();
  const st = useStore.getState();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [q, setQ] = useState('');
  const sups = data.suppliers;

  const rows = useMemo(() => data.supplierItems.filter((i) => trIncludes(i.name, q)).map((it) => {
    const entries = Object.entries(it.prices).filter(([, v]) => v > 0);
    const best = entries.length ? entries.reduce((a, b) => (b[1] < a[1] ? b : a)) : null;
    const worst = entries.length ? entries.reduce((a, b) => (b[1] > a[1] ? b : a)) : null;
    const saving = best && worst && worst[1] > 0 ? ((worst[1] - best[1]) / worst[1]) * 100 : null;
    return { it, best, saving, n: entries.length };
  }), [data.supplierItems, q]);

  const wins = sups.map((s) => ({ s, n: rows.filter((r) => r.best?.[0] === s.id && r.n > 1).length }));
  const [reviewOpen, setReviewOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  /** Bağlı olmayan ürünler için isimden hammadde önerisi */
  const suggestions = useMemo(() => {
    const m = new Map<string, Ingredient>();
    for (const it of data.supplierItems) if (!it.ingredientId) { const g = suggestIngredient(data.ingredients, it.name); if (g) m.set(it.id, g); }
    return m;
  }, [data.supplierItems, data.ingredients]);
  const linkedCount = data.supplierItems.filter((i) => i.ingredientId).length;

  return (
    <div>
      <PageHeader title="Tedarikçi Fiyat Karşılaştırma" subtitle="Aynı ürün için tedarikçi fiyatlarını karşılaştırın; en ucuz otomatik bulunur ve hammaddeye bağlayabilirsiniz."
        actions={<>
          <Button icon={<UserPlus className="h-4 w-4" />} onClick={() => { const n = prompt('Tedarikçi adı'); if (n?.trim()) st.addSupplier(n.trim()); }}>Tedarikçi ekle</Button>
          <Button icon={<Wand2 className="h-4 w-4" />} disabled={!suggestions.size} onClick={() => setReviewOpen(true)}>Önerilen eşleştirmeler ({suggestions.size})</Button>
          <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>Ürün ekle</Button>
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {wins.map(({ s, n }) => <Stat key={s.id} label={`${s.name} en ucuz`} value={`${n} üründe`} />)}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchInput value={q} onChange={setQ} className="w-72" />
        <span className="text-sm text-slate-500">{linkedCount}/{data.supplierItems.length} ürün bir hammaddeye bağlı</span>
      </div>
      <Card padded={false}>
        <div className="max-h-[calc(100vh-300px)] overflow-auto">
          <table className={clsx(tableCls, 'min-w-[900px]')}>
            <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="sticky top-0 bg-slate-50 px-3 py-2 dark:bg-slate-900">Ürün</th>
              {sups.map((s) => (
                <th key={s.id} className="sticky top-0 w-32 bg-slate-50 px-3 py-2 text-right dark:bg-slate-900">
                  <span className="inline-flex items-center gap-1">{s.name}
                    <button className="text-slate-300 hover:text-rose-600" title="Tedarikçiyi sil" onClick={async () => { if (await confirm(`${s.name} ve tüm fiyatları silinsin mi?`)) st.deleteSupplier(s.id); }}><Trash2 className="h-3 w-3" /></button>
                  </span>
                </th>
              ))}
              <th className="sticky top-0 bg-slate-50 px-3 py-2 text-right dark:bg-slate-900">En ucuz</th>
              <th className="sticky top-0 bg-slate-50 px-3 py-2 text-right dark:bg-slate-900">Fark</th>
              <th className="sticky top-0 w-64 bg-slate-50 px-3 py-2 dark:bg-slate-900">Bağlı hammadde</th>
              <th className="sticky top-0 bg-slate-50 dark:bg-slate-900"></th>
            </tr></thead>
            <tbody>
              {rows.map(({ it, best, saving }) => (
                <tr key={it.id}>
                  <td><TextInlineEdit value={it.name} onChange={(v) => st.updateSupplierItem(it.id, { name: v })} /><p className="px-1 text-xs text-slate-400">{fmtDate(it.date)}</p></td>
                  {sups.map((s) => (
                    <td key={s.id} className={clsx(best?.[0] === s.id && 'bg-emerald-50 dark:bg-emerald-950/30')}>
                      <NumInput compact allowEmpty value={it.prices[s.id] ?? null} onChange={(v) => {
                        const prices = { ...it.prices };
                        if (v === null || v <= 0) delete prices[s.id]; else prices[s.id] = v;
                        st.updateSupplierItem(it.id, { prices });
                      }} />
                    </td>
                  ))}
                  <td className="text-right">{best ? <><span className="font-semibold tabular-nums">{money(best[1])}</span><br /><Badge tone="green">{sups.find((x) => x.id === best[0])?.name}</Badge></> : '—'}</td>
                  <td className="text-right tabular-nums text-slate-500">{saving ? pct(saving, 0) : '—'}</td>
                  <td>
                    <IngredientPicker value={it.ingredientId ?? ''} ingredients={data.ingredients} placeholder="— bağlı değil (ara…) —"
                      onChange={(id) => st.updateSupplierItem(it.id, { ingredientId: id || null })} />
                    {!it.ingredientId && suggestions.get(it.id) && (
                      <button className="mt-1 flex max-w-full items-center gap-1 text-left text-xs text-slate-500 hover:text-brand-700"
                        title="Önerilen hammaddeye bağla" onClick={() => st.updateSupplierItem(it.id, { ingredientId: suggestions.get(it.id)!.id })}>
                        <Link2 className="h-3 w-3 shrink-0" /><span className="truncate">Öneri: <b>{suggestions.get(it.id)!.name}</b> — bağla</span>
                      </button>
                    )}
                    {it.ingredientId && best && (
                      <button className="mt-1 text-xs text-brand-700 hover:underline" onClick={() => {
                        const ing = data.ingredients.find((i) => i.id === it.ingredientId);
                        const sup = sups.find((x) => x.id === best[0]);
                        st.setIngredientPrice(it.ingredientId!, best[1], `${sup?.name} (karşılaştırma)`);
                        st.updateIngredient(it.ingredientId!, { supplier: sup?.name ?? '' });
                        toast(`${ing?.name}: ${money(best[1])} olarak güncellendi. Paket miktarı uyumunu kontrol edin ve Kaydet ile onaylayın.`);
                      }}>En ucuz fiyatı hammaddeye uygula</button>
                    )}
                  </td>
                  <td><IconButton title="Sil" className="hover:text-rose-600" onClick={() => st.deleteSupplierItem(it.id)}><Trash2 className="h-3.5 w-3.5" /></IconButton></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {addOpen && <AddFromIngredients onClose={() => setAddOpen(false)} />}
      {reviewOpen && <SuggestionReview items={data.supplierItems} suggestions={suggestions} onClose={() => setReviewOpen(false)} />}
      {dialog}
    </div>
  );
}

/** Önerilen tedarikçi ürünü → hammadde eşleştirmelerini gözden geçirip seçilenleri bağlar */
function SuggestionReview({ items, suggestions, onClose }: { items: SupplierItem[]; suggestions: Map<string, Ingredient>; onClose: () => void }) {
  const toast = useToast();
  const list = items.filter((i) => suggestions.has(i.id));
  const [checked, setChecked] = useState<Set<string>>(new Set(list.map((i) => i.id)));
  const toggle = (id: string) => setChecked((c) => { const n = new Set(c); n.has(id) ? n.delete(id) : n.add(id); return n; });
  return (
    <Modal open onClose={onClose} title="Önerilen eşleştirmeler" size="lg" footer={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!checked.size} onClick={() => {
        const st = useStore.getState();
        list.filter((i) => checked.has(i.id)).forEach((i) => st.updateSupplierItem(i.id, { ingredientId: suggestions.get(i.id)!.id }));
        toast(`${checked.size} ürün hammaddeye bağlandı — kalıcı olması için Kaydet ile onaylayın`);
        onClose();
      }}>{checked.size} eşleştirmeyi bağla</Button>
    </>}>
      <p className="mb-3 text-sm text-slate-500">Eşleştirmeler ürün adlarındaki kelimelere göre tahmin edildi. Yanlış olanların işaretini kaldırın; onları satırdaki aramayla elle bağlayabilirsiniz.</p>
      <div className="max-h-[55vh] overflow-auto rounded-lg ring-1 ring-slate-200 dark:ring-slate-800">
        <table className={tableCls}>
          <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="w-8 px-3 py-2"><input type="checkbox" checked={checked.size === list.length} onChange={(e) => setChecked(e.target.checked ? new Set(list.map((i) => i.id)) : new Set())} /></th>
            <th className="px-3 py-2">Tedarikçi ürünü</th><th className="px-3 py-2">Önerilen hammadde</th>
          </tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id} className={clsx(!checked.has(i.id) && 'text-slate-400')} onClick={() => toggle(i.id)}>
                <td><input type="checkbox" checked={checked.has(i.id)} onChange={() => toggle(i.id)} onClick={(e) => e.stopPropagation()} /></td>
                <td>{i.name}</td>
                <td className="font-medium">{suggestions.get(i.id)!.name}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

/** Karşılaştırmaya hammaddelerden ürün ekler: seçilen hammaddeler bağlı olarak eklenir; hammaddenin tedarikçisi listedeyse fiyatı dolar */
function AddFromIngredients({ onClose }: { onClose: () => void }) {
  const ingredients = useStore((x) => x.ingredients);
  const suppliers = useStore((x) => x.suppliers);
  const items = useStore((x) => x.supplierItems);
  const toast = useToast();
  const [q, setQ] = useState('');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const linked = useMemo(() => new Set(items.map((i) => i.ingredientId).filter(Boolean) as string[]), [items]);
  const list = useMemo(() => ingredients.filter((i) => trIncludes(i.name, q) || trIncludes(i.group ?? '', q))
    .sort((a, b) => Number(linked.has(a.id)) - Number(linked.has(b.id)) || (a.group ?? '').localeCompare(b.group ?? '', 'tr') || a.name.localeCompare(b.name, 'tr')), [ingredients, q, linked]);
  const toggle = (id: string) => setChecked((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const supOf = (ing: Ingredient) => suppliers.find((x) => ing.supplier && x.name.toLocaleLowerCase('tr') === ing.supplier.toLocaleLowerCase('tr'));
  const add = () => {
    const st = useStore.getState();
    // seçim sırası korunur; en son eklenen en üstte görünür
    [...checked].reverse().forEach((id) => {
      const ing = ingredients.find((i) => i.id === id);
      if (!ing) return;
      const sup = supOf(ing);
      st.addSupplierItem({ name: ing.name, ingredientId: ing.id, prices: sup && ing.packagePrice ? { [sup.id]: ing.packagePrice } : {} });
    });
    toast(`${checked.size} ürün eklendi. Tedarikçi fiyatlarını girip Kaydet ile onaylayın.`);
    onClose();
  };
  return (
    <Modal open onClose={onClose} title="Karşılaştırmaya ürün ekle" size="lg" footer={<>
      <Button className="mr-auto" onClick={() => { useStore.getState().addSupplierItem(); onClose(); }}>Hammaddesiz boş satır ekle</Button>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!checked.size} onClick={add}>{checked.size} hammaddeyi ekle</Button>
    </>}>
      <p className="mb-3 text-sm text-slate-500">Hammaddeleri seçin; ürün adı ve hammadde bağlantısı hazır gelir. Hammaddede kayıtlı tedarikçi bu listedeyse onun sütununa paket fiyatı yazılır. Fiyatlar paket başınadır.</p>
      <SearchInput value={q} onChange={setQ} placeholder="Hammadde veya grup ara…" className="mb-3" />
      <div className="max-h-[55vh] overflow-auto rounded-lg ring-1 ring-slate-200 dark:ring-slate-800">
        <table className={tableCls}>
          <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="w-8 px-3 py-2"></th><th className="px-3 py-2">Hammadde</th><th className="px-3 py-2">Grup</th><th className="px-3 py-2 text-right">Paket</th><th className="px-3 py-2">Tedarikçi</th>
          </tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id} className="cursor-pointer" onClick={() => toggle(i.id)}>
                <td><input type="checkbox" aria-label={i.name} checked={checked.has(i.id)} onChange={() => toggle(i.id)} onClick={(e) => e.stopPropagation()} /></td>
                <td className="font-medium">{i.name}{linked.has(i.id) && <span className="ml-2"><Badge tone="slate">listede var</Badge></span>}</td>
                <td className="text-slate-500">{i.group || '—'}</td>
                <td className="text-right tabular-nums text-slate-500">{i.packagePrice ? `${money(i.packagePrice)} / ${i.packageSize.toLocaleString('tr-TR')} ${i.unit}` : '—'}</td>
                <td className="text-slate-500">{i.supplier || '—'}</td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={5} className="py-6 text-center text-slate-500">Eşleşen hammadde yok</td></tr>}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
