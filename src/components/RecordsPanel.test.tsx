import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import RecordsPanel from './RecordsPanel';
import { Role, type GameRecord } from '../types';

const record = (id: string, result: GameRecord['result'], role: Role): GameRecord => ({
  id, userId: 'u1', boardId: '9-standard', role, result, rounds: 3, summary: `Summary ${id}`, createdAt: '2026-12-01T12:00:00.000Z',
});

describe('RecordsPanel', () => {
  it('tells wins and losses apart in words, not by stock icon or hue', () => {
    const markup = renderToStaticMarkup(
      <RecordsPanel show records={[record('a', 'WIN', Role.SEER), record('b', 'LOSE', Role.WEREWOLF)]} />,
    );
    const text = markup.replace(/<[^>]+>/g, '');
    expect(text).toContain('Won as Seer');
    expect(text).toContain('Lost as Werewolf');
    expect(text).toContain('Win rate50%');
    expect(markup).not.toMatch(/lucide|emerald|text-red/);
  });

  it('leaves the visible heading to its host in the match', () => {
    expect(renderToStaticMarkup(<RecordsPanel show records={[]} />)).toContain('>My records</h3>');
    const compact = renderToStaticMarkup(<RecordsPanel show compact records={[]} />);
    expect(compact).not.toContain('<h3');
    expect(compact).toContain('aria-label="My records"');
  });

  it('keeps the empty note when there are no records', () => {
    expect(renderToStaticMarkup(<RecordsPanel show records={[]} />)).toContain('No game history yet.');
  });
});
