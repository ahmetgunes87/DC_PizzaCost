const nf2 = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });
const nfq = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 });
const nf1 = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const money = (v: number | null | undefined, cur = '₺', digits: 0 | 2 = 2) =>
  v === null || v === undefined || !isFinite(v) ? '—' : `${digits === 0 ? nf0.format(v) : nf2.format(v)} ${cur}`;

export const num = (v: number | null | undefined, digits = 2) =>
  v === null || v === undefined || !isFinite(v) ? '—' : digits === 0 ? nf0.format(v) : digits === 1 ? nf1.format(v) : nf2.format(v);

export const qty = (v: number | null | undefined) => (v === null || v === undefined || !isFinite(v) ? '—' : nfq.format(v));

export const pct = (v: number | null | undefined, digits = 1) =>
  v === null || v === undefined || !isFinite(v)
    ? '—'
    : `${v < 0 ? '-' : ''}%${digits === 0 ? nf0.format(Math.abs(v)) : nf1.format(Math.abs(v))}`;

/** "1.234,5" / "1234.5" / "12,5" gibi girdileri sayıya çevirir */
export function parseNum(s: string): number | null {
  if (s === null || s === undefined) return null;
  let t = String(s).trim().replace(/[₺%\s]/g, '');
  if (!t) return null;
  if (t.includes(',') && t.includes('.')) {
    // son ayırıcı ondalık kabul edilir
    if (t.lastIndexOf(',') > t.lastIndexOf('.')) t = t.replace(/\./g, '').replace(',', '.');
    else t = t.replace(/,/g, '');
  } else if (t.includes(',')) t = t.replace(',', '.');
  const v = Number(t);
  return isFinite(v) ? v : null;
}

export const today = () => new Date().toISOString().slice(0, 10);

export const fmtDate = (iso: string) => {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
};

let counter = 0;
export function uid(prefix = 'x') {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}${counter}`;
}

export const trSort = (a: string, b: string) => a.localeCompare(b, 'tr', { sensitivity: 'base' });

export function trIncludes(hay: string, needle: string) {
  return hay.toLocaleLowerCase('tr').includes(needle.toLocaleLowerCase('tr').trim());
}
