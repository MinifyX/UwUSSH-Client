import { AppLabels } from '@desktop/components/AppLabels';
import { prepareDocument } from '@desktop/lib/appearance';
import { loadNyuPoses } from '@uwusuite/design';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

// /boot.js put theme, contrast and motion on <html> already (dark by default,
// as in UwUSSH); the font and the language follow the shared settings.
prepareDocument();

// Nyu's painted poses are private: only release builds fill /nyu/ (the
// nyu-assets action in CI). Without them the app simply shows no Nyu.
void loadNyuPoses('/nyu/', { app: 'terminal' });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppLabels>
      <App />
    </AppLabels>
  </StrictMode>,
);
