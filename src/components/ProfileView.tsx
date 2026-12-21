import React, { useState } from 'react';
import type { UseEconomyResult } from '../hooks/useEconomy';
import type { GameRecord } from '../types';
import OutfitsPanel from './OutfitsPanel';
import SkinCollectionPanel from './SkinCollectionPanel';
import ProfileHistoryPanel from './ProfileHistoryPanel';
import ProfileSubTabs, { type ProfileSubTab } from './ProfileSubTabs';
import { getTabId, getTabPanelId } from './TabBar';
import WuxiaAvatar from './WuxiaAvatar';
import { Button } from '../ui';
import '../styles/village/lodging.css';
import { resolveEquippedAvatarFrame, resolveEquippedSkinProduct } from '../economy/equippedSkin';

const PROFILE_TABS: readonly ProfileSubTab[] = ['outfits', 'skins', 'history'];

interface Props {
  onBack?: () => void;
  economy?: UseEconomyResult;
  onOpenStore?: () => void;
  onOpenDailyCheckIn?: () => void;
  records?: GameRecord[];
  recordsError?: string;
  identityName: string;
  identityHandle: string;
  isGuest: boolean;
  onSignIn: () => void;
  onSignOut?: () => void;
  /** Tabs to offer; the first one opens. Defaults to every profile tab. */
  tabs?: readonly ProfileSubTab[];
  /** Leave the identity header out where the surrounding screen shows it (the lodging header). */
  showIdentity?: boolean;
}

const ProfileView: React.FC<Props> = ({
  identityName,
  identityHandle,
  isGuest,
  onSignIn,
  onSignOut,
  economy,
  onOpenStore,
  onOpenDailyCheckIn,
  records = [],
  recordsError,
  tabs = PROFILE_TABS,
  showIdentity = true,
}) => {
  const [subTab, setSubTab] = useState<ProfileSubTab>(tabs[0] ?? 'outfits');
  const equippedSkin = economy ? resolveEquippedSkinProduct(economy) : null;
  const equippedFrame = economy ? resolveEquippedAvatarFrame(economy) : null;

  const renderPanel = () => {
    switch (subTab) {
      case 'outfits':
        return <OutfitsPanel economy={economy} onOpenStore={onOpenStore} />;
      case 'skins':
        return <SkinCollectionPanel economy={economy} onOpenStore={onOpenStore} />;
      case 'history':
        return <ProfileHistoryPanel records={records} recordsError={recordsError} isGuest={isGuest} />;
      default:
        return null;
    }
  };

  return (
    <section className="wol-profile-view" aria-label="Profile">
      {/* Profile header: identity, sign in or out, and the daily seal shortcut */}
      {showIdentity && (
        <div className="wol-profile-header wardrobe__identity">
          <div className="wardrobe__who">
            <WuxiaAvatar
              skin={equippedSkin}
              frame={equippedFrame}
              size="seat-compact"
              alt={`${identityName} avatar`}
            />
            <div className="wardrobe__names">
              <p className="wol-break-text wardrobe__name t-body">{identityName}</p>
              <p className="wol-break-text wardrobe__handle t-meta">
                {isGuest ? 'Guest Trial' : 'Account'}: {identityHandle}
              </p>
              {isGuest && <Button variant="text" className="wardrobe__account" onClick={onSignIn}>Sign in or create account</Button>}
              {!isGuest && onSignOut && <Button variant="text" className="wardrobe__account" onClick={onSignOut}>Sign out</Button>}
            </div>
          </div>
          {onOpenDailyCheckIn && (
            <Button variant="ink" onClick={onOpenDailyCheckIn}>Daily Check-In</Button>
          )}
        </div>
      )}

      {/* Sub-tabs */}
      <ProfileSubTabs active={subTab} onSelect={setSubTab} tabs={tabs} />

      {/* Panel content */}
      {tabs.filter(tab => tab !== subTab).map(tab => (
        <div
          key={tab}
          id={getTabPanelId('profile', tab)}
          role="tabpanel"
          aria-labelledby={getTabId('profile', tab)}
          hidden
        />
      ))}
      <div
        id={getTabPanelId('profile', subTab)}
        role="tabpanel"
        aria-labelledby={getTabId('profile', subTab)}
        tabIndex={0}
        className="wol-tabpanel"
      >
        {renderPanel()}
      </div>
    </section>
  );
};

export default ProfileView;
