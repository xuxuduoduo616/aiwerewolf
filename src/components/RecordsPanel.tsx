import React, { useMemo } from 'react';
import type { GameRecord } from '../types';
import { Seal } from '../ui';
import '../styles/village/records.css';

interface Props {
  records: GameRecord[];
  show: boolean;
  error?: string;
  /** In the match: the host's header or tab already says "My records", so no second heading. */
  compact?: boolean;
  isGuest?: boolean;
}

const RecordsPanel: React.FC<Props> = ({ records, show, error, compact, isGuest }) => {
  if (!show) return null;

  const stats = useMemo(() => {
    if (records.length === 0) return null;
    const wins = records.filter(r => r.result === 'WIN').length;
    const roleCounts: Record<string, number> = {};
    for (const r of records) {
      roleCounts[r.role] = (roleCounts[r.role] || 0) + 1;
    }
    const topRole = Object.entries(roleCounts).sort((a, b) => b[1] - a[1])[0];
    return {
      total: records.length,
      wins,
      winRate: Math.round((wins / records.length) * 100),
      topRole: topRole?.[0] || '-',
    };
  }, [records]);

  return (
    <section className={`records-panel${compact ? ' records-panel--compact' : ''}`} aria-label={compact ? 'My records' : undefined}>
      {!compact && <h3 className="records-panel__title">My records</h3>}

      {isGuest && <p className="records-panel__note">Guest matches are not saved. Log in or create an account to save future matches.</p>}

      {error && <p className="records-panel__error">{error}</p>}

      {stats && (
        <dl className="records-panel__stats">
          <div>
            <dt>Games</dt>
            <dd>{stats.total}</dd>
          </div>
          <div>
            <dt>Win rate</dt>
            <dd>{stats.winRate}%</dd>
          </div>
          <div>
            <dt>Top role</dt>
            <dd data-ui-copy-category="STORED_HISTORICAL_RECORD" data-ui-copy-allow="HISTORY_RECORDS_PANEL">{stats.topRole}</dd>
          </div>
        </dl>
      )}

      {records.length === 0 ? (
        <div className="records-panel__blank">
          <p>No game history yet. Completed games will appear here.</p>
        </div>
      ) : (
        <ul className="records-panel__list">
          {records.map(record => {
            const won = record.result === 'WIN';
            return (
              <li key={record.id} className="records-panel__record" data-result={won ? 'won' : 'lost'}>
                <Seal glyph={won ? '胜' : '败'} tone="paper" size="sm" className="records-panel__mark" />
                <p className="records-panel__line">
                  <span className="records-panel__result">{won ? 'Won' : 'Lost'}</span>
                  {' as '}
                  <span data-ui-copy-category="STORED_HISTORICAL_RECORD" data-ui-copy-allow="HISTORY_RECORDS_PANEL">{record.role}</span>
                </p>
                <time className="records-panel__date" dateTime={record.createdAt}>{new Date(record.createdAt).toLocaleDateString('en-US')}</time>
                <p className="records-panel__summary" data-ui-copy-category="STORED_HISTORICAL_RECORD" data-ui-copy-allow="HISTORY_RECORDS_PANEL">{record.summary}</p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export default RecordsPanel;
