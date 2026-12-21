import React from 'react';
import { X } from 'lucide-react';
import { Button, IconButton } from '../../ui';
import type { CoachMomentId } from './coachMarks';
import '../../styles/village/guide.css';

interface CoachMarkProps {
  id: CoachMomentId;
  text: string;
  /** Which way the arrow points: at the control above or below the mark. */
  arrow: 'up' | 'down';
  onDismiss: () => void;
  onTurnOff: () => void;
}

/**
 * One hint on paper, set in the panel's flow next to the control it explains,
 * so it never covers it. Non-modal: no backdrop, no dimming, no focus taken.
 * The text is announced by CoachAnnouncer, not here.
 */
export const CoachMark: React.FC<CoachMarkProps> = ({ id, text, arrow, onDismiss, onTurnOff }) => (
  <div className="coach-mark" role="group" aria-label="Hint" data-coach={id} data-arrow={arrow}>
    <p className="coach-mark__text">{text}</p>
    <div className="coach-mark__actions">
      <Button variant="text" className="coach-mark__off" onClick={onTurnOff}>Turn off hints</Button>
      <IconButton label="Close hint" className="coach-mark__close" onClick={onDismiss}>
        <X />
      </IconButton>
    </div>
  </div>
);

/** Always mounted while the guide is on, so each new hint is read out politely. */
export const CoachAnnouncer: React.FC<{ text: string }> = ({ text }) => (
  <p className="sr-only" aria-live="polite">{text}</p>
);

export default CoachMark;
