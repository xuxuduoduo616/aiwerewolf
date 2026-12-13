import React, { useMemo, useState } from 'react';
import { CalendarDays, History } from 'lucide-react';
import type { UseEconomyResult } from '../hooks/useEconomy';
import type { GameRecord } from '../types';
import OutfitsPanel from './OutfitsPanel';
import SkinCollectionPanel from './SkinCollectionPanel';
import RecordsPanel from './RecordsPanel';
import ReplayReview from './ReplayReview';
import ProfileSubTabs, { type ProfileSubTab } from './ProfileSubTabs';
import { getTabId, getTabPanelId } from './TabBar';
import WuxiaAvatar from './WuxiaAvatar';
import { resolveEquippedAvatarFrame, resolveEquippedSkinProduct } from '../economy/equippedSkin';
import { listReplays } from '../replay/replayStore';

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
}) => {
  const [subTab, setSubTab] = useState<ProfileSubTab>('outfits');
  const equippedSkin = economy ? resolveEquippedSkinProduct(economy) : null;
  const equippedFrame = economy ? resolveEquippedAvatarFrame(economy) : null;
  const savedReplays = useMemo(() => {
    try {
      return listReplays();
    } catch {
      return [];
    }
  }, [subTab]);

  const renderPanel = () => {
    switch (subTab) {
      case 'outfits':
        return <OutfitsPanel economy={economy} onOpenStore={onOpenStore} />;
      case 'skins':
        return <SkinCollectionPanel economy={economy} onOpenStore={onOpenStore} />;
      case 'history':
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: '8px 4px 20px' }}>
            <RecordsPanel
              records={records}
              show
              error={recordsError}
              compact
              isGuest={isGuest}
            />
            <section
              aria-label="Local match replays"
              style={{
                borderRadius: 10,
                border: '1px solid rgb(var(--veil, 255 255 255) / 0.1)',
                background: 'var(--day-card, rgba(12,12,16,0.65))',
                padding: 14,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                <History size={15} aria-hidden="true" />
                <h3 style={{ margin: 0, fontSize: 13, fontWeight: 700, color: 'var(--day-ink, #f4f4f5)' }}>
                  Recent Replays (This Browser)
                </h3>
              </div>
              {savedReplays.length === 0 ? (
                <p style={{ margin: 0, fontSize: 12, color: 'rgb(var(--veil, 255 255 255) / max(0.45, var(--veil-text-min, 0)))' }}>
                  Complete a match to inspect AI suspicion curves, vote reasons, and wolf night chat here.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {savedReplays.map(item => (
                    <div
                      key={item.gameId}
                      style={{
                        borderRadius: 8,
                        border: '1px solid rgb(var(--veil, 255 255 255) / 0.08)',
                        background: 'rgb(var(--veil, 255 255 255) / 0.03)',
                        padding: '10px 12px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12 }}>
                        <span style={{ fontWeight: 700, color: item.outcome.winner === 'VILLAGERS' ? 'var(--day-jade, #6ee7b7)' : 'var(--day-red, #fca5a5)' }}>
                          {item.outcome.winner === 'VILLAGERS' ? 'Village Wins' : 'Werewolves Win'}
                        </span>
                        <span style={{ color: 'rgb(var(--veil, 255 255 255) / max(0.45, var(--veil-text-min, 0)))', fontSize: 11 }}>
                          {item.boardId === '12-standard' ? '12P' : '9P'} · {item.outcome.rounds} rounds
                        </span>
                      </div>
                      <ReplayReview isGameOver replay={item} />
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <section className="wol-profile-view" aria-label="Profile">
      {/* Profile header */}
      <div className="wol-profile-header" style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
        padding: '16px 12px 12px', flexWrap: 'wrap',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <div style={{ position: 'relative', flexShrink: 0 }}>
            <WuxiaAvatar
              skin={equippedSkin}
              frame={equippedFrame}
              size="seat-compact"
              alt={`${identityName} avatar`}
            />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="wol-break-text" style={{ fontSize: 16, fontWeight: 700, color: 'var(--day-ink, #fff)' }}>{identityName}</div>
            <div className="wol-break-text" style={{ fontSize: 11, color: 'rgb(var(--veil, 255 255 255) / max(0.48, var(--veil-text-min, 0)))', marginTop: 2 }}>
              {identityHandle} · {isGuest ? 'Guest Trial' : 'Account'}
            </div>
            {isGuest && (
              <button
                type="button"
                onClick={onSignIn}
                style={{ minHeight: 44, marginTop: 4, color: 'var(--day-ink, #d4d4d8)', fontSize: 11, textDecoration: 'underline' }}
              >
                Sign in or create account
              </button>
            )}
            {!isGuest && onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                style={{ minHeight: 44, marginTop: 4, color: 'var(--day-ink, #d4d4d8)', fontSize: 11, textDecoration: 'underline' }}
              >
                Sign out
              </button>
            )}
          </div>
        </div>
        {onOpenDailyCheckIn && (
          <button
            type="button"
            onClick={onOpenDailyCheckIn}
            style={{
              minHeight: 44,
              padding: '0 14px',
              borderRadius: 999,
              border: '1px solid rgba(214,165,92,0.4)',
              background: 'rgba(214,165,92,0.1)',
              color: 'var(--day-gold, #f3d59b)',
              fontSize: 12,
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <CalendarDays size={15} aria-hidden="true" />
            Daily Check-In
          </button>
        )}
      </div>

      {/* Sub-tabs */}
      <ProfileSubTabs active={subTab} onSelect={setSubTab} />

      {/* Panel content */}
      {PROFILE_TABS.filter(tab => tab !== subTab).map(tab => (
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
