import { useEffect, useMemo, useRef, useState } from 'react';
import { BranchesCard } from '../components/BranchesCard';
import { MailSettingsCard } from '../components/MailSettingsCard';
import { useAuth } from '../lib/auth';
import { BellRing, DatabaseBackup, Download, FileSpreadsheet, RotateCcw, Upload } from 'lucide-react';
import { getData, useStore } from '../store';
import { api } from '../lib/api';
import { hasPending, hydrate, useSync } from '../lib/sync';
import { exportAllXlsx } from '../lib/excel';
import { today } from '../lib/format';
import { Button, Card, Field, Input, NumInput, PageHeader, Toggle, tableCls, useConfirm, useToast } from '../components/ui';
import { clsx } from 'clsx';
import type { AppData } from '../types';

export default function SettingsPage() {
  const s = useStore((x) => x.settings);
  const meta = useStore((x) => x.meta);
  const st = useStore.getState();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const up = st.updateSettings;
  const isAdmin = useAuth((a) => a.user?.role === 'admin');

  const backup = async () => {
    let full: unknown;
    if (hasPending() && !(await confirm('Kaydedilmemiş değişiklikler var. Yedek, veritabanındaki son kaydedilmiş hali içerir; kaydedilmemiş değişiklikler yedeğe girmez. Devam edilsin mi?'))) return;
    try { full = await api.backup(); } catch (e) { toast(`Yedek alınamadı: ${(e as Error).message}`, 'err'); return; }
    const blob = new Blob([JSON.stringify(full, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `maliyet-yedek-${today()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="max-w-4xl">
      <PageHeader title="Ayarlar" subtitle="Hesaplama parametreleri, yedekleme ve veri aktarımı" />
      <div className="space-y-4">
        <Card title="Fiyatlandırma kuralları">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="İşletme adı"><Input value={s.businessName} onChange={(e) => up({ businessName: e.target.value })} /></Field>
            <Field label="Tavsiye fiyat çarpanı" hint="Excel'de ×3,3 (≈ %30 food cost)"><NumInput value={s.recommendedMultiplier} digits={2} onChange={(v) => v && up({ recommendedMultiplier: v })} /></Field>
            <Field label="Topping çarpanı" hint="Excel'de ×3"><NumInput value={s.toppingMultiplier} digits={2} onChange={(v) => v && up({ toppingMultiplier: v })} /></Field>
            <Field label="Hedef food cost %" hint="Bu değerin altı yeşil"><NumInput value={s.targetFoodCostPct} onChange={(v) => v && up({ targetFoodCostPct: v })} /></Field>
            <Field label="Uyarı eşiği %" hint="Bu değerin üstü kırmızı"><NumInput value={s.warningFoodCostPct} onChange={(v) => v && up({ warningFoodCostPct: v })} /></Field>
            <Field label="Fiyat yuvarlama adımı (₺)" hint="Tavsiye ve toplu fiyatlarda yukarı yuvarlar"><NumInput value={s.roundTo} onChange={(v) => up({ roundTo: v ?? 0 })} /></Field>
            <Field label="Varsayılan alış KDV %"><NumInput value={s.defaultVatPct} onChange={(v) => up({ defaultVatPct: v ?? 0 })} /></Field>
            <Field label="Satış KDV %"><NumInput value={s.salesVatPct} onChange={(v) => up({ salesVatPct: v ?? 0 })} /></Field>
            <Field label="Para birimi"><Input value={s.currency} onChange={(e) => up({ currency: e.target.value })} /></Field>
          </div>
          <CategoryMultipliers />
          <div className="mt-4 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <Toggle checked={s.priceIncludesVat} onChange={(v) => up({ priceIncludesVat: v })} label="Menü satış fiyatları KDV dahil" />
            <p className="mt-1 text-xs text-slate-500">Açıkken food cost ve kâr, satış fiyatından %{s.salesVatPct} KDV düşülerek hesaplanır (daha gerçekçi). Excel'deki hesap KDV'yi düşmüyordu; aynı sonuçlar için kapalı bırakın.</p>
          </div>
        </Card>

        <BranchesCard />

        <Card title="Alarmlar" actions={<Button size="sm" icon={<BellRing className="h-3.5 w-3.5" />} onClick={async () => {
          try { const r = await api.runAlerts(); toast(r.created ? `${r.created} yeni bildirim oluştu` : 'Yeni uyarı yok'); } catch (e) { toast((e as Error).message, 'err'); }
        }}>Şimdi kontrol et</Button>}>
          <p className="mb-3 text-sm text-slate-500">Uyarılar her kayıttan birkaç saniye sonra (ve 15 dakikada bir) kontrol edilir; zil simgesinde ve tercihe göre e-postayla bildirilir. Herkes hangi uyarıları ve e-postaları alacağını zil → tercihler'den seçer.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Hammadde zammı uyarısı %" hint="Paket fiyatı bu oranda veya daha fazla artınca, etkilenen ürünlerle bildirir. 0 = kapalı">
              <NumInput value={s.alertPriceIncreasePct ?? 10} onChange={(v) => up({ alertPriceIncreasePct: Math.max(0, v ?? 0) })} suffix="%" />
            </Field>
            <Field label="Sayım kaybı uyarısı %" hint="Yeni sayımda açıklanamayan kayıp teorik tüketimin bu oranını (ve 50 ₺'yi) aşarsa. 0 = kapalı">
              <NumInput value={s.alertVariancePct ?? 10} onChange={(v) => up({ alertVariancePct: Math.max(0, v ?? 0) })} suffix="%" />
            </Field>
            <Toggle checked={s.alertFoodCost !== false} onChange={(v) => up({ alertFoodCost: v })} label={`Ürünün food cost'u uyarı eşiğini (%${s.warningFoodCostPct}) aşınca`} />
            <Toggle checked={s.alertLowStock !== false} onChange={(v) => up({ alertLowStock: v })} label="Hammadde minimum stoğun altına inince" />
          </div>
          <p className="mt-3 text-xs text-slate-500">E-posta gönderimi aşağıdaki <b>E-posta gönderimi</b> bölümünden yönetici tarafından ayarlanır.</p>
        </Card>

        {isAdmin && <MailSettingsCard />}

        <Card title="Yedekleme ve aktarım">
          <p className="mb-3 text-sm text-slate-500">Veriler veritabanında saklanır ve tüm kullanıcılar aynı veriyi görür. JSON yedeği, veritabanının o anki tam kopyasıdır (stok hareketleri ve satış girişleri dahil); "Yedeği geri yükle" veritabanındaki tüm veriyi yedektekiyle değiştirir.</p>
          <DbStatus />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={<DatabaseBackup className="h-4 w-4" />} onClick={backup}>JSON yedeği indir</Button>
            <Button icon={<Upload className="h-4 w-4" />} onClick={() => fileRef.current?.click()}>Yedeği geri yükle</Button>
            <Button icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => exportAllXlsx(getData())}>Tüm veriyi Excel'e aktar</Button>
            <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const d = JSON.parse(await f.text()) as AppData;
                if (!Array.isArray(d.ingredients) || !Array.isArray(d.products) || !Array.isArray(d.menus)) throw new Error('format');
                if (await confirm(`Yedek yüklensin mi? Veritabanındaki mevcut veriler (${st.products.length} ürün, ${st.ingredients.length} hammadde) yedekteki verilerle (${d.products.length} ürün, ${d.ingredients.length} hammadde) değiştirilecek. Kaydedilmemiş değişiklikler de silinir.`)) {
                  hydrate(await api.importAll(d));
                  toast('Yedek veritabanına geri yüklendi');
                }
              } catch (err) { toast(err instanceof SyntaxError || (err as Error).message === 'format' ? 'Geçersiz yedek dosyası' : (err as Error).message, 'err'); }
            }} />
          </div>
        </Card>

        <Card title="Başlangıç verisi">
          <p className="mb-3 text-sm text-slate-500">Veriler <b>{meta.source}</b> dosyasından {meta.importedAt} tarihli fiyatlarla aktarıldı. Sıfırlarsanız yaptığınız tüm değişiklikler silinir ve Excel'deki haline dönülür.</p>
          <div className="flex gap-2">
            <Button icon={<Download className="h-4 w-4" />} onClick={backup}>Önce yedek al</Button>
            <Button variant="danger" icon={<RotateCcw className="h-4 w-4" />} onClick={async () => {
              if (await confirm('Veritabanındaki tüm veriler (stok hareketleri ve satış girişleri dahil) silinip Excel verisine dönülsün mü? Bu işlem herkes için geçerlidir ve geri alınamaz.')) {
                try { hydrate(await api.reset()); toast('Veriler sıfırlandı'); } catch (err) { toast((err as Error).message, 'err'); }
              }
            }}>Excel verisine sıfırla</Button>
          </div>
        </Card>
      </div>
      {dialog}
    </div>
  );
}

