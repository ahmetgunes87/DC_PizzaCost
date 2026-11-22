import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Plus, Power, PowerOff } from 'lucide-react';
import { clsx } from 'clsx';
import { useEngine, useStore } from '../store';
import { analyze, productListings, roundUp } from '../lib/calc';
import { money, trIncludes } from '../lib/format';
import {
  Badge, Button, Card, Field, FoodCostBadge, Modal, NumInput, PageHeader, SearchInput, Select, Tabs, Th, Toggle, compare, tableCls, useSort, useToast,
} from '../components/ui';
import type { Product } from '../types';
import { useCan } from '../lib/auth';

type K = 'name' | 'cost' | 'lines' | 'fc' | 'price';
type StatusF = 'all' | 'active' | 'inactive';
type MenuF = 'all' | 'shown' | 'hidden' | 'none';

export default function ProductsPage() {
  const data = useStore();
  const engine = useEngine();
  const nav = useNavigate();
  const toast = useToast();
  const st = useStore.getState();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<StatusF>('all');
  const [menuF, setMenuF] = useState<MenuF>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [addTo, setAddTo] = useState<Product | null>(null);
  const { sort, toggle } = useSort<K>('name');

  const rows = useMemo(() => data.products.map((p) => {
    const listings = productListings(data, p.id);
    const l = listings[0];
    const cost = engine.productCost(p.id);
    const a = analyze(cost, l?.item.price, data.settings);
    const inMenu = listings.length > 0;
    const shown = inMenu && !p.archived && !p.hideInMenu;
    return { p, listings, cost, a, inMenu, shown };
  }), [data, engine]);

  const counts = {
    active: rows.filter((r) => !r.p.archived).length,
    inactive: rows.filter((r) => r.p.archived).length,
    shown: rows.filter((r) => r.shown).length,
    hidden: rows.filter((r) => r.inMenu && !r.shown).length,
    none: rows.filter((r) => !r.inMenu).length,
  };

  const shownRows = rows
    .filter((r) => trIncludes(r.p.name, q))
    .filter((r) => status === 'all' || (status === 'active' ? !r.p.archived : !!r.p.archived))
    .filter((r) => menuF === 'all' || (menuF === 'shown' && r.shown) || (menuF === 'hidden' && r.inMenu && !r.shown) || (menuF === 'none' && !r.inMenu))
    .sort((x, y) => {
      const v = (r: typeof x) => sort.key === 'name' ? r.p.name : sort.key === 'cost' ? r.cost : sort.key === 'lines' ? r.p.lines.length : sort.key === 'fc' ? r.a.foodCostPct : r.a.price;
      const c = compare(v(x), v(y));
      return sort.dir === 'asc' ? c : -c;
    });

  const canMenus = useCan('menus');
  const toggleMenu = (r: (typeof rows)[number], show: boolean) => {
    if (show && !r.inMenu) {
      if (!canMenus) { toast('Ürünü menüye eklemek için menü fiyatı yetkisi gerekiyor (Yönetici)', 'err'); return; }
      setAddTo(r.p); return;
    }
    st.setProductFlags([r.p.id], { hideInMenu: !show });
  };

  const sel = shownRows.filter((r) => selected.has(r.p.id));
  const allSel = shownRows.length > 0 && sel.length === shownRows.length;
  const bulk = (patch: Pick<Product, 'archived' | 'hideInMenu'>, msg: string) => {
    const ids = sel.map((r) => r.p.id);
    st.setProductFlags(ids, patch);
    const notInMenu = patch.hideInMenu === false ? sel.filter((r) => !r.inMenu).length : 0;
    toast(`${ids.length} ürün ${msg}${notInMenu ? ` (${notInMenu} ürün hiçbir menüde olmadığı için görünmeyecek; tek tek "Menüde" ile ekleyin)` : ''} — Kaydet ile onaylayın`);
    setSelected(new Set());
  };

  return (
    <div>
      <PageHeader title="Ürün Reçeteleri"
        subtitle={`${counts.active} aktif · ${counts.inactive} pasif · ${counts.shown} ürün menüde görünüyor. Pasif ürünler menüde görünmez ve analizlere dahil edilmez.`}
        actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => nav(`/urunler/${st.addProduct()}`)}>Yeni ürün</Button>} />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} className="w-64" placeholder="Ürün ara…" />
        <Tabs value={status} onChange={setStatus} items={[
          { value: 'all', label: `Tümü (${rows.length})` }, { value: 'active', label: `Aktif (${counts.active})` }, { value: 'inactive', label: `Pasif (${counts.inactive})` },
        ]} />
        <Tabs value={menuF} onChange={setMenuF} items={[
          { value: 'all', label: 'Tüm ürünler' }, { value: 'shown', label: `Menüde (${counts.shown})` },
          { value: 'hidden', label: `Gizli (${counts.hidden})` }, { value: 'none', label: `Menüde yok (${counts.none})` },
        ]} />
      </div>

      {sel.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm ring-1 ring-brand-200 dark:bg-brand-950/40 dark:ring-brand-900">
          <span className="font-medium">{sel.length} ürün seçili</span>
          <Button size="sm" icon={<Power className="h-3.5 w-3.5" />} onClick={() => bulk({ archived: false }, 'aktif yapıldı')}>Aktif yap</Button>
          <Button size="sm" icon={<PowerOff className="h-3.5 w-3.5" />} onClick={() => bulk({ archived: true }, 'pasif yapıldı')}>Pasif yap</Button>
          <Button size="sm" icon={<Eye className="h-3.5 w-3.5" />} onClick={() => bulk({ hideInMenu: false }, 'menüde gösterilecek')}>Menüde göster</Button>
          <Button size="sm" icon={<EyeOff className="h-3.5 w-3.5" />} onClick={() => bulk({ hideInMenu: true }, 'menüde gizlendi')}>Menüde gizle</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Seçimi kaldır</Button>
        </div>
      )}

      <Card padded={false}>
        <div className="max-h-[calc(100vh-260px)] overflow-auto">
          <table className={clsx(tableCls, 'min-w-[1080px]')}>
            <thead><tr>
              <Th className="w-8"><input type="checkbox" checked={allSel} onChange={() => setSelected(allSel ? new Set() : new Set(shownRows.map((r) => r.p.id)))} /></Th>
              <Th sortKey="name" sort={sort} onSort={toggle}>Ürün</Th>
              <Th className="w-28">Durum</Th>
              <Th className="w-32">Menüde göster</Th>
              <Th>Menü / kategori</Th>
              <Th sortKey="lines" sort={sort} onSort={toggle} align="right">Kalem</Th>
              <Th sortKey="cost" sort={sort} onSort={toggle} align="right">Porsiyon maliyeti</Th>
              <Th sortKey="price" sort={sort} onSort={toggle} align="right">Satış</Th>
              <Th sortKey="fc" sort={sort} onSort={toggle} align="right">Food cost</Th>
            </tr></thead>
            <tbody>
              {shownRows.map((r) => {
                const { p, listings, cost, a, inMenu } = r;
                return (
                  <tr key={p.id} className={clsx(p.archived && 'text-slate-400 dark:text-slate-500', selected.has(p.id) && 'bg-brand-50/60 dark:bg-brand-950/30')}>
                    <td><input type="checkbox" checked={selected.has(p.id)} onChange={() => setSelected((s) => { const n = new Set(s); n.has(p.id) ? n.delete(p.id) : n.add(p.id); return n; })} /></td>
                    <td>
                      <Link to={`/urunler/${p.id}`} className={clsx('font-medium hover:underline', p.archived && 'line-through decoration-slate-300')}>{p.name}</Link>
                      {p.portions !== 1 && <span className="ml-2 text-xs text-slate-500">{p.portions} porsiyon</span>}
                    </td>
                    <td><Toggle checked={!p.archived} onChange={(v) => st.setProductFlags([p.id], { archived: !v })} label={p.archived ? 'Pasif' : 'Aktif'} /></td>
                    <td title={p.archived ? 'Pasif ürünler menüde gösterilmez' : !inMenu ? 'Hiçbir menüde değil; açınca kategori seçersiniz' : undefined}>
                      <div className={clsx(p.archived && 'pointer-events-none opacity-40')}>
                        <Toggle checked={r.shown} onChange={(v) => toggleMenu(r, v)} label={r.shown ? 'Göster' : inMenu ? 'Gizli' : 'Menüde yok'} />
                      </div>
                    </td>
                    <td><div className="flex flex-wrap gap-1">{listings.length ? listings.map((l) => <Badge key={l.menuId + l.categoryId} tone={r.shown ? 'slate' : 'amber'}>{l.menuName} · {l.categoryName}</Badge>) : <span className="text-xs text-slate-400">—</span>}</div></td>
                    <td className="text-right tabular-nums">{p.lines.length || <Badge tone="red">Yok</Badge>}</td>
                    <td className="text-right font-medium tabular-nums">{money(cost)}</td>
                    <td className="text-right tabular-nums">{money(a.price, '₺', 0)}</td>
                    <td className="text-right">{p.archived ? <Badge>Hesaba katılmaz</Badge> : <FoodCostBadge fc={a.foodCostPct} status={a.status} />}</td>
                  </tr>
                );
              })}
              {!shownRows.length && <tr><td colSpan={9} className="py-10 text-center text-slate-500">Bu filtrede ürün yok.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      {addTo && <AddToMenuModal product={addTo} onClose={() => setAddTo(null)} />}
    </div>
  );
}

