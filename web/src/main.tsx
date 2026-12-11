// AttendSure Web - Application Entry Point
// File: D:\AttendSure\web\src\main.tsx

/**
 * AttendSure - Instant-Mount Application Entry Point
 * File: web/src/main.tsx
 */

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// Mount React immediately on Frame 1 (static multi-size favicons load directly from index.html)
const rootElement = document.getElementById('root');
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

if (typeof window !== 'undefined') {
  const isDesktopApp =
    window.location.protocol === 'app:' || Boolean(window.attendSureDesktop?.isDesktopApp);

  if (!isDesktopApp && 'serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        // Non-blocking fallback when service workers are unavailable
      });
    });
  }
}
