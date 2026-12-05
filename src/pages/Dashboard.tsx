import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useBranchIngredients } from '../lib/branchStock';
import { BudgetSummary } from '../components/BudgetProgress';
import type { BudgetProgress } from '../lib/api';
import { Link, useNavigate } from 'react-router-dom';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  AlertTriangle, ArrowRight, Box, ChefHat, CircleDollarSign, ClipboardList, Download, FileSpreadsheet, Gauge, PackagePlus, PackageX, Percent, ShoppingCart,
  Sparkles, TrendingDown, TrendingUp, Wallet, Wand2,
} from 'lucide-react';
import { clsx } from 'clsx';
import { useEngine, useStore } from '../store';
import { useCurrentBranch } from '../lib/branch';
import { affectedProducts, avg, menuRows, roundUp, type MenuRow } from '../lib/calc';
import { consumptionOf, fmtStock } from '../lib/stock';
import { api } from '../lib/api';
import { fmtDate, money, pct, today } from '../lib/format';
import { Badge, Button, Card, EmptyState, FoodCostBadge, PageHeader, Tabs, tableCls, useToast } from '../components/ui';
import { exportSheetsXlsx, type SheetSpec } from '../lib/excel';
import { C, TooltipBox, axisProps } from '../components/charts';
import { buildVariance, countPeriods, type VarianceSummary } from '../lib/variance';
import type { SalesOrder, StockRow } from '../types';

type Period = '7' | '30' | '90';
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const shortDate = (iso: string) => { const [, m, d] = iso.split('-'); return `${d}.${m}`; };

// Durum renkleri (yalnızca iyi/sınırda/yüksek anlamında; her zaman etiketle birlikte)
const STATUS_COLORS = { good: '#16a34a', warn: '#d97706', bad: '#dc2626', none: '#94a3b8' };

