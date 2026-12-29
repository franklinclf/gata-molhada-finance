import { render } from 'preact';
import { App } from './App.tsx';
import { migrateStorage } from './storage.ts';
import { installTooltip } from './tooltip.ts';
import { applyTheme } from './theme.ts';
import './styles.css';

// Before anything reads a preference.
try {
  migrateStorage(localStorage);
} catch {
  // Storage can be blocked; there is nothing to move then.
}
applyTheme();
installTooltip();
render(<App />, document.getElementById('app')!);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
