import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, ExternalLink, Printer, QrCode, RefreshCw } from 'lucide-react';
import { useStore } from '../store';
import { useCan } from '../lib/auth';
import { PhotoPicker } from '../components/RecipeCardEditor';
import { Button, Card, Field, Input, NumInput, PageHeader, Textarea, Toggle, useConfirm, useToast } from '../components/ui';
import type { QrMenuSettings } from '../types';

const newToken = () => (crypto.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/-/g, '').slice(0, 20);
const DEFAULT: QrMenuSettings = { enabled: false, token: '', menuIds: [], title: '', color: '#ea580c', showImages: true, showAllergens: true, showCalories: true, english: true };

function QrSvg({ text, size = 160 }: { text: string; size?: number }) {
  const [svg, setSvg] = useState('');
  useEffect(() => { QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', width: size }).then(setSvg).catch(() => setSvg('')); }, [text, size]);
  // qrcode kütüphanesinin ürettiği SVG (kullanıcı girdisi değil, yalnızca adres kodlanır)
  return <div style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Dijital (QR) menü ayarları ve masa QR kodları */
export default function QrMenuPage() {
  const settings = useStore((s) => s.settings);
  const menus = useStore((s) => s.menus);
  const canEdit = useCan('settings');
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const q: QrMenuSettings = { ...DEFAULT, title: settings.businessName || '', ...(settings.qrMenu ?? {}) };
  const set = (p: Partial<QrMenuSettings>) => useStore.getState().updateSettings({ qrMenu: { ...q, ...p } });
  const [tables, setTables] = useState<number | null>(10);
  const [menuId, setMenuId] = useState('');
  const shownMenus = menus.filter((m) => !q.menuIds.length || q.menuIds.includes(m.id));
  const target = menuId && shownMenus.some((m) => m.id === menuId) ? menuId : shownMenus[0]?.id ?? '';
  const url = useMemo(() => (q.token ? `${window.location.origin}/qr/${q.token}/${target}` : ''), [q.token, target]);
  const saved = settings.qrMenu?.enabled && settings.qrMenu?.token;

  return (
    <div>
      <PageHeader title="Dijital Menü (QR)" subtitle="Müşteriler QR kodu okutunca güncel menüyü telefonda görür. Maliyet, tedarikçi ve reçete bilgisi asla gösterilmez; pasif ve menüde gizli ürünler ile fiyatı girilmemiş ürünler çıkmaz."
        actions={saved && url ? <>
          <Button keepEnabled icon={<Copy className="h-4 w-4" />} onClick={() => { void navigator.clipboard?.writeText(url); toast('Bağlantı kopyalandı'); }}>Bağlantıyı kopyala</Button>
          <a href={url} target="_blank" rel="noreferrer"><Button keepEnabled icon={<ExternalLink className="h-4 w-4" />}>Menüyü aç</Button></a>
        </> : undefined} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] print:block">
        <div className="space-y-4 print:hidden">
          <Card title="Yayın">
            <div className="space-y-3">
              <Toggle checked={q.enabled} label={q.enabled ? 'Dijital menü yayında' : 'Dijital menü kapalı'}
                onChange={(v) => set({ enabled: v, token: q.token || newToken() })} />
              {q.enabled && !saved && <p className="text-xs text-amber-700 dark:text-amber-400">Yayına almak için alttaki <b>Kaydet</b> ile onaylayın.</p>}
              {q.token && <div className="flex items-center gap-2">
                <Input readOnly keepEnabled value={url} className="flex-1 font-mono text-xs" />
                {canEdit && <Button size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={async () => {
                  if (await confirm('Bağlantı yenilensin mi? Basılmış eski QR kodları çalışmaz; yenilerini yazdırmanız gerekir.')) set({ token: newToken() });
                }}>Yenile</Button>}
              </div>}
              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">Gösterilecek menüler</p>
                <div className="flex flex-wrap gap-3">
                  {menus.map((m) => (
                    <label key={m.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" disabled={!canEdit} checked={!q.menuIds.length || q.menuIds.includes(m.id)}
                        onChange={(e) => {
                          const cur = q.menuIds.length ? q.menuIds : menus.map((x) => x.id);
                          const next = e.target.checked ? [...new Set([...cur, m.id])] : cur.filter((x) => x !== m.id);
                          set({ menuIds: next.length === menus.length ? [] : next });
                        }} />{m.name}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </Card>
          <Card title="Görünüm">
            <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
              <div className="space-y-3">
                <Field label="Başlık"><Input value={q.title} onChange={(e) => set({ title: e.target.value })} placeholder="İşletme adı" /></Field>
                <Field label="Renk"><div className="flex items-center gap-2"><input type="color" disabled={!canEdit} value={q.color} onChange={(e) => set({ color: e.target.value })} className="h-9 w-14 rounded" /><span className="font-mono text-xs text-slate-500">{q.color}</span></div></Field>
              </div>
              <Field label="Logo"><PhotoPicker url={q.logoUrl} label="Logo yükle" onChange={(logoUrl) => set({ logoUrl })} /></Field>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <Toggle checked={q.showImages !== false} onChange={(v) => set({ showImages: v })} label="Ürün fotoğrafları" />
              <Toggle checked={q.showAllergens !== false} onChange={(v) => set({ showAllergens: v })} label="Alerjenler" />
              <Toggle checked={q.showCalories !== false} onChange={(v) => set({ showCalories: v })} label="Kalori" />
              <Toggle checked={q.english !== false} onChange={(v) => set({ english: v })} label="İngilizce seçeneği" />
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Alt not"><Textarea rows={2} value={q.footer ?? ''} onChange={(e) => set({ footer: e.target.value })} placeholder="ör. Fiyatlara KDV dahildir" /></Field>
              <Field label="Alt not (İngilizce)"><Textarea rows={2} value={q.footerEn ?? ''} onChange={(e) => set({ footerEn: e.target.value })} placeholder="ör. Prices include VAT" /></Field>
            </div>
            <p className="mt-3 text-xs text-slate-500">Ürün açıklaması, İngilizce ad ve fotoğraf ürün sayfasındaki <b>Hazırlanış ve servis</b> ile <b>Fotoğraf</b> kartlarından girilir.</p>
          </Card>
        </div>

        <Card title={<span className="flex items-center gap-2"><QrCode className="h-4 w-4" /> QR kodları</span>} className="print:shadow-none print:ring-0"
          actions={saved ? <Button size="sm" keepEnabled icon={<Printer className="h-3.5 w-3.5" />} onClick={() => window.print()}>Yazdır</Button> : undefined}>
          {!saved ? <p className="text-sm text-slate-500">Dijital menüyü yayına alıp kaydedince QR kodları burada oluşur.</p> : (
            <>
              <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
                {shownMenus.length > 1 && <Field label="Menü"><select className="h-9 rounded-lg border-0 bg-white px-2 text-sm ring-1 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700" value={target} onChange={(e) => setMenuId(e.target.value)}>{shownMenus.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>}
                <Field label="Masa sayısı" hint="0 = masa numarasız tek QR"><NumInput keepEnabled allowEmpty digits={0} value={tables} onChange={(v) => setTables(v === null ? null : Math.max(0, Math.min(200, Math.round(v))))} className="w-28" /></Field>
              </div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 print:grid-cols-3">
                {(tables ? Array.from({ length: tables }, (_, k) => k + 1) : [0]).map((n) => (
                  <div key={n} className="flex break-inside-avoid flex-col items-center rounded-xl p-3 ring-1 ring-slate-200 dark:ring-slate-700 print:ring-slate-300">
                    <p className="mb-1 text-sm font-semibold">{q.title || 'Menü'}</p>
                    <div className="rounded bg-white p-1"><QrSvg text={n ? `${url}?masa=${n}` : url} size={140} /></div>
                    <p className="mt-1 text-xs text-slate-500">{n ? `Masa ${n}` : 'Menü için okutun'}</p>
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>
      </div>
      {dialog}
    </div>
  );
}
