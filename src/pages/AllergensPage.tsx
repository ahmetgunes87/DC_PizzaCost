import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { clsx } from 'clsx';
import { useStore } from '../store';
import { usageIndex } from '../lib/calc';
import { trIncludes } from '../lib/format';
import { api, type NutritionSuggestion } from '../lib/api';
import { ALLERGENS, ALLERGEN_LABEL, NUTRIENTS, hasAllergenInfo, hasNutrition, nutritionBasis } from '../lib/nutrition';
import { NutritionEditor } from '../components/Allergens';
import { Badge, Button, Card, EmptyState, Modal, PageHeader, SearchInput, Select, Stat, Tabs, tableCls, useReadOnly, useToast } from '../components/ui';
import type { Ingredient } from '../types';

const SHORT: Record<string, string> = {
  gluten: 'Gluten', crustacean: 'Kabuklu', egg: 'Yumurta', fish: 'Balık', peanut: 'Yer fıstığı', soy: 'Soya', milk: 'Süt',
  nuts: 'Kuruyemiş', celery: 'Kereviz', mustard: 'Hardal', sesame: 'Susam', sulphite: 'Sülfit', lupin: 'Lupin', mollusc: 'Yumuşakça',
};
const CONF = { high: { label: 'Yüksek', tone: 'green' }, medium: { label: 'Orta', tone: 'amber' }, low: { label: 'Düşük', tone: 'red' } } as const;
const CHUNK = 40;

