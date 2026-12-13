import React from 'react';
import { Github, Mail, Star } from 'lucide-react';

export const REPOSITORY_URL = 'https://github.com/xuxuduoduo616/aiwerewolf';
export const AUTHOR_URL = 'https://github.com/xuxuduoduo616';
export const CONTACT_EMAIL = 'xuxuduoduo616@gmail.com';
export const contactLink = (topic: 'Join the Team' | 'Contact'): string =>
  `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`AI Werewolf – ${topic}`)}`;

const SupportPanel: React.FC<{ onOpenHelp: () => void }> = ({ onOpenHelp }) => (
  <>
    <section className="utility-card" aria-labelledby="support-star">
      <h2 id="support-star">Star the project</h2>
      <p>If you enjoy AI Werewolf, a GitHub star is the best way to support it. Stars help other players and developers find the project.</p>
      <div className="utility-actions">
        <a className="app-primary-button" href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer"><Star aria-hidden="true" />Star on GitHub</a>
        <a className="app-secondary-button" href={AUTHOR_URL} target="_blank" rel="noopener noreferrer"><Github aria-hidden="true" />Author’s GitHub</a>
      </div>
    </section>
    <section className="utility-card" aria-labelledby="support-contact">
      <h2 id="support-contact">Join the team or say hello</h2>
      <p>To work on the game, write with a few lines about what you do and what you would like to change. Other messages are welcome too.</p>
      <p><a className="utility-link" href={contactLink('Contact')}>{CONTACT_EMAIL}</a></p>
      <div className="utility-actions">
        <a className="app-secondary-button" href={contactLink('Join the Team')}><Mail aria-hidden="true" />Join the team</a>
        <a className="app-secondary-button" href={contactLink('Contact')}><Mail aria-hidden="true" />Contact the author</a>
      </div>
    </section>
    <p className="utility-note">
      Found a bug? <button type="button" className="utility-link" onClick={onOpenHelp}>Send a ticket through Help</button> so it gets a reference number.
    </p>
  </>
);

export default SupportPanel;
