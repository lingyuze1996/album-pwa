import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import LoginWrapper from './components/Login';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LoginWrapper>
      {({ user, onSignOut }) => <App user={user} onSignOut={onSignOut} />}
    </LoginWrapper>
  </StrictMode>
);

// Phase 2: Service worker registration stays disabled in Phase 1 for easier testing.
