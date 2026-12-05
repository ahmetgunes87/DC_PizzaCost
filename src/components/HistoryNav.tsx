import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { clsx } from 'clsx';

/** React Router geçmiş girişine sıra numarası (idx) yazar; geri/ileri gidilebilirliği buradan anlaşılır */
const idxOf = () => (window.history.state as { idx?: number } | null)?.idx ?? 0;

/** Uygulama içinde sayfalar arasında geri / ileri gitme düğmeleri (tarayıcı düğmeleriyle aynı geçmişi kullanır) */
export function HistoryNav({ className }: { className?: string }) {
  const nav = useNavigate();
  const location = useLocation();
  const type = useNavigationType();
  const max = useRef(idxOf());
  const [idx, setIdx] = useState(idxOf());
  useEffect(() => {
    const i = idxOf();
    // yeni sayfaya gidildiyse ilerisi silinir; geri/ileri ile gelindiyse en ileri nokta korunur
    max.current = type === 'PUSH' ? i : Math.max(max.current, i);
    setIdx(i);
  }, [location.key, type]);
  const btn = 'rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:pointer-events-none disabled:opacity-30 dark:hover:bg-slate-800 dark:hover:text-slate-100';
  return (
    <div className={clsx('flex items-center', className)}>
      <button type="button" title="Geri" aria-label="Geri" disabled={idx <= 0} onClick={() => nav(-1)} className={btn}><ArrowLeft className="h-4 w-4" /></button>
      <button type="button" title="İleri" aria-label="İleri" disabled={idx >= max.current} onClick={() => nav(1)} className={btn}><ArrowRight className="h-4 w-4" /></button>
    </div>
  );
}
