import { describe, expect, it } from 'vitest';
import { Role } from '../types';
import { coachLine } from '../components/village/coachMarks';
import { forPointer, readPointerKind, skipIntroPrompt } from './pointerKind';

const media = (coarse: boolean) => (query: string) => ({ matches: query === '(pointer: coarse)' && coarse });

describe('pointer-aware copy', () => {
  it('reads the primary pointer, and falls back to the desktop wording without matchMedia', () => {
    expect(readPointerKind(media(true))).toBe('coarse');
    expect(readPointerKind(media(false))).toBe('fine');
    expect(readPointerKind(undefined)).toBe('fine');
  });

  it('keeps "tap" on touch and says "click" with a mouse, whole words only', () => {
    expect(forPointer('Tap a seat, then tap Send.', 'coarse')).toBe('Tap a seat, then tap Send.');
    expect(forPointer('Tap a seat, then tap Send.', 'fine')).toBe('Click a seat, then click Send.');
    expect(forPointer('Tape the tapestry', 'fine')).toBe('Tape the tapestry');
  });

  it('tells a desktop player how to skip the intro with a click or Esc', () => {
    expect(skipIntroPrompt('coarse')).toBe('Tap anywhere to skip');
    expect(skipIntroPrompt('fine')).toBe('Click anywhere or press Esc to skip');
  });

  it('words every coach mark for the device', () => {
    for (const role of Object.values(Role)) {
      for (const id of ['role', 'night', 'pack', 'speak', 'vote'] as const) {
        expect(coachLine(id, role, 'fine')).not.toMatch(/\btap\b/i);
      }
    }
    expect(coachLine('vote', Role.VILLAGER, 'fine')).toMatch(/^Click the seat/);
    expect(coachLine('vote', Role.VILLAGER, 'coarse')).toMatch(/^Tap the seat/);
    expect(coachLine('speak', Role.VILLAGER, 'fine')).toContain('click a ready line');
  });
});
