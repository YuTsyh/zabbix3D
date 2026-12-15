import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (import.meta.env.VITE_APP_TITLE?.trim()) document.title = import.meta.env.VITE_APP_TITLE.trim();

// Restore UI font scale before first paint (1=small default, 2=medium, 3=large)
(() => {
  const saved = localStorage.getItem('ui_font_scale');
  const scale = saved === '2' || saved === '3' ? saved : '1';
  document.documentElement.setAttribute('data-font-scale', scale);
})();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
