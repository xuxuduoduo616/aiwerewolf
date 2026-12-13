import React from 'react';
import { ArrowLeft } from 'lucide-react';
import type { DisplayLanguage } from '../i18n';
import type { MailAction } from '../mail/mailbox';
import type { Mailbox } from '../mail/useMailbox';
import { UTILITY_DESTINATIONS, type UtilityDestination } from './UtilityMenu';
import AboutPanel from './utility/AboutPanel';
import AnnouncementsPanel from './utility/AnnouncementsPanel';
import HelpPanel from './utility/HelpPanel';
import MailPanel from './utility/MailPanel';
import RedeemPanel from './utility/RedeemPanel';
import SettingsPanel from './utility/SettingsPanel';
import SupportPanel from './utility/SupportPanel';

/** User Center has no panel of its own: it opens the Profile page. */
export type UtilityPanelId = Exclude<UtilityDestination, 'user-center'>;

const KICKERS: Record<UtilityPanelId, string> = {
  settings: 'Display and language',
  announcements: 'Major news only',
  mail: 'Account notices',
  support: 'Star, join, or say hello',
  help: 'Report a problem',
  'redeem-code': 'Coming later',
  about: 'How the AI works',
};

interface UtilityViewProps {
  destination: UtilityPanelId;
  displayLanguage: DisplayLanguage;
  onToggleLanguage: () => void;
  isGuest: boolean;
  accountEmail: string;
  principalId: string;
  lastMatch: string | null;
  mailbox: Mailbox;
  onSignIn: () => void;
  onOpenDailyCheckIn: () => void;
  onOpenPanel: (panel: UtilityPanelId) => void;
  onBack: () => void;
}

const UtilityView: React.FC<UtilityViewProps> = ({
  destination, displayLanguage, onToggleLanguage, isGuest, accountEmail, principalId, lastMatch, mailbox,
  onSignIn, onOpenDailyCheckIn, onOpenPanel, onBack,
}) => {
  const item = UTILITY_DESTINATIONS.find(({ id }) => id === destination);
  const Icon = item?.Icon;

  const renderPanel = () => {
    switch (destination) {
      case 'settings':
        return <SettingsPanel displayLanguage={displayLanguage} onToggleLanguage={onToggleLanguage} />;
      case 'announcements':
        return <AnnouncementsPanel />;
      case 'mail':
        return (
          <MailPanel
            mailbox={mailbox}
            isGuest={isGuest}
            onSignIn={onSignIn}
            onAction={(action: MailAction) => (action === 'daily-check-in' ? onOpenDailyCheckIn() : onOpenPanel(action))}
          />
        );
      case 'support':
        return <SupportPanel onOpenHelp={() => onOpenPanel('help')} />;
      case 'help':
        return (
          <HelpPanel
            isGuest={isGuest}
            email={accountEmail}
            owner={principalId}
            lastMatch={lastMatch}
            language={displayLanguage}
            onOpenAbout={() => onOpenPanel('about')}
          />
        );
      case 'redeem-code':
        return <RedeemPanel onOpenAnnouncements={() => onOpenPanel('announcements')} />;
      case 'about':
        return <AboutPanel onOpenHelp={() => onOpenPanel('help')} />;
    }
  };

  return (
    <main className="utility-page utility-detail" aria-labelledby="utility-view-title">
      <header className="app-page-header">
        <button className="app-page-back" type="button" onClick={onBack} aria-label="Return to utility menu" autoFocus>
          <ArrowLeft aria-hidden="true" />
          <span>Back</span>
        </button>
        <div>
          <p className="app-page-kicker">{KICKERS[destination]}</p>
          <h1 id="utility-view-title">{item?.label}</h1>
        </div>
        {Icon && <Icon aria-hidden="true" />}
      </header>
      <div className="utility-panel">{renderPanel()}</div>
    </main>
  );
};

export default UtilityView;
