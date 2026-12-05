import { useEffect, useMemo, useState } from 'react';
import { branchMenusOf, useBranch } from '../lib/branch';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { clsx } from 'clsx';
import { Box, ChefHat, Menu as MenuIcon, Moon, Store, Search, Settings, Sun, X } from 'lucide-react';
import { useStore } from '../store';
import { trIncludes } from '../lib/format';
import { Modal } from './ui';
import { hasPending, useSync } from '../lib/sync';
import { useAuth, useCan } from '../lib/auth';
import { effectiveRole, homeFor, pageAllowed, roleLabel } from '../lib/perms';
import { ChangePasswordForm } from './AuthGate';
import { NotificationBell } from './Notifications';
import { KeyRound, LogOut } from 'lucide-react';
import { Check, CircleDot, CloudOff, Loader2 } from 'lucide-react';
import SaveBar from './SaveBar';
import { HistoryNav } from './HistoryNav';
import NavTree, { useNavGroups } from './NavTree';
import { useNav } from '../lib/navPrefs';

function useDark() {
  const [dark, setDark] = useState(() => {
    try {
      const v = localStorage.getItem('cost-app-theme');
      return v ? v === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch { return false; }
  });
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try { localStorage.setItem('cost-app-theme', dark ? 'dark' : 'light'); } catch { /* yok say */ }
  }, [dark]);
  return [dark, setDark] as const;
}

function NavItem({ to, icon: Icon, children, end, badge }: { to: string; icon: typeof Box; children: React.ReactNode; end?: boolean; badge?: number }) {
  const user = useAuth((s) => s.user);
  if (!pageAllowed(user, to)) return null;
  return (
    <NavLink to={to} end={end}
      className={({ isActive }) => clsx('flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition',
        isActive ? 'bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white')}>
      <Icon className="h-4 w-4 shrink-0" />
      <span className="flex-1">{children}</span>
      {!!badge && <span className="rounded-full bg-rose-100 px-1.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{badge}</span>}
    </NavLink>
  );
}

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const products = useStore((s) => s.products);
  const ingredients = useStore((s) => s.ingredients);
  const subs = useStore((s) => s.subRecipes);
  const nav = useNavigate();
  const pages = useNavGroups();
  const [q, setQ] = useState('');
  useEffect(() => { if (open) setQ(''); }, [open]);
  const results = useMemo(() => {
    if (!q.trim()) return [];
    const r: { label: string; sub: string; to: string }[] = [];
    // önce sayfalar (menüde gizlenmiş olanlar dahil)
    pages.forEach((g) => g.items.forEach((i) => (trIncludes(i.label, q) || trIncludes(i.defaultLabel, q)) && r.push({ label: i.label, sub: `Sayfa · ${g.label}`, to: i.to })));
    products.forEach((p) => trIncludes(p.name, q) && r.push({ label: p.name, sub: 'Ürün', to: `/urunler/${p.id}` }));
    subs.forEach((s) => trIncludes(s.name, q) && r.push({ label: s.name, sub: 'Ara reçete', to: `/ara-receteler/${s.id}` }));
    ingredients.forEach((i) => trIncludes(i.name, q) && r.push({ label: i.name, sub: `Hammadde · ${i.group}`, to: `/hammaddeler?id=${i.id}` }));
    return r.slice(0, 30);
  }, [q, products, ingredients, subs, pages]);
  return (
    <Modal open={open} onClose={onClose} title="Hızlı arama" size="md">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Sayfa, ürün, ara reçete veya hammadde adı…"
        onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) { nav(results[0].to); onClose(); } }}
        className="h-11 w-full rounded-lg border-0 bg-slate-50 px-4 text-base ring-1 ring-slate-200 focus:ring-2 focus:ring-brand-500 dark:bg-slate-800 dark:ring-slate-700" />
      <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
        {results.map((r) => (
          <button key={r.to} onClick={() => { nav(r.to); onClose(); }} className="flex w-full items-center justify-between px-2 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
            <span className="font-medium">{r.label}</span><span className="text-xs text-slate-500">{r.sub}</span>
          </button>
        ))}
        {q && !results.length && <p className="py-6 text-center text-sm text-slate-500">Sonuç bulunamadı</p>}
      </div>
    </Modal>
  );
}

