import { useEffect, useState } from 'react';
import { AlertCircle, Loader2, RotateCcw, Save } from 'lucide-react';
import { clsx } from 'clsx';
import { discardAndReload, overwriteConflict, pendingSummary, saveAll, useSync, type ChangeSummary } from '../lib/sync';
import { Badge, Button, Modal, useConfirm, useToast } from './ui';

const KIND = { new: { label: 'Yeni', tone: 'green' }, update: { label: 'Güncelleme', tone: 'blue' }, delete: { label: 'Silme', tone: 'red' } } as const;

/** Bekleyen değişiklik varken sayfanın altında görünen kaydet çubuğu ve onay penceresi */
export default function SaveBar() {
  const { pending, status, error, conflict } = useSync();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [review, setReview] = useState<ChangeSummary[] | null>(null);

  const openReview = () => { if (useSync.getState().pending) setReview(pendingSummary()); };

  // değişiklikler başka yoldan kaydedilir/geri alınırsa açık özet penceresini kapat
  useEffect(() => { if (!pending && status !== 'saving') setReview(null); }, [pending, status]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); openReview(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const save = async () => {
    const ok = await saveAll();
    if (ok) { toast('Değişiklikler veritabanına kaydedildi'); setReview(null); }
    else setReview(pendingSummary());
  };

  const discard = async () => {
    if (!(await confirm(`Kaydedilmemiş ${pending} değişiklik silinsin ve son kaydedilen hale dönülsün mü?`, { title: 'Değişikliklerden vazgeç', okLabel: 'Değişiklikleri at' }))) return;
    try { await discardAndReload(); toast('Değişiklikler geri alındı'); } catch (e) { toast((e as Error).message, 'err'); }
  };

  const saving = status === 'saving';
  const groups = review ? [...new Set(review.map((r) => r.area))] : [];

  return (
    <>
      {pending > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 lg:pl-60 print:hidden">
          <div className={clsx('pointer-events-auto flex flex-wrap items-center gap-3 rounded-xl px-4 py-2.5 shadow-2xl ring-1',
            status === 'error' || status === 'conflict' ? 'bg-rose-50 ring-rose-200 dark:bg-rose-950 dark:ring-rose-900' : 'bg-white ring-slate-200 dark:bg-slate-800 dark:ring-slate-700')}>
            {status === 'error' || status === 'conflict' ? <AlertCircle className="h-4 w-4 text-rose-600" /> : <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />}
            <span className="text-sm font-medium">
              {status === 'conflict' ? `Çakışma: ${conflict?.name} başka biri tarafından değiştirildi` : status === 'error' ? `Kaydedilemedi: ${error}` : `Kaydedilmemiş ${pending} değişiklik`}
            </span>
            <Button size="sm" variant="ghost" icon={<RotateCcw className="h-3.5 w-3.5" />} disabled={saving} onClick={discard}>Vazgeç</Button>
            <Button size="sm" variant="primary" icon={saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} disabled={saving} onClick={openReview}>
              Kaydet
            </Button>
          </div>
        </div>
      )}

      <Modal open={!!review} onClose={() => !saving && setReview(null)} title="Değişiklikleri kaydet" size="lg" footer={<>
        <Button onClick={() => setReview(null)} disabled={saving}>Vazgeç</Button>
        <Button variant="primary" disabled={saving || !review?.length} onClick={save}
          icon={saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}>
          {saving ? 'Kaydediliyor…' : 'Onayla ve kaydet'}
        </Button>
      </>}>
        {status === 'error' && <p className="mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">Önceki deneme başarısız: {error}</p>}
        <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">Aşağıdaki {review?.length ?? 0} değişiklik veritabanına yazılacak ve tüm kullanıcılar için geçerli olacak. Onaylıyor musunuz?</p>
        <div className="space-y-4">
          {groups.map((g) => (
            <div key={g}>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{g}</p>
              <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200 dark:divide-slate-800 dark:ring-slate-800">
                {review!.filter((r) => r.area === g).map((r) => (
                  <li key={r.key} className="px-3 py-2 text-sm">
                    <div className="flex items-center gap-2">
                      <Badge tone={KIND[r.kind].tone}>{KIND[r.kind].label}</Badge>
                      <span className="font-medium">{r.name}</span>
                    </div>
                    {r.details.length > 0 && <DetailList details={r.details} />}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Modal>
      <Modal open={status === 'conflict' && !!conflict} onClose={() => useSync.setState({ status: 'idle' })} title="Kayıt çakışması" size="md" footer={<>
        <Button onClick={async () => { await discardAndReload(); toast('Güncel hal yüklendi; değişiklikleriniz atıldı'); }}>Değişikliklerimi at, güncel hali yükle</Button>
        <Button variant="danger" onClick={async () => { if (await overwriteConflict()) toast('Değişiklikleriniz kaydedildi (üzerine yazıldı)'); }}>Benimkini kaydet (üzerine yaz)</Button>
      </>}>
        <div className="space-y-2 text-sm">
          <p><b>{conflict?.area}: {conflict?.name}</b> kaydı, siz düzenlerken <b>{conflict?.modifiedBy ?? 'başka bir kullanıcı'}</b> tarafından
            {conflict?.modifiedAt ? <> {new Date(conflict.modifiedAt).toLocaleString('tr-TR', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}</> : null} değiştirildi.</p>
          <p className="text-slate-600 dark:text-slate-300">Kaydederseniz onun yaptığı değişiklikler sizinkilerle değiştirilir. Ne yaptığını görmek için önce güncel hali yükleyebilirsiniz (sizin kaydedilmemiş değişiklikleriniz atılır).</p>
          <p className="text-xs text-slate-500">Bu kayda kadar olan değişiklikleriniz kaydedildi; diğerleri bu karardan sonra kaydedilir.</p>
        </div>
      </Modal>
      {dialog}
    </>
  );
}

/** Değişiklik ayrıntıları: ilk 12 satır, gerisi "tümünü göster" ile açılır (hiçbir değişiklik gizli kalmaz) */
function DetailList({ details }: { details: string[] }) {
  const [all, setAll] = useState(false);
  const LIMIT = 12;
  const shown = all ? details : details.slice(0, LIMIT);
  return (
    <ul className="mt-1 space-y-0.5 pl-1 text-xs text-slate-500">
      {shown.map((d, k) => <li key={k}>• {d}</li>)}
      {details.length > LIMIT && (
        <li>
          <button type="button" className="font-medium text-brand-700 hover:underline dark:text-brand-400" onClick={() => setAll(!all)}>
            {all ? 'Daha az göster' : `+ ${details.length - LIMIT} değişiklik daha — tümünü göster`}
          </button>
        </li>
      )}
    </ul>
  );
}
