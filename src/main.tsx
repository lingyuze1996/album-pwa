import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import LoginWrapper from './components/Login';
import I18nProvider from './i18n/I18nProvider';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <LoginWrapper>
        {({ user, onSignOut }) => <App user={user} onSignOut={onSignOut} />}
      </LoginWrapper>
    </I18nProvider>
  </StrictMode>
);

// Phase 2: Service worker registration stays disabled in Phase 1 for easier testing.
