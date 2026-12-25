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

/** The owner's ticket inbox. It stands apart from the game, so the game is not started behind it. */
const TicketInbox = lazy(() => import('./owner/TicketInbox'));
const isTicketRoute = () => /^#\/tickets(\/|$)/.test(window.location.hash);
const showsTickets = isTicketRoute();
window.addEventListener('hashchange', () => { if (isTicketRoute() !== showsTickets) window.location.reload(); });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <div className="app-layer">
      {showsTickets ? <Suspense fallback={null}><TicketInbox /></Suspense> : <App />}
    </div>
    <DisplayBrightness />
  </React.StrictMode>,
);
