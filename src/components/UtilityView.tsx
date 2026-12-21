import React from 'react';
import { Button, Panel, Seal } from '../ui';
import type { DisplayLanguage } from '../i18n';
import type { MailAction } from '../mail/mailbox';
import type { Mailbox } from '../mail/useMailbox';
import { MENU_GROUPS, type UtilityDestination } from './UtilityMenu';
import AboutPanel from './utility/AboutPanel';
import AnnouncementsPanel from './utility/AnnouncementsPanel';
import HelpPanel from './utility/HelpPanel';
import MailPanel from './utility/MailPanel';
import RedeemPanel from './utility/RedeemPanel';
import SettingsPanel, { type VoiceControls } from './utility/SettingsPanel';
import SupportPanel from './utility/SupportPanel';
import { useEscapeKey } from './village/useEscapeKey';

/** User Center has no panel of its own: it opens the Profile page. */
export type UtilityPanelId = Exclude<UtilityDestination, 'user-center'>;

/** One quiet line under each panel title. */
export const PANEL_SUBTITLES: Record<UtilityPanelId, string> = {
  settings: 'Changes apply at once and are saved in this browser',
  announcements: 'Major news only',
  mail: 'Letters to your lodging',
  support: 'Star, join, or say hello',
  help: 'Report a problem',
  'redeem-code': 'No codes have been issued yet',
  about: 'How the AI works',
};

/** About says plainly what is not in the village yet, outside the navigation. */
export const ABOUT_LATER_LINE = 'Coming to the village later: friends and live rooms.';

const ROWS = MENU_GROUPS.flatMap(group => group.rows);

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
  /** AI voice switch and level, from the game's audio preferences. */
  voice?: VoiceControls;
}

const UtilityView: React.FC<UtilityViewProps> = ({
  destination, displayLanguage, onToggleLanguage, isGuest, accountEmail, principalId, lastMatch, mailbox,
  onSignIn, onOpenDailyCheckIn, onOpenPanel, onBack, voice,
}) => {
  const row = ROWS.find(({ id }) => id === destination);
  // Esc is "← Menu" (DESIGN §9); dialogs inside a panel claim their own Esc first.
  useEscapeKey(onBack);

  const renderPanel = () => {
    switch (destination) {
      case 'settings':
        return <SettingsPanel displayLanguage={displayLanguage} onToggleLanguage={onToggleLanguage} voice={voice} />;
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
    <main className="vm-page" aria-labelledby="utility-view-title">
      <Panel className="vm-page__sheet">
        <header className="vm-page__header">
          <Button variant="text" className="vm-page__back" aria-label="Return to utility menu" onClick={onBack} autoFocus>
            <span aria-hidden="true">←</span> Menu
          </Button>
          <div className="vm-page__title-row">
            {row && <Seal glyph={row.glyph} size="lg" />}
            <div>
              <h1 id="utility-view-title" className="vm-page__title">{row?.label}</h1>
              <p className="vm-page__subtitle">{PANEL_SUBTITLES[destination]}</p>
            </div>
          </div>
          {destination === 'about' && <p className="vm-page__later">{ABOUT_LATER_LINE}</p>}
        </header>
        <div className={destination === 'settings' ? 'vm-page__body' : 'vm-page__body utility-panel'}>{renderPanel()}</div>
      </Panel>
    </main>
  );
};

export default UtilityView;
