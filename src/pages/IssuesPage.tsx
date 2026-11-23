import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Wrench, X } from 'lucide-react';
import { useEngine, useStore } from '../store';
import { useCan } from '../lib/auth';
import { menuRows, usageIndex } from '../lib/calc';
import { hasAllergenInfo } from '../lib/nutrition';
import { money, pct, trIncludes } from '../lib/format';
import { Badge, Card, IconButton, PageHeader, SearchInput, Tabs, tableCls } from '../components/ui';
import type { ImportIssue } from '../types';

interface Live { level: 'error' | 'warning' | 'info'; area: string; item: string; message: string; to: string }

const ICON = { error: AlertCircle, warning: AlertTriangle, info: Info, fixed: Wrench };
const TONE = { error: 'red', warning: 'amber', info: 'blue', fixed: 'green' } as const;
const LABEL = { error: 'Hata', warning: 'Uyarı', info: 'Bilgi', fixed: 'Düzeltildi' };

export default function IssuesPage() {
  const canSettings = useCan('settings');
  const data = useStore();
  const engine = useEngine();
  const st = useStore.getState();
  const [tab, setTab] = useState<'live' | 'import'>('live');
  const [level, setLevel] = useState<'all' | ImportIssue['level']>('all');
  const [q, setQ] = useState('');
  const s = data.settings;

  const live = useMemo(() => {
    const out: Live[] = [];
    const usage = usageIndex(data);
    data.products.filter((p) => !p.archived).forEach((p) => {
      if (!p.lines.length) out.push({ level: 'error', area: 'Ürün', item: p.name, message: 'Reçetesi boş; maliyeti 0 görünüyor.', to: `/urunler/${p.id}` });
      p.lines.forEach((l) => {
        if (l.type !== 'fixed' && !(l.type === 'ingredient' ? engine.ingredient(l.refId) : l.type === 'sub' ? engine.sub(l.refId) : engine.product(l.refId)))
          out.push({ level: 'error', area: 'Ürün', item: p.name, message: `"${l.label}" satırının bağlı olduğu kayıt silinmiş.`, to: `/urunler/${p.id}` });
        else if (l.type !== 'fixed' && l.qty === 0) out.push({ level: 'info', area: 'Ürün', item: p.name, message: `"${l.label || engine.lineRefName(l)}" satırının miktarı 0.`, to: `/urunler/${p.id}` });
      });
    });
    data.subRecipes.forEach((sr) => sr.lines.forEach((l) => {
      if (l.type !== 'fixed' && !(l.type === 'ingredient' ? engine.ingredient(l.refId) : engine.sub(l.refId)))
        out.push({ level: 'error', area: 'Ara reçete', item: sr.name, message: `"${l.label}" satırının bağlı olduğu kayıt silinmiş.`, to: `/ara-receteler/${sr.id}` });
    }));
    data.ingredients.forEach((i) => {
      const used = usage.get(`ingredient:${i.id}`)?.length ?? 0;
      if (i.packagePrice === 0 && used) out.push({ level: 'error', area: 'Hammadde', item: i.name, message: `Fiyatı 0 ama ${used} reçetede kullanılıyor.`, to: `/hammaddeler?id=${i.id}` });
      if (used && !hasAllergenInfo(i)) out.push({ level: 'info', area: 'Alerjen', item: i.name, message: `Alerjen bilgisi girilmemiş; ${used} reçetenin alerjen listesi eksik olabilir.`, to: '/alerjenler' });
    });
    data.menus.forEach((m) => menuRows(data, engine, m.id).forEach((r) => {
      const name = r.product?.name ?? '?';
      if (r.a.status === 'loss') out.push({ level: 'error', area: m.name, item: name, message: `Zararına satılıyor: maliyet ${money(r.a.cost)}, fiyat ${money(r.a.price)}.`, to: `/menuler/${m.id}` });
      else if (r.a.status === 'bad') out.push({ level: 'warning', area: m.name, item: name, message: `Food cost ${pct(r.a.foodCostPct)} (eşik %${s.warningFoodCostPct}). Tavsiye fiyat ${money(r.a.recommended, s.currency, 0)}.`, to: `/menuler/${m.id}` });
      else if (r.a.status === 'none') out.push({ level: 'warning', area: m.name, item: name, message: 'Satış fiyatı girilmemiş.', to: `/menuler/${m.id}` });
      else if (r.a.cost > 0 && r.a.foodCostPct !== null && r.a.foodCostPct < 8) out.push({ level: 'info', area: m.name, item: name, message: `Food cost çok düşük (${pct(r.a.foodCostPct)}). Reçete eksik olabilir.`, to: `/urunler/${r.product?.id}` });
    }));
    data.products.forEach((p) => engine.productCost(p.id));
    engine.cycles.forEach((c) => out.push({ level: 'error', area: 'Reçete', item: c, message: 'Döngüsel referans: reçete kendini dolaylı olarak içeriyor.', to: '/urunler' }));
    return out;
  }, [data, engine, s]);

  const list = (tab === 'live' ? live : data.importIssues.map((x, i) => ({ ...x, idx: i })))
    .filter((x) => (level === 'all' || x.level === level) && (!q || trIncludes(`${x.area} ${x.item} ${x.message}`, q)));
  const counts = (arr: { level: string }[]) => ({ error: arr.filter((x) => x.level === 'error').length, warning: arr.filter((x) => x.level === 'warning').length, info: arr.filter((x) => x.level === 'info').length, fixed: arr.filter((x) => x.level === 'fixed').length });
  const c = counts(tab === 'live' ? live : data.importIssues);

  return (
    <div>
      <PageHeader title="Veri Kontrolü" subtitle="Canlı kontroller verileriniz değiştikçe güncellenir. Excel aktarım raporu, dönüştürme sırasında bulunan sorunları ve yapılan düzeltmeleri listeler." />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Tabs value={tab} onChange={(v) => { setTab(v); setLevel('all'); }} items={[{ value: 'live', label: `Canlı kontroller (${live.length})` }, { value: 'import', label: `Excel aktarım raporu (${data.importIssues.length})` }]} />
        <Tabs value={level} onChange={setLevel} items={[
          { value: 'all', label: 'Tümü' }, { value: 'error', label: `Hata ${c.error}` }, { value: 'warning', label: `Uyarı ${c.warning}` }, { value: 'info', label: `Bilgi ${c.info}` },
          ...(tab === 'import' ? [{ value: 'fixed' as const, label: `Düzeltildi ${c.fixed}` }] : []),
        ]} />
        <SearchInput value={q} onChange={setQ} className="w-64" />
      </div>
      <Card padded={false}>
        {list.length ? (
          <div className="overflow-x-auto"><table className={tableCls}>
            <tbody>
              {list.map((x, k) => {
                const I = ICON[x.level];
                return (
                  <tr key={k}>
                    <td className="w-28"><Badge tone={TONE[x.level]}><I className="h-3 w-3" />{LABEL[x.level]}</Badge></td>
                    <td className="w-40 text-xs text-slate-500">{x.area}</td>
                    <td className="w-56 font-medium">{'to' in x ? <Link to={(x as Live).to} className="hover:underline">{x.item}</Link> : x.item}</td>
                    <td className="text-slate-600 dark:text-slate-300">{x.message}</td>
                    <td className="w-10">{'idx' in x && <IconButton title="Gizle" disabled={!canSettings} onClick={() => st.dismissIssue((x as { idx: number }).idx)}><X className="h-3.5 w-3.5" /></IconButton>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        ) : <div className="flex items-center justify-center gap-2 p-10 text-emerald-600"><CheckCircle2 className="h-5 w-5" /> Bu filtrede kayıt yok.</div>}
      </Card>
    </div>
  );
}
