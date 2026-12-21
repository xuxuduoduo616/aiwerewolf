import React, { useEffect, useRef, useState } from 'react';
import type { DisplayLanguage } from '../../i18n';
import { getRoleShowcaseSpec } from '../../services/roleShowcaseConfig';
import FolkGallery from './FolkGallery';
import { FOLK_ENTRIES, HOW_TO_PLAY, isFolkRole, type FolkEntry } from './folkContent';
import { createFolkVoice, type FolkVoice } from './folkVoice';
import { useEscapeKey } from './useEscapeKey';

export { VILLAGE_FOLK_ROLES } from './folkContent';

export interface VillageFolkViewProps {
  onBack: () => void;
  /** A role, or the How to play scroll (from `#/folk/how-to-play`). */
  initialRole?: FolkEntry;
  language: DisplayLanguage;
}

export const initialFolkEntry = (initialRole?: FolkEntry): FolkEntry =>
  initialRole === HOW_TO_PLAY || isFolkRole(initialRole) ? initialRole : FOLK_ENTRIES[0];

export interface FolkControls {
  select: (entry: FolkEntry) => void;
  hearLine: (entry: FolkEntry, playing: boolean) => void;
  leave: () => void;
}

/**
 * What the gallery's controls do, kept apart from React state so it can be
 * tested without a DOM: switching scrolls or leaving always silences the line;
 * the line plays only from the button, and pressing it again stops it.
 */
export const createFolkControls = (
  voice: FolkVoice,
  language: DisplayLanguage,
  setSelected: (entry: FolkEntry) => void,
  setPlaying: (playing: boolean) => void,
  onBack: () => void,
): FolkControls => ({
  select(entry) {
    voice.stop();
    setPlaying(false);
    setSelected(entry);
  },
  hearLine(entry, playing) {
    if (playing || entry === HOW_TO_PLAY) {
      voice.stop();
      setPlaying(false);
      return;
    }
    setPlaying(true);
    voice.play(getRoleShowcaseSpec(entry).voiceSrc[language], () => setPlaying(false));
  },
  leave() {
    voice.stop();
    setPlaying(false);
    onBack();
  },
});

/** Village Folk: the hanging-scroll gallery of the village's roles. */
const VillageFolkView: React.FC<VillageFolkViewProps> = ({ onBack, initialRole, language }) => {
  const [selected, setSelected] = useState<FolkEntry>(() => initialFolkEntry(initialRole));
  const [playing, setPlaying] = useState(false);
  const voiceRef = useRef<FolkVoice | null>(null);
  voiceRef.current ??= createFolkVoice();
  const controls = createFolkControls(voiceRef.current, language, setSelected, setPlaying, onBack);

  useEscapeKey(controls.leave);
  useEffect(() => () => voiceRef.current?.stop(), []);

  return (
    <FolkGallery
      selected={selected}
      language={language}
      playing={playing}
      onSelect={controls.select}
      onHearLine={() => controls.hearLine(selected, playing)}
      onBack={controls.leave}
    />
  );
};

export default VillageFolkView;
