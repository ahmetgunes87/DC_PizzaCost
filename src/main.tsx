import React, { type ReactNode } from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { ToastProvider } from './components/ui';
import DataGate from './components/DataGate';
import AuthGate from './components/AuthGate';
import { useAuth } from './lib/auth';
import './index.css';

/** Kullanıcı değişince (çıkış → başka kullanıcıyla giriş) veriyi baştan yükler */
function PerUser({ children }: { children: ReactNode }) {
  const userId = useAuth((s) => s.user?.id);
  return <DataGate key={userId}>{children}</DataGate>;
}

/**
 * Site açılışta Genel Bakış ile başlar: tarayıcı / ana ekran uygulaması son açık sayfanın adresini
 * hatırlasa da yeni açılışta oraya gidilmez. Sayfa yenilendiyse, uygulama içinden yeni sekmede
 * açıldıysa veya yazdırılabilir reçete kartıysa adres korunur.
 */
function startAtOverview() {
  const nav = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (nav?.type === 'reload' || nav?.type === 'back_forward') return;
  try { sessionStorage.removeItem('historyNav.max'); } catch { /* gizli mod */ } // yeni açılışta ileride sayfa yok
  const h = window.location.hash;
  if (!h || h === '#/' || h.startsWith('#/kart/')) return;
  try { if (document.referrer && new URL(document.referrer).origin === window.location.origin) return; } catch { /* geçersiz referrer */ }
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/`);
}
startAtOverview();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <ToastProvider>
        <AuthGate>
          <PerUser>
            <App />
          </PerUser>
        </AuthGate>
      </ToastProvider>
    </HashRouter>
  </React.StrictMode>,
);

// ana ekrana eklenebilir uygulama (PWA): yalnızca derlenmiş sürümde ve güvenli bağlamda
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}