/** Hiçbir menüde olmayan ürünü menüye ekler (kategori + fiyat) */
export function AddToMenuModal({ product, onClose }: { product: Product; onClose: () => void }) {
  const menus = useStore((s) => s.menus);
  const settings = useStore((s) => s.settings);
  const engine = useEngine();
  const toast = useToast();
  const [menuId, setMenuId] = useState(menus[0]?.id ?? '');
  const menu = menus.find((m) => m.id === menuId);
  const [catId, setCatId] = useState(menu?.categories[0]?.id ?? '');
  const cost = engine.productCost(product.id);
  const [price, setPrice] = useState<number | null>(roundUp(cost * settings.recommendedMultiplier, settings.roundTo));
  return (
    <Modal open onClose={onClose} title={`"${product.name}" menüye ekle`} size="sm" footer={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!catId} onClick={() => {
        const st = useStore.getState();
        st.addMenuItem(menuId, catId, product.id, price);
        st.setProductFlags([product.id], { hideInMenu: false, archived: false });
        toast(`${product.name} menüye eklendi — Kaydet ile onaylayın`);
        onClose();
      }}>Menüye ekle</Button>
    </>}>
      <div className="space-y-3">
        {menus.length > 1 && <Field label="Menü"><Select value={menuId} onChange={(e) => { setMenuId(e.target.value); setCatId(menus.find((m) => m.id === e.target.value)?.categories[0]?.id ?? ''); }}>{menus.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>}
        <Field label="Kategori"><Select value={catId} onChange={(e) => setCatId(e.target.value)}>{menu?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Satış fiyatı" hint={`Maliyet ${money(cost)} · tavsiye ${money(cost * settings.recommendedMultiplier, settings.currency, 0)}`}><NumInput value={price} onChange={setPrice} allowEmpty suffix="₺" /></Field>
      </div>
    </Modal>
  );
}
