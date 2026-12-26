// Design tokens first, so every stylesheet imported below can read them.
import './styles/tokens.css';
import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import DisplayBrightness from './settings/DisplayBrightness';
import { startDisplaySettings } from './settings/displaySettings';
import { startWebFonts } from './webFonts';
import '../index.css';

startWebFonts();
startDisplaySettings();

/** Owner-only views stand apart from the game so no match logic runs behind them. */
const TicketInbox = lazy(() => import('./owner/TicketInbox'));
const AnalyticsDashboard = lazy(() => import('./owner/AnalyticsDashboard'));
const ownerRoute = (): 'tickets' | 'analytics' | null => {
  if (/^#\/tickets(\/|$)/.test(window.location.hash)) return 'tickets';
  if (/^#\/analytics(\/|$)/.test(window.location.hash)) return 'analytics';
  return null;
};
const activeOwnerRoute = ownerRoute();
window.addEventListener('hashchange', () => { if (ownerRoute() !== activeOwnerRoute) window.location.reload(); });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <div className="app-layer">
      {activeOwnerRoute === 'tickets'
        ? <Suspense fallback={null}><TicketInbox /></Suspense>
        : activeOwnerRoute === 'analytics'
          ? <Suspense fallback={null}><AnalyticsDashboard /></Suspense>
          : <App />}
    </div>
    <DisplayBrightness />
  </React.StrictMode>,
);
