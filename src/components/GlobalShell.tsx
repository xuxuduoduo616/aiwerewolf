import React from 'react';
import InkWorldBackdrop from '../scene/InkWorldBackdrop';
import type { InkSceneId } from '../scene/inkSceneConfig';
import {
  getDisplaySettings,
  updateDisplaySettings,
  useDisplaySettings,
  type VillageTime,
} from '../settings/displaySettings';
import VillageHud from './village/VillageHud';
import '../styles/mobile-shell.css';
import '../styles/app-integration.css';
import '../styles/lobby-refinement.css';
import '../styles/utility.css';
import '../styles/village/hud.css';

export type ShellView = 'home' | 'friends' | 'wolfvillage' | 'shop' | 'profile';

interface Props {
  activeView: ShellView;
  onNavigate: (view: ShellView) => void;
  children: React.ReactNode;
  /** When true, renders full-screen (no shell chrome). Used for LOGIN. */
  fullscreen?: boolean;
  /** Active ink-wash world backdrop scene for the current page. */
  sceneId?: InkSceneId;
  /** Wallet balances; the HUD no longer shows them (the shop and lodging do). */
  coins?: number;
  coupons?: number;
  crystals?: number;
  onOpenUtilityMenu: () => void;
  utilityTriggerRef?: React.RefObject<HTMLButtonElement>;
  hasUnreadMail?: boolean;
}

/** Classes of the shell root. `wol-shell` stays: shop and profile rules hang off it. */
export const SHELL_CLASS = 'wol-shell wol-shell--refined wol-shell--hud';

/** Flips Village Night and Village Day (the HUD time button). */
export const toggleVillageTime = (): void =>
  updateDisplaySettings({ time: getDisplaySettings().time === 'night' ? 'day' : 'night' });

type ShellFrameProps = Omit<Props, 'fullscreen' | 'coins' | 'coupons' | 'crystals'> & { villageTime: VillageTime };

/** The shell without hooks, so tests can read its tree. */
export const ShellFrame: React.FC<ShellFrameProps> = ({
  activeView,
  onNavigate,
  children,
  sceneId = 'lobby',
  onOpenUtilityMenu,
  utilityTriggerRef,
  hasUnreadMail,
  villageTime,
}) => (
  <div className={SHELL_CLASS} data-shell-view={activeView}>
    <InkWorldBackdrop sceneId={sceneId} />
    <VillageHud
      villageTime={villageTime}
      onHome={() => onNavigate('home')}
      onToggleVillageTime={toggleVillageTime}
      onOpenMenu={onOpenUtilityMenu}
      menuRef={utilityTriggerRef}
      hasUnreadMail={hasUnreadMail}
    />
    <main className="wol-shell-content" id="shell-content">
      {children}
    </main>
  </div>
);

/**
 * The application shell in HUD mode: the painting full-bleed, the edge HUD on
 * top, no rail and no bottom nav. Navigation is the HUD brand (home), each
 * view's own "← Village" back, and Esc.
 */
const GlobalShell: React.FC<Props> = ({ fullscreen, coins: _coins, coupons: _coupons, crystals: _crystals, ...rest }) => {
  const { time } = useDisplaySettings();
  if (fullscreen) return <>{rest.children}</>;
  return <ShellFrame {...rest} villageTime={time} />;
};

export default GlobalShell;
