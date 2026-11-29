import { create } from 'zustand';
import { api, setUnauthorizedHandler } from './api';
import { canEditMenu, canUser, setRoles, type Perm, type RoleDef, type User } from './perms';
import { useBranch } from './branch';

type Status = 'loading' | 'setup' | 'anon' | 'authed' | 'error';

interface AuthState {
  status: Status;
  user: User | null;
  /** Rol tanımları (yönetici değiştirebilir); yetki kontrolleri bunu kullanır */
  roles: RoleDef[];
  /** Rol tanımları değişince çağrılır (Kullanıcılar → Roller) */
  applyRoles: (roles: RoleDef[]) => void;
  error: string | null;
  /** Oturum başka sebeple düştüyse (süre doldu, pasif yapıldı) gösterilecek mesaj */
  notice: string | null;
  refresh: () => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  setup: (b: { code: string; username: string; displayName: string; password: string }) => Promise<void>;
  changePassword: (current: string, password: string) => Promise<void>;
}

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  user: null,
  roles: [],
  applyRoles: (roles) => { setRoles(roles); set({ roles }); },
  error: null,
  notice: null,
  refresh: async () => {
    try {
      const s = await api.authStatus();
      setRoles(s.roles);
      set({ user: s.user, roles: s.roles, status: s.user ? 'authed' : s.setupRequired ? 'setup' : 'anon', error: null });
    } catch (e) {
      set({ status: 'error', error: (e as Error).message });
    }
  },
  login: async (username, password) => {
    const r = await api.login(username, password);
    setRoles(r.roles);
    set({ user: r.user, roles: r.roles, status: 'authed', notice: null });
  },
  logout: async () => {
    try { await api.logout(); } finally { set({ user: null, status: 'anon', notice: null }); }
  },
  setup: async (b) => {
    const r = await api.setup(b);
    setRoles(r.roles);
    set({ user: r.user, roles: r.roles, status: 'authed' });
  },
  changePassword: async (current, password) => {
    await api.changePassword(current, password);
    const u = get().user;
    if (u) set({ user: { ...u, mustChangePassword: false } });
  },
}));

// oturum düşerse giriş ekranına dön
setUnauthorizedHandler(() => {
  if (useAuth.getState().status === 'authed') useAuth.setState({ status: 'anon', user: null, notice: 'Oturumunuz sona erdi. Lütfen tekrar giriş yapın.' });
});

// yönetici rol yetkilerini değiştirmiş olabilir: sekmeye dönüldüğünde rol ve kullanıcı bilgisini tazele
if (typeof window !== 'undefined') {
  let last = Date.now();
  window.addEventListener('focus', () => {
    if (useAuth.getState().status !== 'authed' || Date.now() - last < 60000) return;
    last = Date.now();
    // hata olursa (ağ kesik vb.) mevcut oturum ekranı bozulmasın; oturum düştüyse 401 işleyicisi devreye girer
    api.authStatus().then((s) => { if (s.user) useAuth.getState().applyRoles(s.roles); }).catch(() => {});
  });
}

// rol tanımları setRoles ile durumdan önce güncellenir; set() sonrası seçiciler yeni yetkiyle yeniden çalışır
export const useCan = (perm: Perm) => {
  const branch = useBranch((b) => b.current); // şube değişince yetki yeniden hesaplanır
  return useAuth((s) => canUser(s.user, perm, branch));
};
/** Bu menüyü düzenleyebilir mi (menünün ait olduğu şubedeki role göre) */
export const useCanEditMenu = (menuId: string) => {
  useBranch((b) => b.current); // şube değişince yeniden hesapla
  const branches = useBranch((b) => b.branches);
  return useAuth((s) => canEditMenu(s.user, menuId, branches));
};
export const canNow = (perm: Perm) => canUser(useAuth.getState().user, perm);
