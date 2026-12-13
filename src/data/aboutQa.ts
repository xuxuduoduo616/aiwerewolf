/**
 * Player-facing explanation of the AI. Every number here comes from the code:
 * beliefTracker, playerMemory, speechEvidenceParser, actionSelector,
 * DIFFICULTY_CONFIGS, replaySelectors, and the provider-adapter function.
 * Update the answer when the behaviour changes.
 */
export interface QaTable {
  caption: string;
  head: readonly string[];
  rows: readonly (readonly string[])[];
}

export interface QaItem {
  id: string;
  question: string;
  answer: readonly string[];
  points?: readonly string[];
  table?: QaTable;
}

export interface QaGroup {
  id: string;
  title: string;
  items: readonly QaItem[];
}

export const ABOUT_QA: readonly QaGroup[] = [
  {
    id: 'game',
    title: 'The game today',
    items: [
      {
        id: 'what-is-it',
        question: 'What is AI Werewolf, and what stage is it at?',
        answer: [
          'It is a Werewolf game for one human. You take one seat, and AI players fill the rest of a 9-player or 12-player village.',
          'You can play full matches: night actions, speeches, votes, and a post-game review. There are no online matches with other people yet, and payments and redeem codes are not open.',
        ],
      },
    ],
  },
  {
    id: 'suspicion',
    title: 'Suspicion and decisions',
    items: [
      {
        id: 'whom-to-suspect',
        question: 'How do AI players decide whom to suspect?',
        answer: [
          'Each AI player keeps a private list of everyone else at the table, with a suspicion score beside each seat. The scores move when something happens that this player is allowed to know: a speech, a vote, a Seer check of their own.',
          'There is no shared list. Player 3 may be sure about you while Player 7 has not noticed you.',
        ],
      },
      {
        id: 'score',
        question: 'How does the suspicion score work?',
        answer: [
          'A score runs from 0 (trusted) to 1 (certain wolf). Everyone starts at 0.5, meaning “no idea”. Werewolves are the exception: they know their teammates from the start.',
          'Speech counts for more when the listener finds the speaker credible and when the claim is clear. These are typical changes:',
        ],
        table: {
          caption: 'Typical effect on one listener’s score',
          head: ['What happened', 'Change'],
          rows: [
            ['Someone accuses a seat', 'about +0.06'],
            ['Someone defends a seat', 'about −0.04'],
            ['Someone claims a Seer check: wolf', 'about +0.12'],
            ['Someone claims a Seer check: good', 'about −0.10'],
            ['A vote is cast against a seat', 'about +0.02 for onlookers, +0.15 for the voter'],
            ['The Seer checks a seat', 'exactly 0 or 1, for that Seer only'],
          ],
        },
      },
      {
        id: 'updates',
        question: 'When do suspicion targets change during a match?',
        answer: ['Not on a timer. They change at fixed moments:'],
        points: [
          'Speeches count immediately, so the last speaker of the day has heard everyone before them. Your speeches are read by the same rules as AI speeches.',
          'Votes count together, after every ballot is in.',
          'Night results stay private. A Seer’s check changes only that Seer’s list, and the Witch’s save changes only the Witch’s.',
          'When a player dies, they leave the list of suspects. Their role is not revealed, so the AI players learn nothing about who was right. An Idiot who flips their card is the exception.',
        ],
      },
      {
        id: 'votes',
        question: 'How does suspicion turn into a vote?',
        answer: [
          'After the speeches, a villager-side AI normally votes for its highest score, with extra weight for seats that keep voting together. Otherwise it picks from its top three suspects or at random. Difficulty sets how often it keeps to its plan (see the table).',
          'Werewolves look for a non-wolf the village already distrusts. At higher difficulty they agree on one target more often.',
        ],
        table: {
          caption: 'How often a villager-side AI votes for its top suspect by plan',
          head: ['Difficulty', 'Follows the plan'],
          rows: [['Beginner', '45%'], ['Intermediate', '72%'], ['Expert', '92%']],
        },
      },
      {
        id: 'hidden-roles',
        question: 'Can AI players see hidden roles?',
        answer: [
          'No. The game program knows every role, but an AI player is only given what a human in that seat would know. Werewolves know their teammates, and a Seer knows their own results. Other roles appear as “?” in the prompt, and private night messages are left out.',
        ],
      },
    ],
  },
  {
    id: 'language-models',
    title: 'What the language models do',
    items: [
      {
        id: 'llm-role',
        question: 'Do the LLMs make decisions, or only write the dialogue?',
        answer: [
          'They write dialogue: daytime speeches and the werewolves’ night chat. Votes, checks, kills, saves, poison, and the Hunter’s shot are chosen by the game’s own rules and scores.',
          'There is one indirect effect. Other AI players read the finished speech, so the way a model words an accusation can move their scores, just as your wording can.',
        ],
      },
      {
        id: 'prompt-contents',
        question: 'What is in the prompt sent to an LLM?',
        answer: ['For a daytime speech, the prompt contains:'],
        points: [
          'The speaker’s seat, role, and a short brief for playing that role. A Seer also gets last night’s check.',
          'A speaking style.',
          'The round, who died last night, who is alive, and which roles are publicly known.',
          'Recent public speeches and up to twelve recent votes.',
          'A one-line summary of the speaker’s own suspicion: top suspect, most trusted seat, and recent reasons. A werewolf gets a suggestion of whom to pressure instead.',
          'For werewolves, the private night plan, with an instruction never to reveal it.',
          'Limits on length, language, and which seats may be mentioned.',
        ],
      },
      {
        id: 'prompt-building',
        question: 'How is the prompt built for each player and situation?',
        answer: [
          'The game writes a new one for every speech, from that player’s point of view at that moment. On the first morning it says there are no votes to cite. Later it includes the actual votes. If nobody has spoken yet, it tells the speaker not to react to anyone.',
          'The reply is checked before you see it. If it mentions a seat that is not in the match, uses the wrong language, or is too short, the model may get one chance to correct it. If that fails, another model or the built-in dialogue takes over.',
        ],
      },
      {
        id: 'personalities',
        question: 'Why do AI players behave and speak differently?',
        answer: [
          'Their voices come from three things: a village character linked to the seat, one of fifteen speaking styles dealt at random, and, in Multi-AI matches, the language model assigned to the seat. These change wording, not strategy.',
          'Their decisions differ because each has a different role, different private knowledge, and its own suspicion list. Random choices and the match difficulty add the rest.',
        ],
      },
      {
        id: 'quota',
        question: 'What happens when the daily quota runs out?',
        answer: [
          'Your match continues. Dialogue first moves to a lighter online model. If that is unavailable, or the whole day’s budget is spent, it moves to the local fallback in your browser.',
          'The local fallback is not a language model. It is a library of prewritten lines, filled in with the seats and suspects from your match, so it repeats itself more. Rules, suspicion scores, and votes are the same as before.',
          'There are two daily quotas: one for each network, shared by everyone on the same connection, and one for the whole site. Neither belongs to your account, so reaching one says nothing about you. Both reset at 00:00 UTC. Signed-in players get a mail with the reset time on their own clock.',
        ],
      },
    ],
  },
  {
    id: 'review',
    title: 'The post-game review',
    items: [
      {
        id: 'review-chart',
        question: 'How is the review chart made?',
        answer: [
          'The game records every AI player’s suspicion list each round, after the votes are counted and before the exile. “Suspicion over time” draws one line per AI player showing how much they suspected you, plus a highlighted average.',
          'It is a recording. No language model writes or interprets it. Your browser keeps the five most recent finished matches.',
        ],
      },
      {
        id: 'review-changes',
        question: 'What do the rises and drops in the review mean?',
        answer: [
          'A rise means that the speeches and votes since the previous point made that AI player trust you less. A drop means someone defended you, claimed a good check on you, or voted against you while being distrusted themselves. A drop straight to zero is the Seer’s own check finding you good.',
          'The game does not mark turning points. Look for the round where the average jumps, then read the vote reasons for that round. The lines stop in the round you are eliminated.',
          'The chart shows what they believed, not whether they were right. Werewolves are included, and they already know whether you are one of them.',
        ],
      },
    ],
  },
  {
    id: 'mistakes',
    title: 'When something looks wrong',
    items: [
      {
        id: 'mistakes-why',
        question: 'Why does an AI player sometimes make a mistake or contradict itself?',
        answer: ['Some mistakes are intended, and some are limits of the system:'],
        points: [
          'Lower difficulties make more random checks, kills, shots, and votes on purpose.',
          'Speech and vote are produced separately. A player can accuse Player 4, hear two more speeches, and vote for Player 6.',
          'Speeches are read by fixed rules, not by a language model. “Is Player 3 a wolf?” can be taken as an accusation. Writing “I suspect Player 3” is clearer.',
          'If a model’s reply is rejected, a prewritten line takes its place and may fit the moment less well.',
        ],
      },
      {
        id: 'report',
        question: 'How do I report strange AI behaviour?',
        answer: [
          'Open Help and choose “AI player speech or behaviour seems wrong”. Include the round, the seat number, and what the player said or did. A screenshot of the speech helps most.',
        ],
      },
    ],
  },
];

export const ABOUT_FLOW: readonly { title: string; detail: string }[] = [
  { title: 'Something happens', detail: 'A speech, a vote, a Seer check, or a death' },
  { title: 'Suspicion scores move', detail: 'Only for players allowed to know about it' },
  { title: 'A prompt is written', detail: 'Role, public events, and the speaker’s top suspect' },
  { title: 'The model writes a speech', detail: 'Checked, shown to you, then read by the other AI players' },
];