function DbStatus() {
  const [info, setInfo] = useState<string>('Kontrol ediliyor…');
  const sync = useSync();
  useEffect(() => {
    api.system().then((h) => setInfo(`Bağlı: ${h.database} · ${h.server}`)).catch((e) => setInfo(`Bağlantı hatası: ${(e as Error).message}`));
  }, []);
  return (
    <div className="mb-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
      <p>{info}</p>
      <p className="mt-1">Kayıt durumu: {sync.status === 'error' ? `Hata — ${sync.error}` : sync.status === 'saving' ? 'Kaydediliyor…' : sync.pending ? `${sync.pending} kaydedilmemiş değişiklik (alttaki Kaydet düğmesiyle kaydedin)` : sync.lastSaved ? `Kaydedildi ${sync.lastSaved.toLocaleTimeString('tr-TR')}` : 'Tüm değişiklikler kayıtlı'}</p>
    </div>
  );
}

/** Menü kategorisi adına göre tavsiye fiyat çarpanı ve hedef food cost; boş bırakılan kategori genel değerleri kullanır */
function CategoryMultipliers() {
  const s = useStore((x) => x.settings);
  const menus = useStore((x) => x.menus);
  const names = useMemo(() => {
    const fromMenus = menus.flatMap((m) => m.categories.map((c) => c.name.trim())).filter(Boolean);
    // menüden kaldırılmış ama değeri duran kategoriler de temizlenebilsin diye listelenir
    return [...new Set([...fromMenus, ...Object.keys(s.categoryMultipliers ?? {}), ...Object.keys(s.categoryTargets ?? {})])]
      .sort((a, b) => a.localeCompare(b, 'tr'));
  }, [menus, s.categoryMultipliers, s.categoryTargets]);
  const inMenus = useMemo(() => new Set(menus.flatMap((m) => m.categories.map((c) => c.name.trim()))), [menus]);
  const setIn = (key: 'categoryMultipliers' | 'categoryTargets', name: string, v: number | null) => {
    const map = { ...(s[key] ?? {}) };
    if (v === null || v <= 0) delete map[name]; else map[name] = v;
    useStore.getState().updateSettings({ [key]: map });
  };
  const fmtPct = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ','));
  const fcOf = (m: number) => (s.priceIncludesVat ? (100 * (1 + s.salesVatPct / 100)) / m : 100 / m);
  const gap = s.warningFoodCostPct - s.targetFoodCostPct;
  return (
    <div className="mt-4">
      <h3 className="text-sm font-semibold">Kategori bazında kurallar</h3>
      <p className="mb-2 text-xs text-slate-500">
        Boş bırakılan kategori genel değerleri (×{s.recommendedMultiplier}, hedef %{s.targetFoodCostPct}) kullanır. Aynı adlı kategoriler tüm menülerde aynı değerleri kullanır.
        Çarpan; menüdeki tavsiye fiyatı, menüye eklerken önerilen fiyatı ve toplu fiyatlandırmadaki "Tavsiye fiyat" yöntemini etkiler.
        Hedef food cost; menüdeki renklendirmeyi, hedef fiyatı ve food cost alarmını etkiler; uyarı eşiği hedefin {gap >= 0 ? `${gap} puan üstüdür` : 'genel farkıyla kayar'}. Bütçe ve Hedefler sayfası kategori bazında gerçekleşen food cost'u bu hedeflerle karşılaştırır.
      </p>
      {names.length ? (
        <div className="overflow-x-auto rounded-lg ring-1 ring-slate-200 dark:ring-slate-800">
          <table className={tableCls}>
            <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2">Kategori</th>
              <th className="w-36 px-3 py-2 text-right">Tavsiye çarpanı</th>
              <th className="w-24 px-3 py-2 text-right" title="Tavsiye fiyatta oluşacak food cost">Tavsiyede FC</th>
              <th className="w-36 px-3 py-2 text-right">Hedef food cost</th>
              <th className="w-24 px-3 py-2 text-right">Uyarı eşiği</th>
            </tr></thead>
            <tbody>
              {names.map((n) => {
                const m = s.categoryMultipliers?.[n] ?? null;
                const t = s.categoryTargets?.[n] ?? null;
                const goal = t ?? s.targetFoodCostPct;
                const fc = Math.round(fcOf(m ?? s.recommendedMultiplier)); // gösterilen (yuvarlanmış) değerle karşılaştırılır
                return (
                  <tr key={n}>
                    <td className="font-medium">{n}{!inMenus.has(n) && <span className="ml-1 text-xs font-normal text-slate-400">(menülerde yok)</span>}</td>
                    <td><NumInput compact allowEmpty digits={2} value={m} placeholder={`genel ×${s.recommendedMultiplier}`} onChange={(x) => setIn('categoryMultipliers', n, x)} /></td>
                    <td className={clsx('text-right tabular-nums', fc > goal ? 'text-amber-600' : 'text-slate-500')} title={fc > goal ? 'Tavsiye fiyat bu kategorinin hedefini karşılamıyor' : undefined}>%{fc}</td>
                    <td><NumInput compact allowEmpty digits={1} value={t} suffix="%" placeholder={`genel ${s.targetFoodCostPct}`} onChange={(x) => setIn('categoryTargets', n, x)} /></td>
                    <td className="text-right tabular-nums text-slate-500">%{fmtPct(goal + gap)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="text-sm text-slate-500">Henüz menü kategorisi yok.</p>}
    </div>
  );
}
