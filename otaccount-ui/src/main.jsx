import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './App.css';
import './voucherPolish.css';
import './quickActions.css';
import './reportShell.css';
import App from './App.jsx';
import { AuthProvider } from './context/AuthContext';
import { DataProvider } from './context/DataContext';
import { MessageBoxProvider } from './context/MessageBoxContext';
import { PermissionsProvider } from './context/PermissionsContext';

// A tab can stay open across a deploy. The new service worker claims it (skipWaiting +
// clientsClaim), but the running page still points at the previous build's hashed
// CSS/JS. Reload once when control changes so it fetches the current index.html
// instead of requesting files the build has already deleted.
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
}

createRoot(document.getElementById('root')).render(
  <AuthProvider>
    <DataProvider>
      <PermissionsProvider>
        <MessageBoxProvider>
          <App />
        </MessageBoxProvider>
      </PermissionsProvider>
    </DataProvider>
  </AuthProvider>,
);
