import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, X } from 'lucide-react';
import { clsx } from 'clsx';
import type { Ingredient } from '../types';
import { fmtStock } from '../lib/stock';

/** Türkçe karakter ve büyük/küçük harf duyarsız arama anahtarı */
export function searchKey(s: string) {
  return s
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâî]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i' })[c] ?? c)
    .replace(/[^a-z0-9 ]/g, ' ');
}

/** Sorgudaki her kelime adda (veya grupta) geçmeli; adı sorguyla başlayanlar önce gelir */
export function filterIngredients(list: Ingredient[], query: string, limit = 60) {
  const q = searchKey(query).split(/\s+/).filter(Boolean);
  if (!q.length) return [...list].sort((a, b) => a.name.localeCompare(b.name, 'tr')).slice(0, limit);
  const scored: { i: Ingredient; score: number }[] = [];
  for (const i of list) {
    const name = searchKey(i.name);
    const hay = `${name} ${searchKey(i.group)}`;
    if (!q.every((t) => hay.includes(t))) continue;
    const score = name.startsWith(q[0]) ? 0 : name.split(/\s+/).some((w) => w.startsWith(q[0])) ? 1 : q.every((t) => name.includes(t)) ? 2 : 3;
    scored.push({ i, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.i.name.localeCompare(b.i.name, 'tr')).slice(0, limit).map((x) => x.i);
}

/**
 * Aranabilir hammadde seçici. Yazdıkça filtreler; ↑/↓ ile gezinir, Enter veya Tab ile seçer, Esc ile kapanır.
 * Liste, modal içinde kesilmesin diye body'ye (portal) çizilir.
 */
export function IngredientPicker({ value, onChange, ingredients, stock, placeholder = 'Hammadde ara…', autoFocus, className }: {
  value: string; onChange: (id: string) => void; ingredients: Ingredient[]; stock?: Map<string, number>;
  placeholder?: string; autoFocus?: boolean; className?: string;
}) {
  const selected = ingredients.find((i) => i.id === value);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hi, setHi] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const results = useMemo(() => filterIngredients(ingredients, query), [ingredients, query]);

  useEffect(() => { setHi(0); }, [query]);

  // açılır listeyi girdinin altına konumla; kaydırma/boyut değişiminde güncelle
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => inputRef.current && setRect(inputRef.current.getBoundingClientRect());
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => { window.removeEventListener('scroll', update, true); window.removeEventListener('resize', update); };
  }, [open]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${hi}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [hi, open]);

  const pick = (i: Ingredient | undefined) => {
    if (!i) return;
    onChange(i.id);
    setOpen(false);
    setQuery('');
  };

  const below = rect ? window.innerHeight - rect.bottom : 0;
  const maxH = Math.min(320, Math.max(160, (below > 220 ? below : rect?.top ?? 320) - 16));
  const dropUp = rect ? below < 220 && rect.top > below : false;

  return (
    <div className={clsx('relative', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
      <input
        ref={inputRef}
        autoFocus={autoFocus}
        value={open ? query : selected?.name ?? ''}
        placeholder={open && selected ? selected.name : placeholder}
        onFocus={() => { setOpen(true); setQuery(''); }}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(h + 1, results.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === 'Enter') { e.preventDefault(); if (open) pick(results[hi]); }
          else if (e.key === 'Tab') { if (open && query) pick(results[hi]); }
          else if (e.key === 'Escape') { if (open) { e.stopPropagation(); setOpen(false); setQuery(''); } }
        }}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        className={clsx('h-8 w-full rounded-lg border-0 bg-white pl-8 pr-8 text-sm ring-1 ring-slate-200 placeholder:text-slate-400 focus:ring-2 focus:ring-brand-500 dark:bg-slate-800 dark:ring-slate-700',
          !open && !selected && 'text-slate-400')}
      />
      {selected && !open ? (
        <button type="button" tabIndex={-1} title="Temizle" onMouseDown={(e) => e.preventDefault()} onClick={() => onChange('')}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"><X className="h-3.5 w-3.5" /></button>
      ) : (
        <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
      )}

      {open && rect && createPortal(
        <div
          ref={listRef}
          role="listbox"
          onMouseDown={(e) => e.preventDefault()}
          style={{
            position: 'fixed', left: rect.left, width: Math.max(rect.width, 320), maxHeight: maxH,
            ...(dropUp ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
          }}
          className="z-[70] overflow-y-auto rounded-lg bg-white py-1 text-sm shadow-xl ring-1 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700"
        >
          {results.map((i, k) => (
            <button
              key={i.id}
              type="button"
              data-idx={k}
              role="option"
              aria-selected={k === hi}
              onMouseEnter={() => setHi(k)}
              onClick={() => pick(i)}
              className={clsx('flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left',
                k === hi ? 'bg-brand-50 dark:bg-brand-950/60' : '', i.id === value && 'font-semibold')}
            >
              <span className="min-w-0">
                <span className="block truncate">{i.name}</span>
                <span className="block text-xs text-slate-500">{i.group}</span>
              </span>
              {stock && <span className="shrink-0 text-xs tabular-nums text-slate-500">{fmtStock(stock.get(i.id) ?? 0, i.unit)}</span>}
            </button>
          ))}
          {!results.length && <p className="px-3 py-4 text-center text-slate-500">"{query}" ile eşleşen hammadde yok</p>}
        </div>,
        document.body,
      )}
    </div>
  );
}
