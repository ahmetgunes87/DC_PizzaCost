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
