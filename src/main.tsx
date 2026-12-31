import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

const rootEl = document.getElementById('root');

if (!rootEl) {
  throw new Error('Could not find #root mount element in index.html.');
}

function renderFatalBootError(err: unknown): void {
  if (rootEl && rootEl.childElementCount === 0) {
    const message =
      err instanceof Error ? `${err.name}: ${err.message}` : String(err || 'Unknown startup error');
    const wrapper = document.createElement('div');
    wrapper.style.cssText =
      'min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#FEFCE8;color:#1F2937;font-family:system-ui,sans-serif;';
    const card = document.createElement('div');
    card.style.cssText =
      'max-width:560px;width:100%;background:#FFFBEB;border:1px solid #EAB308;border-radius:16px;padding:24px;';
    const heading = document.createElement('h1');
    heading.style.cssText = 'margin:0 0 8px;font-size:20px;font-weight:700;';
    heading.textContent = 'MBT Studio failed to start';
    const box = document.createElement('pre');
    box.style.cssText =
      'margin:12px 0 0;padding:12px;border-radius:10px;background:#FEF2F2;border:1px solid #FCA5A5;color:#7F1D1D;font-size:12px;white-space:pre-wrap;word-break:break-word;';
    box.textContent = message;
    card.appendChild(heading);
    card.appendChild(box);
    wrapper.appendChild(card);
    rootEl.appendChild(wrapper);
  }
}

window.addEventListener('error', (event) => {
  if (rootEl.childElementCount === 0) {
    renderFatalBootError(event.error ?? event.message);
  }
});

window.addEventListener('unhandledrejection', (event) => {
  if (rootEl.childElementCount === 0) {
    renderFatalBootError(event.reason);
  }
});

try {
  createRoot(rootEl).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>
  );
} catch (err) {
  renderFatalBootError(err);
}
