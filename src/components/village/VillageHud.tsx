import React from 'react';
import { Menu, Moon, Sun } from 'lucide-react';
import type { VillageTime } from '../../settings/displaySettings';
import { IconButton, Seal } from '../../ui';
import '../../styles/village/hud.css';

export interface VillageHudProps {
  villageTime: VillageTime;
  onHome: () => void;
  onToggleVillageTime: () => void;
  onOpenMenu: () => void;
  /** Focus returns here when the menu closes. */
  menuRef?: React.Ref<HTMLButtonElement>;
  hasUnreadMail?: boolean;
}

/** "Switch to day" at night, "Switch to night" by day: the label says what the press does. */
export const villageTimeLabel = (time: VillageTime) => (time === 'night' ? 'Switch to day' : 'Switch to night');

export const HUD_UNREAD_NOTE_ID = 'vhud-unread-note';

/**
 * The edge HUD every shell view shares: the wolf seal and wordmark top left
 * (home), the village time and the menu top right. No band, no rail; the
 * painting shows through. Hook-free: GlobalShell passes everything in.
 */
const VillageHud: React.FC<VillageHudProps> = ({
  villageTime,
  onHome,
  onToggleVillageTime,
  onOpenMenu,
  menuRef,
  hasUnreadMail = false,
}) => (
  <header className="vhud">
    <button type="button" className="vhud-brand" onClick={onHome}>
      <Seal glyph="狼" shape="round" tone="ink" size="md" />
      <span className="vhud-brand__name">AI Werewolf</span>
    </button>
    <div className="vhud-actions">
      <IconButton label={villageTimeLabel(villageTime)} onClick={onToggleVillageTime} className="vhud-time">
        {villageTime === 'night' ? <Sun /> : <Moon />}
      </IconButton>
      <IconButton
        ref={menuRef}
        label="Menu"
        aria-haspopup="dialog"
        aria-describedby={hasUnreadMail ? HUD_UNREAD_NOTE_ID : undefined}
        onClick={onOpenMenu}
        className="vhud-menu"
        data-unread={hasUnreadMail ? 'true' : undefined}
      >
        <Menu />
      </IconButton>
      {hasUnreadMail && <span id={HUD_UNREAD_NOTE_ID} className="vhud-unread-note">Unread letters</span>}
    </div>
  </header>
);

export default VillageHud;
