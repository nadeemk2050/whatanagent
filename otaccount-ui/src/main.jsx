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
