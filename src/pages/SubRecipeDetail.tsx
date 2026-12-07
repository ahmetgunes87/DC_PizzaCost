import { useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Copy, Printer, Trash2 } from 'lucide-react';
import { useEngine, useStore } from '../store';
import { affectedProducts, usageIndex } from '../lib/calc';
import { money, qty } from '../lib/format';
import { LineEditor } from '../components/LineEditor';
import { Badge, Button, Card, EmptyState, Field, IconButton, Input, NumInput, Select, Textarea, Toggle, useConfirm } from '../components/ui';
import { perUnitLabel } from './SubRecipesPage';
import type { Unit } from '../types';
import { RecordHistory } from '../components/AuditList';
import { subNutrition } from '../lib/nutrition';
import { NutritionPanel } from '../components/Allergens';
import { PhotoPicker, RecipeCardEditor } from '../components/RecipeCardEditor';
import { VersionHistory } from '../components/VersionHistory';

export default function SubRecipeDetail() {
  const { id = '' } = useParams();
  const data = useStore();
  const engine = useEngine();
  const st = useStore.getState();
  const nav = useNavigate();
  const { confirm, dialog } = useConfirm();
  const s = data.subRecipes.find((x) => x.id === id);
  const usage = useMemo(() => usageIndex(data).get(`sub:${id}`) ?? [], [data, id]);
  const indirect = useMemo(() => {
    // Bu ara reçeteye (dolaylı dahil) bağlı ürünler: reçeteyi sahte bir hammaddeye bağlayıp etki analizi yap
    const probe = '__probe__';
    const subRecipes = data.subRecipes.map((x) => x.id === id ? { ...x, lines: [{ id: 'x', type: 'ingredient' as const, refId: probe, label: '', qty: 1, yieldPct: 100 }] } : x);
    return [...affectedProducts({ ...data, subRecipes }, new Set([probe]))];
  }, [data, id]);

  if (!s) return <EmptyState title="Ara reçete bulunamadı" />;
  const total = engine.subTotalCost(s.id);
  const unitCost = engine.subUnitCost(s.id);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <IconButton title="Geri" onClick={() => nav(-1)}><ArrowLeft className="h-4 w-4" /></IconButton>
        <Input value={s.name} onChange={(e) => st.updateSubRecipe(s.id, { name: e.target.value })} className="h-11 max-w-md text-xl font-bold" />
        <Badge tone="blue">Ara reçete</Badge>
        <div className="ml-auto flex gap-2">
          <Link to={`/kart/ara/${s.id}`}><Button keepEnabled icon={<Printer className="h-4 w-4" />}>Reçete kartı</Button></Link>
          <Button icon={<Copy className="h-4 w-4" />} onClick={() => nav(`/ara-receteler/${st.duplicateSubRecipe(s.id)}`)}>Kopyala</Button>
          <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={async () => {
            if (await confirm(usage.length ? `Bu ara reçete ${usage.length} yerde kullanılıyor. Silinirse o satırlar maliyetsiz kalır. Devam edilsin mi?` : `"${s.name}" silinsin mi?`)) { st.deleteSubRecipe(s.id); nav('/ara-receteler'); }
          }}>Sil</Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <Card title="Reçete">
            <LineEditor lines={s.lines} onChange={(lines) => st.setLines({ kind: 'sub', id: s.id }, lines)} engine={engine} excludeId={s.id} total={total} allowProducts={false} />
          </Card>
          <Card title="Hazırlanış">
            <RecipeCardEditor menuText={false} card={s.card} onChange={(card) => st.updateSubRecipe(s.id, { card })} />
          </Card>
          <Card title="Notlar"><Textarea value={s.notes} onChange={(e) => st.updateSubRecipe(s.id, { notes: e.target.value })} /></Card>
        </div>
        <div className="space-y-4">
          <Card title="Hazırlık stoğu">
            <Toggle checked={!!s.stockTracked} onChange={(v) => st.updateSubRecipe(s.id, { stockTracked: v })} label="Stokta takip et" />
            {s.stockTracked ? (
              <>
                <Field label="Hammaddeler stoktan ne zaman düşsün?" className="mt-3">
                  <Select value={s.deductAt === 'sale' ? 'sale' : 'production'} onChange={(e) => st.updateSubRecipe(s.id, { deductAt: e.target.value === 'sale' ? 'sale' : undefined })}>
                    <option value="production">Üretimde (üretim kaydı girilince)</option>
                    <option value="sale">Satışta (satılan miktar oranında)</option>
                  </Select>
                </Field>
                <p className="mt-2 text-xs text-slate-500">
                  {s.deductAt === 'sale'
                    ? <>Üretim kaydı yalnızca bu ara reçetenin stoğunu artırır. Satışta hem bu stoktan düşülür hem de içindeki hammaddeler kullanılan oranla düşer (ör. 1 / {s.yieldQty} parti).</>
                    : <>Üretim kaydıyla (Hazırlık Planı → Hazırlık stoğu → Üretim gir) stoğa girer ve hammaddeler o an düşer; satışta yalnızca bu stoktan düşülür.</>}
                </p>
              </>
            ) : <p className="mt-2 text-xs text-slate-500">Kapalıyken ayrı stoğu yoktur; satışta içindeki hammaddeler kullanılan oranla düşer. Önceden hazırlanıp saklanıyorsa açın.</p>}
          </Card>
          <Card title="Fotoğraf"><PhotoPicker url={s.imageUrl} onChange={(imageUrl) => st.updateSubRecipe(s.id, { imageUrl })} /></Card>
          <Card title="Verim ve birim maliyet">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Çıkan miktar"><NumInput value={s.yieldQty} onChange={(v) => st.updateSubRecipe(s.id, { yieldQty: v && v > 0 ? v : 1 })} /></Field>
              <Field label="Birim">
                <Select value={s.yieldUnit} onChange={(e) => st.updateSubRecipe(s.id, { yieldUnit: e.target.value as Unit })}>
                  {['g', 'ml', 'adet', 'porsiyon'].map((u) => <option key={u}>{u}</option>)}
                </Select>
              </Field>
              <Field label="Ek maliyet katsayısı" hint="Enerji, işçilik veya pişirme kaybı payı. 1 = yok" className="col-span-2">
                <NumInput value={s.costFactor} digits={3} onChange={(v) => st.updateSubRecipe(s.id, { costFactor: v && v > 0 ? v : 1 })} />
              </Field>
            </div>
            <div className="mt-4 space-y-1.5 border-t border-slate-100 pt-3 text-sm dark:border-slate-800">
              <div className="flex justify-between"><span className="text-slate-500">Toplam maliyet</span><span className="tabular-nums">{money(total)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Birim maliyet</span><span className="font-bold tabular-nums">{perUnitLabel(unitCost, s.yieldUnit)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">1 {s.yieldUnit}</span><span className="tabular-nums">{unitCost.toLocaleString('tr-TR', { maximumFractionDigits: 5 })} ₺</span></div>
            </div>
          </Card>
          {(() => { const n = subNutrition(engine, s.id); return (
            <Card title="Alerjen ve besin değeri" actions={<Link to="/alerjenler" className="text-xs text-brand-700 hover:underline">Hammaddelerde düzenle</Link>}>
              <NutritionPanel s={n} basis={n.basis} />
            </Card>
          ); })()}
          <Card title={`Kullanıldığı yerler (${usage.length})`}>
            {usage.length ? (
              <ul className="space-y-1 text-sm">
                {usage.map((u, i) => (
                  <li key={i} className="flex justify-between">
                    <Link to={u.kind === 'product' ? `/urunler/${u.id}` : u.kind === 'sub' ? `/ara-receteler/${u.id}` : '/toppingler'} className="hover:underline">{u.name}</Link>
                    <span className="tabular-nums text-slate-500">{qty(u.qty)} {s.yieldUnit} · {money(u.qty * unitCost)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-slate-500">Henüz kullanılmıyor.</p>}
            {indirect.length > usage.length && <p className="mt-3 text-xs text-slate-500">Dolaylı dahil toplam {indirect.length} ürünün maliyetini etkiler.</p>}
          </Card>
          <VersionHistory kind="subRecipes" id={s.id} />
          <RecordHistory entity="subRecipes" entityId={s.id} />
        </div>
      </div>
      {dialog}
    </div>
  );
}
