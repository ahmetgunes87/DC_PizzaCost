import { clsx } from 'clsx';
import { Lock, X, Search } from 'lucide-react';
import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { num as fmtNum, parseNum, pct } from '../lib/format';
import type { Status } from '../lib/calc';

// ------------------------------------------------------------------ Salt okunur kip
/**
 * Yetkisi olmayan kullanıcıda düzenleme kontrollerini pasif yapar. <ReadOnly when={!can}> içindeki
 * Button, IconButton, Input, Textarea, Select, NumInput, Toggle ve TextInlineEdit kendiliğinden pasifleşir.
 * Filtre/arama/dışa aktarma gibi düzenleme yapmayan kontrollere keepEnabled verilir.
 */
const ReadOnlyCtx = createContext(false);
export const useReadOnly = () => useContext(ReadOnlyCtx);
export function ReadOnly({ when, children }: { when: boolean; children: ReactNode }) {
  const parent = useContext(ReadOnlyCtx);
  return <ReadOnlyCtx.Provider value={parent || when}>{children}</ReadOnlyCtx.Provider>;
}
/** Bölüm içinde, üst seviyedeki salt okunur kipi kaldırır (ör. yalnızca bir kartı düzenlenebilir yapmak için) */
export function Editable({ when, children }: { when: boolean; children: ReactNode }) {
  return <ReadOnlyCtx.Provider value={!when}>{children}</ReadOnlyCtx.Provider>;
}
export function ReadOnlyBanner({ children }: { children?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center gap-2 rounded-lg bg-slate-100 px-4 py-2.5 text-sm text-slate-600 ring-1 ring-slate-200 dark:bg-slate-800/70 dark:text-slate-300 dark:ring-slate-700">
      <Lock className="h-4 w-4 shrink-0" />
      <span>{children ?? 'Salt okunur: bu sayfada değişiklik yapma yetkiniz yok.'}</span>
    </div>
  );
}
const useDisabled = (disabled: boolean | undefined, keepEnabled?: boolean) => {
  const ro = useContext(ReadOnlyCtx);
  return !!disabled || (ro && !keepEnabled);
};

