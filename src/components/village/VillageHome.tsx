import React from 'react';
import type { SkinProduct } from '../../economy/catalog';
import type { LobbyBgmController } from '../../hooks/useLobbyBgm';
import type { VillageTime } from '../../settings/displaySettings';
import type { Role } from '../../types';
import { Button, Plaque } from '../../ui';
import LobbyBgmPlayer from '../LobbyBgmPlayer';
import { WuxiaAvatar, type WuxiaAvatarFrame } from '../WuxiaAvatar';
import type { LodgingSection } from './lodgingSections';
import VillageAnchors from './VillageAnchors';
import VillageParallax from './VillageParallax';
import type { VillagePlaceId } from './villageGeometry';
import '../../styles/village/village.css';
import '../../styles/village/start-game.css';

export interface VillageIdentity {
  name: string;
  handle: string;
  isGuest: boolean;
}

export interface VillageHomeProps {
  onStartGame: () => void;
  onOpenFolk: (role?: Role) => void;
  onOpenLodging: (section?: LodgingSection) => void;
  /**
   * Unused here: the shell HUD owns the one Menu button (it holds the focus
   * return ref). Kept so App's call site stays valid.
   */
  onOpenMenu?: () => void;
  identity: VillageIdentity;
  /** Finished matches on the account (server or local records), for the first-visit cue. */
  recordCount?: number;
  onSignIn: () => void;
  equippedSkin?: SkinProduct | null;
  equippedFrame?: WuxiaAvatarFrame | null;
  bgm?: LobbyBgmController;
  villageTime: VillageTime;
  /** The painted moon toggles day and night; the HUD button is the accessible control. */
  onToggleVillageTime: () => void;
}

interface VillagePlace {
  id: VillagePlaceId;
  name: string;
  glyph: string;
  note: string;
}

/** The three places in the village painting, in reading order. */
export const VILLAGE_PLACES: readonly VillagePlace[] = [
  { id: 'terrace', name: 'Star Terrace', glyph: '星', note: 'Start a match' },
  { id: 'folk', name: 'Village Folk', glyph: '人', note: 'Werewolf, Seer, Witch, Hunter, Idiot' },
  { id: 'lodging', name: 'Your Lodging', glyph: '居', note: 'Records, wardrobe, daily seal' },
];

export const VILLAGE_TITLE = 'Night falls.\nClose your eyes.';

/**
 * The village home: one painting with three lit places and an edge HUD.
 *
 * Hook-free: App owns the state and the children own their effects (anchor
 * layout, parallax, the music popover), so the home itself is a function of
 * its props. The shell renders the brand, the time toggle and the menu; this
 * view adds the music control, the liubai column and the identity corner.
 */
const VillageHome: React.FC<VillageHomeProps> = ({
  onStartGame,
  onOpenFolk,
  onOpenLodging,
  identity,
  recordCount = 0,
  onSignIn,
  equippedSkin,
  equippedFrame,
  bgm,
  villageTime,
  onToggleVillageTime,
}) => {
  const openPlace = (id: VillagePlaceId) => {
    if (id === 'terrace') onStartGame();
    else if (id === 'folk') onOpenFolk();
    else onOpenLodging();
  };

  return (
    <section className="village-home" aria-labelledby="village-home-title" data-village-time={villageTime}>
      <VillageParallax />
      <VillageAnchors
        places={VILLAGE_PLACES}
        onOpenPlace={openPlace}
        onToggleVillageTime={onToggleVillageTime}
        recordCount={recordCount}
      />

      <div className="village-home__music">
        <LobbyBgmPlayer bgm={bgm} />
      </div>

      <div className="village-column">
        <div className="village-column__lead">
          <h1 id="village-home-title" className="village-title t-h1">{VILLAGE_TITLE}</h1>
        </div>

        <nav className="village-places" aria-label="Village places">
          <ul>
            {VILLAGE_PLACES.map(place => (
              <li key={place.id}>
                <Plaque
                  className="village-place"
                  data-place={place.id}
                  glyph={place.glyph}
                  name={place.name}
                  sub={place.note}
                  onClick={() => openPlace(place.id)}
                />
              </li>
            ))}
          </ul>
        </nav>

        <Button
          variant="seal"
          size="lg"
          className="village-start"
          onClick={onStartGame}
          data-tour-target="start-game"
        >
          Start Game
        </Button>

        <div className="village-identity">
          <button
            type="button"
            className="village-identity__self"
            onClick={() => onOpenLodging()}
            title={identity.handle}
          >
            <WuxiaAvatar skin={equippedSkin} frame={equippedFrame} size="sm" alt="" />
            <span className="village-identity__name">{identity.name || 'Traveler'}</span>
          </button>
          {identity.isGuest && (
            <Button variant="text" className="village-identity__signin" onClick={onSignIn}>
              Sign in or create account
            </Button>
          )}
        </div>
      </div>
    </section>
  );
};

export default VillageHome;
