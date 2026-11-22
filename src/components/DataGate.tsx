import { useEffect, useState, type ReactNode } from 'react';
import { ChefHat, DatabaseZap, Loader2, RefreshCw } from 'lucide-react';
import { loadFromServer, startSync } from '../lib/sync';
import { Button } from './ui';

/** Veritabanından veri yüklenene kadar uygulamayı bekletir */
export default function DataGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');

  const load = async () => {
    setState('loading');
    try {
      await loadFromServer();
      startSync();
      setState('ready');
    } catch (e) {
      setError((e as Error).message);
      setState('error');
    }
  };

  useEffect(() => { void load(); }, []);

  if (state === 'ready') return <>{children}</>;
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-md text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-white"><ChefHat className="h-6 w-6" /></div>
        {state === 'loading' ? (
          <p className="flex items-center justify-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Veriler veritabanından yükleniyor…</p>
        ) : (
          <>
            <p className="flex items-center justify-center gap-2 font-semibold text-rose-600"><DatabaseZap className="h-5 w-5" /> Veriler yüklenemedi</p>
            <p className="mt-2 rounded-lg bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{error}</p>
            <p className="mt-3 text-sm text-slate-500">API sunucusunun çalıştığını (<code>npm run dev</code> veya <code>npm start</code>) ve <code>.env</code> dosyasındaki veritabanı ayarlarını kontrol edin.</p>
            <Button className="mt-4" variant="primary" icon={<RefreshCw className="h-4 w-4" />} onClick={load}>Tekrar dene</Button>
          </>
        )}
      </div>
    </div>
  );
}
