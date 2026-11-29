/**
 * Şubeye özel minimum stok. Hammadde kaydı ortaktır; minimum (kritik) stok her şube için ayrı tutulur
 * ve doğrudan sunucuya yazılır (stok hareketleri gibi, Kaydet beklemez).
 */
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { api } from './api';
import { useBranch } from './branch';
import { useStore } from '../store';
import type { Ingredient } from '../types';

interface MinState {
  branch: string | null;
  mins: Record<string, number>;
  load: (branch: string) => Promise<void>;
  set: (ingredientId: string, value: number | null) => Promise<void>;
}

export const useMinStock = create<MinState>((set, get) => ({
  branch: null,
  mins: {},
  load: async (branch) => {
    if (get().branch !== branch) set({ branch, mins: {} });
    try {
      const mins = await api.minStocks();
      if (get().branch === branch) set({ mins });
    } catch { /* bağlantı yok: boş kalır */ }
  },
  set: async (ingredientId, value) => {
    const prev = get().mins;
    const next = { ...prev };
    if (value && value > 0) next[ingredientId] = value; else delete next[ingredientId];
    set({ mins: next });
    try { set({ mins: await api.setMinStock(ingredientId, value) }); } catch (e) { set({ mins: prev }); throw e; }
  },
}));

/** Hammaddeler, seçili şubenin minimum stoğu uygulanmış olarak */
export function useBranchIngredients(): Ingredient[] {
  const ingredients = useStore((s) => s.ingredients);
  const branch = useBranch((b) => b.current);
  const { mins, load, branch: loadedFor } = useMinStock();
  useEffect(() => { if (loadedFor !== branch) void load(branch); }, [branch, loadedFor, load]);
  return useMemo(() => ingredients.map((i) => ({ ...i, minStock: mins[i.id] ?? null })), [ingredients, mins]);
}
