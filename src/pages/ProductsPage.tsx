import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Plus, Power, PowerOff } from 'lucide-react';
import { clsx } from 'clsx';
import { useEngine, useStore } from '../store';
import { analyze, multiplierFor, productListings, roundUp } from '../lib/calc';
import { money, trIncludes } from '../lib/format';
import {
  Badge, Button, Card, Field, FoodCostBadge, Modal, NumInput, PageHeader, SearchInput, Select, Tabs, Th, Toggle, compare, tableCls, useSort, useToast,
} from '../components/ui';
import type { Product } from '../types';
import { useCanEditMenu } from '../lib/auth';
import { useCurrentBranch } from '../lib/branch';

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
  // "menüde göster / gizle" bir menüye (şubeye) özeldir: varsayılan, seçili şubenin menüsü
  const branchMenu = useCurrentBranch()?.menuId ?? null;
  const [menuSel, setMenuSel] = useState<string | null>(null);
  const menuId = (menuSel && data.menus.some((m) => m.id === menuSel) ? menuSel : branchMenu && data.menus.some((m) => m.id === branchMenu) ? branchMenu : data.menus[0]?.id) ?? '';
  const menuName = data.menus.find((m) => m.id === menuId)?.name ?? '';

  const rows = useMemo(() => data.products.map((p) => {
    const listings = productListings(data, p.id);
    const here = listings.find((x) => x.menuId === menuId);
    const l = here ?? listings[0];
    const cost = engine.productCost(p.id);
    const a = analyze(cost, l?.item.price, data.settings);
    const inMenu = !!here;
    const shown = inMenu && !p.archived && !here.item.hidden;
    return { p, listings, cost, a, inMenu, shown };
  }), [data, engine, menuId]);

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

  // menüde göster/gizle: seçilen menünün şubesindeki role göre
  const canMenus = useCanEditMenu(menuId);
  const toggleMenu = (r: (typeof rows)[number], show: boolean) => {
    if (show && !r.inMenu) {
      if (!canMenus) { toast('Ürünü menüye eklemek için menü fiyatı yetkisi gerekiyor (Yönetici)', 'err'); return; }
      setAddTo(r.p); return;
    }
    if (!canMenus) { toast('Menüde göstermek/gizlemek için menü fiyatı yetkisi gerekiyor', 'err'); return; }
    st.setMenuItemsHidden(menuId, [r.p.id], !show);
  };

  const sel = shownRows.filter((r) => selected.has(r.p.id));
  const allSel = shownRows.length > 0 && sel.length === shownRows.length;
  const bulk = (patch: Pick<Product, 'archived'>, msg: string) => {
    const ids = sel.map((r) => r.p.id);
    st.setProductFlags(ids, patch);
    toast(`${ids.length} ürün ${msg} — Kaydet ile onaylayın`);
    setSelected(new Set());
  };
  const bulkMenu = (hidden: boolean) => {
    const inThis = sel.filter((r) => r.inMenu);
    st.setMenuItemsHidden(menuId, inThis.map((r) => r.p.id), hidden);
    const skipped = sel.length - inThis.length;
    toast(`${inThis.length} ürün ${menuName} menüsünde ${hidden ? 'gizlendi' : 'gösterilecek'}${skipped ? ` (${skipped} ürün bu menüde olmadığı için atlandı; tek tek "Menüye ekle" ile ekleyin)` : ''} — Kaydet ile onaylayın`);
    setSelected(new Set());
  };

  return (
    <div>
      <PageHeader title="Ürün Reçeteleri"
        subtitle={`${counts.active} aktif · ${counts.inactive} pasif · ${counts.shown} ürün ${menuName ? `${menuName} menüsünde` : 'menüde'} görünüyor. Pasif ürünler menüde görünmez ve analizlere dahil edilmez.`}
        actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => nav(`/urunler/${st.addProduct()}`)}>Yeni ürün</Button>} />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} className="w-64" placeholder="Ürün ara…" />
        <Tabs value={status} onChange={setStatus} items={[
          { value: 'all', label: `Tümü (${rows.length})` }, { value: 'active', label: `Aktif (${counts.active})` }, { value: 'inactive', label: `Pasif (${counts.inactive})` },
        ]} />
        {data.menus.length > 1 && (
          <Select value={menuId} onChange={(e) => setMenuSel(e.target.value)} className="h-9 w-auto text-sm" title="Menüde göster/gizle bu menü (şube) için uygulanır">
            {data.menus.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
        )}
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
          <Button size="sm" icon={<Eye className="h-3.5 w-3.5" />} disabled={!canMenus} onClick={() => bulkMenu(false)}>{menuName} menüsünde göster</Button>
          <Button size="sm" icon={<EyeOff className="h-3.5 w-3.5" />} disabled={!canMenus} onClick={() => bulkMenu(true)}>{menuName} menüsünde gizle</Button>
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
              <Th className="w-36">{data.menus.length > 1 ? `${menuName} menüsünde` : 'Menüde göster'}</Th>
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
                    <td title={p.archived ? 'Pasif ürünler menüde gösterilmez' : !inMenu ? `${menuName} menüsünde değil; açınca kategori seçersiniz` : 'Yalnızca bu menüde gizler; diğer menüler etkilenmez'}>
                      <div className={clsx((p.archived || !canMenus) && 'pointer-events-none opacity-40')}>
                        <Toggle checked={r.shown} onChange={(v) => toggleMenu(r, v)} label={r.shown ? 'Göster' : inMenu ? 'Gizli' : 'Menüde yok'} />
                      </div>
                    </td>
                    <td><div className="flex flex-wrap gap-1">{listings.length ? listings.map((l) => <Badge key={l.menuId + l.categoryId} tone={p.archived || l.item.hidden ? 'amber' : l.menuId === menuId ? 'brand' : 'slate'}>{l.menuName} · {l.categoryName}{l.item.hidden ? ' (gizli)' : ''}</Badge>) : <span className="text-xs text-slate-400">—</span>}</div></td>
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
      {addTo && <AddToMenuModal product={addTo} menuId={menuId} onClose={() => setAddTo(null)} />}
    </div>
  );
}

