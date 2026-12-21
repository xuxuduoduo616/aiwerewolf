import { useEffect } from 'react';

/**
 * While a village place is open (it renders into document.body), the app
 * underneath is made inert, so Tab and Shift+Tab stay inside the panel and the
 * shell controls under the scrim cannot be reached. Renders nothing.
 */
const InertBackground = () => {
  useEffect(() => {
    const root = document.getElementById('root');
    if (!root || root.hasAttribute('inert')) return undefined;
    root.setAttribute('inert', '');
    return () => root.removeAttribute('inert');
  }, []);
  return null;
};

export default InertBackground;
