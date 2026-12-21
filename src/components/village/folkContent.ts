/**
 * Words for Village Folk. Every rule line is read off the engine and the board
 * configs (src/gameEngine.ts, src/hooks/gameState/*, src/constants.ts), never
 * invented: change the rules there and these lines must follow.
 */
import { MODE_12_PLAYER, MODE_9_PLAYER } from '../../constants';
import { getRoleCamp } from '../../gameEngine';
import { Role, type GameConfig } from '../../types';

/** Gallery order: the five named roles first, then the plain Villager. */
export const VILLAGE_FOLK_ROLES: readonly Role[] = [
  Role.WEREWOLF,
  Role.SEER,
  Role.WITCH,
  Role.HUNTER,
  Role.IDIOT,
  Role.VILLAGER,
];

/** The seventh scroll in the strip: a one-page rules summary. */
export const HOW_TO_PLAY = 'how-to-play' as const;
export type FolkEntry = Role | typeof HOW_TO_PLAY;
export const FOLK_ENTRIES: readonly FolkEntry[] = [...VILLAGE_FOLK_ROLES, HOW_TO_PLAY];

export const isFolkRole = (value: unknown): value is Role =>
  VILLAGE_FOLK_ROLES.includes(value as Role);

/** Seal glyphs that mark each role instead of an icon. */
export const FOLK_GLYPHS: Record<Role, string> = {
  [Role.WEREWOLF]: '狼',
  [Role.SEER]: '卜',
  [Role.WITCH]: '巫',
  [Role.HUNTER]: '猎',
  [Role.IDIOT]: '痴',
  [Role.VILLAGER]: '民',
};
export const HOW_TO_PLAY_GLYPH = '规';

export const factionLine = (role: Role): string =>
  getRoleCamp(role) === 'WEREWOLF' ? 'The pack' : 'The village';

/** What the role does, from the night actions and day resolution in the engine. */
export const FOLK_POWERS: Record<Role, string> = {
  [Role.WEREWOLF]:
    'Each night the pack agrees on one player to kill. By day they speak and vote as if they were villagers.',
  [Role.SEER]:
    'Each night the Seer checks one player and learns whether they are a werewolf.',
  [Role.WITCH]:
    'She holds one antidote and one poison, each good once per game. The antidote saves the wolves’ victim; she can save herself only on the first night.',
  [Role.HUNTER]:
    'Killed by the wolves or exiled by vote, the Hunter takes one player down with a last shot. Poisoned by the Witch, he cannot shoot.',
  [Role.IDIOT]:
    'The first time the village votes the Idiot out, he shows his card and lives, but loses his vote for the rest of the match.',
  [Role.VILLAGER]:
    'No power at night. Listen to the speeches, follow the votes, and find the wolves by reason alone.',
};

/** computeWinner: no wolf alive, or every plain villager or every power role gone. */
export const VILLAGE_WIN =
  'The village wins when no werewolf is left alive.';
export const PACK_WIN =
  'The pack wins when every plain villager is dead, or every villager with a power (Seer, Witch, Hunter, Idiot) is dead.';

export const winLine = (role: Role): string =>
  getRoleCamp(role) === 'WEREWOLF' ? PACK_WIN : VILLAGE_WIN;

const ROLE_NOUNS: Record<Role, [string, string]> = {
  [Role.WEREWOLF]: ['werewolf', 'werewolves'],
  [Role.SEER]: ['Seer', 'Seers'],
  [Role.WITCH]: ['Witch', 'Witches'],
  [Role.HUNTER]: ['Hunter', 'Hunters'],
  [Role.IDIOT]: ['Idiot', 'Idiots'],
  [Role.VILLAGER]: ['villager', 'villagers'],
};

/** "3 werewolves, Seer, Witch, Hunter, 3 villagers", counted from a board's roles. */
export const describeSetup = (config: Pick<GameConfig, 'roles'>): string =>
  VILLAGE_FOLK_ROLES
    .map(role => {
      const count = config.roles.filter(item => item === role).length;
      if (count === 0) return null;
      const [one, many] = ROLE_NOUNS[role];
      return count === 1 ? one : `${count} ${many}`;
    })
    .filter((part): part is string => part !== null)
    .join(', ');

export interface RulesSection {
  title: string;
  lines: readonly string[];
}

export const HOW_TO_PLAY_SECTIONS: readonly RulesSection[] = [
  {
    title: 'The village',
    lines: [
      `${MODE_9_PLAYER.playerCount} players: ${describeSetup(MODE_9_PLAYER)}.`,
      `${MODE_12_PLAYER.playerCount} players: ${describeSetup(MODE_12_PLAYER)}.`,
      'You play one seat; the AI plays the rest. Nobody knows anyone’s card but their own, and the wolves know each other.',
    ],
  },
  {
    title: 'Night, then day',
    lines: [
      'Night: the werewolves choose a victim, the Seer checks one player, the Witch may save or poison.',
      'Day: the night’s dead are named and give last words. The living speak in turn, then vote to exile one player. A tied vote exiles no one.',
    ],
  },
  {
    title: 'Powers',
    lines: VILLAGE_FOLK_ROLES.filter(role => role !== Role.VILLAGER && role !== Role.WEREWOLF).map(
      role => `${ROLE_NOUNS[role][0]}: ${FOLK_POWERS[role]}`,
    ),
  },
  {
    title: 'How it ends',
    lines: [VILLAGE_WIN, PACK_WIN],
  },
];

export const HOW_TO_PLAY_CLOSING =
  'Each match is one night the armillary foretells. Fall, and you wake in your lodging.';