/** Hammaddelerin alerjen ve besin değerlerinin toplu girişi; yapay zeka önerisi onaylanarak işlenir */
export default function AllergensPage() {
  const data = useStore();
  const st = useStore.getState();
  const ro = useReadOnly();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [filter, setFilter] = useState<'missing' | 'used' | 'all'>('missing');
  const [ai, setAi] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [sugg, setSugg] = useState<NutritionSuggestion[] | null>(null);
  useEffect(() => { api.aiStatus().then((r) => setAi(r.enabled)).catch(() => setAi(false)); }, []);

  const usage = useMemo(() => usageIndex(data), [data]);
  const used = (i: Ingredient) => (usage.get(`ingredient:${i.id}`)?.length ?? 0) > 0;
  const groups = useMemo(() => [...new Set(data.ingredients.map((i) => i.group))].sort((a, b) => a.localeCompare(b, 'tr')), [data.ingredients]);
  const missing = (i: Ingredient) => !hasAllergenInfo(i) || !hasNutrition(i);
  const rows = data.ingredients
    .filter((i) => trIncludes(i.name, q) && (!group || i.group === group))
    .filter((i) => filter === 'all' || (filter === 'used' && used(i)) || (filter === 'missing' && used(i) && missing(i)))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  const usedList = data.ingredients.filter(used);
  const doneAllergen = usedList.filter(hasAllergenInfo).length;
  const doneNutrition = usedList.filter(hasNutrition).length;

  const toggle = (i: Ingredient, a: string) => {
    const s = new Set(i.allergens ?? []);
    if (s.has(a)) s.delete(a); else s.add(a);
    st.updateIngredient(i.id, { allergens: [...s] });
  };

  const suggest = async () => {
    const targets = rows.filter(missing);
    if (!targets.length) return;
    const out: NutritionSuggestion[] = [];
    try {
      for (let k = 0; k < targets.length; k += CHUNK) {
        setBusy(`${Math.min(k + CHUNK, targets.length)} / ${targets.length} kalem hazırlanıyor…`);
        const part = targets.slice(k, k + CHUNK).map((i) => ({ id: i.id, name: i.name, group: i.group, basis: nutritionBasis(i.unit) }));
        out.push(...(await api.suggestNutrition(part)).items);
      }
      setSugg(out);
    } catch (e) {
      toast((e as Error).message, 'err');
      if (out.length) setSugg(out);
    } finally { setBusy(null); }
  };

  return (
    <div>
      <PageHeader title="Alerjen ve Besin Değerleri" subtitle="Hammaddelerde girilir; ara reçete ve ürünlerde reçeteden otomatik hesaplanır. Ürün sayfasında, menü çıktısında ve QR menüde gösterilir."
        actions={!ro && (
          <Button variant="primary" icon={<Sparkles className="h-4 w-4" />} disabled={!ai || !!busy || !rows.some(missing)}
            title={ai ? 'Listede bilgisi eksik kalemler için öneri hazırlar; onayladıklarınız işlenir' : 'Yapay zeka anahtarı tanımlı değil (.env içinde ANTHROPIC_API_KEY)'}
            onClick={suggest}>{busy ?? `Eksikleri yapay zeka ile öner (${rows.filter(missing).length})`}</Button>
        )} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Reçetede kullanılan hammadde" value={usedList.length} />
        <Stat label="Alerjen bilgisi girilen" value={`${doneAllergen} / ${usedList.length}`} tone={doneAllergen === usedList.length ? 'good' : 'warn'} />
        <Stat label="Besin değeri girilen" value={`${doneNutrition} / ${usedList.length}`} tone={doneNutrition === usedList.length ? 'good' : 'warn'} />
        <Stat label="Alerjen içeren" value={usedList.filter((i) => i.allergens?.length).length} />
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} className="w-60" />
        <Select keepEnabled value={group} onChange={(e) => setGroup(e.target.value)} className="w-52"><option value="">Tüm gruplar</option>{groups.map((g) => <option key={g}>{g}</option>)}</Select>
        <Tabs value={filter} onChange={setFilter} items={[{ value: 'missing', label: 'Eksik olanlar' }, { value: 'used', label: 'Reçetede kullanılanlar' }, { value: 'all', label: 'Tümü' }]} />
        <span className="ml-auto text-sm text-slate-500">{rows.length} kayıt</span>
      </div>
      <Card padded={false}>
        {rows.length ? (
          <div className="max-h-[calc(100vh-330px)] overflow-auto">
            <table className={clsx(tableCls, 'min-w-[1350px] [color-scheme:light] dark:[color-scheme:dark]')}>
              <thead className="sticky top-0 z-10 bg-white dark:bg-slate-900"><tr className="text-xs text-slate-500">
                <th className="px-3 py-2 text-left">Hammadde</th>
                {ALLERGENS.map((a) => <th key={a.id} title={`${a.label}${a.hint ? ` — ${a.hint}` : ''}`} className="w-9 px-0 py-2"><span className="inline-block whitespace-nowrap [writing-mode:vertical-rl] rotate-180">{SHORT[a.id]}</span></th>)}
                <th className="px-2 py-2 text-left">Durum</th>
                {NUTRIENTS.map((n) => <th key={n.key} className="px-2 py-2 text-right">{n.label}<br /><span className="font-normal">{n.unit}</span></th>)}
                <th className="px-2 py-2 text-left">Taban</th>
              </tr></thead>
              <tbody>
                {rows.map((i) => {
                  const set = new Set(i.allergens ?? []);
                  return (
                    <tr key={i.id}>
                      <td className="min-w-[220px]"><Link to={`/hammaddeler?id=${i.id}`} className="font-medium hover:underline">{i.name}</Link><p className="text-xs text-slate-500">{i.group}</p></td>
                      {ALLERGENS.map((a) => (
                        <td key={a.id} className="px-0 text-center">
                          <input type="checkbox" aria-label={`${i.name}: ${a.label}`} disabled={ro} checked={set.has(a.id)} onChange={() => toggle(i, a.id)} className="h-4 w-4 accent-amber-600" />
                        </td>
                      ))}
                      <td className="whitespace-nowrap">
                        {hasAllergenInfo(i) ? (i.allergens!.length ? <Badge tone="amber">{i.allergens!.length} alerjen</Badge> : <Badge tone="green">Yok</Badge>)
                          : ro ? <Badge tone="slate">Girilmedi</Badge>
                          : <button className="rounded-md px-2 py-0.5 text-xs text-slate-600 ring-1 ring-slate-300 hover:bg-slate-50 dark:text-slate-300 dark:ring-slate-600 dark:hover:bg-slate-800" title="Bu hammadde alerjen içermiyor" onClick={() => st.updateIngredient(i.id, { allergens: [] })}>Yok işaretle</button>}
                      </td>
                      <NutritionEditor compact ing={i} onChange={(v) => st.updateIngredient(i.id, { nutrition: v })} />
                      <td className="whitespace-nowrap text-xs text-slate-500">{nutritionBasis(i.unit)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title={filter === 'missing' ? 'Reçetelerde kullanılan tüm hammaddelerin bilgisi girilmiş' : 'Kayıt yok'} />}
      </Card>
      <p className="mt-2 text-xs text-slate-500">Bir kutuyu işaretlemek o hammaddenin alerjen bilgisini "girildi" sayar. Hiç alerjeni yoksa <b>Alerjen yok</b> ile işaretleyin. Değişiklikler alttaki <b>Kaydet</b> ile onaylanır.</p>
      {sugg && <SuggestionModal items={sugg} onClose={() => setSugg(null)} />}
    </div>
  );
}

function SuggestionModal({ items, onClose }: { items: NutritionSuggestion[]; onClose: () => void }) {
  const ingredients = useStore((s) => s.ingredients);
  const toast = useToast();
  const byId = useMemo(() => new Map(ingredients.map((i) => [i.id, i])), [ingredients]);
  const list = items.filter((x) => byId.has(x.id));
  // düşük güvenli öneriler varsayılan olarak seçili gelmez
  const [sel, setSel] = useState(() => new Set(list.filter((x) => x.confidence !== 'low').map((x) => x.id)));
  const apply = () => {
    const st = useStore.getState();
    let n = 0;
    for (const x of list) {
      if (!sel.has(x.id)) continue;
      const i = byId.get(x.id)!;
      const patch: Partial<Ingredient> = {};
      if (!hasAllergenInfo(i)) patch.allergens = x.allergens;
      if (!hasNutrition(i) && x.kcal !== null) patch.nutrition = { kcal: x.kcal, protein: x.protein, fat: x.fat, carbs: x.carbs };
      if (Object.keys(patch).length) { st.updateIngredient(i.id, patch); n++; }
    }
    toast(`${n} hammaddeye öneri işlendi. Kaydet ile onaylayın.`);
    onClose();
  };
  return (
    <Modal open onClose={onClose} title="Yapay zeka önerileri" size="xl" footer={<>
      <span className="mr-auto text-xs text-slate-500">Yalnızca boş alanlar doldurulur; girdiğiniz bilgiler değişmez.</span>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!sel.size} onClick={apply}>{sel.size} öneriyi uygula</Button>
    </>}>
      <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        Öneriler ürün adına göre tahmindir. Hazır ürünlerde (sos, hamur, şarküteri) mutlaka etiketteki içerikle karşılaştırın. Alerjen bilgisi müşteriye beyan edildiği için son kontrol sizdedir.
      </p>
      <div className="max-h-[55vh] overflow-auto">
        <table className={tableCls}>
          <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="w-8 px-2 py-2"><input type="checkbox" checked={sel.size === list.length} onChange={(e) => setSel(new Set(e.target.checked ? list.map((x) => x.id) : []))} /></th>
            <th className="px-3 py-2">Hammadde</th><th className="px-3 py-2">Alerjenler</th><th className="px-3 py-2 text-right">kcal · P · Y · K</th><th className="px-3 py-2">Güven</th>
          </tr></thead>
          <tbody>
            {list.map((x) => {
              const i = byId.get(x.id)!;
              return (
                <tr key={x.id}>
                  <td className="px-2"><input type="checkbox" checked={sel.has(x.id)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(x.id); else n.delete(x.id); setSel(n); }} /></td>
                  <td><p className="font-medium">{i.name}</p>{x.note && <p className="text-xs text-slate-500">{x.note}</p>}</td>
                  <td>
                    {hasAllergenInfo(i) ? <span className="text-xs text-slate-400">girilmiş (değişmez)</span>
                      : x.allergens.length ? <span className="flex flex-wrap gap-1">{x.allergens.map((a) => <Badge key={a} tone="amber">{ALLERGEN_LABEL[a]}</Badge>)}</span> : <Badge tone="green">Yok</Badge>}
                  </td>
                  <td className="whitespace-nowrap text-right text-xs tabular-nums">
                    {hasNutrition(i) ? <span className="text-slate-400">girilmiş (değişmez)</span>
                      : x.kcal === null ? '—' : <>{Math.round(x.kcal)} · {x.protein ?? '—'} · {x.fat ?? '—'} · {x.carbs ?? '—'}<br /><span className="text-slate-400">{nutritionBasis(i.unit)} başına</span></>}
                  </td>
                  <td><Badge tone={CONF[x.confidence].tone}>{CONF[x.confidence].label}</Badge></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
