import React, { useRef } from 'react';
import { Drawer, Seal } from '../ui';
// Type only: a value import would pull lobby-features.css into the entry bundle.
import type { LobbyFeatureMenuItemId } from './LobbyFeatureMenu';
import '../styles/village/menu.css';

export type UtilityDestination = LobbyFeatureMenuItemId;

/** Stable ids and order, the same as the older lobby feature menu. */
const DESTINATION_IDS = [
  'settings', 'announcements', 'mail', 'support', 'help', 'user-center', 'redeem-code', 'about',
] as const satisfies readonly UtilityDestination[];
export const UTILITY_DESTINATIONS: readonly { id: UtilityDestination }[] = DESTINATION_IDS.map(id => ({ id }));

export const isUtilityDestination = (value: string): value is UtilityDestination =>
  UTILITY_DESTINATIONS.some(destination => destination.id === value);

export interface MenuRow {
  id: UtilityDestination;
  /** Accessible name; e2e and players find rows by it. */
  label: string;
  glyph: string;
  line: string;
}

export interface MenuGroup {
  id: 'settings' | 'notices' | 'help';
  title: string;
  rows: readonly MenuRow[];
}

export const MENU_GROUPS: readonly MenuGroup[] = [
  {
    id: 'settings',
    title: 'Settings',
    rows: [{ id: 'settings', label: 'Settings', glyph: '设', line: 'Text size, motion, sound, village time, language' }],
  },
  {
    id: 'notices',
    title: 'Notices',
    rows: [
      { id: 'announcements', label: 'Announcements', glyph: '告', line: 'News posted at the village gate' },
      { id: 'mail', label: 'Mail', glyph: '信', line: 'Letters to your lodging' },
    ],
  },
  {
    id: 'help',
    title: 'Help & account',
    rows: [
      { id: 'help', label: 'Help', glyph: '问', line: 'Report a problem and get a reference' },
      { id: 'support', label: 'Support', glyph: '助', line: 'Star the project or write to the author' },
      { id: 'redeem-code', label: 'Redeem Code', glyph: '兑', line: 'No codes have been issued yet' },
      { id: 'user-center', label: 'User Center', glyph: '籍', line: 'Your account, wardrobe and records' },
      { id: 'about', label: 'About', glyph: '记', line: 'How the rules and the AI share the work' },
    ],
  },
];

/**
 * "How to play" opens the Village Folk rules scroll: a navigation, not a menu
 * panel, so it is not a UtilityDestination. Shown when the host passes
 * onOpenHowToPlay, as the first row of "Help & account".
 */
export const HOW_TO_PLAY_ROW = { label: 'How to play', glyph: '规', line: 'The rules, one scroll in Village Folk' } as const;

export const GUEST_MAIL_REASON = 'Sign in to receive letters';

/** Why a row cannot be used right now, or null when it can. */
export const menuRowUnavailableReason = (id: UtilityDestination, isGuest: boolean): string | null =>
  id === 'mail' && isGuest ? GUEST_MAIL_REASON : null;

/** The sub line under a row, adjusted for who is looking. */
export const menuRowLine = (row: MenuRow, isGuest: boolean): string => {
  const reason = menuRowUnavailableReason(row.id, isGuest);
  if (reason) return reason;
  if (row.id === 'user-center' && isGuest) return 'Sign in to keep your account and records';
  return row.line;
};

interface UtilityMenuProps {
  open: boolean;
  onSelect: (destination: UtilityDestination) => void;
  onClose: () => void;
  unreadMail?: number;
  isGuest?: boolean;
  /** The HUD Menu button: focus returns here when the drawer closes. */
  returnFocusRef?: React.RefObject<HTMLElement>;
  /** Passed to the Drawer: false while the close is a jump to a panel. */
  shouldReturnFocus?: () => boolean;
  /** Opens the How to play scroll; the row only shows when this is given. */
  onOpenHowToPlay?: () => void;
  /** The row focused on open: the sheet the player is coming back from. Defaults to Settings. */
  focusRowId?: UtilityDestination;
}

/** The menu: a right-edge paper drawer over the still village, rows in three groups. */
const UtilityMenu: React.FC<UtilityMenuProps> = ({
  open, onSelect, onClose, unreadMail = 0, isGuest = false, returnFocusRef, shouldReturnFocus, onOpenHowToPlay,
  focusRowId = 'settings',
}) => {
  const firstRowRef = useRef<HTMLButtonElement>(null);
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Menu"
      closeLabel="Close utility menu"
      returnFocusRef={returnFocusRef}
      initialFocusRef={firstRowRef}
      shouldReturnFocus={shouldReturnFocus}
      className="vm-drawer"
    >
      <nav className="vm-menu" aria-label="Utility menu destinations">
        {MENU_GROUPS.map(group => (
          <section key={group.id} className="vm-menu__group" aria-labelledby={`vm-group-${group.id}`}>
            <h3 id={`vm-group-${group.id}`} className="vm-menu__group-title">{group.title}</h3>
            <ul className="vm-menu__rows">
              {group.id === 'help' && onOpenHowToPlay && (
                <li>
                  <button type="button" className="vm-row" aria-describedby="vm-row-line-how-to-play" onClick={onOpenHowToPlay}>
                    <Seal glyph={HOW_TO_PLAY_ROW.glyph} tone="paper" className="vm-row__seal" />
                    <span className="vm-row__text">
                      <span className="vm-row__label">{HOW_TO_PLAY_ROW.label}</span>
                      <span id="vm-row-line-how-to-play" className="vm-row__line" aria-hidden="true">{HOW_TO_PLAY_ROW.line}</span>
                    </span>
                  </button>
                </li>
              )}
              {group.rows.map(row => {
                const disabled = menuRowUnavailableReason(row.id, isGuest) !== null;
                const unread = row.id === 'mail' && !disabled && unreadMail > 0 ? unreadMail : 0;
                const lineId = `vm-row-line-${row.id}`;
                return (
                  <li key={row.id}>
                    <button
                      ref={row.id === focusRowId ? firstRowRef : undefined}
                      type="button"
                      className="vm-row"
                      disabled={disabled}
                      aria-describedby={lineId}
                      onClick={() => onSelect(row.id)}
                    >
                      <Seal glyph={row.glyph} tone="paper" className="vm-row__seal" />
                      <span className="vm-row__text">
                        <span className="vm-row__label">
                          {row.label}
                          {unread > 0 && (
                            <>
                              <span className="vm-row__dot" aria-hidden="true" />
                              {' '}
                              <span className="vm-row__count">{unread} unread</span>
                            </>
                          )}
                        </span>
                        <span id={lineId} className="vm-row__line" aria-hidden="true">{menuRowLine(row, isGuest)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </nav>
    </Drawer>
  );
};

export default UtilityMenu;
