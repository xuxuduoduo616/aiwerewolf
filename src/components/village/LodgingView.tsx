import React, { Suspense } from 'react';
import type { SkinProduct } from '../../economy/catalog';
import { Button, Panel, Tabs, type TabItem } from '../../ui';
import ScreenFallback from '../ScreenFallback';
import WuxiaAvatar, { type WuxiaAvatarFrame } from '../WuxiaAvatar';
import { LODGING_SECTIONS, isLodgingSection, type LodgingSection } from './lodgingSections';
import InertBackground from './InertBackground';
import { inPlacePortal } from './placePortal';
import { useEscapeKey } from './useEscapeKey';
import '../../styles/village/lodging.css';

export interface LodgingIdentity {
  name: string;
  /** A human handle such as "@name"; empty shows no handle line. */
  handle: string;
  /** Hover-only detail (a guest's id); never shown as text. */
  title?: string;
  skin?: SkinProduct | null;
  frame?: WuxiaAvatarFrame | null;
}

export interface LodgingViewProps {
  section: LodgingSection;
  onSectionChange: (section: LodgingSection) => void;
  onBack: () => void;
  /** App passes the existing screens in as render functions, one per section. */
  sections: Record<LodgingSection, () => React.ReactNode>;
  isGuest: boolean;
  /** Who lives here. Shown in the header when App passes it. */
  identity?: LodgingIdentity;
  onSignIn?: () => void;
  onSignOut?: () => void;
}

/** Tab labels: the section's seal glyph (decorative) and its plain name. */
export const LODGING_TAB_ITEMS: readonly TabItem[] = LODGING_SECTIONS.map(entry => ({
  id: entry.id,
  label: (
    <span className="lodging__tab">
      <span className="lodging__tab-glyph" lang="zh-Hans" aria-hidden="true">{entry.glyph}</span>
      {entry.label}
    </span>
  ),
}));

const renderIdentity = (
  identity: LodgingIdentity,
  isGuest: boolean,
  section: LodgingSection,
  onSignIn?: () => void,
  onSignOut?: () => void,
) => (
  <div className="lodging__identity">
    <WuxiaAvatar skin={identity.skin} frame={identity.frame} size="md" alt={`${identity.name} avatar`} />
    <div className="lodging__who" title={identity.title || undefined}>
      <p className="lodging__name t-body" data-ui-copy-category="USER_AUTHORED" data-ui-copy-allow="USER_PLAYER_NAME">
        {identity.name}
      </p>
      {identity.handle && <p className="lodging__handle t-meta">{identity.handle}</p>}
    </div>
    {/* On Letters the guest note already holds the sign-in seal. */}
    {isGuest && section !== 'letters' && onSignIn && <Button variant="text" onClick={onSignIn}>Sign in or create account</Button>}
    {!isGuest && onSignOut && <Button variant="text" onClick={onSignOut}>Sign out</Button>}
  </div>
);

/**
 * Your Lodging: one sheet of paper over the hut by the water. Records,
 * wardrobe, daily seal and letters sit behind brush-underlined tabs built from
 * LODGING_SECTIONS; only the active section is rendered, and a section that is
 * still loading keeps the header and tabs on screen.
 */
const LodgingView: React.FC<LodgingViewProps> = ({
  section,
  onSectionChange,
  onBack,
  sections,
  isGuest,
  identity,
  onSignIn,
  onSignOut,
}) => {
  useEscapeKey(onBack);

  return inPlacePortal(
    <section className="lodging" aria-labelledby="village-lodging-title" data-guest={isGuest ? 'true' : undefined}>
      <InertBackground />
      <Panel className="lodging__paper">
        <header className="lodging__header">
          <div className="lodging__title">
            {/* Focus lands here when the panel opens, so Tab and Esc start inside it. */}
            <Button variant="text" className="lodging__back" aria-label="Back to the village" onClick={onBack} autoFocus>
              <span aria-hidden="true">← </span>Village
            </Button>
            <h1 id="village-lodging-title" className="t-h2">Your Lodging</h1>
          </div>
          {identity && renderIdentity(identity, isGuest, section, onSignIn, onSignOut)}
        </header>

        <Tabs
          className="lodging__tabs"
          label="Lodging sections"
          items={LODGING_TAB_ITEMS}
          value={section}
          onChange={id => { if (isLodgingSection(id)) onSectionChange(id); }}
          renderPanel={id => (
            <div key={id} className="lodging__section" data-section={id}>
              <Suspense fallback={<ScreenFallback inline />}>
                {isLodgingSection(id) ? sections[id]() : null}
              </Suspense>
            </div>
          )}
        />
      </Panel>
    </section>,
  );
};

export default LodgingView;
