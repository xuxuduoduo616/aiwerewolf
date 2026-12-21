import React, { useEffect, useRef } from 'react';
import type { AuthState } from '../../hooks/useAuth';
import type { DisplayLanguage } from '../../i18n';
import type { GameRecord } from '../../types';
import InkWorldBackdrop from '../../scene/InkWorldBackdrop';
import { Panel, Seal } from '../../ui';
import IntroView from '../IntroView';
import LoginView from '../LoginView';
import '../../styles/village/entry.css';

/** restoring: a session is being checked. arrival: beat 1 (standalone ink intro). pass: beat 2 (travel pass). */
export type EntryStage = 'restoring' | 'arrival' | 'pass';

export interface EntryStageInput {
  isRestoringSession: boolean;
  isIntroOpen: boolean;
}

export const resolveEntryStage = ({ isRestoringSession, isIntroOpen }: EntryStageInput): EntryStage =>
  isRestoringSession ? 'restoring' : isIntroOpen ? 'arrival' : 'pass';

export const RESTORING_LINE = 'Restoring your session…';

interface Props {
  stage: EntryStage;
  language: DisplayLanguage;
  auth: AuthState;
  /** Beat 1 is over: mark the intro seen. */
  onArrive: () => void;
  onReady: (records: GameRecord[]) => void;
  onGuest: () => void;
}

/**
 * The entry ritual: beat 1 renders the standalone moonlit ink-wash intro world
 * (without the sign-in painting behind it); restoring and pass render on the
 * live sign-in painting (the swordsman facing the moon).
 */
const EntryScene: React.FC<Props> = ({ stage, language, auth, onArrive, onReady, onGuest }) => {
  const cameFromArrival = useRef(stage === 'arrival');

  useEffect(() => {
    if (stage === 'arrival') cameFromArrival.current = true;
  }, [stage]);

  if (stage === 'arrival') {
    return <IntroView language={language} onEnter={onArrive} />;
  }

  return (
    <main className="entry" data-stage={stage}>
      <InkWorldBackdrop sceneId="sign-in" />
      <div className="entry__stage">
        {stage === 'restoring' && (
          <Panel className="entry-pass entry-pass--quiet" aria-busy="true">
            <p className="entry-pass__restoring t-body" role="status">
              <Seal glyph="引" size="sm" tone="paper" />
              <span>{RESTORING_LINE}</span>
            </p>
          </Panel>
        )}
        {stage === 'pass' && (
          <LoginView auth={auth} onReady={onReady} onGuest={onGuest} focusOnMount={cameFromArrival.current} />
        )}
      </div>
    </main>
  );
};

export default EntryScene;