export default function Dashboard() {
  const data = useStore();
  const engine = useEngine();
  const s = data.settings;
  // Menü, sol menüde seçili şubenin menüsünden gelir (şubeye menü atanmamışsa ilk menü)
  const branchMenu = useCurrentBranch()?.menuId ?? null;
  const menuId = (branchMenu && data.menus.some((m) => m.id === branchMenu) ? branchMenu : data.menus[0]?.id) ?? '';
  const [period, setPeriod] = useState<Period>('30');
  const nav = useNavigate();
  const [orders, setOrders] = useState<SalesOrder[] | null>(null);
  const [stock, setStock] = useState<StockRow[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setOrders(null);
    Promise.all([api.orders({ from: daysAgo(Number(period) - 1), to: today(), limit: 2000 }), api.stock()])
      .then(([o, st]) => { if (alive) { setOrders(o); setStock(st); setLoadErr(null); } })
      .catch((e) => { if (alive) { setOrders([]); setStock([]); setLoadErr((e as Error).message); } });
    return () => { alive = false; };
  }, [period]);

  // bu ayın hedefleri (girilmişse)
  const [budget, setBudget] = useState<BudgetProgress | null>(null);
  useEffect(() => { api.budgetProgress().then((b) => setBudget(b.target ? b : null)).catch(() => setBudget(null)); }, []);

  // son sayım dönemindeki açıklanamayan kayıp
  const [varLoss, setVarLoss] = useState<{ from: string; to: string; s: VarianceSummary } | null | undefined>(undefined);
  const ingredients = data.ingredients;
  useEffect(() => {
    let alive = true;
    api.countDates().then(async (d) => {
      const p = countPeriods(d.map((x) => x.date), 1)[0];
      if (!p) { if (alive) setVarLoss(null); return; }
      const r = await api.variance(p[0], p[1]);
      if (alive) setVarLoss({ from: p[0], to: p[1], s: buildVariance(r, ingredients) });
    }).catch(() => alive && setVarLoss(null));
    return () => { alive = false; };
  }, [ingredients]);

  const rows = useMemo(() => menuRows(data, engine, menuId), [data, engine, menuId]);
  const priced = rows.filter((r) => r.a.foodCostPct !== null);

  // ------------------------------------------------------------ satışlar
  const sales = useMemo(() => {
    const byProduct = new Map<string, { name: string; qty: number; revenue: number; cost: number }>();
    const byDay = new Map<string, { revenue: number; cost: number }>();
    let revenue = 0, cost = 0, qty = 0;
    for (const o of orders ?? []) {
      for (const i of o.items) {
        const r = (i.unitPrice ?? 0) * i.qty, c = (i.unitCost ?? 0) * i.qty;
        revenue += r; cost += c; qty += i.qty;
        const p = byProduct.get(i.productId) ?? { name: i.productName, qty: 0, revenue: 0, cost: 0 };
        p.qty += i.qty; p.revenue += r; p.cost += c;
        byProduct.set(i.productId, p);
        const d = byDay.get(o.date) ?? { revenue: 0, cost: 0 };
        d.revenue += r; d.cost += c;
        byDay.set(o.date, d);
      }
    }
    const n = Number(period);
    const trend = Array.from({ length: n }, (_, k) => {
      const date = daysAgo(n - 1 - k);
      const d = byDay.get(date) ?? { revenue: 0, cost: 0 };
      return { date, label: shortDate(date), revenue: Math.round(d.revenue), cost: Math.round(d.cost), profit: Math.round(d.revenue - d.cost) };
    });
    return { revenue, cost, qty, profit: revenue - cost, fc: revenue ? (cost / revenue) * 100 : null, byProduct, trend, count: orders?.length ?? 0 };
  }, [orders, period]);
  const hasSales = sales.count > 0;
  const salesLink = hasSales ? `/satis-girisi?gun=${period}` : '/satis-girisi';

  // teorik (reçete) food cost: satış karmasıyla ağırlıklı, satış yoksa menü ortalaması
  const theoretical = useMemo(() => {
    if (hasSales) {
      let c = 0, r = 0;
      for (const row of priced) {
        const q = sales.byProduct.get(row.item.productId)?.qty ?? 0;
        c += row.a.cost * q; r += (row.a.netPrice ?? 0) * q;
      }
      if (r) return (c / r) * 100;
    }
    const c = priced.reduce((a, r) => a + r.a.cost, 0), p = priced.reduce((a, r) => a + (r.a.netPrice ?? 0), 0);
    return p ? (c / p) * 100 : null;
  }, [priced, sales, hasSales]);

  // ------------------------------------------------------------ menü sağlığı
  const health = priced.length ? (priced.filter((r) => r.a.status === 'good').length / priced.length) * 100 : null;
  const avgFc = avg(priced.map((r) => r.a.foodCostPct));

  const byCat = useMemo(() => {
    const m = new Map<string, { name: string; rows: MenuRow[] }>();
    rows.forEach((r) => { const x = m.get(r.categoryId) ?? { name: r.categoryName, rows: [] }; x.rows.push(r); m.set(r.categoryId, x); });
    return [...m.entries()].map(([id, { name, rows: rs }]) => {
      const pr = rs.filter((r) => r.a.foodCostPct !== null);
      const sold = rs.reduce((a, r) => a + (sales.byProduct.get(r.item.productId)?.qty ?? 0), 0);
      const rev = rs.reduce((a, r) => a + (sales.byProduct.get(r.item.productId)?.revenue ?? 0), 0);
      return {
        id, name, n: rs.length,
        good: rs.filter((r) => r.a.status === 'good').length,
        warn: rs.filter((r) => r.a.status === 'warn').length,
        bad: rs.filter((r) => r.a.status === 'bad' || r.a.status === 'loss').length,
        none: rs.filter((r) => r.a.status === 'none').length,
        avgCost: avg(rs.map((r) => r.a.cost)), avgPrice: avg(pr.map((r) => r.a.price)), fc: avg(pr.map((r) => r.a.foodCostPct)),
        profit: avg(pr.map((r) => r.a.profit)), sold, rev,
      };
    });
  }, [rows, sales]);

  // ------------------------------------------------------------ maliyet sürücüleri
  const driversAll = useMemo(() => {
    const acc = new Map<string, { cost: number; products: Set<string> }>();
    let total = 0;
    for (const r of rows) {
      if (!r.product) continue;
      const w = hasSales ? sales.byProduct.get(r.item.productId)?.qty ?? 0 : 1;
      if (!w) continue;
      consumptionOf(engine, r.product.id, w).forEach((q, id) => {
        const c = q * engine.ingredientUnitCost(id);
        const x = acc.get(id) ?? { cost: 0, products: new Set<string>() };
        x.cost += c; x.products.add(r.product!.id); acc.set(id, x);
        total += c;
      });
    }
    return [...acc.entries()]
      .map(([id, x]) => ({ id, name: engine.ingredient(id)?.name ?? '?', cost: x.cost, share: total ? (x.cost / total) * 100 : 0, products: x.products.size }))
      .sort((a, b) => b.cost - a.cost);
  }, [rows, engine, sales, hasSales]);
  const drivers = driversAll.slice(0, 10);

  // ------------------------------------------------------------ fiyat fırsatları
  const oppAll = useMemo(() => {
    const days = Number(period);
    return rows
      .filter((r) => r.a.price && (r.a.status === 'warn' || r.a.status === 'bad' || r.a.status === 'loss'))
      .map((r) => {
        const target = roundUp(r.a.targetPrice, s.roundTo);
        const gap = target - (r.a.price ?? 0);
        const q = sales.byProduct.get(r.item.productId)?.qty ?? 0;
        return { r, target, gap, monthly: hasSales ? (gap * q * 30) / days : null };
      })
      .filter((x) => x.gap > 0)
      .sort((a, b) => (hasSales ? (b.monthly ?? 0) - (a.monthly ?? 0) : b.gap - a.gap));
  }, [rows, s.roundTo, sales, hasSales, period]);
  const opportunities = oppAll.slice(0, 8);
  const oppTotal = oppAll.reduce((a, x) => a + (x.monthly ?? 0), 0);

  const branchIngs = useBranchIngredients(); // minimum stok seçili şubeye özel
  // ------------------------------------------------------------ stok
  const stockAlerts = useMemo(() => {
    const out: { id: string; name: string; qty: number; unit: string; min: number | null; kind: 'neg' | 'low' }[] = [];
    let value = 0;
    const byId = new Map(branchIngs.map((i) => [i.id, i]));
    for (const r of stock ?? []) {
      const ing = byId.get(r.ingredientId);
      if (!ing) continue;
      value += Math.max(0, r.qty) * engine.ingredientUnitCost(ing.id);
      if (r.qty < -1e-9) out.push({ id: ing.id, name: ing.name, qty: r.qty, unit: ing.unit, min: ing.minStock ?? null, kind: 'neg' });
      else if (ing.minStock !== null && ing.minStock !== undefined && r.qty < ing.minStock) out.push({ id: ing.id, name: ing.name, qty: r.qty, unit: ing.unit, min: ing.minStock, kind: 'low' });
    }
    // hiç hareketi olmayan ama min. stoğu tanımlı kalemler de az sayılır
    for (const ing of branchIngs) {
      if (ing.minStock && !(stock ?? []).some((x) => x.ingredientId === ing.id)) out.push({ id: ing.id, name: ing.name, qty: 0, unit: ing.unit, min: ing.minStock, kind: 'low' });
    }
    return { list: out.sort((a, b) => (a.kind === b.kind ? a.qty - b.qty : a.kind === 'neg' ? -1 : 1)), value, tracked: (stock ?? []).length };
  }, [stock, engine, branchIngs]);

  // ------------------------------------------------------------ fiyat değişiklikleri
  const priceChangesAll = useMemo(() => data.ingredients
    .filter((i) => i.priceHistory.length > 1)
    .map((i) => {
      const h = [...i.priceHistory].sort((a, b) => a.date.localeCompare(b.date));
      const a = h[h.length - 2].price, b = h[h.length - 1].price;
      return { ing: i, from: a, to: b, pct: a ? ((b - a) / a) * 100 : 0, date: h[h.length - 1].date, affected: affectedProducts(data, new Set([i.id])).size };
    })
    .sort((x, y) => y.date.localeCompare(x.date) || Math.abs(y.pct) - Math.abs(x.pct)), [data]);
  const priceChanges = priceChangesAll.slice(0, 6);

  // ------------------------------------------------------------ dikkat listesi
  const loss = rows.filter((r) => r.a.status === 'loss');
  const bad = rows.filter((r) => r.a.status === 'bad');
  const noPrice = rows.filter((r) => r.a.status === 'none');
  const noRecipe = rows.filter((r) => r.product && !r.product.lines.length);
  const errors = data.importIssues.filter((i) => i.level === 'error').length;
  const alerts: { n: number; label: string; to: string; tone: 'red' | 'amber' | 'slate'; icon: ReactNode }[] = [
    { n: loss.length, label: 'ürün zararına satılıyor', to: `/menuler/${menuId}`, tone: 'red' as const, icon: <TrendingDown className="h-4 w-4" /> },
    { n: bad.length, label: `ürünün food cost'u %${s.warningFoodCostPct} üstünde`, to: `/menuler/${menuId}`, tone: 'red' as const, icon: <Percent className="h-4 w-4" /> },
    { n: stockAlerts.list.filter((x) => x.kind === 'neg').length, label: 'hammadde stoğu eksiye düşmüş', to: '/stok', tone: 'red' as const, icon: <PackageX className="h-4 w-4" /> },
    { n: stockAlerts.list.filter((x) => x.kind === 'low').length, label: 'hammadde minimum stoğun altında', to: '/stok', tone: 'amber' as const, icon: <Box className="h-4 w-4" /> },
    { n: noPrice.length, label: 'menü ürününün satış fiyatı yok', to: `/menuler/${menuId}`, tone: 'amber' as const, icon: <CircleDollarSign className="h-4 w-4" /> },
    { n: noRecipe.length, label: 'menü ürününün reçetesi boş', to: '/urunler', tone: 'amber' as const, icon: <ChefHat className="h-4 w-4" /> },
    { n: errors, label: 'veri hatası (Excel aktarımı)', to: '/veri-kontrol', tone: 'slate' as const, icon: <AlertTriangle className="h-4 w-4" /> },
  ].filter((a) => a.n > 0);

  const bestSellersAll = [...sales.byProduct.entries()].sort((a, b) => b[1].qty - a[1].qty);
  const bestSellers = bestSellersAll.slice(0, 8);
  const topProfitAll = [...priced].sort((a, b) => (b.a.profit ?? 0) - (a.a.profit ?? 0));
  const topProfit = topProfitAll.slice(0, 6);
  const fcGap = sales.fc !== null && theoretical !== null ? sales.fc - theoretical : null;

  // ------------------------------------------------------------ Excel'e aktarma (bölüm bazında, tam liste)
  const toast = useToast();
  const n2 = (v: number | null | undefined) => (v === null || v === undefined || !isFinite(v) ? null : Math.round(v * 100) / 100);
  const periodLabel = `${fmtDate(daysAgo(Number(period) - 1))} – ${fmtDate(today())}`;
  const menuName = data.menus.find((m) => m.id === menuId)?.name ?? '';
  const ingUnit = (id: string) => engine.ingredient(id)?.unit ?? '';
  const sections: Record<string, () => SheetSpec> = {
    ozet: () => ({ name: 'Özet', rows: [
      { Gösterge: 'İşletme', Değer: s.businessName }, { Gösterge: 'Menü', Değer: menuName }, { Gösterge: 'Dönem', Değer: periodLabel },
      { Gösterge: 'Ciro (₺)', Değer: hasSales ? n2(sales.revenue) : null }, { Gösterge: 'Maliyet (₺)', Değer: hasSales ? n2(sales.cost) : null },
      { Gösterge: 'Brüt kâr (₺)', Değer: hasSales ? n2(sales.profit) : null }, { Gösterge: 'Satış girişi', Değer: sales.count },
      { Gösterge: 'Satılan porsiyon', Değer: sales.qty }, { Gösterge: 'Gerçekleşen food cost %', Değer: n2(sales.fc) },
      { Gösterge: 'Teorik food cost %', Değer: n2(theoretical) }, { Gösterge: 'Ortalama kâr oranı %', Değer: n2(avgFc === null ? null : 100 - avgFc) },
      { Gösterge: 'Menü sağlığı (hedefteki ürün %)', Değer: n2(health) }, { Gösterge: 'Menüdeki ürün', Değer: rows.length },
      { Gösterge: 'Stok değeri (₺)', Değer: n2(stockAlerts.value) }, { Gösterge: 'Kritik stok kalemi', Değer: stockAlerts.list.length },
      { Gösterge: 'Hedef food cost %', Değer: s.targetFoodCostPct }, { Gösterge: 'Uyarı eşiği %', Değer: s.warningFoodCostPct },
    ] }),
    trend: () => ({ name: 'Ciro ve maliyet', rows: sales.trend.map((d) => ({
      Tarih: fmtDate(d.date), 'Ciro (₺)': d.revenue, 'Maliyet (₺)': d.cost, 'Brüt kâr (₺)': d.profit, 'Food cost %': d.revenue ? n2((d.cost / d.revenue) * 100) : null,
    })) }),
    dikkat: () => ({ name: 'Dikkat gerekenler', rows: [
      ...loss.map((r) => ({ Tür: 'Zararına satılıyor', Kayıt: r.product?.name, Kategori: r.categoryName, Detay: `Maliyet ${n2(r.a.cost)} ₺, fiyat ${r.a.price} ₺` })),
      ...bad.map((r) => ({ Tür: `Food cost %${s.warningFoodCostPct} üstü`, Kayıt: r.product?.name, Kategori: r.categoryName, Detay: `FC %${n2(r.a.foodCostPct)}, hedef fiyat ${roundUp(r.a.targetPrice, s.roundTo)} ₺` })),
      ...stockAlerts.list.map((x) => ({ Tür: x.kind === 'neg' ? 'Eksi stok' : 'Minimum stok altında', Kayıt: x.name, Kategori: engine.ingredient(x.id)?.group, Detay: `Mevcut ${fmtStock(x.qty, x.unit)}${x.min !== null ? `, min ${fmtStock(x.min, x.unit)}` : ''}` })),
      ...noPrice.map((r) => ({ Tür: 'Satış fiyatı yok', Kayıt: r.product?.name, Kategori: r.categoryName, Detay: `Maliyet ${n2(r.a.cost)} ₺, tavsiye ${n2(r.a.recommended)} ₺` })),
      ...noRecipe.map((r) => ({ Tür: 'Reçete boş', Kayıt: r.product?.name, Kategori: r.categoryName, Detay: '' })),
      ...data.importIssues.filter((i) => i.level === 'error').map((i) => ({ Tür: 'Veri hatası', Kayıt: i.item, Kategori: i.area, Detay: i.message })),
    ] }),
    kategori: () => ({ name: 'Kategori performansı', rows: byCat.map((c) => ({
      Kategori: c.name, Ürün: c.n, Hedefte: c.good, Sınırda: c.warn, 'Yüksek / zarar': c.bad, Fiyatsız: c.none,
      'Ort. maliyet (₺)': n2(c.avgCost), 'Ort. fiyat (₺)': n2(c.avgPrice), 'Ort. food cost %': n2(c.fc), 'Ort. porsiyon kârı (₺)': n2(c.profit),
      [`Satış adedi (${period} gün)`]: hasSales ? c.sold : null, 'Ciro (₺)': hasSales ? n2(c.rev) : null, 'Ciro payı %': hasSales && sales.revenue ? n2((c.rev / sales.revenue) * 100) : null,
    })) }),
    maliyet: () => ({ name: 'Maliyet kalemleri', rows: driversAll.map((d, k) => ({
      Sıra: k + 1, Hammadde: d.name, 'Maliyet payı %': n2(d.share), [hasSales ? `Tutar (₺, ${period} gün)` : 'Tutar (₺, menü toplamı)']: n2(d.cost), 'Kullanan ürün': d.products,
    })) }),
    firsat: () => ({ name: 'Fiyat fırsatları', rows: oppAll.map(({ r, target, gap, monthly }) => ({
      Ürün: r.product?.name, Kategori: r.categoryName, 'Maliyet (₺)': n2(r.a.cost), 'Fiyat (₺)': r.a.price, 'Food cost %': n2(r.a.foodCostPct),
      'Hedef fiyat (₺)': target, 'Porsiyon başı fark (₺)': n2(gap), [`Satış adedi (${period} gün)`]: hasSales ? sales.byProduct.get(r.item.productId)?.qty ?? 0 : null,
      'Aylık etki (₺)': n2(monthly),
    })) }),
    satanlar: () => ({ name: 'En çok satanlar', rows: bestSellersAll.map(([, x], k) => ({
      Sıra: k + 1, Ürün: x.name, Adet: x.qty, 'Ciro (₺)': n2(x.revenue), 'Maliyet (₺)': n2(x.cost), 'Brüt kâr (₺)': n2(x.revenue - x.cost), 'Food cost %': x.revenue ? n2((x.cost / x.revenue) * 100) : null,
    })) }),
    karlilar: () => ({ name: 'Porsiyon kârı', rows: topProfitAll.map((r, k) => ({
      Sıra: k + 1, Ürün: r.product?.name, Kategori: r.categoryName, 'Maliyet (₺)': n2(r.a.cost), 'Fiyat (₺)': r.a.price, 'Food cost %': n2(r.a.foodCostPct), 'Porsiyon kârı (₺)': n2(r.a.profit),
    })) }),
    satislar: () => ({ name: 'Satış girişleri', rows: (orders ?? []).flatMap((o) => o.items.map((i) => ({
      Tarih: fmtDate(o.date), Not: o.note, Ürün: i.productName, Adet: i.qty, 'Birim fiyat (₺)': i.unitPrice, 'Tutar (₺)': n2((i.unitPrice ?? 0) * i.qty),
      'Birim maliyet (₺)': n2(i.unitCost), 'Maliyet (₺)': n2((i.unitCost ?? 0) * i.qty),
    }))) }),
    fiyat: () => ({ name: 'Fiyat değişiklikleri', rows: priceChangesAll.map((c) => ({
      Hammadde: c.ing.name, Grup: c.ing.group, Tarih: fmtDate(c.date), 'Eski paket fiyatı (₺)': c.from, 'Yeni paket fiyatı (₺)': c.to, 'Değişim %': n2(c.pct), 'Etkilenen ürün': c.affected,
    })) }),
    stok: () => ({ name: 'Kritik stok', rows: stockAlerts.list.map((x) => ({
      Hammadde: x.name, Durum: x.kind === 'neg' ? 'Eksi' : 'Minimum altı', Mevcut: n2(x.qty), Birim: ingUnit(x.id), 'Min. stok': n2(x.min), 'Okunur': fmtStock(x.qty, x.unit),
    })) }),
  };
  const exportOne = (key: keyof typeof sections) => {
    const sh = sections[key]();
    exportSheetsXlsx(`Genel Bakış - ${sh.name}`, [sh]);
    toast(`"${sh.name}" Excel'e aktarıldı (${sh.rows.length} satır)`);
  };
  const exportAll = () => {
    exportSheetsXlsx(`Genel Bakış ${period} gün`, Object.values(sections).map((f) => f()));
    toast(`Tüm bölümler Excel'e aktarıldı (${Object.keys(sections).length} sayfa)`);
  };
  const X = ({ k }: { k: keyof typeof sections }) => <ExportButton onClick={() => exportOne(k)} />;

  return (
    <div>
      <PageHeader
        title="Genel Bakış"
        subtitle={`${s.businessName}${menuName ? ` · ${menuName}` : ''} · ${fmtDate(today())} · hedef food cost %${s.targetFoodCostPct}, uyarı eşiği %${s.warningFoodCostPct}`}
        actions={<>
          <Tabs value={period} onChange={setPeriod} items={[{ value: '7', label: '7 gün' }, { value: '30', label: '30 gün' }, { value: '90', label: '90 gün' }]} />
          <Button icon={<FileSpreadsheet className="h-4 w-4" />} onClick={exportAll} disabled={orders === null}>Tümünü Excel'e aktar</Button>
        </>}
      />

      {loadErr && <p className="mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">Satış/stok verisi alınamadı: {loadErr}</p>}

      {/* ---- hızlı işlemler */}
      <div className="mb-4 flex flex-wrap gap-2">
        <QuickLink to="/satis-girisi" icon={<ShoppingCart className="h-4 w-4" />}>Satış gir</QuickLink>
        <QuickLink to="/stok" icon={<PackagePlus className="h-4 w-4" />}>Mal girişi / sayım</QuickLink>
        <QuickLink to={`/menuler/${menuId}`} icon={<Wand2 className="h-4 w-4" />}>Fiyatları güncelle</QuickLink>
        <QuickLink to="/simulasyon" icon={<Sparkles className="h-4 w-4" />}>Zam simülasyonu</QuickLink>
        <QuickLink to="/veri-kontrol" icon={<ClipboardList className="h-4 w-4" />}>Veri kontrolü</QuickLink>
      </div>

      {/* ---- KPI'lar */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Kpi to={salesLink} icon={<Wallet className="h-4 w-4" />} label={`Ciro (${period} gün)`} value={hasSales ? money(sales.revenue, s.currency, 0) : '—'}
          hint={hasSales ? `${sales.count} giriş · ${sales.qty.toLocaleString('tr-TR')} porsiyon` : <span className="text-brand-700">Satış girişi yapın →</span>} />
        <Kpi to={salesLink} icon={<TrendingUp className="h-4 w-4" />} label="Brüt kâr" value={hasSales ? money(sales.profit, s.currency, 0) : '—'}
          hint={hasSales ? `Günlük ort. ${money(sales.profit / Number(period), s.currency, 0)}` : 'Satışlardan hesaplanır'} tone={hasSales ? 'good' : undefined} />
        <Kpi to={salesLink} icon={<Percent className="h-4 w-4" />} label="Gerçekleşen food cost" value={pct(sales.fc)}
          hint={fcGap !== null ? <span className={clsx(fcGap > 1 ? 'text-rose-600' : 'text-emerald-600')}>Teorik %{theoretical!.toFixed(1).replace('.', ',')} · {fcGap > 0 ? '+' : ''}{fcGap.toFixed(1).replace('.', ',')} puan</span> : 'Satış girişlerinden'}
          tone={sales.fc === null ? undefined : sales.fc > s.warningFoodCostPct ? 'bad' : sales.fc > s.targetFoodCostPct ? 'warn' : 'good'} />
        <Kpi to={menuId ? `/menuler/${menuId}?durum=problem` : undefined} icon={<Gauge className="h-4 w-4" />} label="Menü sağlığı" value={pct(health, 0)}
          hint={`${priced.filter((r) => r.a.status === 'good').length}/${priced.length} ürün hedefte`} tone={health === null ? undefined : health >= 80 ? 'good' : health >= 60 ? 'warn' : 'bad'} />
        <Kpi to={menuId ? `/menuler/${menuId}` : undefined} icon={<ChefHat className="h-4 w-4" />} label="Teorik food cost" value={pct(theoretical)}
          hint={`Ort. kâr oranı ${pct(avgFc === null ? null : 100 - avgFc)} · ${rows.length} ürün`} />
        <Kpi to={stockAlerts.list.length ? '/stok?filtre=low' : '/stok'} icon={<Box className="h-4 w-4" />} label="Stok değeri" value={stock ? money(stockAlerts.value, s.currency, 0) : '…'}
          hint={stockAlerts.list.length ? <span className="text-amber-600">{stockAlerts.list.length} kritik kalem</span> : `${stockAlerts.tracked} kalem takipte`} />
        <Kpi to={varLoss === null ? '/stok' : '/varyans'} icon={<PackageX className="h-4 w-4" />} label="Açıklanamayan kayıp" value={varLoss ? money(varLoss.s.loss, s.currency, 0) : varLoss === null ? '—' : '…'}
          tone={varLoss ? (varLoss.s.loss > 0 && (varLoss.s.lossPct ?? 0) > 3 ? 'bad' : 'good') : undefined}
          hint={varLoss ? <>{shortDate(varLoss.from)}–{shortDate(varLoss.to)} sayımı{varLoss.s.lossPct !== null ? ` · teorik tüketimin ${pct(varLoss.s.lossPct)}'i` : ''}</>
            : varLoss === null ? <span className="text-brand-700">İki sayım gerekli →</span> : undefined} />
      </div>

      {budget && (
        <Card className="mt-4" title="Bu ayın hedefleri" actions={<Link to="/butce" className="text-xs text-brand-700 hover:underline">Bütçe ve hedefler →</Link>}>
          <BudgetSummary p={budget} />
        </Card>
      )}

      {/* ---- trend + dikkat */}
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" title={`Ciro ve maliyet — son ${period} gün`}
          actions={<>{hasSales && <Legend items={[{ c: C.s1, l: 'Ciro' }, { c: C.s2, l: 'Maliyet' }]} />}<X k="trend" /></>}>
          {orders === null ? <p className="py-16 text-center text-sm text-slate-500">Yükleniyor…</p> : hasSales ? (
            <div className="h-[260px]">
              <ResponsiveContainer>
                <AreaChart data={sales.trend} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={C.grid} />
                  <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={24} />
                  <YAxis {...axisProps} width={56} tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}b` : v)} />
                  <Tooltip cursor={{ stroke: C.text, strokeDasharray: '3 3' }} content={({ active, payload }) => active && payload?.[0] ? (
                    <TooltipBox title={fmtDate(payload[0].payload.date)} rows={[
                      { label: 'Ciro', value: money(payload[0].payload.revenue, s.currency, 0), swatch: C.s1 },
                      { label: 'Maliyet', value: money(payload[0].payload.cost, s.currency, 0), swatch: C.s2 },
                      { label: 'Brüt kâr', value: money(payload[0].payload.profit, s.currency, 0) },
                      { label: 'Food cost', value: payload[0].payload.revenue ? pct((payload[0].payload.cost / payload[0].payload.revenue) * 100) : '—' },
                    ]} />) : null} />
                  <Area isAnimationActive={false} type="monotone" dataKey="revenue" stroke={C.s1} strokeWidth={2} fill={C.s1} fillOpacity={0.12} />
                  <Area isAnimationActive={false} type="monotone" dataKey="cost" stroke={C.s2} strokeWidth={2} fill={C.s2} fillOpacity={0.1} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState title="Bu dönemde satış girişi yok" icon={<ShoppingCart className="h-8 w-8" />}>
              Satış girişi yaptığınızda günlük ciro, maliyet ve gerçekleşen food cost burada görünür; maliyet analizleri satış karmanıza göre ağırlıklanır.
              <div className="mt-3"><Link to="/satis-girisi" className="font-medium text-brand-700 hover:underline">Satış Girişi'ne git →</Link></div>
            </EmptyState>
          )}
        </Card>

        <Card title={<span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-amber-500" /> Dikkat gerekenler</span>} padded={false} actions={<X k="dikkat" />}>
          {alerts.length ? (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {alerts.map((a) => (
                <li key={a.label}>
                  <Link to={a.to} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <span className={clsx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                      a.tone === 'red' ? 'bg-rose-50 text-rose-600 dark:bg-rose-950' : a.tone === 'amber' ? 'bg-amber-50 text-amber-600 dark:bg-amber-950' : 'bg-slate-100 text-slate-500 dark:bg-slate-800')}>{a.icon}</span>
                    <span className="flex-1"><b className="tabular-nums">{a.n}</b> {a.label}</span>
                    <ArrowRight className="h-4 w-4 text-slate-300" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="Her şey yolunda">Zarar eden, fiyatı eksik veya kritik stokta ürün yok.</EmptyState>}
        </Card>
      </div>

      {/* ---- kategori performansı */}
      <Card className="mt-4" padded={false} title="Kategori performansı"
        actions={<><Legend items={[{ c: STATUS_COLORS.good, l: 'Hedefte' }, { c: STATUS_COLORS.warn, l: 'Sınırda' }, { c: STATUS_COLORS.bad, l: 'Yüksek / zarar' }, { c: STATUS_COLORS.none, l: 'Fiyatsız' }]} /><X k="kategori" /></>}>
        <div className="overflow-x-auto">
          <table className={clsx(tableCls, 'min-w-[900px]')}>
            <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2">Kategori</th><th className="px-3 py-2 text-right">Ürün</th><th className="w-56 px-3 py-2">Food cost durumu</th>
              <th className="px-3 py-2 text-right">Ort. maliyet</th><th className="px-3 py-2 text-right">Ort. fiyat</th><th className="px-3 py-2 text-right">Ort. FC</th>
              <th className="px-3 py-2 text-right">Porsiyon kârı</th><th className="px-3 py-2 text-right">Satış ({period} g)</th><th className="px-3 py-2 text-right">Ciro payı</th>
            </tr></thead>
            <tbody>
              {byCat.map((c) => (
                <tr key={c.id} className={clsx(menuId && 'cursor-pointer')} title={menuId ? 'Menüde bu kategoriye git' : undefined}
                  onClick={() => menuId && nav(`/menuler/${menuId}?kat=${c.id}`)}>
                  <td className="font-medium">{menuId ? <Link to={`/menuler/${menuId}?kat=${c.id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{c.name}</Link> : c.name}</td>
                  <td className="text-right tabular-nums">{c.n}</td>
                  <td><StatusBar c={c} /></td>
                  <td className="text-right tabular-nums">{money(c.avgCost)}</td>
                  <td className="text-right tabular-nums">{money(c.avgPrice, s.currency, 0)}</td>
                  <td className="text-right"><FoodCostBadge fc={c.fc} status={c.fc === null ? 'none' : c.fc > s.warningFoodCostPct ? 'bad' : c.fc > s.targetFoodCostPct ? 'warn' : 'good'} /></td>
                  <td className="text-right tabular-nums">{money(c.profit)}</td>
                  <td className="text-right tabular-nums">{hasSales ? c.sold.toLocaleString('tr-TR') : '—'}</td>
                  <td className="text-right tabular-nums">{hasSales && sales.revenue ? pct((c.rev / sales.revenue) * 100) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ---- maliyet sürücüleri + fiyat fırsatları */}
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Maliyetin en büyük kalemleri" actions={<><span className="text-xs text-slate-500">{hasSales ? 'Satış adetlerine göre ağırlıklı' : 'Menüdeki her üründen 1 porsiyon'}</span><X k="maliyet" /></>}>
          {drivers.length ? (
            <div style={{ height: drivers.length * 30 + 30 }}>
              <ResponsiveContainer>
                <BarChart data={drivers} layout="vertical" margin={{ left: 8, right: 40, top: 0, bottom: 0 }} barCategoryGap={6}>
                  <XAxis type="number" hide />
                  <YAxis type="category" dataKey="name" {...axisProps} width={150} />
                  <Tooltip cursor={{ fill: 'rgba(148,163,184,0.12)' }} content={({ active, payload }) => active && payload?.[0] ? (
                    <TooltipBox title={payload[0].payload.name} rows={[
                      { label: 'Maliyet payı', value: pct(payload[0].payload.share) },
                      { label: hasSales ? `Tutar (${period} gün)` : 'Tutar (menü toplamı)', value: money(payload[0].payload.cost, s.currency, 0) },
                      { label: 'Kullanan ürün', value: payload[0].payload.products },
                    ]} />) : null} />
                  <Bar isAnimationActive={false} dataKey="share" fill={C.s1} radius={[0, 4, 4, 0]} maxBarSize={16} className="cursor-pointer"
                    onClick={(d: { id?: string; payload?: { id?: string } }) => { const id = d.payload?.id ?? d.id; if (id) nav(`/hammaddeler?id=${id}`); }}
                    label={{ position: 'right', fill: C.text, fontSize: 11, formatter: (v: number) => pct(v, 0) }} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <EmptyState title="Veri yok" />}
          <p className="mt-2 text-xs text-slate-500">Bu kalemlerdeki zamlar menü maliyetinizi en çok etkiler; tedarikçi pazarlığı ve porsiyon kontrolü için öncelik listesi. <Link to="/simulasyon" className="text-brand-700 hover:underline">Zam etkisini simüle et →</Link></p>
        </Card>

        <Card title="Fiyat fırsatları" padded={false}
          actions={<>{hasSales && oppTotal > 0 && <Badge tone="green">Aylık +{money(oppTotal, s.currency, 0)} potansiyel</Badge>}<X k="firsat" /></>}>
          {opportunities.length ? (
            <div className="overflow-x-auto">
            <table className={tableCls}>
              <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2">Ürün</th><th className="px-3 py-2 text-right">FC</th><th className="px-3 py-2 text-right">Fiyat → hedef</th>
                <th className="px-3 py-2 text-right">Porsiyon başı</th><th className="px-3 py-2 text-right">{hasSales ? 'Aylık etki' : ''}</th>
              </tr></thead>
              <tbody>
                {opportunities.map(({ r, target, gap, monthly }) => (
                  <tr key={r.item.productId}>
                    <td><Link to={`/urunler/${r.product?.id}`} className="font-medium hover:underline">{r.product?.name}</Link><p className="text-xs text-slate-500">{r.categoryName}</p></td>
                    <td className="text-right"><FoodCostBadge fc={r.a.foodCostPct} status={r.a.status} /></td>
                    <td className="text-right tabular-nums">{money(r.a.price, s.currency, 0)} → <b>{money(target, s.currency, 0)}</b></td>
                    <td className="text-right tabular-nums text-emerald-600">+{money(gap, s.currency, 0)}</td>
                    <td className="text-right tabular-nums">{monthly !== null ? (monthly > 0 ? `+${money(monthly, s.currency, 0)}` : <span className="text-xs text-slate-400">satış yok</span>) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          ) : <EmptyState title="Tüm ürünler hedef food cost'ta" />}
          {opportunities.length > 0 && <p className="border-t border-slate-100 p-3 text-xs text-slate-500 dark:border-slate-800">Hedef fiyat: food cost %{s.targetFoodCostPct} için gereken, {s.roundTo} ₺'ye yuvarlanmış fiyat. <Link to={`/menuler/${menuId}`} className="text-brand-700 hover:underline">Toplu fiyatlandırma →</Link></p>}
        </Card>
      </div>

      {/* ---- satanlar / kârlılar / satış girişleri */}
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title={`En çok satanlar (${period} gün)`} padded={false} actions={<X k="satanlar" />}>
          {bestSellers.length ? (
            <table className={tableCls}><tbody>
              {bestSellers.map(([pid, x], k) => (
                <tr key={pid}>
                  <td className="w-6 text-xs text-slate-400">{k + 1}</td>
                  <td><Link to={`/urunler/${pid}`} className="font-medium hover:underline">{x.name}</Link><p className="text-xs text-slate-500">{money(x.revenue, s.currency, 0)} ciro · FC {pct(x.revenue ? (x.cost / x.revenue) * 100 : null)}</p></td>
                  <td className="text-right font-semibold tabular-nums">{x.qty.toLocaleString('tr-TR')}</td>
                </tr>
              ))}
            </tbody></table>
          ) : <EmptyState title="Satış verisi yok" />}
        </Card>

        <Card title="Porsiyon başı en çok kazandıranlar" padded={false} actions={<X k="karlilar" />}>
          <table className={tableCls}><tbody>
            {topProfit.map((r) => (
              <tr key={r.item.productId}>
                <td><Link to={`/urunler/${r.product?.id}`} className="font-medium hover:underline">{r.product?.name}</Link><p className="text-xs text-slate-500">{r.categoryName} · {money(r.a.price, s.currency, 0)}</p></td>
                <td className="text-right"><FoodCostBadge fc={r.a.foodCostPct} status={r.a.status} /></td>
                <td className="text-right font-semibold tabular-nums">{money(r.a.profit, s.currency, 0)}</td>
              </tr>
            ))}
          </tbody></table>
        </Card>

        <Card title="Son satış girişleri" padded={false} actions={<><Link to="/satis-girisi" className="text-xs text-brand-700 hover:underline">Tümü →</Link><X k="satislar" /></>}>
          {orders?.length ? (
            <table className={tableCls}><tbody>
              {orders.slice(0, 6).map((o) => {
                const rev = o.items.reduce((a, i) => a + (i.unitPrice ?? 0) * i.qty, 0);
                return (
                  <tr key={o.id}>
                    <td className="w-16 text-xs tabular-nums text-slate-500">{shortDate(o.date)}</td>
                    <td className="w-full max-w-0"><p className="truncate" title={o.items.map((i) => `${i.qty}× ${i.productName}`).join(', ')}>{o.items.map((i) => `${i.qty}× ${i.productName}`).join(', ')}</p>{o.note && <p className="text-xs text-slate-500">{o.note}</p>}</td>
                    <td className="text-right tabular-nums">{money(rev, s.currency, 0)}</td>
                  </tr>
                );
              })}
            </tbody></table>
          ) : <EmptyState title="Satış girişi yok" />}
        </Card>
      </div>

      {/* ---- fiyat değişiklikleri / stok */}
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Son hammadde fiyat değişiklikleri" padded={false} actions={<X k="fiyat" />}>
          {priceChanges.length ? (
            <table className={tableCls}><tbody>
              {priceChanges.map((c) => (
                <tr key={c.ing.id}>
                  <td><Link to={`/hammaddeler?id=${c.ing.id}`} className="font-medium hover:underline">{c.ing.name}</Link><p className="text-xs text-slate-500">{fmtDate(c.date)} · {c.affected} ürünü etkiliyor</p></td>
                  <td className="text-right tabular-nums text-slate-500">{money(c.from)} → <span className="text-slate-900 dark:text-white">{money(c.to)}</span></td>
                  <td className="text-right"><Badge tone={c.pct > 0 ? 'red' : 'green'}>{c.pct > 0 ? '▲' : '▼'} {pct(Math.abs(c.pct))}</Badge></td>
                </tr>
              ))}
            </tbody></table>
          ) : <EmptyState title="Henüz fiyat değişikliği yok">Hammadde fiyatı güncellendiğinde burada görünür ve etkilediği ürün sayısı gösterilir.</EmptyState>}
        </Card>

        <Card title="Kritik stok" padded={false} actions={<><Link to="/stok" className="text-xs text-brand-700 hover:underline">Stok →</Link><X k="stok" /></>}>
          {stockAlerts.list.length ? (
            <table className={tableCls}><tbody>
              {stockAlerts.list.slice(0, 8).map((x) => (
                <tr key={x.id}>
                  <td className="font-medium">{x.name}</td>
                  <td className={clsx('text-right tabular-nums', x.kind === 'neg' ? 'font-semibold text-rose-600' : 'text-amber-600')}>{fmtStock(x.qty, x.unit)}</td>
                  <td className="text-right text-xs text-slate-500">{x.min !== null ? `min ${fmtStock(x.min, x.unit)}` : ''}</td>
                  <td className="text-right"><Badge tone={x.kind === 'neg' ? 'red' : 'amber'}>{x.kind === 'neg' ? 'Eksi' : 'Az'}</Badge></td>
                </tr>
              ))}
            </tbody></table>
          ) : (
            <EmptyState title={stockAlerts.tracked ? 'Kritik stok yok' : 'Stok takibi başlamadı'}>
              {stockAlerts.tracked ? 'Tüm kalemler minimum seviyenin üstünde.' : <>İlk sayımı girerek stok takibine başlayın. <Link to="/stok" className="text-brand-700 hover:underline">Stok →</Link></>}
            </EmptyState>
          )}
        </Card>
      </div>
    </div>
  );
}

/** Değer kartı; `to` verilirse kartın tamamı ilgili ayrıntı sayfasına götürür */
function Kpi({ label, value, hint, tone, icon, to }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'good' | 'warn' | 'bad'; icon?: ReactNode; to?: string }) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</p>
        {icon && <span className="text-slate-400">{icon}</span>}
      </div>
      <p className={clsx('mt-2 text-2xl font-bold tabular-nums', tone === 'good' && 'text-emerald-600', tone === 'warn' && 'text-amber-600', tone === 'bad' && 'text-rose-600')}>{value}</p>
      {hint && <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</div>}
    </>
  );
  const cls = 'block rounded-xl bg-white p-4 ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-800';
  return to
    ? <Link to={to} className={clsx(cls, 'transition hover:ring-brand-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:hover:ring-brand-700')}>{body}</Link>
    : <div className={cls}>{body}</div>;
}

function QuickLink({ to, icon, children }: { to: string; icon: ReactNode; children: ReactNode }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-800 dark:hover:bg-slate-800">
      <span className="text-brand-600">{icon}</span>{children}
    </Link>
  );
}

function Legend({ items }: { items: { c: string; l: string }[] }) {
  return (
    <div className="flex flex-wrap gap-3 text-xs text-slate-600 dark:text-slate-300">
      {items.map((i) => <span key={i.l} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: i.c }} />{i.l}</span>)}
    </div>
  );
}

/** Kategorideki ürünlerin food cost durumu dağılımı (tek yatay segmentli çubuk, segmentler arası 2px boşluk) */
function StatusBar({ c }: { c: { n: number; good: number; warn: number; bad: number; none: number } }) {
  const parts = [
    { k: 'good', v: c.good, l: 'Hedefte' }, { k: 'warn', v: c.warn, l: 'Sınırda' }, { k: 'bad', v: c.bad, l: 'Yüksek / zarar' }, { k: 'none', v: c.none, l: 'Fiyatsız' },
  ].filter((p) => p.v > 0);
  return (
    <div className="flex items-center gap-2">
      <div className="flex h-2.5 flex-1 gap-0.5 overflow-hidden rounded-full" title={parts.map((p) => `${p.l}: ${p.v}`).join(' · ')}>
        {parts.map((p) => <div key={p.k} style={{ flexGrow: p.v, background: STATUS_COLORS[p.k as keyof typeof STATUS_COLORS] }} />)}
      </div>
      <span className="w-20 shrink-0 whitespace-nowrap text-right text-xs tabular-nums text-slate-500">{c.good}/{c.n} hedefte</span>
    </div>
  );
}

function ExportButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} title="Bu bölümü Excel'e aktar"
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-emerald-700 print:hidden dark:hover:bg-slate-800 dark:hover:text-emerald-400">
      <Download className="h-3.5 w-3.5" /> Excel
    </button>
  );
}
