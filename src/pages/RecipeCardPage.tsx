import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { clsx } from 'clsx';
import { useEngine, useStore } from '../store';
import { money, qty } from '../lib/format';
import { ALLERGEN_LABEL, productNutrition, subNutrition, fmtNutrient, NUTRIENTS } from '../lib/nutrition';
import type { RecipeLine } from '../types';
import { perUnitLabel } from './SubRecipesPage';

/**
 * Yazdırılabilir mutfak reçete kartı (A4 / A5). ?maliyet=1 ile maliyet sütunları da basılır.
 * Ekranda üstte araç çubuğu görünür, baskıda yalnızca kart çıkar.
 */
export default function RecipeCardPage() {
  const { kind = 'urun', id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const data = useStore();
  const engine = useEngine();
  const size = params.get('boyut') === 'a5' ? 'a5' : 'a4';
  const withCost = params.get('maliyet') === '1';
  const isProduct = kind === 'urun';
  const rec = isProduct ? data.products.find((p) => p.id === id) : data.subRecipes.find((s) => s.id === id);
  if (!rec) return <p className="p-8 text-center text-slate-500">Reçete bulunamadı.</p>;
  const card = rec.card;
  const nut = isProduct ? productNutrition(engine, id) : subNutrition(engine, id);
  const yieldText = isProduct ? `${qty((rec as { portions: number }).portions)} porsiyon` : `${qty((rec as { yieldQty: number }).yieldQty)} ${(rec as { yieldUnit: string }).yieldUnit}`;
  const total = rec.lines.reduce((a, l) => a + engine.lineCost(l), 0);
  const unitCost = isProduct ? engine.productCost(id) : engine.subUnitCost(id);
  const name = (l: RecipeLine) => (l.type === 'fixed' ? l.label || 'Sabit gider' : engine.lineRefName(l)) + (l.label && l.type !== 'fixed' && l.label !== engine.lineRefName(l) ? ` (${l.label})` : '');
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };
  const back = isProduct ? `/urunler/${id}` : `/ara-receteler/${id}`;

  return (
    <div className="min-h-screen bg-slate-100 py-6 text-slate-900 print:bg-white print:py-0">
      <style>{`@page { size: ${size === 'a5' ? 'A5' : 'A4'}; margin: 12mm; } @media print { html, body { background: #fff !important; } }`}</style>
      <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center gap-2 px-4 print:hidden">
        <Link to={back} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-white px-3 text-sm ring-1 ring-slate-200 hover:bg-slate-50"><ArrowLeft className="h-4 w-4" /> Reçeteye dön</Link>
        <div className="flex rounded-lg bg-white p-0.5 text-sm ring-1 ring-slate-200">
          {(['a4', 'a5'] as const).map((s) => <button key={s} onClick={() => set('boyut', s === 'a4' ? null : s)} className={clsx('rounded-md px-3 py-1.5', size === s ? 'bg-slate-900 text-white' : 'text-slate-600')}>{s.toUpperCase()}</button>)}
        </div>
        <label className="inline-flex h-9 items-center gap-2 rounded-lg bg-white px-3 text-sm ring-1 ring-slate-200"><input type="checkbox" checked={withCost} onChange={(e) => set('maliyet', e.target.checked ? '1' : null)} /> Maliyetleri göster</label>
        <button onClick={() => window.print()} className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700"><Printer className="h-4 w-4" /> Yazdır</button>
      </div>

      <article className={clsx('mx-auto bg-white shadow print:shadow-none', size === 'a5' ? 'w-[148mm] p-[8mm] text-[11px]' : 'w-[210mm] p-[12mm] text-[13px]', 'print:w-auto print:p-0')}>
        <header className="flex items-start gap-4 border-b-2 border-slate-900 pb-3">
          <div className="min-w-0 flex-1">
            <p className="text-[0.75em] font-semibold uppercase tracking-widest text-slate-500">{isProduct ? 'Reçete kartı' : 'Ara reçete kartı'} · {data.settings.businessName || 'Mutfak'}</p>
            <h1 className={clsx('font-bold leading-tight', size === 'a5' ? 'text-xl' : 'text-3xl')}>{rec.name}</h1>
            <p className="mt-1 flex flex-wrap gap-x-4 text-slate-600">
              <span>Verim: <b>{yieldText}</b></span>
              {card?.prepMinutes ? <span>Hazırlık: <b>{card.prepMinutes} dk</b></span> : null}
              {card?.cookMinutes ? <span>Pişirme: <b>{card.cookMinutes} dk</b></span> : null}
              {withCost && <span>{isProduct ? <>Porsiyon maliyeti: <b>{money(unitCost)}</b></> : <>Birim maliyet: <b>{perUnitLabel(unitCost, (rec as { yieldUnit: string }).yieldUnit)}</b></>}</span>}
            </p>
            {nut.allergens.length > 0 && <p className="mt-1.5 font-semibold text-amber-800">⚠ Alerjenler: {nut.allergens.map((a) => ALLERGEN_LABEL[a]).join(', ')}</p>}
          </div>
          {rec.imageUrl && <img src={rec.imageUrl} alt="" className={clsx('shrink-0 rounded object-cover', size === 'a5' ? 'h-24 w-32' : 'h-36 w-48')} />}
        </header>

        <section className="mt-4 break-inside-avoid">
          <h2 className="mb-1.5 text-[0.85em] font-bold uppercase tracking-wider">Malzemeler</h2>
          <table className="w-full border-collapse">
            <thead><tr className="border-b border-slate-400 text-left text-[0.8em] uppercase text-slate-500">
              <th className="py-1 pr-2">Malzeme</th><th className="py-1 pr-2 text-right">Miktar</th>
              {withCost && <><th className="py-1 pr-2 text-right">Verim %</th><th className="py-1 text-right">Maliyet</th></>}
            </tr></thead>
            <tbody>
              {rec.lines.map((l) => (
                <tr key={l.id} className="border-b border-slate-200">
                  <td className="py-1 pr-2">{name(l)}</td>
                  <td className="whitespace-nowrap py-1 pr-2 text-right font-semibold tabular-nums">{l.type === 'fixed' ? '—' : `${qty(l.qty)} ${engine.lineUnit(l)}`}</td>
                  {withCost && <><td className="py-1 pr-2 text-right tabular-nums">{l.type === 'fixed' ? '' : l.yieldPct}</td><td className="py-1 text-right tabular-nums">{money(engine.lineCost(l))}</td></>}
                </tr>
              ))}
            </tbody>
            {withCost && <tfoot><tr><td colSpan={3} className="py-1 pr-2 text-right font-semibold">Toplam</td><td className="py-1 text-right font-semibold tabular-nums">{money(total)}</td></tr></tfoot>}
          </table>
        </section>

        {card?.steps?.length ? (
          <section className="mt-4">
            <h2 className="mb-1.5 text-[0.85em] font-bold uppercase tracking-wider">Hazırlanış</h2>
            <ol className="space-y-2">
              {card.steps.map((s, k) => (
                <li key={s.id} className="flex break-inside-avoid gap-3">
                  <span className="flex h-[1.6em] w-[1.6em] shrink-0 items-center justify-center rounded-full bg-slate-900 text-[0.85em] font-bold text-white">{k + 1}</span>
                  <p className="flex-1 whitespace-pre-line pt-0.5">{s.text}</p>
                  {s.imageUrl && <img src={s.imageUrl} alt="" className={clsx('shrink-0 rounded object-cover', size === 'a5' ? 'h-14 w-20' : 'h-20 w-28')} />}
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        {(card?.serviceNote || rec.notes) && (
          <section className="mt-4 break-inside-avoid rounded border border-slate-300 p-2.5">
            {card?.serviceNote && <p className="whitespace-pre-line"><b>Servis:</b> {card.serviceNote}</p>}
            {rec.notes && <p className="mt-1 whitespace-pre-line text-slate-600"><b>Not:</b> {rec.notes}</p>}
          </section>
        )}

        {nut.ingredients > 0 && nut.missingNutrition.length < nut.ingredients && (
          <p className="mt-3 text-[0.8em] text-slate-500">
            Besin değeri ({isProduct ? '1 porsiyon' : (nut as { basis?: string }).basis}): {NUTRIENTS.map((n) => `${n.label} ${fmtNutrient(nut.nutrition[n.key], n.key)}`).join(' · ')}
            {nut.missingNutrition.length > 0 && ' (bazı malzemelerin değeri eksik)'}
          </p>
        )}
        <footer className="mt-4 border-t border-slate-200 pt-1.5 text-[0.75em] text-slate-400">Basım: {new Date().toLocaleDateString('tr-TR')}</footer>
      </article>
    </div>
  );
}
