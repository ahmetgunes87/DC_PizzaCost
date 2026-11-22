import { create } from 'zustand';
import { api, setUnauthorizedHandler } from './api';
import { canUser, type Perm, type User } from './perms';

type Status = 'loading' | 'setup' | 'anon' | 'authed' | 'error';

interface AuthState {
  status: Status;
  user: User | null;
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
  error: null,
  notice: null,
  refresh: async () => {
    try {
      const s = await api.authStatus();
      set({ user: s.user, status: s.user ? 'authed' : s.setupRequired ? 'setup' : 'anon', error: null });
    } catch (e) {
      set({ status: 'error', error: (e as Error).message });
    }
  },
  login: async (username, password) => {
    const r = await api.login(username, password);
    set({ user: r.user, status: 'authed', notice: null });
  },
  logout: async () => {
    try { await api.logout(); } finally { set({ user: null, status: 'anon', notice: null }); }
  },
  setup: async (b) => {
    const r = await api.setup(b);
    set({ user: r.user, status: 'authed' });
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

export const useCan = (perm: Perm) => useAuth((s) => canUser(s.user, perm));
export const canNow = (perm: Perm) => canUser(useAuth.getState().user, perm);
