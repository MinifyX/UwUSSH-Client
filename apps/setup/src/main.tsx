import { applyAppearance, loadNyuPoses, resolveAppearance } from '@uwusuite/design';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

document.documentElement.lang = navigator.language.toLowerCase().startsWith('de') ? 'de' : 'en';
// Installers are always light (the package's docs/window.md); contrast and motion follow the system.
applyAppearance(resolveAppearance({ theme: 'light' }));
// Nyu's painted poses are private: only release builds fill /nyu/ (the
// nyu-assets action in CI). Without them the app simply shows no Nyu.
void loadNyuPoses('/nyu/', { app: 'terminal' });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