/** Hiçbir menüde olmayan ürünü menüye ekler (kategori + fiyat) */
export function AddToMenuModal({ product, menuId: initialMenu, onClose }: { product: Product; menuId?: string; onClose: () => void }) {
  const menus = useStore((s) => s.menus);
  const settings = useStore((s) => s.settings);
  const engine = useEngine();
  const toast = useToast();
  const [menuId, setMenuId] = useState(initialMenu && menus.some((m) => m.id === initialMenu) ? initialMenu : menus[0]?.id ?? '');
  const menu = menus.find((m) => m.id === menuId);
  const [catId, setCatId] = useState(menu?.categories[0]?.id ?? '');
  const cost = engine.productCost(product.id);
  const multOf = (mId: string, cId: string) => multiplierFor(settings, menus.find((m) => m.id === mId)?.categories.find((c) => c.id === cId)?.name);
  const [price, setPrice] = useState<number | null>(roundUp(cost * multOf(menuId, catId), settings.roundTo));
  /** Kategori değişince fiyat, elle değiştirilmediyse yeni kategorinin tavsiye fiyatına geçer */
  const pickCat = (mId: string, cId: string) => {
    if (price === roundUp(cost * multOf(menuId, catId), settings.roundTo)) setPrice(roundUp(cost * multOf(mId, cId), settings.roundTo));
    setCatId(cId);
  };
  const mult = multOf(menuId, catId);
  return (
    <Modal open onClose={onClose} title={`"${product.name}" menüye ekle`} size="sm" footer={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!catId} onClick={() => {
        const st = useStore.getState();
        st.addMenuItem(menuId, catId, product.id, price);
        st.setProductFlags([product.id], { archived: false });
        toast(`${product.name} ${menu?.name ?? 'menü'} menüsüne eklendi — Kaydet ile onaylayın`);
        onClose();
      }}>Menüye ekle</Button>
    </>}>
      <div className="space-y-3">
        {menus.length > 1 && <Field label="Menü"><Select value={menuId} onChange={(e) => { setMenuId(e.target.value); pickCat(e.target.value, menus.find((m) => m.id === e.target.value)?.categories[0]?.id ?? ''); }}>{menus.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>}
        <Field label="Kategori"><Select value={catId} onChange={(e) => pickCat(menuId, e.target.value)}>{menu?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Satış fiyatı" hint={`Maliyet ${money(cost)} · tavsiye ${money(cost * mult, settings.currency, 0)} (×${mult})`}><NumInput value={price} onChange={setPrice} allowEmpty suffix="₺" /></Field>
      </div>
    </Modal>
  );
}
