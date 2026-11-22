import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { ToastProvider } from './components/ui';
import DataGate from './components/DataGate';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <ToastProvider>
        <DataGate>
          <App />
        </DataGate>
      </ToastProvider>
    </HashRouter>
  </React.StrictMode>,
);
