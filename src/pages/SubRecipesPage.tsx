import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useEngine, useStore } from '../store';
import { usageIndex } from '../lib/calc';
import { money, qty, trIncludes } from '../lib/format';
import { Button, Card, PageHeader, SearchInput, Th, compare, tableCls, useSort } from '../components/ui';

export function perUnitLabel(unitCost: number, unit: string) {
  if (unit === 'g') return `${money(unitCost * 1000)} / kg`;
  if (unit === 'ml') return `${money(unitCost * 1000)} / lt`;
  return `${money(unitCost)} / ${unit}`;
}

type K = 'name' | 'total' | 'unit' | 'used';

export default function SubRecipesPage() {
  const data = useStore();
  const engine = useEngine();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const { sort, toggle } = useSort<K>('name');
  const usage = useMemo(() => usageIndex(data), [data]);
  const rows = data.subRecipes.map((s) => ({ s, total: engine.subTotalCost(s.id), unit: engine.subUnitCost(s.id), used: usage.get(`sub:${s.id}`)?.length ?? 0 }))
    .filter((r) => trIncludes(r.s.name, q))
    .sort((a, b) => { const v = (r: typeof a) => (sort.key === 'name' ? r.s.name : r[sort.key]); const c = compare(v(a), v(b)); return sort.dir === 'asc' ? c : -c; });

  return (
    <div>
      <PageHeader title="Ara Reçeteler" subtitle="Soslar, hamurlar ve hazırlıklar. Birim maliyetleri, kullanıldıkları tüm ürünlere otomatik yansır."
        actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => nav(`/ara-receteler/${useStore.getState().addSubRecipe()}`)}>Yeni ara reçete</Button>} />
      <SearchInput value={q} onChange={setQ} className="mb-3 w-72" />
      <Card padded={false}>
        <div className="overflow-x-auto"><table className={tableCls}>
          <thead><tr>
            <Th sortKey="name" sort={sort} onSort={toggle}>Ara reçete</Th>
            <Th align="right">Çıkan miktar</Th>
            <Th align="right">Kalem</Th>
            <Th sortKey="total" sort={sort} onSort={toggle} align="right">Toplam maliyet</Th>
            <Th sortKey="unit" sort={sort} onSort={toggle} align="right">Birim maliyet</Th>
            <Th sortKey="used" sort={sort} onSort={toggle} align="right">Kullanıldığı yer</Th>
          </tr></thead>
          <tbody>
            {rows.map(({ s, total, unit, used }) => (
              <tr key={s.id} className="cursor-pointer" onClick={() => nav(`/ara-receteler/${s.id}`)}>
                <td><Link to={`/ara-receteler/${s.id}`} className="font-medium hover:underline">{s.name}</Link>{s.costFactor !== 1 && <span className="ml-2 text-xs text-slate-500">×{s.costFactor} ek pay</span>}</td>
                <td className="text-right tabular-nums">{qty(s.yieldQty)} {s.yieldUnit}</td>
                <td className="text-right tabular-nums">{s.lines.length}</td>
                <td className="text-right tabular-nums">{money(total)}</td>
                <td className="text-right font-medium tabular-nums">{perUnitLabel(unit, s.yieldUnit)}</td>
                <td className="text-right tabular-nums text-slate-500">{used || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </Card>
    </div>
  );
}
