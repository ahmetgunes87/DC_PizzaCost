import { useEffect, useMemo, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { clsx } from 'clsx';
import {
  AlertTriangle, ArrowDown, ArrowUp, Beaker, BookOpen, Box, Building2, ChefHat, ChevronDown, ClipboardList, Eye, EyeOff, FileUp, FlaskConical, History,
  LayoutDashboard, Pencil, PiggyBank, Plus, Pizza, QrCode, ReceiptText, RotateCcw, Scale, ShoppingBasket, ShoppingCart, Smartphone, Sparkles, Star, Target, Truck,
  UserCog, Warehouse, Wheat,
} from 'lucide-react';
import { useStore } from '../store';
import { useAuth } from '../lib/auth';
import { useBranch } from '../lib/branch';
import { pageAllowed } from '../lib/perms';
import { applyOrder, matchItem, move, setLabel, toggleIn, useNav } from '../lib/navPrefs';

export interface NavEntry { id: string; to: string; label: string; icon: typeof Box; end?: boolean; badge?: number; group: string; /** Uygulamadaki asıl ad */ defaultLabel: string }
export interface NavGroup { id: string; label: string; defaultLabel: string; items: NavEntry[] }

/** Kullanıcının görebildiği menü grupları (varsayılan sırayla) */
export function useNavGroups(): NavGroup[] {
  const menus = useStore((s) => s.menus);
  const issues = useStore((s) => s.importIssues.filter((i) => i.level === 'error').length);
  const branches = useBranch((x) => x.branches);
  const current = useBranch((x) => x.current); // şube değişince yetkiler ve şube menüsü yeniden hesaplanır
  const user = useAuth((s) => s.user);
  useAuth((s) => s.roles); // rol yetkileri değişince yeniden hesapla
  const branchMenu = branches.find((b) => b.id === current)?.menuId ?? null;
  const labels = useNav((s) => s.prefs.labels); // kullanıcının verdiği adlar
  return useMemo(() => {
    const g = (id: string, label: string, items: Omit<NavEntry, 'group' | 'defaultLabel'>[]): NavGroup => ({
      id, label: labels[`group:${id}`] ?? label, defaultLabel: label,
      items: items.filter((i) => pageAllowed(user, i.to)).map((i) => ({ ...i, group: id, defaultLabel: i.label, label: labels[i.id] ?? i.label })),
    });
    return [
      g('general', 'Genel', [{ id: 'dashboard', to: '/', label: 'Genel Bakış', icon: LayoutDashboard, end: true }]),
      g('menus', 'Menüler', [
        // seçili şubenin menüsü en üstte
        ...[...menus].sort((a, b) => Number(b.id === branchMenu) - Number(a.id === branchMenu)).map((m) => ({ id: `menu:${m.id}`, to: `/menuler/${m.id}`, label: m.name, icon: BookOpen })),
        // hiç menü yoksa ilk menünün oluşturulabileceği sayfa
        ...(menus.length ? [] : [{ id: 'menu:new', to: '/menuler/yeni', label: 'Menü oluştur', icon: Plus }]),
        { id: 'qr', to: '/qr-menu', label: 'Dijital Menü (QR)', icon: QrCode },
      ]),
      g('recipes', 'Reçeteler', [
        { id: 'products', to: '/urunler', label: 'Ürünler', icon: ChefHat },
        { id: 'subRecipes', to: '/ara-receteler', label: 'Ara Reçeteler', icon: Beaker },
        { id: 'toppings', to: '/toppingler', label: 'Toppingler', icon: Pizza },
        { id: 'allergens', to: '/alerjenler', label: 'Alerjen ve Besin', icon: Wheat },
      ]),
      g('sales', 'Satış & Stok', [
        { id: 'salesEntry', to: '/satis-girisi', label: 'Satış Girişi', icon: ShoppingCart },
        { id: 'pos', to: '/pos-aktarim', label: 'POS Aktarımı', icon: FileUp },
        { id: 'stock', to: '/stok', label: 'Stok', icon: Warehouse },
        { id: 'prep', to: '/hazirlik', label: 'Hazırlık Planı', icon: ClipboardList },
        { id: 'mobile', to: '/mobil', label: 'Mobil Sayım / Giriş', icon: Smartphone },
      ]),
      g('purchasing', 'Satın alma', [
        { id: 'purchaseOrders', to: '/siparis', label: 'Sipariş', icon: ShoppingBasket },
        { id: 'invoices', to: '/faturalar', label: 'Faturalar', icon: ReceiptText },
        { id: 'ingredients', to: '/hammaddeler', label: 'Hammaddeler', icon: Box },
        { id: 'suppliers', to: '/tedarikciler', label: 'Tedarikçiler', icon: Truck },
      ]),
      g('analysis', 'Analiz', [
        { id: 'assistant', to: '/asistan', label: 'Asistan', icon: Sparkles },
        { id: 'simulation', to: '/simulasyon', label: 'Fiyat Simülasyonu', icon: FlaskConical },
        { id: 'engineering', to: '/menu-muhendisligi', label: 'Menü Mühendisliği', icon: Target },
        { id: 'variance', to: '/varyans', label: 'Varyans Raporu', icon: Scale },
        { id: 'budget', to: '/butce', label: 'Bütçe ve Hedefler', icon: PiggyBank },
        ...(branches.length > 1 ? [{ id: 'branches', to: '/subeler', label: 'Şube Karşılaştırma', icon: Building2 }] : []),
        { id: 'issues', to: '/veri-kontrol', label: 'Veri Kontrolü', icon: AlertTriangle, badge: issues },
      ]),
      g('admin', 'Yönetim', [
        { id: 'users', to: '/kullanicilar', label: 'Kullanıcılar', icon: UserCog },
        { id: 'audit', to: '/degisiklik-gecmisi', label: 'Değişiklik Geçmişi', icon: History },
      ]),
    ].filter((x) => x.items.length);
  }, [menus, issues, branches.length, user, branchMenu, current, labels]); // eslint-disable-line react-hooks/exhaustive-deps
}

const stop = (fn: () => void) => (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); fn(); };
const ctrl = 'rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 disabled:opacity-30 disabled:hover:bg-transparent dark:hover:bg-slate-700 dark:hover:text-slate-200';
const header = 'px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400';

