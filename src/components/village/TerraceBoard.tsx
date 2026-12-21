import React from 'react';
import type { GameSetup } from '../../lobbyFeatures';
import { Seal } from '../../ui';

/** One special role at the table: its seal glyph and English name. */
interface TerraceRole {
  glyph: string;
  name: string;
}

export interface TerraceBoardSpec {
  id: GameSetup['boardId'];
  /** Accessible name of the choice; e2e and players look for it verbatim. */
  title: string;
  players: number;
  wolves: number;
  specials: readonly TerraceRole[];
  villagers: number;
}

const SEER: TerraceRole = { glyph: '卜', name: 'Seer' };
const WITCH: TerraceRole = { glyph: '巫', name: 'Witch' };
const HUNTER: TerraceRole = { glyph: '猎', name: 'Hunter' };
const IDIOT: TerraceRole = { glyph: '痴', name: 'Idiot' };

export const WOLF_GLYPH = '狼';
export const VILLAGER_GLYPH = '民';

export const TERRACE_BOARDS: readonly TerraceBoardSpec[] = [
  { id: 'nine-player', title: '9-Player Standard', players: 9, wolves: 3, specials: [SEER, WITCH, HUNTER], villagers: 3 },
  { id: 'twelve-player', title: '12-Player Standard', players: 12, wolves: 4, specials: [SEER, WITCH, HUNTER, IDIOT], villagers: 4 },
];

export const getTerraceBoard = (id: GameSetup['boardId']): TerraceBoardSpec =>
  TERRACE_BOARDS.find(board => board.id === id) ?? TERRACE_BOARDS[0];

/** "3 werewolves, Seer, Witch, Hunter, 3 villagers": the plain line under the seals. */
export const describeBoardRoles = (board: TerraceBoardSpec): string =>
  [`${board.wolves} werewolves`, ...board.specials.map(role => role.name), `${board.villagers} villagers`].join(', ');

/** Every seat as a seal glyph, wolves first: one seal per player. */
export const boardSeatGlyphs = (board: TerraceBoardSpec): string[] => [
  ...Array.from({ length: board.wolves }, () => WOLF_GLYPH),
  ...board.specials.map(role => role.glyph),
  ...Array.from({ length: board.villagers }, () => VILLAGER_GLYPH),
];

interface TerraceBoardChoiceProps {
  board: TerraceBoardSpec;
  checked: boolean;
  onSelect: (id: GameSetup['boardId']) => void;
}

/**
 * One table on the Star Terrace: a native radio (arrow keys move between the
 * two), its name, a row of seals with one seal per seat, and the roles in words.
 * The seals are decorative; the plain line carries the same information.
 */
export const TerraceBoardChoice: React.FC<TerraceBoardChoiceProps> = ({ board, checked, onSelect }) => (
  <label className="terrace-board" data-selected={checked || undefined}>
    <input
      className="terrace-board__input"
      type="radio"
      name="board"
      value={board.id}
      checked={checked}
      onChange={() => onSelect(board.id)}
    />
    <span className="terrace-board__title">{board.title}</span>
    <span className="terrace-board__seals" aria-hidden="true">
      <span className="terrace-board__group terrace-board__group--wolves">
        {Array.from({ length: board.wolves }, (_, index) => (
          <Seal key={index} glyph={WOLF_GLYPH} tone="ink" size="sm" />
        ))}
      </span>
      <span className="terrace-board__group">
        {board.specials.map(role => <Seal key={role.name} glyph={role.glyph} tone="paper" size="sm" />)}
      </span>
      <span className="terrace-board__group">
        {Array.from({ length: board.villagers }, (_, index) => (
          <Seal key={index} glyph={VILLAGER_GLYPH} tone="paper" size="sm" />
        ))}
      </span>
    </span>
    <span className="terrace-board__roles">{describeBoardRoles(board)}</span>
  </label>
);
