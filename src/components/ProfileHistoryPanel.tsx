import React, { useMemo } from 'react';
import type { GameRecord } from '../types';
import RecordsPanel from './RecordsPanel';
import ReplayReview from './ReplayReview';
import { listReplays } from '../replay/replayStore';
import '../styles/village/lodging.css';

interface Props {
  records?: GameRecord[];
  recordsError?: string;
  isGuest: boolean;
}

/**
 * Match records and the replays saved in this browser. Shown in the Profile
 * History tab and in the lodging's Records section. Styles: village/lodging.css.
 */
const ProfileHistoryPanel: React.FC<Props> = ({ records = [], recordsError, isGuest }) => {
  // Read once per mount: the panel mounts each time its tab or section opens.
  const savedReplays = useMemo(() => {
    try {
      return listReplays();
    } catch {
      return [];
    }
  }, []);

  return (
    <div className="history-panel" data-empty={records.length === 0 && savedReplays.length === 0 ? 'true' : undefined}>
      <RecordsPanel
        records={records}
        show
        error={recordsError}
        compact
        isGuest={isGuest}
      />
      <section className="history-panel__replays" aria-labelledby="history-replays-title">
        <h3 id="history-replays-title" className="history-panel__title">Recent replays in this browser</h3>
        {savedReplays.length === 0 ? (
          <p className="history-panel__empty">
            Complete a match to inspect AI suspicion curves, vote reasons, and wolf night chat here.
          </p>
        ) : (
          <div className="history-panel__list">
            {savedReplays.map(item => {
              const villageWon = item.outcome.winner === 'VILLAGERS';
              return (
                <article key={item.gameId} className="history-panel__replay">
                  <div className="history-panel__replay-head">
                    <span className="history-panel__outcome" data-winner={villageWon ? 'village' : 'pack'}>
                      <span className="history-panel__glyph" lang="zh-Hans" aria-hidden="true">{villageWon ? '民' : '狼'}</span>
                      {villageWon ? 'Village Wins' : 'Werewolves Win'}
                    </span>
                    <span className="history-panel__meta">
                      {item.boardId === '12-standard' ? '12 players' : '9 players'}, {item.outcome.rounds} rounds
                    </span>
                  </div>
                  <ReplayReview isGameOver replay={item} />
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

export default ProfileHistoryPanel;