/** Düzenleme modunda ad alanı: Enter/odak kaybında kaydeder, Esc geri alır; boş bırakılırsa asıl ada döner */
function NameInput({ value, fallback, onSave, className }: { value: string; fallback: string; onSave: (v: string) => void; className?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input value={v} maxLength={60} placeholder={fallback} aria-label={`${fallback} adı`}
      title={value !== fallback ? `Asıl adı: ${fallback} (silerseniz geri döner)` : 'Adı değiştirmek için yazın'}
      onClick={(e) => e.stopPropagation()} onChange={(e) => setV(e.target.value)}
      onBlur={() => { if (v.trim() !== value) onSave(v); }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setV(value); (e.target as HTMLInputElement).blur(); } }}
      className={clsx('min-w-0 flex-1 rounded border-0 bg-transparent px-1 py-0.5 ring-1 ring-transparent hover:ring-slate-200 focus:bg-white focus:outline-none focus:ring-brand-400 dark:hover:ring-slate-700 dark:focus:bg-slate-800', className)} />
  );
}

function Item({ it, fav, hidden, editing, sortable, onFav, onHide, onUp, onDown, onRename }: {
  it: NavEntry; fav: boolean; hidden: boolean; editing: boolean; sortable?: boolean; onRename?: (v: string) => void;
  onFav: () => void; onHide?: () => void; onUp?: () => void; onDown?: () => void;
}) {
  const Icon = it.icon;
  if (editing) {
    return (
      <div className={clsx('flex items-center gap-1 rounded-lg py-1 pl-3 pr-1 text-sm', hidden ? 'text-slate-400 line-through decoration-slate-300' : 'text-slate-700 dark:text-slate-300')}>
        <Icon className="h-4 w-4 shrink-0" />
        {onRename ? <NameInput value={it.label} fallback={it.defaultLabel} onSave={onRename} className={hidden ? 'line-through' : undefined} />
          : <span className="min-w-0 flex-1 truncate" title={it.label}>{it.label}</span>}
        {sortable && <>
          <button className={ctrl} title="Yukarı taşı" disabled={!onUp} onClick={stop(() => onUp?.())}><ArrowUp className="h-3.5 w-3.5" /></button>
          <button className={ctrl} title="Aşağı taşı" disabled={!onDown} onClick={stop(() => onDown?.())}><ArrowDown className="h-3.5 w-3.5" /></button>
        </>}
        <button className={clsx(ctrl, fav && '!text-amber-500')} title={fav ? 'Favorilerden çıkar' : 'Favorilere ekle'} onClick={stop(onFav)}><Star className={clsx('h-3.5 w-3.5', fav && 'fill-current')} /></button>
        {onHide && <button className={ctrl} title={hidden ? 'Göster' : 'Gizle'} onClick={stop(onHide)}>{hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}</button>}
      </div>
    );
  }
  return (
    <div className="group/item relative">
      <NavLink to={it.to} end={it.end}
        className={({ isActive }) => clsx('flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition',
          isActive ? 'bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white')}>
        <Icon className="h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate" title={it.label}>{it.label}</span>
        {!!it.badge && <span className="rounded-full bg-rose-100 px-1.5 text-[11px] font-semibold text-rose-700 group-hover/item:hidden dark:bg-rose-950 dark:text-rose-300">{it.badge}</span>}
        <span className="w-5" aria-hidden />
      </NavLink>
      <button onClick={stop(onFav)} title={fav ? 'Favorilerden çıkar' : 'Favorilere ekle'} aria-label={fav ? `${it.label}: favorilerden çıkar` : `${it.label}: favorilere ekle`}
        className={clsx('absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 transition focus:opacity-100',
          fav ? 'text-amber-500' : 'text-slate-400 opacity-0 hover:text-amber-500 group-hover/item:opacity-100 [@media(hover:none)]:hidden')}>
        <Star className={clsx('h-3.5 w-3.5', fav && 'fill-current')} />
      </button>
    </div>
  );
}

