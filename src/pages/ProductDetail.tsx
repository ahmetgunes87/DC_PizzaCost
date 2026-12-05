import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Copy, Plus, Printer, Trash2 } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useEngine, useStore } from '../store';
import { analyze, multiplierFor, roundUp, usageIndex, productListings } from '../lib/calc';
import { money, pct } from '../lib/format';
import { LineEditor } from '../components/LineEditor';
import {
  Badge, Button, Card, EmptyState, FcBar, Field, FoodCostBadge, IconButton, Input, NumInput, ReadOnly, Select, Textarea, Toggle, tableCls, useConfirm,
} from '../components/ui';
import { C, TooltipBox, axisProps } from '../components/charts';
import { AddToMenuModal } from './ProductsPage';
import { RecordHistory } from '../components/AuditList';
import { useAuth } from '../lib/auth';
import { canEditMenu } from '../lib/perms';
import { useBranch, useBranchMenuId } from '../lib/branch';
import { clsx } from 'clsx';
import { productNutrition } from '../lib/nutrition';
import { NutritionPanel } from '../components/Allergens';
import { PhotoPicker, RecipeCardEditor } from '../components/RecipeCardEditor';
import { VersionHistory } from '../components/VersionHistory';

export default function ProductDetail() {
  const { id = '' } = useParams();
  const data = useStore();
  const engine = useEngine();
  const st = useStore.getState();
  const nav = useNavigate();
  const { confirm, dialog } = useConfirm();
  const p = data.products.find((x) => x.id === id);
  const [calcFc, setCalcFc] = useState<number | null>(data.settings.targetFoodCostPct);
  const [calcPrice, setCalcPrice] = useState<number | null>(null);
  const branchMenu = useBranchMenuId(data.menus);
  const [addSel, setAddMenu] = useState<{ menuId: string; catId: string } | null>(null);
  const addMenu = addSel ?? { menuId: branchMenu, catId: '' };
  const [addOpen, setAddOpen] = useState(false);
  const user = useAuth((s) => s.user);
  const editMenu = (menuId: string) => canEditMenu(user, menuId, branches);
  const branches = useBranch((x) => x.branches);
  useBranch((x) => x.current); // şube değişince yetki yeniden hesaplansın

  const usedIn = useMemo(() => usageIndex(data).get(`product:${id}`) ?? [], [data, id]);
  if (!p) return <EmptyState title="Ürün bulunamadı"><Link to="/urunler" className="text-brand-700 underline">Ürünlere dön</Link></EmptyState>;

  const s = data.settings;
  const total = p.lines.reduce((a, l) => a + engine.lineCost(l), 0);
  const cost = engine.productCost(p.id);
  const listings = productListings(data, p.id);
  const branchOf = (menuId: string) => branches.filter((b) => b.menuId === menuId).map((b) => b.name).join(', ');
  const breakdown = p.lines.map((l) => ({ name: l.label || engine.lineRefName(l), v: engine.lineCost(l) }))
    .sort((a, b) => b.v - a.v).slice(0, 8);
  const selMenu = data.menus.find((m) => m.id === addMenu.menuId);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <IconButton title="Geri" onClick={() => nav(-1)}><ArrowLeft className="h-4 w-4" /></IconButton>
        <Input value={p.name} onChange={(e) => st.updateProduct(p.id, { name: e.target.value })} className="h-11 max-w-md text-xl font-bold" />
        <div className="flex items-center gap-4 rounded-lg bg-white px-3 py-2 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
          <Toggle checked={!p.archived} onChange={(v) => st.setProductFlags([p.id], { archived: !v })} label={p.archived ? 'Pasif' : 'Aktif'} />
          <span className="text-xs text-slate-500" title="Menüde göster/gizle her menü (şube) için ayrı yapılır: aşağıdaki Menüler kartı">
            {listings.length ? `${listings.filter((l) => !l.item.hidden).length}/${listings.length} menüde görünür` : 'Hiçbir menüde değil'}
          </span>
          {!listings.length && editMenu(branchMenu) && !p.archived && <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setAddOpen(true)}>Menüye ekle</Button>}
        </div>
        <div className="ml-auto flex gap-2">
          <Link to={`/kart/urun/${p.id}`}><Button keepEnabled icon={<Printer className="h-4 w-4" />}>Reçete kartı</Button></Link>
          <Button icon={<Copy className="h-4 w-4" />} onClick={() => nav(`/urunler/${st.duplicateProduct(p.id)}`)}>Kopyala</Button>
          <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={async () => {
            if (await confirm(<>"{p.name}" silinsin mi? {listings.length > 0 && `${listings.length} menü kaydı da silinecek.`}{usedIn.length > 0 && ` ${usedIn.length} reçetede kullanılıyor; o satırlar maliyetsiz kalır.`}</>)) {
              st.deleteProduct(p.id); nav('/urunler');
            }
          }}>Sil</Button>
        </div>
      </div>

      {p.archived && (
        <p className="mb-4 rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900">
          Bu ürün <b>pasif</b>: menüde görünmez; Genel Bakış, menü ortalamaları, simülasyon ve menü mühendisliği hesaplarına dahil edilmez. Reçete ve maliyeti korunur.
        </p>
      )}
      {!p.archived && listings.some((l) => l.item.hidden) && (
        <p className="mb-4 rounded-lg bg-slate-100 px-4 py-2.5 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          Bu ürün <b>{listings.filter((l) => l.item.hidden).map((l) => l.menuName).join(', ')}</b> menüsünde gizli; diğer menülerde görünmeye devam ediyor.
          Menüdeki yeri ve fiyatı korunuyor; aşağıdaki Menüler kartından tekrar gösterebilirsiniz.
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Card title="Reçete" actions={
            <div className="flex items-center gap-2 text-sm">
              <span className="text-slate-500">Reçeteden çıkan porsiyon</span>
              <NumInput compact value={p.portions} onChange={(v) => st.updateProduct(p.id, { portions: v && v > 0 ? v : 1 })} className="w-20" />
            </div>}>
            <LineEditor lines={p.lines} onChange={(lines) => st.setLines({ kind: 'product', id: p.id }, lines)} engine={engine} excludeId={p.id} total={total} />
          </Card>

          <Card title="Hazırlanış ve servis" actions={<Link to={`/kart/urun/${p.id}`} className="text-xs text-brand-700 hover:underline">Yazdırılabilir kart</Link>}>
            <RecipeCardEditor card={p.card} onChange={(card) => st.updateProduct(p.id, { card })} />
          </Card>

          <Card title="Maliyet dağılımı">
            {breakdown.length ? (
              <div style={{ height: Math.max(160, breakdown.length * 30) }}>
                <ResponsiveContainer>
                  <BarChart data={breakdown} layout="vertical" margin={{ left: 8, right: 24 }} barCategoryGap={6}>
                    <XAxis type="number" {...axisProps} tickFormatter={(v) => `${v} ₺`} />
                    <YAxis type="category" dataKey="name" {...axisProps} width={140} />
                    <Tooltip cursor={{ fill: 'rgba(148,163,184,0.12)' }} content={({ active, payload }) => active && payload?.[0] ? (
                      <TooltipBox title={payload[0].payload.name} rows={[{ label: 'Maliyet', value: money(payload[0].payload.v) }, { label: 'Pay', value: pct((payload[0].payload.v / (total || 1)) * 100) }]} />) : null} />
                    <Bar isAnimationActive={false} dataKey="v" fill={C.s1} radius={[0, 4, 4, 0]} maxBarSize={16} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : <p className="text-sm text-slate-500">Reçeteye kalem ekleyince dağılım burada görünür.</p>}
          </Card>

          <Card title="Notlar">
            <Textarea value={p.notes} onChange={(e) => st.updateProduct(p.id, { notes: e.target.value })} placeholder="Hazırlanış, servis notları…" />
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Fotoğraf">
            <PhotoPicker url={p.imageUrl} onChange={(imageUrl) => st.updateProduct(p.id, { imageUrl })} />
          </Card>

          <Card title="Maliyet">
            <div className="space-y-2 text-sm">
              <Row label="Reçete toplamı" value={money(total)} />
              {p.portions !== 1 && <Row label="Porsiyon" value={`÷ ${p.portions}`} />}
              <Row label="Porsiyon maliyeti" value={<span className="text-lg font-bold">{money(cost)}</span>} />
              {[...new Map((listings.length ? listings.map((l) => l.categoryName) : [null]).map((n) => [multiplierFor(s, n), n])).entries()].map(([m, n]) => (
                <Row key={m} label={`Tavsiye fiyat (×${m}${n && m !== s.recommendedMultiplier ? `, ${n}` : ''})`} value={money(cost * m)} />
              ))}
              <Row label={`Hedef fiyat (FC %${s.targetFoodCostPct})`} value={money(roundUp(analyze(cost, null, s).targetPrice, s.roundTo), s.currency, 0)} />
            </div>
          </Card>

          <Card title="Alerjen ve besin değeri" actions={<Link to="/alerjenler" className="text-xs text-brand-700 hover:underline">Hammaddelerde düzenle</Link>}>
            <NutritionPanel s={productNutrition(engine, p.id)} basis="1 porsiyon" />
          </Card>

          <Card title="Menüler ve fiyatlar" padded={false} actions={!listings.some((l) => editMenu(l.menuId)) && listings.length > 0 ? <span className="text-xs text-slate-400">Fiyat yetkisi yok</span> : undefined}>
            <table className={tableCls}>
              <tbody>
                {listings.map((l) => {
                  const a = analyze(cost, l.item.price, s, { oldPrice: l.item.oldPrice });
                  // her menü kendi şubesindeki role göre düzenlenebilir
                  return (
                    <ReadOnly key={l.menuId + l.categoryId} when={!editMenu(l.menuId)}>
                    <tr className={clsx(l.item.hidden && '[&>td:not(:first-child)]:opacity-50')} title={editMenu(l.menuId) ? undefined : 'Bu menünün şubesinde menü yetkiniz yok'}>
                      <td>
                        <Link to={`/menuler/${l.menuId}`} className="font-medium hover:underline">{l.menuName}</Link>
                        <p className="text-xs text-slate-500">{l.categoryName}{branchOf(l.menuId) ? ` · ${branchOf(l.menuId)}` : ''}</p>
                        <div className={clsx('mt-1', p.archived && 'pointer-events-none opacity-40')} title={p.archived ? 'Pasif ürünler hiçbir menüde gösterilmez' : 'Yalnızca bu menüde gizler; diğer menüler etkilenmez'}>
                          <Toggle checked={!l.item.hidden && !p.archived} onChange={(v) => st.setMenuItemsHidden(l.menuId, [p.id], !v)} label={l.item.hidden ? 'Bu menüde gizli' : 'Bu menüde görünür'} />
                        </div>
                      </td>
                      <td className="w-28"><NumInput compact allowEmpty value={l.item.price} suffix="₺" onChange={(v) => st.updateMenuItem(l.menuId, l.categoryId, p.id, { price: v, ...(l.item.price && v !== l.item.price ? { oldPrice: l.item.price } : {}) })} /></td>
                      <td className="w-28 text-right"><FoodCostBadge fc={a.foodCostPct} status={a.status} /><div className="mt-1"><FcBar fc={a.foodCostPct} target={s.targetFoodCostPct} warn={s.warningFoodCostPct} /></div></td>
                    </tr>
                    </ReadOnly>
                  );
                })}
                {!listings.length && <tr><td className="py-4 text-center text-slate-500" colSpan={3}>Bu ürün henüz hiçbir menüde yok.</td></tr>}
              </tbody>
            </table>
            <ReadOnly when={!editMenu(addMenu.menuId)}>
            <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 border-t border-slate-100 p-3 dark:border-slate-800">
              <Select value={addMenu.menuId} onChange={(e) => setAddMenu({ menuId: e.target.value, catId: '' })} className="h-8 min-w-0 text-xs">{data.menus.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
              <Select value={addMenu.catId} onChange={(e) => setAddMenu({ ...addMenu, catId: e.target.value })} className="h-8 min-w-0 text-xs">
                <option value="">Kategori seç…</option>{selMenu?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
              <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} disabled={!addMenu.catId} onClick={() => st.addMenuItem(addMenu.menuId, addMenu.catId, p.id, roundUp(cost * multiplierFor(s, selMenu?.categories.find((c) => c.id === addMenu.catId)?.name), s.roundTo))}>Ekle</Button>
            </div>
            </ReadOnly>
          </Card>

          <Card title="Fiyat hesaplayıcı">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Hedef food cost %"><NumInput keepEnabled value={calcFc} onChange={setCalcFc} suffix="%" /></Field>
              <Field label="Gereken fiyat"><div className="flex h-9 items-center justify-end rounded-lg bg-slate-50 px-3 font-semibold tabular-nums dark:bg-slate-800">{calcFc ? money(analyze(cost, null, { ...s, targetFoodCostPct: calcFc }).targetPrice) : '—'}</div></Field>
              <Field label="Denenecek fiyat"><NumInput keepEnabled value={calcPrice} onChange={setCalcPrice} allowEmpty suffix="₺" /></Field>
              <Field label="Food cost / kâr">{(() => { const a = analyze(cost, calcPrice, s); return <div className="flex h-9 items-center justify-end gap-2 rounded-lg bg-slate-50 px-3 text-sm tabular-nums dark:bg-slate-800"><FoodCostBadge fc={a.foodCostPct} status={a.status} />{money(a.profit)}</div>; })()}</Field>
            </div>
            {s.priceIncludesVat && <p className="mt-2 text-xs text-slate-500">Fiyatlar KDV dahil (%{s.salesVatPct}) kabul ediliyor; food cost net fiyat üzerinden hesaplanır.</p>}
          </Card>

          <VersionHistory kind="products" id={p.id} />
          <RecordHistory entity="products" entityId={p.id} />

          {usedIn.length > 0 && (
            <Card title="Bu ürünü kullanan reçeteler">
              <div className="flex flex-wrap gap-1.5">{usedIn.map((u) => <Link key={u.kind + u.id} to={u.kind === 'product' ? `/urunler/${u.id}` : u.kind === 'sub' ? `/ara-receteler/${u.id}` : '/toppingler'}><Badge tone="purple">{u.name}</Badge></Link>)}</div>
            </Card>
          )}
        </div>
      </div>
      {addOpen && <AddToMenuModal product={p} menuId={branchMenu} onClose={() => setAddOpen(false)} />}
      {dialog}
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex items-center justify-between"><span className="text-slate-500">{label}</span><span className="tabular-nums">{value}</span></div>;
}
