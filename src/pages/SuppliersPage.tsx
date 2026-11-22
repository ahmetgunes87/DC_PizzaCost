import { useMemo, useState } from 'react';
import { Plus, Trash2, UserPlus } from 'lucide-react';
import { clsx } from 'clsx';
import { useStore } from '../store';
import { fmtDate, money, pct, trIncludes } from '../lib/format';
import { Badge, Button, Card, IconButton, NumInput, PageHeader, SearchInput, Select, Stat, TextInlineEdit, tableCls, useConfirm, useToast } from '../components/ui';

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

  return (
    <div>
      <PageHeader title="Tedarikçi Fiyat Karşılaştırma" subtitle="Aynı ürün için tedarikçi fiyatlarını karşılaştırın; en ucuz otomatik bulunur ve hammaddeye bağlayabilirsiniz."
        actions={<>
          <Button icon={<UserPlus className="h-4 w-4" />} onClick={() => { const n = prompt('Tedarikçi adı'); if (n?.trim()) st.addSupplier(n.trim()); }}>Tedarikçi ekle</Button>
          <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => st.addSupplierItem()}>Ürün ekle</Button>
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {wins.map(({ s, n }) => <Stat key={s.id} label={`${s.name} en ucuz`} value={`${n} üründe`} />)}
      </div>
      <SearchInput value={q} onChange={setQ} className="mb-3 w-72" />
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
              <th className="sticky top-0 w-56 bg-slate-50 px-3 py-2 dark:bg-slate-900">Bağlı hammadde</th>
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
                    <Select className="h-8 text-xs" value={it.ingredientId ?? ''} onChange={(e) => st.updateSupplierItem(it.id, { ingredientId: e.target.value || null })}>
                      <option value="">— bağlı değil —</option>
                      {data.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </Select>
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
      {dialog}
    </div>
  );
}
