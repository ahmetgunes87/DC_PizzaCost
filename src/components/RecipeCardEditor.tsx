import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Camera, ImagePlus, Loader2, Plus, Trash2, X } from 'lucide-react';
import { emptyCard, uploadPhoto } from '../lib/images';
import { uid } from '../lib/format';
import type { RecipeCard } from '../types';
import { Button, Field, IconButton, Input, NumInput, Textarea, useReadOnly, useToast } from './ui';

/** Fotoğraf seçici: yükler ve adresini verir */
export function PhotoPicker({ url, onChange, className, label = 'Fotoğraf ekle', small }: { url?: string; onChange: (url: string | undefined) => void; className?: string; label?: string; small?: boolean }) {
  const ro = useReadOnly();
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try { onChange(await uploadPhoto(f)); } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); if (ref.current) ref.current.value = ''; }
  };
  return (
    <div className={className}>
      <input ref={ref} type="file" accept="image/*" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
      {url ? (
        <div className="group relative">
          <img src={url} alt="" className={small ? 'h-20 w-28 rounded-lg object-cover' : 'aspect-[4/3] w-full rounded-lg object-cover'} />
          {!ro && <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition group-hover:opacity-100">
            <button type="button" title="Değiştir" onClick={() => ref.current?.click()} className="rounded-md bg-white/90 p-1 text-slate-700 shadow"><Camera className="h-3.5 w-3.5" /></button>
            <button type="button" title="Kaldır" onClick={() => onChange(undefined)} className="rounded-md bg-white/90 p-1 text-rose-600 shadow"><X className="h-3.5 w-3.5" /></button>
          </div>}
        </div>
      ) : !ro ? (
        <button type="button" disabled={busy} onClick={() => ref.current?.click()}
          className={`flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-300 text-sm text-slate-500 hover:border-brand-400 hover:text-brand-700 dark:border-slate-700 ${small ? 'h-20 w-28 flex-col text-xs' : 'aspect-[4/3] w-full flex-col'}`}>
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}{busy ? 'Yükleniyor…' : label}
        </button>
      ) : <div className={`flex items-center justify-center rounded-lg bg-slate-50 text-xs text-slate-400 dark:bg-slate-800 ${small ? 'h-20 w-28' : 'aspect-[4/3] w-full'}`}>Fotoğraf yok</div>}
    </div>
  );
}

/** Reçete kartı düzenleyici: süreler, hazırlanış adımları (adım fotoğrafı isteğe bağlı), servis notu, menü açıklaması */
export function RecipeCardEditor({ card, onChange, menuText = true }: { card: RecipeCard | null | undefined; onChange: (c: RecipeCard) => void; menuText?: boolean }) {
  const ro = useReadOnly();
  const c: RecipeCard = { ...emptyCard(), ...(card ?? {}) };
  const set = (p: Partial<RecipeCard>) => onChange({ ...c, ...p });
  const steps = c.steps;
  const setStep = (id: string, p: Partial<RecipeCard['steps'][number]>) => set({ steps: steps.map((s) => (s.id === id ? { ...s, ...p } : s)) });
  const move = (k: number, d: number) => { const n = [...steps]; const [x] = n.splice(k, 1); n.splice(k + d, 0, x); set({ steps: n }); };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="Hazırlık süresi"><NumInput allowEmpty value={c.prepMinutes} onChange={(v) => set({ prepMinutes: v })} suffix="dk" /></Field>
        <Field label="Pişirme süresi"><NumInput allowEmpty value={c.cookMinutes} onChange={(v) => set({ cookMinutes: v })} suffix="dk" /></Field>
      </div>
      <div>
        <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-400">Hazırlanış adımları</p>
        <ol className="space-y-2">
          {steps.map((s, k) => (
            <li key={s.id} className="flex gap-3 rounded-lg p-2 ring-1 ring-slate-200 dark:ring-slate-800">
              <span className="mt-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white">{k + 1}</span>
              <Textarea value={s.text} onChange={(e) => setStep(s.id, { text: e.target.value })} rows={2} className="flex-1" placeholder="ör. Hamuru 30 cm açın, sosu kenardan 2 cm boşluk bırakarak yayın" />
              <PhotoPicker small url={s.imageUrl} label="Adım fotoğrafı" onChange={(url) => setStep(s.id, { imageUrl: url })} />
              {!ro && <div className="flex flex-col">
                <IconButton title="Yukarı" disabled={k === 0} onClick={() => move(k, -1)}><ArrowUp className="h-3.5 w-3.5" /></IconButton>
                <IconButton title="Aşağı" disabled={k === steps.length - 1} onClick={() => move(k, 1)}><ArrowDown className="h-3.5 w-3.5" /></IconButton>
                <IconButton title="Adımı sil" className="hover:text-rose-600" onClick={() => set({ steps: steps.filter((x) => x.id !== s.id) })}><Trash2 className="h-3.5 w-3.5" /></IconButton>
              </div>}
            </li>
          ))}
        </ol>
        {!steps.length && <p className="text-sm text-slate-500">Henüz adım yok.</p>}
        {!ro && <Button size="sm" className="mt-2" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => set({ steps: [...steps, { id: uid('st'), text: '' }] })}>Adım ekle</Button>}
      </div>
      <Field label="Servis notu" hint="Tabak, garnitür, sunum"><Textarea rows={2} value={c.serviceNote} onChange={(e) => set({ serviceNote: e.target.value })} placeholder="ör. 30 cm beyaz tabakta, üzerine taze fesleğen" /></Field>
      {menuText && <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Menü açıklaması" hint="QR menüde ürün adının altında görünür"><Textarea rows={2} value={c.description} onChange={(e) => set({ description: e.target.value })} placeholder="ör. Domates sos, mozzarella, taze fesleğen" /></Field>
        <div className="space-y-2">
          <Field label="İngilizce ad (QR menü)"><Input value={c.nameEn ?? ''} onChange={(e) => set({ nameEn: e.target.value })} placeholder="ör. Margherita" /></Field>
          <Field label="İngilizce açıklama"><Input value={c.descriptionEn ?? ''} onChange={(e) => set({ descriptionEn: e.target.value })} placeholder="ör. Tomato sauce, mozzarella, basil" /></Field>
        </div>
      </div>}
    </div>
  );
}
