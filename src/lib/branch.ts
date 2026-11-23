import { create } from 'zustand';
import { api, setRequestBranch, type Branch } from './api';

const KEY = 'costapp.branch';
const read = () => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } };
setRequestBranch(read());

interface BranchState {
  current: string;
  branches: Branch[];
  loaded: boolean;
  load: () => Promise<void>;
  select: (id: string) => void;
}

/** Seçili şube (tarayıcıda hatırlanır) ve erişilebilen şubeler */
export const useBranch = create<BranchState>((set, get) => ({
  current: read(),
  branches: [],
  loaded: false,
  load: async () => {
    try {
      const r = await api.branches();
      const active = r.branches.filter((b) => b.active);
      const cur = active.some((b) => b.id === get().current) ? get().current : r.current;
      setRequestBranch(cur);
      set({ branches: r.branches, current: cur, loaded: true });
    } catch { set({ loaded: true }); }
  },
  select: (id) => {
    try { localStorage.setItem(KEY, id); } catch { /* özel pencere */ }
    setRequestBranch(id);
    set({ current: id });
  },
}));

export const useCurrentBranch = () => {
  const { current, branches } = useBranch();
  return branches.find((b) => b.id === current) ?? null;
};
