import React, { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Player, VoteRecord } from '../types';
import { Seal } from '../ui';
import '../styles/village/votes.css';

interface Props {
  voteRecords: VoteRecord[];
  players: Player[];
  round: number;
  eliminatedPlayerId: number | null;
}

interface TargetGroup {
  targetId: number;
  voterIds: number[];
  count: number;
  percent: number;
}

export interface VoteSummaryData {
  totalVotes: number;
  groups: TargetGroup[];
  abstainVoterIds: number[];
  pairs: { voterId: number; targetId: number | null }[];
}

/** "1 vote", "2 votes". */
export const voteCount = (count: number): string => `${count} ${count === 1 ? 'vote' : 'votes'}`;

/**
 * Pure vote-tally computation, extracted for unit testing.
 * Groups this round's votes by target, sorted by descending count,
 * and separates abstentions (targetId === null).
 */
export const computeVoteSummary = (
  voteRecords: VoteRecord[],
  round: number,
): VoteSummaryData => {
  const roundVotes = voteRecords.filter(v => v.round === round);
  const totalVotes = roundVotes.length;

  const byTarget = new Map<number, number[]>();
  const abstainVoterIds: number[] = [];

  for (const vote of roundVotes) {
    if (vote.targetId === null) {
      abstainVoterIds.push(vote.voterId);
    } else {
      const list = byTarget.get(vote.targetId) ?? [];
      list.push(vote.voterId);
      byTarget.set(vote.targetId, list);
    }
  }

  const groups: TargetGroup[] = Array.from(byTarget.entries())
    .map(([targetId, voterIds]) => ({
      targetId,
      voterIds,
      count: voterIds.length,
      percent: totalVotes > 0 ? Math.round((voterIds.length / totalVotes) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count || a.targetId - b.targetId);

  return {
    totalVotes,
    groups,
    abstainVoterIds,
    pairs: roundVotes.map(v => ({ voterId: v.voterId, targetId: v.targetId })),
  };
};

const VoteSummary: React.FC<Props> = ({ voteRecords, players, round, eliminatedPlayerId }) => {
  const [showDetail, setShowDetail] = useState(false);

  const summary = useMemo(() => computeVoteSummary(voteRecords, round), [voteRecords, round]);

  const nameOf = (id: number) => {
    const player = players.find(p => p.id === id);
    return player ? `Player ${player.id} ${player.name}` : `Player ${id}`;
  };
  const shortOf = (id: number) => `Player ${id}`;

  const namesOf = (ids: readonly number[]) => ids.map(shortOf).join(', ');

  const title = (
    <>
      <Seal glyph="票" tone="paper" size="sm" />
      <p className="vote-results__title">Exile Vote Results</p>
    </>
  );

  if (summary.totalVotes === 0) {
    return (
      <div className="vote-results">
        <div className="vote-results__head">{title}</div>
        <p className="vote-results__empty">No votes were recorded this round.</p>
      </div>
    );
  }

  return (
    <div className="vote-results">
      <div className="vote-results__head">
        {title}
        <span className="vote-results__count">Day {round}: {voteCount(summary.totalVotes)}</span>
      </div>

      <ul className="vote-results__rows">
        {summary.groups.map(group => {
          const isExiled = group.targetId === eliminatedPlayerId;
          return (
            <li key={group.targetId} className="vote-results__row" data-exiled={isExiled || undefined}>
              <div className="vote-results__line">
                {isExiled && <Seal glyph="逐" size="sm" className="ink-mark" />}
                <span data-ui-copy-category="USER_AUTHORED" data-ui-copy-allow="USER_VOTE_PLAYER_NAME" className="vote-results__name">
                  {nameOf(group.targetId)}
                </span>
                <span className="vote-results__count">{voteCount(group.count)} ({group.percent}%)</span>
              </div>
              <div className="vote-results__bar" style={{ '--vote-share': `${group.percent}%` } as React.CSSProperties} />
              <p className="vote-results__voters">{namesOf(group.voterIds)}</p>
            </li>
          );
        })}
        {summary.abstainVoterIds.length > 0 && (
          <li className="vote-results__row">
            <div className="vote-results__line">
              <span className="vote-results__name">Abstained</span>
              <span className="vote-results__count">{voteCount(summary.abstainVoterIds.length)}</span>
            </div>
            <p className="vote-results__voters">{namesOf(summary.abstainVoterIds)}</p>
          </li>
        )}
      </ul>

      <div className="vote-results__line vote-results__verdict">
        {eliminatedPlayerId !== null ? (
          <>
            <span>Exiled</span>
            <span data-ui-copy-category="USER_AUTHORED" data-ui-copy-allow="USER_VOTE_PLAYER_NAME" className="vote-results__name">
              {nameOf(eliminatedPlayerId)}
            </span>
          </>
        ) : (
          <span className="vote-results__name">Tie vote. No one is exiled.</span>
        )}
      </div>

      <div>
        <button
          type="button"
          onClick={() => setShowDetail(v => !v)}
          className="game-vote-details-button vote-results__details"
          aria-expanded={showDetail}
          aria-controls="vote-detail-panel"
        >
          <ChevronDown aria-hidden="true" />
          Details
        </button>
        {showDetail && (
          <div id="vote-detail-panel" className="vote-results__pairs">
            {summary.pairs.map(pair => (
              <div key={pair.voterId} className="vote-results__pair">
                <span>{shortOf(pair.voterId)}</span>
                <span>→</span>
                <span>{pair.targetId === null ? 'Abstain' : shortOf(pair.targetId)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default VoteSummary;