export default function Layout() {
  const [dark, setDark] = useDark();
  const [mobile, setMobile] = useState(false);
  const [palette, setPalette] = useState(false);
  const business = useStore((s) => s.settings.businessName);
  const user = useAuth((s) => s.user);
  useAuth((s) => s.roles); // rol tanımları değişince menü ve sayfa erişimi yeniden hesaplansın
  const logout = useAuth((s) => s.logout);
  const location = useLocation();
  const [pwOpen, setPwOpen] = useState(false);
  // raporları göremeyen rol (ör. Kasa) yalnızca satış sayfalarını görür
  const cashier = !useCan('reports');
  const { current: branch, branches, load: loadBranches, select: selectBranch } = useBranch();
  const activeBranches = branches.filter((b) => b.active);
  useEffect(() => { if (user) void loadBranches(); }, [user, loadBranches]);
  const loadNav = useNav((s) => s.load);
  const navEditing = useNav((s) => s.editing);
  // menü sayfası yalnızca seçili şubenin menüsünü açar: şube değişince veya başka şubenin menüsü adresle
  // açılmaya çalışılırsa bu şubenin menüsüne geçilir
  const routeNav = useNavigate();
  const menus = useStore((s) => s.menus);
  useEffect(() => {
    const m = /^\/menuler\/([^/]+)/.exec(location.pathname);
    if (!m || !branches.length) return;
    const visible = branchMenusOf(menus, branches, branch);
    if (visible.some((x) => x.id === m[1])) return;
    if (m[1] === 'yeni' && !visible.length) return;
    routeNav(visible.length ? `/menuler/${visible[0].id}` : '/menuler/yeni', { replace: true });
  }, [branch, branches, menus, location.pathname, routeNav]);
  useEffect(() => { if (user?.id) loadNav(user.id); }, [user?.id, loadNav]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  // yetkisi olmayan sayfaya doğrudan adresle gelinirse ana sayfasına yönlendir
  if (user && !pageAllowed(user, location.pathname)) return <Navigate to={homeFor(user)} replace />;

  const doLogout = () => {
    if (hasPending() && !confirm('Kaydedilmemiş değişiklikleriniz var. Çıkış yaparsanız kaybolacak. Devam edilsin mi?')) return;
    void logout();
  };

  const nav = (
    <nav className="flex h-full flex-col gap-1 p-3" onClick={() => setMobile(false)}>
      <div className="mb-3 flex items-center gap-2.5 px-2 pt-1">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white"><ChefHat className="h-5 w-5" /></div>
        <div className="leading-tight">
          <p className="text-sm font-bold">Maliyet Yönetimi</p>
          <p className="text-xs text-slate-500">{business}</p>
        </div>
        {/* masaüstünde geri/ileri; mobilde üst çubukta */}
        <HistoryNav className="ml-auto hidden lg:flex" />
      </div>
      {activeBranches.length > 1 && (
        <label className="mb-2 block px-1" onClick={(e) => e.stopPropagation()}>
          <span className="mb-1 flex items-center gap-1 px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400"><Store className="h-3 w-3" /> Şube</span>
          <select value={branch} aria-label="Şube"
            onChange={(e) => {
              if (hasPending() && !confirm('Kaydedilmemiş değişiklikleriniz var; şube değiştirmek onları silmez ama önce kaydetmeniz önerilir. Devam edilsin mi?')) return;
              selectBranch(e.target.value);
            }}
            className="h-9 w-full rounded-lg border-0 bg-brand-50 px-2 text-sm font-semibold text-brand-900 ring-1 ring-brand-200 dark:bg-brand-950/40 dark:text-brand-100 dark:ring-brand-900">
            {activeBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      )}
      {!cashier && <button onClick={(e) => { e.stopPropagation(); setPalette(true); }} className="mb-2 flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-500 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700">
        <Search className="h-4 w-4" /> <span className="flex-1 text-left">Ara</span><kbd className="rounded bg-white px-1.5 text-[10px] font-semibold text-slate-400 dark:bg-slate-900">⌘K</kbd>
      </button>}
      <NavTree />
      <div className="mt-auto pt-3"><SyncBadge /></div>
      <div className="flex items-center gap-1 pt-1">
        <div className="flex-1"><NavItem to="/ayarlar" icon={Settings}>Ayarlar</NavItem></div>
        {!cashier && <NotificationBell />}
        <button onClick={(e) => { e.stopPropagation(); setDark(!dark); }} title="Tema" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
          {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </div>
      {user && (
        <div className="mt-2 flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60" onClick={(e) => e.stopPropagation()}>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-700 dark:bg-brand-950 dark:text-brand-300">
            {user.displayName.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toLocaleUpperCase('tr')}
          </div>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-sm font-medium" title={user.username}>{user.displayName}</p>
            <p className="text-xs text-slate-500" title={effectiveRole(user) !== user.role ? `Varsayılan rol: ${roleLabel(user.role)}` : undefined}>{roleLabel(effectiveRole(user))}</p>
          </div>
          <button title="Şifre değiştir" onClick={() => setPwOpen(true)} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"><KeyRound className="h-4 w-4" /></button>
          <button title="Çıkış yap" onClick={doLogout} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200 hover:text-rose-600 dark:hover:bg-slate-700"><LogOut className="h-4 w-4" /></button>
        </div>
      )}
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      <aside className={clsx('sticky top-0 hidden h-screen shrink-0 overflow-y-auto transition-[width]', navEditing ? 'w-72' : 'w-60', ' border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:block print:hidden')}>{nav}</aside>
      {mobile && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden" onClick={() => setMobile(false)}>
          <aside className={clsx('h-full overflow-y-auto bg-white dark:bg-slate-900', navEditing ? 'w-72 max-w-[90vw]' : 'w-64')} onClick={(e) => e.stopPropagation()}>{nav}</aside>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-slate-200 bg-white/90 px-4 py-2 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90 lg:hidden print:hidden">
          <button onClick={() => setMobile(true)} className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800">{mobile ? <X className="h-5 w-5" /> : <MenuIcon className="h-5 w-5" />}</button>
          <HistoryNav />
          <span className="truncate font-semibold max-sm:hidden">Maliyet Yönetimi</span>
          {activeBranches.length > 1 && (
            <button onClick={() => setMobile(true)} title="Şube değiştir"
              className="flex min-w-0 items-center gap-1 rounded-md bg-brand-50 px-2 py-1 text-xs font-semibold text-brand-800 ring-1 ring-brand-200 dark:bg-brand-950/40 dark:text-brand-200 dark:ring-brand-900">
              <Store className="h-3 w-3 shrink-0" /><span className="truncate">{activeBranches.find((b) => b.id === branch)?.name}</span>
            </button>
          )}
          <button onClick={() => setPalette(true)} className="ml-auto rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800"><Search className="h-5 w-5" /></button>
        </header>
        <main className="mx-auto max-w-[1400px] px-4 pb-24 pt-6 sm:px-6 lg:px-8"><Outlet key={branch} /></main>
      </div>
      <CommandPalette open={palette && !cashier} onClose={() => setPalette(false)} />
      <Modal open={pwOpen} onClose={() => setPwOpen(false)} title="Şifre değiştir" size="sm">
        <ChangePasswordForm key={String(pwOpen)} />
      </Modal>
      <SaveBar />
    </div>
  );
}

function SyncBadge() {
  const { status, pending, lastSaved } = useSync();
  if (status === 'error')
    return <p className="flex items-center gap-1.5 px-3 text-xs font-medium text-rose-600"><CloudOff className="h-3.5 w-3.5" /> Kaydedilemedi ({pending})</p>;
  if (status === 'saving')
    return <p className="flex items-center gap-1.5 px-3 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Kaydediliyor…</p>;
  if (pending)
    return <p className="flex items-center gap-1.5 px-3 text-xs font-medium text-amber-600"><CircleDot className="h-3.5 w-3.5" /> {pending} kaydedilmemiş değişiklik</p>;
  return (
    <p className="flex items-center gap-1.5 px-3 text-xs text-slate-500">
      <Check className="h-3.5 w-3.5 text-emerald-600" /> {lastSaved ? `Kaydedildi ${lastSaved.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}` : 'Tüm değişiklikler kayıtlı'}
    </p>
  );
}
