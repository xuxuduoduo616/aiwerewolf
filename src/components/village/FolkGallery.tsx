import React from 'react';
import type { DisplayLanguage } from '../../i18n';
import { getRoleShowcaseSpec, getShowcaseText } from '../../services/roleShowcaseConfig';
import { Role } from '../../types';
import { Button, Panel, ScrollMount, Seal, rovingIndex } from '../../ui';
import {
  FOLK_ENTRIES,
  FOLK_GLYPHS,
  FOLK_POWERS,
  HOW_TO_PLAY,
  HOW_TO_PLAY_CLOSING,
  HOW_TO_PLAY_GLYPH,
  HOW_TO_PLAY_SECTIONS,
  factionLine,
  winLine,
  type FolkEntry,
} from './folkContent';
import InertBackground from './InertBackground';
import { inPlacePortal } from './placePortal';
import '../../styles/village/folk.css';

export const HOW_TO_PLAY_LABEL = 'How to play';

export const folkEntryLabel = (entry: FolkEntry, language: DisplayLanguage): string =>
  entry === HOW_TO_PLAY ? HOW_TO_PLAY_LABEL : getShowcaseText(getRoleShowcaseSpec(entry).roleTitle, language);

/** Where an arrow, Home or End moves the strip's selection, or null for other keys. */
export const nextFolkEntry = (key: string, current: FolkEntry): FolkEntry | null => {
  const next = rovingIndex(key, FOLK_ENTRIES.indexOf(current), FOLK_ENTRIES.length, 'both');
  return next === null ? null : FOLK_ENTRIES[next];
};

export interface FolkGalleryProps {
  selected: FolkEntry;
  language: DisplayLanguage;
  /** True while the selected role's line is playing. */
  playing: boolean;
  onSelect: (entry: FolkEntry) => void;
  onHearLine: () => void;
  onBack: () => void;
}

/** Plain render helpers (not components), so the whole tree is visible to hook-free tests. */
const renderRoleSheet = (role: Role, language: DisplayLanguage, playing: boolean, onHearLine: () => void) => {
  const spec = getRoleShowcaseSpec(role);
  const name = getShowcaseText(spec.roleTitle, language);
  return (
    <>
      <ScrollMount className="folk__mount" src={spec.portraitSrc} alt={`${name} portrait`} />
      <Panel as="article" className="folk__info" aria-labelledby="folk-role-name">
        <div className="folk__name">
          <Seal glyph={FOLK_GLYPHS[role]} tone={role === Role.WEREWOLF ? 'cinnabar' : 'ink'} size="lg" />
          <div>
            <h2 id="folk-role-name" className="t-h2">{name}</h2>
            <p className="folk__faction t-ui">{factionLine(role)}</p>
          </div>
        </div>
        <p className="folk__epigraph t-lead">{getShowcaseText(spec.subtitle, language)}</p>
        <div className="folk__facts">
          <h3 className="folk__label t-ui">What they do</h3>
          <p className="t-body">{FOLK_POWERS[role]}</p>
          <h3 className="folk__label t-ui">How their side wins</h3>
          <p className="t-body">{winLine(role)}</p>
        </div>
        <Button variant="ink" className="folk__voice" aria-pressed={playing} onClick={onHearLine}>
          Hear their line
        </Button>
      </Panel>
    </>
  );
};

const renderRulesSheet = () => (
  <Panel as="article" className="folk__rules" aria-labelledby="folk-rules-title">
    <div className="folk__name">
      <Seal glyph={HOW_TO_PLAY_GLYPH} tone="ink" size="lg" />
      <h2 id="folk-rules-title" className="t-h2">{HOW_TO_PLAY_LABEL}</h2>
    </div>
    <div className="folk__rules-body">
      {HOW_TO_PLAY_SECTIONS.map(section => (
        <section key={section.title} className="folk__rules-section">
          <h3 className="t-lead">{section.title}</h3>
          <ul>
            {section.lines.map(line => <li key={line} className="t-body">{line}</li>)}
          </ul>
        </section>
      ))}
      <p className="folk__closing t-lead">{HOW_TO_PLAY_CLOSING}</p>
    </div>
  </Panel>
);

/**
 * Village Folk, drawn from props alone: a large hanging scroll of the selected
 * role (the painting whole, never cropped), the role's sheet beside it, and a
 * strip of small scrolls to choose from, the seventh being the rules.
 */
const FolkGallery: React.FC<FolkGalleryProps> = ({ selected, language, playing, onSelect, onHearLine, onBack }) => {
  const onStripKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const next = nextFolkEntry(event.key, selected);
    if (next === null) return;
    event.preventDefault();
    onSelect(next);
    event.currentTarget
      .querySelectorAll<HTMLElement>('[role="radio"]')[FOLK_ENTRIES.indexOf(next)]
      ?.focus();
  };

  return inPlacePortal(
    <section className="folk" aria-labelledby="village-folk-title">
      <InertBackground />
      <div className="folk__sheet">
        <header className="folk__header">
          {/* Focus lands here when the panel opens, so Tab and Esc start inside it. */}
          <Button variant="text" className="folk__back" aria-label="Back to the village" onClick={onBack} autoFocus>
            <span aria-hidden="true">← </span>Village
          </Button>
          <h1 id="village-folk-title" className="t-h3">Village Folk</h1>
        </header>

        <div key={selected} className="folk__stage" data-entry={selected}>
          {selected === HOW_TO_PLAY
            ? renderRulesSheet()
            : renderRoleSheet(selected, language, playing, onHearLine)}
        </div>

        <div className="folk__strip" role="radiogroup" aria-label="Roles" onKeyDown={onStripKeyDown}>
          {FOLK_ENTRIES.map(entry => {
            const checked = entry === selected;
            const label = folkEntryLabel(entry, language);
            return (
              <div
                key={entry}
                role="radio"
                aria-checked={checked}
                aria-label={label}
                tabIndex={checked ? 0 : -1}
                className="folk__thumb"
                data-entry={entry}
                onClick={() => onSelect(entry)}
              >
                {entry === HOW_TO_PLAY
                  ? (
                    <ScrollMount className="folk__thumb-mount">
                      <span className="folk__thumb-glyph" lang="zh-Hans" aria-hidden="true">{HOW_TO_PLAY_GLYPH}</span>
                    </ScrollMount>
                  )
                  : <ScrollMount className="folk__thumb-mount" src={getRoleShowcaseSpec(entry).portraitSrc} alt="" />}
                <span className="folk__thumb-label t-meta" aria-hidden="true">{label}</span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

export default FolkGallery;