/**
 * Kişiselleştirilebilir sol menü: favoriler en üstte, son kullanılanlar, daraltılabilir gruplar;
 * düzenleme modunda gizleme ve sıralama.
 */
export default function NavTree() {
  const groups = useNavGroups();
  const { prefs, editing, update, reset, setEditing } = useNav();
  const location = useLocation();
  const all = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const byId = useMemo(() => new Map(all.map((i) => [i.id, i])), [all]);
  const active = matchItem(all, location.pathname);

  const fav = new Set(prefs.favorites);
  const hidden = new Set(prefs.hidden);
  const favorites = prefs.favorites.map((id) => byId.get(id)).filter((x): x is NavEntry => !!x);
  const ordered = applyOrder(groups, prefs.groupOrder);
  const hiddenCount = all.filter((i) => hidden.has(i.id)).length;
  const toggleFav = (id: string) => update((p) => ({ ...p, favorites: toggleIn(p.favorites, id) }));

  return (
    <div className="flex flex-col gap-1">
      {editing && (
        <div className="mb-2 rounded-lg bg-brand-50 p-2 text-xs text-brand-900 ring-1 ring-brand-200 dark:bg-brand-950/40 dark:text-brand-100 dark:ring-brand-900" onClick={(e) => e.stopPropagation()}>
          <p className="font-semibold">Menüyü düzenliyorsunuz</p>
          <p className="mt-0.5 text-brand-800/80 dark:text-brand-200/80">Adlara tıklayıp yeniden adlandırın (boş bırakırsanız asıl adına döner). ★ favorilere ekler, göz simgesi gizler, oklar sıralar. Değişiklikler hesabınıza kaydedilir.</p>
          <div className="mt-2 flex gap-1.5">
            <button onClick={() => setEditing(false)} className="rounded-md bg-brand-600 px-2.5 py-1 font-semibold text-white hover:bg-brand-700">Bitti</button>
            <button onClick={() => { if (confirm('Menü varsayılan düzenine dönsün mü? Favoriler, gizlenenler, sıralama ve verdiğiniz adlar sıfırlanır.')) reset(); }}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-brand-800 hover:bg-brand-100 dark:text-brand-200 dark:hover:bg-brand-900/50"><RotateCcw className="h-3 w-3" /> Varsayılana dön</button>
          </div>
        </div>
      )}

      {(favorites.length > 0 || editing) && (
        <section>
          <p className={clsx(header, 'mb-1 flex items-center gap-1')}><Star className="h-3 w-3" /> Favoriler</p>
          {favorites.map((it, k) => (
            <Item key={`fav-${it.id}`} it={it} fav editing={editing} sortable hidden={false} onFav={() => toggleFav(it.id)}
              onUp={k > 0 ? () => update((p) => ({ ...p, favorites: move(favorites.map((x) => x.id), it.id, -1) })) : undefined}
              onDown={k < favorites.length - 1 ? () => update((p) => ({ ...p, favorites: move(favorites.map((x) => x.id), it.id, 1) })) : undefined} />
          ))}
          {editing && !favorites.length && <p className="px-3 py-1 text-xs text-slate-400">Sayfaların yanındaki ★ ile ekleyin</p>}
        </section>
      )}


      {ordered.map((g, gi) => {
        const items = applyOrder(g.items, prefs.itemOrder[g.id]);
        const visible = editing ? items : items.filter((i) => !hidden.has(i.id) || i.id === active?.id);
        if (!visible.length) return null;
        const collapsed = !editing && prefs.collapsed.includes(g.id);
        // daraltılmış grupta yalnızca açık olan sayfa görünür
        const shown = collapsed ? visible.filter((i) => i.id === active?.id) : visible;
        const solo = groups.length === 1;
        const ids = items.map((i) => i.id);
        return (
          <section key={g.id} className="mt-2">
            {!solo && (
              <div className="group/h flex items-center pr-1">
                {editing ? (
                  // düzenlemede başlık bir ad alanıdır (devre dışı düğmenin içindeki alan tıklanamaz)
                  <div className={clsx(header, 'flex flex-1 items-center py-0.5 pl-2')}>
                    <NameInput value={g.label} fallback={g.defaultLabel} className="uppercase tracking-wider"
                      onSave={(v) => update((p) => ({ ...p, labels: setLabel(p.labels, `group:${g.id}`, v, g.defaultLabel) }))} />
                  </div>
                ) : (
                  <button onClick={stop(() => update((p) => ({ ...p, collapsed: toggleIn(p.collapsed, g.id) })))}
                    className={clsx(header, 'flex flex-1 items-center gap-1 rounded py-1 text-left hover:text-slate-600 dark:hover:text-slate-300')}
                    aria-expanded={!collapsed} title={collapsed ? 'Grubu aç' : 'Grubu daralt'}>
                    <ChevronDown className={clsx('h-3 w-3 transition', collapsed && '-rotate-90')} />
                    {g.label}
                    {collapsed && <span className="ml-1 font-normal normal-case tracking-normal text-slate-400">({visible.length})</span>}
                  </button>
                )}
                {editing && <>
                  <button className={ctrl} title="Grubu yukarı taşı" disabled={gi === 0} onClick={stop(() => update((p) => ({ ...p, groupOrder: move(ordered.map((x) => x.id), g.id, -1) })))}><ArrowUp className="h-3.5 w-3.5" /></button>
                  <button className={ctrl} title="Grubu aşağı taşı" disabled={gi === ordered.length - 1} onClick={stop(() => update((p) => ({ ...p, groupOrder: move(ordered.map((x) => x.id), g.id, 1) })))}><ArrowDown className="h-3.5 w-3.5" /></button>
                </>}
              </div>
            )}
            {shown.map((it, k) => (
              <Item key={it.id} it={it} fav={fav.has(it.id)} hidden={hidden.has(it.id)} editing={editing} sortable={shown.length > 1}
                onFav={() => toggleFav(it.id)}
                onRename={(v) => update((p) => ({ ...p, labels: setLabel(p.labels, it.id, v, it.defaultLabel) }))}
                onHide={() => update((p) => ({ ...p, hidden: toggleIn(p.hidden, it.id) }))}
                onUp={k > 0 ? () => update((p) => ({ ...p, itemOrder: { ...p.itemOrder, [g.id]: move(ids, it.id, -1) } })) : undefined}
                onDown={k < shown.length - 1 ? () => update((p) => ({ ...p, itemOrder: { ...p.itemOrder, [g.id]: move(ids, it.id, 1) } })) : undefined} />
            ))}
          </section>
        );
      })}

      {!editing && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 px-3 text-xs text-slate-400">
          <button onClick={stop(() => setEditing(true))} className="flex items-center gap-1 hover:text-slate-600 dark:hover:text-slate-300"><Pencil className="h-3 w-3" /> Menüyü düzenle</button>
          {hiddenCount > 0 && <button onClick={stop(() => setEditing(true))} className="hover:text-slate-600 dark:hover:text-slate-300" title="Gizlenen sayfaları görmek ve geri açmak için">{hiddenCount} gizli sayfa</button>}
        </div>
      )}
    </div>
  );
}
