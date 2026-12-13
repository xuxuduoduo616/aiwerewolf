import React from 'react';

const RedeemPanel: React.FC<{ onOpenAnnouncements: () => void }> = ({ onOpenAnnouncements }) => (
  <section className="utility-card" aria-labelledby="redeem-status">
    <h2 id="redeem-status">Not available yet</h2>
    <p>Redeem codes will open together with payments, and payments have not launched. No codes have been issued, so you are not missing anything.</p>
    <p>If someone offers to sell or give you an AI Werewolf code, it is not real.</p>
    <p>
      When codes open, we will post it in{' '}
      <button type="button" className="utility-link" onClick={onOpenAnnouncements}>Announcements</button>.
    </p>
  </section>
);

export default RedeemPanel;
