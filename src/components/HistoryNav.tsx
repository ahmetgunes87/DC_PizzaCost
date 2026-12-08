import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { clsx } from 'clsx';

/** React Router geçmiş girişine sıra numarası (idx) yazar; geri/ileri gidilebilirliği buradan anlaşılır */
const idxOf = () => (window.history.state as { idx?: number } | null)?.idx ?? 0;

/** Gidilebilecek en ileri nokta; sayfa yenilense de ileri düğmesi doğru kalsın diye oturumda saklanır */
const MAX_KEY = 'historyNav.max';
const readMax = () => Number(sessionStorage.getItem(MAX_KEY)) || 0;
const writeMax = (n: number) => { try { sessionStorage.setItem(MAX_KEY, String(n)); } catch { /* gizli mod */ } };

/** Uygulama içinde sayfalar arasında geri / ileri gitme düğmeleri (tarayıcı düğmeleriyle aynı geçmişi kullanır) */
export function HistoryNav({ className }: { className?: string }) {
  const nav = useNavigate();
  const location = useLocation();
  const type = useNavigationType();
  const [state, setState] = useState(() => ({ idx: idxOf(), max: Math.max(idxOf(), readMax()) }));
  useEffect(() => {
    const i = idxOf();
    // yeni sayfaya gidildiyse ilerisi silinir; geri/ileri ile gelindiyse en ileri nokta korunur
    const max = type === 'PUSH' ? i : Math.max(readMax(), i);
    writeMax(max);
    setState({ idx: i, max });
  }, [location.key, type]);
  const atHome = location.pathname === '/';
  // geçmişin başındaysa geri düğmesi Genel Bakış'a götürür (ör. bağlantıyla doğrudan açılan sayfada)
  const back = () => (state.idx > 0 ? nav(-1) : nav('/'));
  const btn = 'touch-manipulation select-none rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 active:bg-slate-200 disabled:pointer-events-none disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100 dark:active:bg-slate-700';
  return (
    <div className={clsx('flex items-center', className)}>
      <button type="button" title="Geri" aria-label="Geri" disabled={state.idx <= 0 && atHome} onClick={back} className={btn}><ArrowLeft className="h-5 w-5" /></button>
      <button type="button" title="İleri" aria-label="İleri" disabled={state.idx >= state.max} onClick={() => nav(1)} className={btn}><ArrowRight className="h-5 w-5" /></button>
    </div>
  );
}
