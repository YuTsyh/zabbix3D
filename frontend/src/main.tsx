import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { readFontScale } from './lib/preferences';

// Restore UI font scale before first paint (1=small default, 2=medium, 3=large)
document.documentElement.dataset.fontScale = String(readFontScale());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