// ------------------------------------------------------------------ Button
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
export function Button({
  variant = 'secondary', size = 'md', className, icon, children, keepEnabled, disabled, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; icon?: ReactNode; keepEnabled?: boolean }) {
  const off = useDisabled(disabled, keepEnabled);
  return (
    <button
      {...rest}
      disabled={off}
      className={clsx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap',
        size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3.5 text-sm',
        variant === 'primary' && 'bg-brand-600 text-white hover:bg-brand-700 shadow-sm',
        variant === 'secondary' && 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-slate-700',
        variant === 'ghost' && 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
        variant === 'danger' && 'bg-rose-600 text-white hover:bg-rose-700',
        variant === 'success' && 'bg-emerald-600 text-white hover:bg-emerald-700',
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}

export function IconButton({ className, title, children, keepEnabled, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { keepEnabled?: boolean }) {
  const off = useDisabled(disabled, keepEnabled);
  return (
    <button
      {...rest}
      disabled={off}
      title={title}
      aria-label={title}
      className={clsx('inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-100 disabled:opacity-40', className)}
    >
      {children}
    </button>
  );
}

// ------------------------------------------------------------------- Card
export function Card({ id, className, children, title, actions, padded = true }: { id?: string; className?: string; children: ReactNode; title?: ReactNode; actions?: ReactNode; padded?: boolean }) {
  return (
    <section id={id} className={clsx('min-w-0 rounded-xl bg-white ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-800', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</h2>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </header>
      )}
      <div className={padded ? 'p-4' : ''}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, tone = 'default', icon }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'default' | 'good' | 'warn' | 'bad'; icon?: ReactNode }) {
  return (
    <div className="rounded-xl bg-white p-4 ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-800">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</p>
        {icon && <span className="text-slate-400">{icon}</span>}
      </div>
      <p className={clsx('mt-2 text-2xl font-bold tabular-nums',
        tone === 'good' && 'text-emerald-600', tone === 'warn' && 'text-amber-600', tone === 'bad' && 'text-rose-600')}>{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ Inputs
const hasW = (c?: string) => !!c && /(^|\s)(w-|min-w-|flex-1)/.test(c);
const inputCls =
  'h-9 rounded-lg border-0 bg-white px-3 text-sm ring-1 ring-slate-200 placeholder:text-slate-400 focus:ring-2 focus:ring-brand-500 dark:bg-slate-800 dark:ring-slate-700 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500 dark:disabled:bg-slate-900 dark:disabled:text-slate-400';

export function Input({ className, keepEnabled, disabled, ...rest }: InputHTMLAttributes<HTMLInputElement> & { keepEnabled?: boolean }) {
  const off = useDisabled(disabled, keepEnabled);
  return <input {...rest} disabled={off} className={clsx(inputCls, !hasW(className) && 'w-full', className)} />;
}

export function Textarea({ className, keepEnabled, disabled, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { keepEnabled?: boolean }) {
  const off = useDisabled(disabled, keepEnabled);
  return <textarea {...rest} disabled={off} className={clsx(inputCls, 'h-auto min-h-[72px] w-full py-2', className)} />;
}

export function Select({ className, children, keepEnabled, disabled, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { keepEnabled?: boolean }) {
  const off = useDisabled(disabled, keepEnabled);
  return (
    <select {...rest} disabled={off} className={clsx(inputCls, 'pr-8', !hasW(className) && 'w-full', className)}>
      {children}
    </select>
  );
}

/** Türkçe ondalık (virgül) destekli sayı girişi. Blur/Enter'da onChange çağırır. */
export function NumInput({
  value, onChange, className, digits = 2, placeholder, suffix, allowEmpty = false, compact = false, keepEnabled, disabled, ...rest
}: {
  value: number | null | undefined; onChange: (v: number | null) => void; className?: string; digits?: number;
  placeholder?: string; suffix?: string; allowEmpty?: boolean; compact?: boolean; keepEnabled?: boolean;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const off = useDisabled(disabled, keepEnabled);
  const show = (v: number | null | undefined) =>
    v === null || v === undefined ? '' : Number.isInteger(v) ? String(v) : fmtNum(v, digits).replace(/\./g, '');
  const [text, setText] = useState(show(value));
  const focused = useRef(false);
  /** Esc ile iptal edildi: ardından gelen blur değeri kaydetmesin */
  const cancelled = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(show(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const commit = () => {
    const v = parseNum(text);
    if (v === null) {
      if (allowEmpty) onChange(null);
      else setText(show(value));
      return;
    }
    if (v !== value) onChange(v);
    setText(show(v));
  };
  return (
    <div className={clsx('relative', className)}>
      <input
        {...rest}
        disabled={off}
        inputMode="decimal"
        value={text}
        placeholder={placeholder}
        onFocus={(e) => { focused.current = true; e.target.select(); }}
        onBlur={() => {
          focused.current = false;
          if (cancelled.current) { cancelled.current = false; setText(show(value)); return; }
          commit();
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          // Esc yalnızca bu alandaki düzenlemeyi geri alır, açık pencereyi kapatmaz
          if (e.key === 'Escape') { e.stopPropagation(); cancelled.current = true; setText(show(value)); (e.target as HTMLInputElement).blur(); }
        }}
        className={clsx(inputCls, 'w-full text-right tabular-nums', compact && 'h-8 px-2', suffix && (suffix.length > 2 ? 'pr-11' : 'pr-8'))}
      />
      {suffix && <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-slate-400">{suffix}</span>}
    </div>
  );
}

export function TextInlineEdit({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  const [t, setT] = useState(value);
  const off = useDisabled(false);
  useEffect(() => setT(value), [value]);
  return (
    <input
      disabled={off}
      value={t}
      onChange={(e) => setT(e.target.value)}
      onBlur={() => t.trim() && t !== value && onChange(t.trim())}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className={clsx('w-full rounded-md border-0 bg-transparent px-1 py-0.5 ring-0 hover:ring-1 hover:ring-slate-200 focus:ring-2 focus:ring-brand-500 disabled:hover:ring-0 dark:hover:ring-slate-700', className)}
    />
  );
}

export function SearchInput({ value, onChange, placeholder = 'Ara…', className, onEnter }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; onEnter?: () => void }) {
  return (
    <div className={clsx('relative', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      {/* type=search + autoComplete=off: tarayıcı/şifre yöneticisi kayıtlı kullanıcı adını arama kutusuna doldurmasın */}
      <input type="search" name="q-search" autoComplete="off" data-1p-ignore data-lpignore="true" spellCheck={false}
        value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter(); } }} placeholder={placeholder} className={clsx(inputCls, 'w-full pl-8')} />
    </div>
  );
}

export function Field({ label, children, hint, className }: { label: string; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <label className={clsx('block', className)}>
      <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-400">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label, keepEnabled, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; keepEnabled?: boolean; disabled?: boolean }) {
  const off = useDisabled(disabled, keepEnabled);
  return (
    <button type="button" disabled={off} onClick={() => onChange(!checked)} className="inline-flex items-center gap-2 text-sm disabled:cursor-not-allowed disabled:opacity-50">
      <span className={clsx('relative inline-flex h-5 w-9 rounded-full transition', checked ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-600')}>
        <span className={clsx('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition', checked ? 'left-[18px]' : 'left-0.5')} />
      </span>
      {label}
    </button>
  );
}

// ------------------------------------------------------------------ Badges
export function Badge({ children, tone = 'slate', className }: { children: ReactNode; tone?: 'slate' | 'green' | 'amber' | 'red' | 'blue' | 'brand' | 'purple'; className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap',
      tone === 'slate' && 'bg-slate-50 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
      tone === 'green' && 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900',
      tone === 'amber' && 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-900',
      tone === 'red' && 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950 dark:text-rose-300 dark:ring-rose-900',
      tone === 'blue' && 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:ring-sky-900',
      tone === 'purple' && 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-950 dark:text-violet-300 dark:ring-violet-900',
      tone === 'brand' && 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-950 dark:text-brand-300 dark:ring-brand-900',
      className)}>
      {children}
    </span>
  );
}

export const statusTone: Record<Status, 'green' | 'amber' | 'red' | 'slate'> = { good: 'green', warn: 'amber', bad: 'red', loss: 'red', none: 'slate' };
export const statusLabel: Record<Status, string> = { good: 'İyi', warn: 'Sınırda', bad: 'Yüksek', loss: 'Zarar', none: 'Fiyat yok' };

export function FoodCostBadge({ fc, status }: { fc: number | null; status: Status }) {
  return <Badge tone={statusTone[status]}>{fc === null ? 'Fiyat yok' : status === 'loss' ? `Zarar ${pct(fc, 0)}` : pct(fc)}</Badge>;
}

export function FcBar({ fc, target, warn }: { fc: number | null; target: number; warn: number }) {
  if (fc === null) return null;
  const w = Math.min(100, fc);
  return (
    <div className="relative h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800">
      <div className={clsx('absolute inset-y-0 left-0 rounded-full', fc > warn ? 'bg-rose-500' : fc > target ? 'bg-amber-500' : 'bg-emerald-500')} style={{ width: `${w}%` }} />
      <div className="absolute -top-0.5 h-2.5 w-px bg-slate-400" style={{ left: `${target}%` }} title={`Hedef ${target}%`} />
    </div>
  );
}

// ------------------------------------------------------------------- Modal
export function Modal({ open, onClose, title, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-[8vh] backdrop-blur-sm" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => e.stopPropagation()}
        className={clsx('w-full rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800',
          size === 'sm' && 'max-w-md', size === 'md' && 'max-w-xl', size === 'lg' && 'max-w-3xl', size === 'xl' && 'max-w-5xl')}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
          <h3 className="font-semibold">{title}</h3>
          <IconButton onClick={onClose} title="Kapat"><X className="h-4 w-4" /></IconButton>
        </div>
        <div className="max-h-[70vh] overflow-y-auto p-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3 dark:border-slate-800">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export interface ConfirmOptions {
  title?: string;
  okLabel?: string;
  /** danger: silme/geri alınamaz işlemler; primary: kaydetme */
  tone?: 'danger' | 'primary';
}

export function useConfirm() {
  const [state, setState] = useState<{ msg: ReactNode; resolve: (v: boolean) => void; opts: ConfirmOptions } | null>(null);
  const confirm = useCallback((msg: ReactNode, opts: ConfirmOptions = {}) => new Promise<boolean>((resolve) => setState({ msg, resolve, opts })), []);
  const dialog = (
    <Modal
      open={!!state}
      onClose={() => { state?.resolve(false); setState(null); }}
      title={state?.opts.title ?? 'Onay'}
      size={state?.opts.tone === 'primary' ? 'md' : 'sm'}
      footer={<>
        <Button onClick={() => { state?.resolve(false); setState(null); }}>Vazgeç</Button>
        <Button variant={state?.opts.tone === 'primary' ? 'primary' : 'danger'} autoFocus onClick={() => { state?.resolve(true); setState(null); }}>
          {state?.opts.okLabel ?? 'Evet, devam et'}
        </Button>
      </>}
    >
      <div className="text-sm text-slate-600 dark:text-slate-300">{state?.msg}</div>
    </Modal>
  );
  return { confirm, dialog };
}

// ------------------------------------------------------------------- Toast
type Toast = { id: number; msg: string; tone: 'ok' | 'err' };
const ToastCtx = createContext<(msg: string, tone?: 'ok' | 'err') => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((msg: string, tone: 'ok' | 'err' = 'ok') => {
    const id = Date.now() + Math.random();
    setList((l) => [...l, { id, msg, tone }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), 3200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-24 right-4 z-[60] sm:bottom-4 flex flex-col gap-2 print:hidden">
        {list.map((t) => (
          <div key={t.id} className={clsx('rounded-lg px-4 py-2.5 text-sm text-white shadow-lg', t.tone === 'ok' ? 'bg-slate-900 dark:bg-slate-700' : 'bg-rose-600')}>{t.msg}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ------------------------------------------------------------------- Misc
export function EmptyState({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {icon && <div className="text-slate-300 dark:text-slate-600">{icon}</div>}
      <p className="font-medium text-slate-700 dark:text-slate-200">{title}</p>
      {children && <div className="max-w-md text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[] }) {
  return (
    <div className="inline-flex flex-wrap rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
      {items.map((it) => (
        <button key={it.value} onClick={() => onChange(it.value)}
          className={clsx('rounded-md px-3 py-1.5 text-sm font-medium transition',
            value === it.value ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-600 hover:text-slate-900 dark:text-slate-400')}>
          {it.label}
        </button>
      ))}
    </div>
  );
}

export type SortDir = 'asc' | 'desc';
export function useSort<K extends string>(initial: K, dir: SortDir = 'asc') {
  const [sort, setSort] = useState<{ key: K; dir: SortDir }>({ key: initial, dir });
  const toggle = (key: K) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  return { sort, toggle };
}

export function Th({ children, sortKey, sort, onSort, className, align = 'left' }: {
  children?: ReactNode; sortKey?: string; sort?: { key: string; dir: SortDir }; onSort?: (k: never) => void; className?: string; align?: 'left' | 'right' | 'center';
}) {
  const active = sortKey && sort?.key === sortKey;
  return (
    <th className={clsx('sticky top-0 z-10 bg-slate-50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-900 dark:text-slate-400',
      align === 'right' && 'text-right', align === 'center' && 'text-center', sortKey && 'cursor-pointer select-none hover:text-slate-800', className)}
      onClick={() => sortKey && onSort?.(sortKey as never)}>
      {children}
      {active && <span className="ml-1">{sort!.dir === 'asc' ? '▲' : '▼'}</span>}
    </th>
  );
}

export const tableCls = 'w-full text-sm [&_td]:px-3 [&_td]:py-2 [&_tbody_tr]:border-t [&_tbody_tr]:border-slate-100 dark:[&_tbody_tr]:border-slate-800 [&_tbody_tr:hover]:bg-slate-50/70 dark:[&_tbody_tr:hover]:bg-slate-800/40';

export function compare(a: unknown, b: unknown) {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'tr', { sensitivity: 'base' });
}
