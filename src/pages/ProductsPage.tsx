import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useEngine, useStore } from '../store';
import { analyze, productListings } from '../lib/calc';
import { money, trIncludes } from '../lib/format';
import { Badge, Button, Card, FoodCostBadge, PageHeader, SearchInput, Select, Th, Toggle, compare, tableCls, useSort } from '../components/ui';

type K = 'name' | 'cost' | 'lines' | 'fc' | 'price';

export default function ProductsPage() {
  const data = useStore();
  const engine = useEngine();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [menuId, setMenuId] = useState(data.menus[0]?.id ?? '');
  const [onlyOrphan, setOnlyOrphan] = useState(false);
  const { sort, toggle } = useSort<K>('name');

  const rows = useMemo(() => data.products.map((p) => {
    const listings = productListings(data, p.id);
    const l = listings.find((x) => x.menuId === menuId);
    const cost = engine.productCost(p.id);
    const a = analyze(cost, l?.item.price, data.settings);
    return { p, listings, l, cost, a };
  }), [data, engine, menuId]);

  const shown = rows
    .filter((r) => trIncludes(r.p.name, q) && (!onlyOrphan || !r.listings.length))
    .sort((x, y) => {
      const v = (r: typeof x) => sort.key === 'name' ? r.p.name : sort.key === 'cost' ? r.cost : sort.key === 'lines' ? r.p.lines.length : sort.key === 'fc' ? r.a.foodCostPct : r.a.price;
      const c = compare(v(x), v(y));
      return sort.dir === 'asc' ? c : -c;
    });

  return (
    <div>
      <PageHeader title="Ürün Reçeteleri" subtitle={`${data.products.length} reçete. Bir reçete birden fazla menüde farklı fiyatla satılabilir.`}
        actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => nav(`/urunler/${useStore.getState().addProduct()}`)}>Yeni ürün</Button>} />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchInput value={q} onChange={setQ} className="w-72" placeholder="Ürün ara…" />
        <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">Fiyat gösterilen menü
          <Select value={menuId} onChange={(e) => setMenuId(e.target.value)} className="w-44">{data.menus.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
        </label>
        <Toggle checked={onlyOrphan} onChange={setOnlyOrphan} label="Sadece hiçbir menüde olmayanlar" />
      </div>
      <Card padded={false}>
        <div className="max-h-[calc(100vh-240px)] overflow-auto">
          <table className={tableCls}>
            <thead><tr>
              <Th sortKey="name" sort={sort} onSort={toggle}>Ürün</Th>
              <Th>Menüler</Th>
              <Th sortKey="lines" sort={sort} onSort={toggle} align="right">Kalem</Th>
              <Th sortKey="cost" sort={sort} onSort={toggle} align="right">Porsiyon maliyeti</Th>
              <Th sortKey="price" sort={sort} onSort={toggle} align="right">Satış</Th>
              <Th sortKey="fc" sort={sort} onSort={toggle} align="right">Food cost</Th>
              <Th align="right">Tavsiye</Th>
            </tr></thead>
            <tbody>
              {shown.map(({ p, listings, cost, a }) => (
                <tr key={p.id} className="cursor-pointer" onClick={() => nav(`/urunler/${p.id}`)}>
                  <td><Link to={`/urunler/${p.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{p.name}</Link>
                    {p.portions !== 1 && <span className="ml-2 text-xs text-slate-500">{p.portions} porsiyon</span>}</td>
                  <td><div className="flex flex-wrap gap-1">{listings.length ? listings.map((l) => <Badge key={l.menuId + l.categoryId}>{l.menuName} · {l.categoryName}</Badge>) : <Badge tone="amber">Menüde yok</Badge>}</div></td>
                  <td className="text-right tabular-nums">{p.lines.length || <Badge tone="red">Yok</Badge>}</td>
                  <td className="text-right font-medium tabular-nums">{money(cost)}</td>
                  <td className="text-right tabular-nums">{money(a.price, '₺', 0)}</td>
                  <td className="text-right"><FoodCostBadge fc={a.foodCostPct} status={a.status} /></td>
                  <td className="text-right tabular-nums text-slate-500">{money(a.recommended, '₺', 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
