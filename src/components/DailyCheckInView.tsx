import React from 'react';
import { ArrowLeft, Check } from 'lucide-react';
import { Seal } from '../ui';
import EconomyBalances from './EconomyBalances';
import {
  CHECK_IN_MILESTONES,
  CHECK_IN_REWARDS,
  getNextCheckInStreak,
  localDayFromDate,
} from '../economy/ledger';
import type { AccountEconomyPhase, AccountMutationAction } from '../economy/accountEconomy';
import type { EconomyActionReturn, EconomyViewState } from '../hooks/useEconomy';

interface Props {
  state: EconomyViewState;
  coins: number;
  crystals: number;
  isGuest: boolean;
  ledgerCorrupt: boolean;
  phase: AccountEconomyPhase | 'ready';
  pendingAction: AccountMutationAction | null;
  mutationsDisabled: boolean;
  statusMessage: string;
  feedback: string;
  onCheckIn: () => EconomyActionReturn;
  onRefresh: () => void | Promise<boolean>;
  onOpenHistory: () => void;
  onBack: () => void;
  /** Inside the lodging sheet: the sheet owns the h1 and the way back. */
  embedded?: boolean;
}

const DailyCheckInView: React.FC<Props> = ({
  state,
  coins,
  crystals,
  isGuest,
  ledgerCorrupt,
  phase,
  pendingAction,
  mutationsDisabled,
  statusMessage,
  feedback,
  onCheckIn,
  onRefresh,
  onOpenHistory,
  onBack,
  embedded = false,
}) => {
  const [localToday, setLocalToday] = React.useState(() => localDayFromDate(new Date()));
  React.useEffect(() => {
    const timer = window.setInterval(() => setLocalToday(localDayFromDate(new Date())), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const effectiveToday = isGuest ? localToday : state.serverDate ?? '';
  const checkedToday = effectiveToday !== '' && state.lastCheckInDay === effectiveToday;
  const nextStreak = effectiveToday
    ? getNextCheckInStreak(state.lastCheckInDay, state.checkInStreak, effectiveToday)
    : Math.max(1, state.checkInStreak + 1);
  const nextTrackDay = ((nextStreak - 1) % CHECK_IN_REWARDS.length) + 1;
  const disabledReason = ledgerCorrupt
      ? isGuest
        ? 'Local economy data could not be verified. Check-in is disabled without changing the stored ledger.'
        : 'Account economy data could not be verified. Check-in is disabled.'
      : !isGuest && mutationsDisabled
        ? statusMessage || 'Account economy must be verified before check-in.'
        : '';

  const Heading = embedded ? 'h2' : 'h1';
  const SectionHeading = embedded ? 'h3' : 'h2';

  return (
    <section className="economy-page check-in-page" aria-labelledby="daily-check-in-title">
      <header className="economy-page-header">
        {!embedded && (
          <button type="button" className="economy-icon-button" onClick={onBack} aria-label="Back to lobby">
            <ArrowLeft aria-hidden="true" />
          </button>
        )}
        <div>
          <p className="economy-eyebrow">{isGuest ? 'Local guest rewards' : 'Verified account rewards'}</p>
          <Heading id="daily-check-in-title">Daily Check-In</Heading>
        </div>
        <button type="button" className="economy-icon-button" onClick={onOpenHistory} aria-label="Open economy history">
          <Seal glyph="账" tone="paper" size="sm" />
        </button>
      </header>

      <EconomyBalances coins={coins} crystals={crystals} />

      <div className="check-in-hero ink-panel">
        <div>
          <p className="economy-eyebrow">Current continuous streak</p>
          <strong>{state.checkInStreak} {state.checkInStreak === 1 ? 'day' : 'days'}</strong>
          <span>{checkedToday ? 'Today is safely recorded.' : `Next: Day ${nextTrackDay} of the 7-day cycle`}</span>
        </div>
        <button
          type="button"
          className="economy-primary-action"
          onClick={onCheckIn}
          disabled={mutationsDisabled || ledgerCorrupt || checkedToday}
          aria-describedby={disabledReason ? 'check-in-disabled-reason' : undefined}
        >
          {checkedToday
            ? <><Check aria-hidden="true" /> Checked In Today</>
            : pendingAction === 'claim_check_in' ? 'Verifying Check-In...' : 'Check In'}
        </button>
      </div>

      {disabledReason && <p id="check-in-disabled-reason" className="economy-unavailable" role="status">{disabledReason}</p>}
      {!isGuest && phase !== 'ready' && (
        <button type="button" className="economy-secondary-action" onClick={() => { void onRefresh(); }}>
          Refresh Account State
        </button>
      )}
      <p className="economy-live-feedback" role="status" aria-live="polite">{feedback}</p>

      <section aria-labelledby="seven-day-track-title">
        <div className="economy-section-heading">
          <div><p className="economy-eyebrow">Repeats after Day 7</p><SectionHeading id="seven-day-track-title">7-Day Reward Track</SectionHeading></div>
        </div>
        <ol className="check-in-track">
          {CHECK_IN_REWARDS.map((reward, index) => {
            const day = index + 1;
            const isNext = day === nextTrackDay && !checkedToday;
            const isCurrent = day === ((Math.max(1, state.checkInStreak) - 1) % 7) + 1 && checkedToday;
            return (
              <li key={day} className={`${isNext ? 'is-next' : ''}${isCurrent ? ' is-current' : ''}`}>
                <span>Day {day}</span>
                <strong>{reward} Coins</strong>
                <small>{day === 7 ? 'Cycle finale' : 'Basic currency'}</small>
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="milestone-title">
        <div className="economy-section-heading">
          <div><p className="economy-eyebrow">Claimed only once</p><SectionHeading id="milestone-title">Streak Milestones</SectionHeading></div>
        </div>
        <div className="milestone-list">
          {CHECK_IN_MILESTONES.map(milestone => {
            const claimed = state.claimedMilestoneDays.includes(milestone.day);
            const progress = claimed ? milestone.day : Math.min(state.checkInStreak, milestone.day);
            return (
              <article key={milestone.day} className={`milestone-card${claimed ? ' is-claimed' : ''}`}>
                <div className="milestone-card-copy">
                  <span>Day {milestone.day}</span>
                  <strong>{milestone.label}</strong>
                  <small>{claimed ? 'Claimed' : `${progress} of ${milestone.day} continuous days`}</small>
                </div>
                <progress value={progress} max={milestone.day} aria-label={`Day ${milestone.day} milestone progress: ${progress} of ${milestone.day}`} />
                <span className="milestone-status">{claimed ? 'Claimed' : 'In progress'}</span>
              </article>
            );
          })}
        </div>
      </section>
    </section>
  );
};

export default DailyCheckInView;
