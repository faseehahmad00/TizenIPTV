import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/themes.css';
import App from './App.jsx';
import './styles/global.css';
import { showTheme, getSavedTheme } from './theme/themes';

// Before the first render, so the app never flashes the default colors
showTheme(getSavedTheme());

const rootEl = document.getElementById('root');
if (!rootEl) {
  document.body.innerHTML = '<div class="boot-error">Failed to start: #root missing</div>';
} else {
  try {
    ReactDOM.createRoot(rootEl).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );
  } catch (err) {
    rootEl.innerHTML =
      '<div class="boot-error">App error: ' +
      String(err && err.message ? err.message : err) +
      '</div>';
  }
}
