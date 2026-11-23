import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, X } from 'lucide-react';
import { clsx } from 'clsx';
import { fmtStock } from '../lib/stock';
import { useReadOnly } from './ui';

/** Türkçe karakter ve büyük/küçük harf duyarsız arama anahtarı */
export function searchKey(s: string) {
  return s
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâî]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i' })[c] ?? c)
    .replace(/[^a-z0-9 ]/g, ' ');
}

/** Sorgudaki her kelime adda (veya grupta) geçmeli; adı sorguyla başlayanlar önce gelir */
/** Seçicide listelenebilen her şey: hammadde, ürün… (`group` ikinci satırda gösterilir) */
export interface PickItem { id: string; name: string; group: string; unit?: string }

export function filterIngredients<T extends { name: string; group: string }>(list: T[], query: string, limit = 60): T[] {
  const q = searchKey(query).split(/\s+/).filter(Boolean);
  if (!q.length) return [...list].sort((a, b) => a.name.localeCompare(b.name, 'tr')).slice(0, limit);
  const scored: { i: T; score: number }[] = [];
  for (const i of list) {
    const name = searchKey(i.name);
    const hay = `${name} ${searchKey(i.group)}`;
    if (!q.every((t) => hay.includes(t))) continue;
    // sıralama: ad sorguyla başlıyor < kelime birebir eşit < kelime sorguyla başlıyor < adda geçiyor < yalnızca grupta geçiyor
    const nameWords = name.split(/\s+/);
    const score = name.startsWith(q[0]) ? 0
      : nameWords.some((w) => w === q[0]) ? 1
      : nameWords.some((w) => w.startsWith(q[0])) ? 2
      : q.every((t) => name.includes(t)) ? 3 : 4;
    scored.push({ i, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.i.name.localeCompare(b.i.name, 'tr')).slice(0, limit).map((x) => x.i);
}

/**
 * Aranabilir hammadde seçici. Yazdıkça filtreler; ↑/↓ ile gezinir, Enter veya Tab ile seçer, Esc ile kapanır.
 * Liste, modal içinde kesilmesin diye body'ye (portal) çizilir.
 */
export function IngredientPicker({ value, onChange, ingredients, stock, placeholder = 'Hammadde ara…', autoFocus, className, noun = 'hammadde' }: {
  value: string; onChange: (id: string) => void; ingredients: PickItem[]; stock?: Map<string, number>;
  placeholder?: string; autoFocus?: boolean; className?: string; noun?: string;
}) {
  const selected = ingredients.find((i) => i.id === value);
  const readOnly = useReadOnly();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hi, setHi] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // odak kaybında liste gecikmeli kapanır (listeye tıklama yetişsin); hızla geri odaklanınca bu kapanma iptal edilir
  const blurTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(blurTimer.current), []);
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

  const pick = (i: PickItem | undefined) => {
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
        disabled={readOnly}
        autoFocus={autoFocus && !readOnly}
        value={open ? query : selected?.name ?? ''}
        placeholder={open && selected ? selected.name : placeholder}
        onFocus={() => { clearTimeout(blurTimer.current); setOpen(true); setQuery(''); }}
        onBlur={() => { blurTimer.current = setTimeout(() => setOpen(false), 120); }}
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
      {selected && !open && !readOnly ? (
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
              {stock && <span className="shrink-0 text-xs tabular-nums text-slate-500">{fmtStock(stock.get(i.id) ?? 0, i.unit ?? '')}</span>}
            </button>
          ))}
          {!results.length && <p className="px-3 py-4 text-center text-slate-500">"{query}" ile eşleşen {noun} yok</p>}
        </div>,
        document.body,
      )}
    </div>
  );
}

const STOP = new Set([
  'gr', 'kg', 'lt', 'ml', 'adet', 'cc', 'numara', 'kilo', 'tane', 'fiyati', 'paket', 'extra', 'olan', 'teneke', 'boy', 'buyuk', 'orta',
  // markalar: eşleşmede belirleyici değil
  'cecco', 'barilla', 'pinar', 'sutas', 'tikvesli', 'bahcivan', 'knor', 'filiz', 'ece', 'amoy', 'orkide', 'billur', 'dardenel', 'elit', 'green',
]);
/** Tek başına eşleşme sayılmayacak genel kelimeler */
const GENERIC = new Set(['peynir', 'peyniri', 'sos', 'sosu', 'yag', 'yagi', 'sirke', 'sirkesi', 'toz', 'blok', 'dilimli', 'taze', 'kuru', 'beyaz', 'siyah', 'normal', 'tam']);
/** Sık yazım farkları: janbon/jambon, mozerella/mozzarella */
const spell = (w: string) => w.replace(/nb/g, 'mb').replace(/zz/g, 'z').replace(/ll/g, 'l');
const words = (s: string) => searchKey(s).split(/\s+/).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STOP.has(w)).map(spell);

/** Aynı kelime ya da Türkçe ek farkı (en çok 2 harf): şeker/şekeri, peynir/peyniri, sirke/sirkesi */
function wordMatch(a: string, b: string) {
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length >= 4 && l.startsWith(s) && l.length - s.length <= 2) return true;
  // uzun kelimelerde tek harf yazım farkı: mozarela / mozerela
  return s.length >= 6 && oneEdit(s, l);
}

/** İki kelime arasında en çok bir harf ekleme/silme/değiştirme farkı var mı */
function oneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length === b.length) { i++; j++; } else if (a.length < b.length) j++; else i++;
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Tedarikçi ürün adına en çok benzeyen hammaddeyi önerir (kelime/önek eşleşmesi).
 * Örn. "Toz Şekeri" → "Toz Şeker", "Nutella (750gr)" → "Nutella 750 gr". Eşleşme yoksa undefined.
 */
export function suggestIngredient<T extends { name: string }>(list: T[], name: string): T | undefined {
  const t = words(name);
  if (!t.length) return undefined;
  const hasSpecific = t.some((x) => !GENERIC.has(x));
  let best: { i: T; score: number; extra: number } | undefined;
  for (const i of list) {
    const w = words(i.name);
    if (!w.length) continue;
    const hits = t.filter((x) => w.some((y) => wordMatch(x, y)));
    // genel kelimeler tek başına yetmez (ürün adı tamamen genel kelimelerden oluşmuyorsa)
    if (!hits.length || (hasSpecific && !hits.some((h) => !GENERIC.has(h)))) continue;
    // eşleşen kelime sayısı yüksek, eşleşmeyen fazlalık kelime az olan kazanır
    const score = hits.length / Math.max(t.length, 1) + hits.length / w.length;
    const extra = w.length - hits.length;
    if (!best || score > best.score || (score === best.score && extra < best.extra)) best = { i, score, extra };
  }
  return best && best.score >= 0.9 ? best.i : undefined;
}
