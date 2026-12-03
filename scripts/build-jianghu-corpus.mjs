#!/usr/bin/env node
/**
 * Builds the 100% original bilingual (ZH + EN) Jianghu Ink-Wash speech corpus
 * for AI Werewolf's six playable roles.
 *
 * Every entry is authored specifically for AI Werewolf:
 *   - Light Jianghu Chinese + Atmospheric Wuxia-Noir English
 *   - Tagged by Jianghu archetype (elder, swordsman, scholar, tavern, hermit, ranger)
 *   - Supports `{target}` / `{trust}` dynamic seat interpolation (plus target-free entries)
 *   - Concise 2-3 sentences (~25-55 EN words / ~45-95 ZH chars) for single-clip Cloud TTS
 *   - Zero Japanese kana, zero third-party AIWolf entities, zero hardcoded seat numbers
 *
 * Usage: node scripts/build-jianghu-corpus.mjs
 */

import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = join(REPO_ROOT, 'src/data');

// Archetype voice templates: [archetypeId, zhPrefix, enPrefix]
const ARCHETYPE_OPENERS = [
  ['elder', '老夫观之，', 'An old hand reads the room clearly: '],
  ['swordsman', '废话少说，', 'Cut the talk—'],
  ['scholar', '依在下推演，', 'Tracing the ledger from dusk to dawn, '],
  ['tavern', '诸位且听我一言，', 'Hear me out at this table—'],
  ['hermit', '山雾未散，', 'The evening mist is still thick, yet '],
  ['ranger', '我看得真切，', 'Make no mistake—'],
];

const ARCHETYPE_ENDINGS = {
  elder: { zh: '莫要被迷雾遮了眼。', en: 'Do not let the fog blind this village.' },
  swordsman: { zh: '今日就按此落票，过。', en: 'Cast the vote and move on.' },
  scholar: { zh: '望诸位细品这条逻辑链。', en: 'Weigh that chain of evidence before voting.' },
  tavern: { zh: '大伙儿别被带偏节奏！', en: 'Do not let anyone steer this crowd astray!' },
  hermit: { zh: '待看今夜落子便见分晓。', en: 'Tonight will prove whether this read holds.' },
  ranger: { zh: '别给狼队留喘息之机。', en: 'Leave the wolves no room to breathe.' },
};

const mk = (role, day, tags, zh, en) => ([
  { text: zh, role, day, tags: [...tags, 'lang:zh'] },
  { text: en, role, day, tags: [...tags, 'lang:en'] },
]);

function expandTargeted(role, day, baseTags, cores) {
  const out = [];
  for (let i = 0; i < cores.length; i++) {
    const [zhCore, enCore, extraTags = []] = cores[i];
    for (const [archId, zhOpen, enOpen] of ARCHETYPE_OPENERS) {
      const end = ARCHETYPE_ENDINGS[archId];
      const zh = `${zhOpen}${zhCore}${end.zh}`;
      const en = `${enOpen}${enCore} ${end.en}`;
      out.push(...mk(role, day, [...baseTags, ...extraTags, `archetype:${archId}`], zh, en));
    }
  }
  return out;
}

function buildVillager() {
  const entries = [
    ...expandTargeted('VILLAGER', 1, ['accuse', 'target_required'], [
      [
        '{target}号刚才表水支支吾吾、全程避重就轻，像极了藏在暗处的狼人，我怀疑{target}号并先投{target}号。',
        'Player {target} dodged every real question with a shaky defense; I suspect Player {target} is a wolf and I am voting Player {target}.',
      ],
      [
        '{target}号急着替别人遮掩却盘不出半条铁逻辑，分明是在带节奏，今日先出{target}号。',
        'Player {target} rushed to shield another seat without a shred of proof, steering the crowd—let us vote Player {target} out today.',
      ],
      [
        '对照前夜风声与刚才发言，{target}号的说辞前后矛盾，我认{target}号是狼坑，建议集中票出{target}号。',
        'Compare last night with today and Player {target} contradicts their own alibi; I suspect Player {target} and urge a vote on Player {target}.',
      ],
    ]),
    ...expandTargeted('VILLAGER', 2, ['accuse', 'vote_analysis', 'target_required'], [
      [
        '翻看昨日票型，{target}号顺风冲票却不敢正面回应质疑，狼面极重，这轮务必投{target}号。',
        'Look at yesterday’s ballot—Player {target} piled onto a convenient vote and avoided scrutiny; Player {target} looks guilty, so vote Player {target}.',
      ],
      [
        '{target}号一味把水搅浑、专挑安静席位当抗推位，这绝非闭眼好人心态，我坚定投{target}号。',
        'Player {target} is muddying the water and pushing quiet seats as scapegoats; that is wolf play, and my vote stays on Player {target}.',
      ],
    ]),
    ...expandTargeted('VILLAGER', 3, ['late_push', 'accuse', 'target_required'], [
      [
        '局势已至残局，容不得半点犹豫。{target}号一路划水倒钩、逻辑破绽最大，今日一举放逐{target}号！',
        'We are in the endgame with no margin for error. Player {target} coasted through the fog with the weakest alibi—exile Player {target} today!',
      ],
    ]),
    ...expandTargeted('VILLAGER', 1, ['defend', 'trust_required'], [
      [
        '{trust}号发言坦荡、视角干净，不像做戏的狼人，我暂且信{trust}号是好人，今天先不碰{trust}号。',
        'Player {trust} spoke plainly with a clean village perspective; I trust Player {trust} as innocent for now and will not vote there.',
      ],
    ]),
    // Target-free general villager speeches (safe when no targetId is supplied)
    ...expandTargeted('VILLAGER', 1, ['general', 'early_probe'], [
      [
        '我是闭眼村民，手里虽无神职信息，但谁在替人打掩护、谁在空口带节奏，听完这一圈自然水落石出。',
        'I am a plain villager with no night power, yet listening closely to who hedges and who pushes will expose the wolves under the lanterns.',
      ],
      [
        '首日线索尚浅，但真正的好人会主动盘清票型，绝不会只挑软柿子捏；诸位先把前后矛盾的发言记在心里。',
        'First-day clues are thin, yet honest villagers lay out clear reasoning instead of coasting; mark every contradiction we hear around this table.',
      ],
    ]),
    ...expandTargeted('VILLAGER', 2, ['general', 'vote_analysis'], [
      [
        '经过一轮放逐与夜色沉浮，票型比花言巧语更诚实。好人务必把票归拢，切忌分散让狼队钻了空子。',
        'After a night and a vote, ballots speak louder than polished stories. The village must unite its votes instead of letting wolves split the table.',
      ],
    ]),
  ];
  return entries;
}

function buildSeer() {
  const entries = [
    ...expandTargeted('SEER', 1, ['seer_speech', 'seer_check_wolf', 'target_required'], [
      [
        '我乃真预言家，昨夜夜观天象查验{target}号，发现{target}号乃是狼人（查杀）！今日全村务必先出{target}号。',
        'I am the Seer. Beneath last night’s moon I checked Player {target} and found a werewolf—Player {target} is a confirmed wolf, so vote Player {target} out today.',
      ],
      [
        '明牌报验：我是预言家，昨夜验出{target}号是铁狼查杀！谁再替{target}号辩护便是狼队友，今天直接投{target}号。',
        'I claim Seer and bring a hard result: I checked Player {target} last night and Player {target} is a werewolf. Anyone defending Player {target} is suspect—vote Player {target}.',
      ],
    ]),
    ...expandTargeted('SEER', 2, ['seer_speech', 'seer_check_wolf', 'target_required'], [
      [
        '我是真预言家，昨夜再次窥破迷雾，验出{target}号是狼人查杀。别被假预言家带偏，今日锁定出{target}号。',
        'As the true Seer, my night check caught Player {target}—Player {target} is a werewolf. Ignore any fake Seer and lock the village vote on Player {target}.',
      ],
    ]),
    ...expandTargeted('SEER', 1, ['seer_speech', 'seer_check_good', 'trust_required'], [
      [
        '我是真预言家，昨夜查验{trust}号确认是好人（金水）。请好人信我报验，今日先从外置位与对跳中找狼。',
        'I am the Seer: last night I checked Player {trust} and cleared Player {trust} as innocent. Trust that clear and hunt the wolves among the remaining seats.',
      ],
    ]),
    ...expandTargeted('SEER', 2, ['seer_speech', 'accuse', 'target_required'], [
      [
        '我是预言家，场上对跳的假预言家漏洞百出，且{target}号一味帮腔冲锋，我怀疑{target}号是狼，今天先投{target}号。',
        'I am the Seer, and the rival claim does not hold up—Player {target} backed that fake Seer aggressively, so I suspect Player {target} and vote Player {target}.',
      ],
    ]),
    // Target-free Seer speeches
    ...expandTargeted('SEER', 1, ['seer_speech', 'general'], [
      [
        '我是真预言家，今夜起每轮查验都会如实禀报全村。请女巫与好人对照两边的逻辑与票型，辨清谁在悍跳。',
        'I am the Seer and I will lay every night check openly before the village. Compare both claims against the vote record to expose any fake Seer.',
      ],
      [
        '暗月之下真假预言家必有一狼，请诸位紧盯谁在急于把真验人踩死，稳住票型就能把狼坑一网打尽。',
        'When two Seers stand beneath the moon, one is a werewolf—watch who scrambles to silence real evidence and hold the village vote steady.',
      ],
    ]),
  ];
  return entries;
}

function buildWitch() {
  const entries = [
    ...expandTargeted('WITCH', 1, ['witch_info', 'accuse', 'target_required'], [
      [
        '药香未散，夜里的风向我心里有数。{target}号白天发言急于带节奏转移视线，我高度怀疑{target}号是狼，今日投{target}号。',
        'I watched the night unfold closely, and Player {target} is rushing to distract the village by day—I strongly suspect Player {target} is a wolf and vote Player {target}.',
      ],
      [
        '昨夜暗流涌动，我暂且留一手底牌。但{target}号逻辑硬伤太明显、刻意踩好人，建议今天先出{target}号。',
        'The night told its own quiet story, and Player {target} is pushing weak accusations against innocent seats—I suspect Player {target} and urge voting Player {target}.',
      ],
    ]),
    ...expandTargeted('WITCH', 2, ['witch_info', 'accuse', 'target_required'], [
      [
        '到了这个轮次没必要藏着掖着：结合夜间讯息与白日票型，{target}号最像藏刀的狼人，今日先推{target}号，夜里我自有定夺。',
        'At this stage there is no reason to stay vague: between night clues and day ballots, Player {target} fits the werewolf slot best—vote Player {target} today.',
      ],
    ]),
    ...expandTargeted('WITCH', 1, ['witch_info', 'defend', 'trust_required'], [
      [
        '我心里有明镜：{trust}号视角清白、绝非昨夜作祟之狼，我保{trust}号是好人，诸位把目光转向别处。',
        'I have good reason to clear Player {trust}—Player {trust} reads innocent to me, so defend Player {trust} and look elsewhere for the wolves.',
      ],
    ]),
    // Target-free Witch speeches
    ...expandTargeted('WITCH', 1, ['witch_info', 'general'], [
      [
        '昨夜的动静我已记在心中，白日先听全桌表水与对跳，谁在借刀杀人、谁在浑水摸鱼，很快就会露出马脚。',
        'I have noted what stirred during the night; let everyone speak first, because the ones trying to steer the vote will soon betray themselves.',
      ],
      [
        '解药与毒药皆是村中重器，容不得轻信一面之词。请神职与好人把逻辑说透，我自然会站在理据更硬的一边。',
        'Careful timing matters more than haste. Lay out clear facts around this table and I will back the side whose reasoning stands firm.',
      ],
    ]),
  ];
  return entries;
}

function buildHunter() {
  const entries = [
    ...expandTargeted('HUNTER', 1, ['hunter_warning', 'accuse', 'target_required'], [
      [
        '我手里虽按兵不动，但眼睛雪亮。{target}号发言虚浮、专挑好人下绊子，我怀疑{target}号是狼，今天先投{target}号。',
        'My hand stays steady, and my eyes are open. Player {target} spun a hollow defense while targeting innocent seats—I suspect Player {target} and vote Player {target}.',
      ],
      [
        '谁敢在这张桌上胡乱污蔑好人，我绝不客气。{target}号的指控毫无根基、满口带节奏，今日直接出{target}号。',
        'Anyone throwing baseless accusations at this table will answer for it. Player {target} offered zero proof—I suspect Player {target} and vote Player {target}.',
      ],
    ]),
    ...expandTargeted('HUNTER', 2, ['hunter_warning', 'accuse', 'target_required'], [
      [
        '若有人想把我当抗推位，先掂量清楚后果！我看{target}号两轮票型都在护狼，这轮集中出{target}号。',
        'Think twice before trying to frame me as a scapegoat! Player {target} has shielded wolves across two rounds—exile Player {target} today.',
      ],
    ]),
    ...expandTargeted('HUNTER', 1, ['defend', 'trust_required'], [
      [
        '{trust}号敢说敢担、逻辑干脆，我看{trust}号像真好人，先保{trust}号一轮。',
        'Player {trust} spoke boldly with clean logic; I trust Player {trust} as innocent for this round.',
      ],
    ]),
    // Target-free Hunter speeches
    ...expandTargeted('HUNTER', 1, ['hunter_warning', 'general'], [
      [
        '暗箭难防，明枪更烈。好人别怕狼队吓唬，谁的发言前后对不上，我就盯着谁投到底。',
        'Shadow blades are sneaky, yet a steady shot ends the bluff. Do not flinch at wolf pressure—focus on whichever story breaks under scrutiny.',
      ],
      [
        '我不喜绕弯子：今天先出逻辑最硬伤的席位，若是好人走偏了路，狼队今夜便要得逞。',
        'I have no patience for riddles: vote out the weakest alibi today, or the wolves will own the night.',
      ],
    ]),
  ];
  return entries;
}

function buildIdiot() {
  const entries = [
    ...expandTargeted('IDIOT', 1, ['idiot_defense', 'accuse', 'target_required'], [
      [
        '莫笑我平时看戏，桌上谁在演戏我门儿清。{target}号装得太刻意、字里行间都在躲票型，我怀疑{target}号是狼，投{target}号。',
        'Laugh if you like, yet I can spot a rehearsed act from across the courtyard. Player {target} dodged the vote record—I suspect Player {target} and vote Player {target}.',
      ],
      [
        '人人都爱拿安静席位开刀，却没人细看{target}号一直在顺风踩人。我认{target}号可疑，今天推{target}号。',
        'Everyone picks on quiet seats while ignoring how eagerly Player {target} piled on. Player {target} looks guilty to me—vote Player {target} today.',
      ],
    ]),
    ...expandTargeted('IDIOT', 2, ['idiot_defense', 'accuse', 'target_required'], [
      [
        '就算我这一票险些被推，也看得清清白白：{target}号昨日带头冲票、逻辑漏洞最大，请好人合议出{target}号。',
        'Even under fire, my eyes stay clear: Player {target} led a shady push yesterday with the flimsiest excuse—unite the vote on Player {target}.',
      ],
    ]),
    ...expandTargeted('IDIOT', 1, ['defend', 'trust_required'], [
      [
        '{trust}号说话不拐弯抹角、心态稳当，我看{trust}号是好人，值得留到后面。',
        'Player {trust} spoke plainly without games or panic; I trust Player {trust} as a good villager.',
      ],
    ]),
    // Target-free Idiot speeches
    ...expandTargeted('IDIOT', 1, ['idiot_defense', 'general'], [
      [
        '世人常说难得糊涂，可在狼村里偏要留一半清醒。诸位别急着跟风盲推，先听清谁在暗中煽风点火。',
        'Playing the fool is easy, yet staying awake keeps you alive in this village. Slow down before following the loudest voice and spot who is fanning the flames.',
      ],
      [
        '我只是个在边上听书的局中人，谁逻辑自洽我就帮谁，谁强行把好人往火坑里推，今天定要拆穿他。',
        'I sit quietly and listen to every tale—back the clearest logic and expose whoever keeps pushing innocent players toward the gallows.',
      ],
    ]),
  ];
  return entries;
}

function buildWerewolf() {
  // IMPORTANT: Day speeches NEVER self-reveal wolf alignment!
  const dayEntries = [
    ...expandTargeted('WEREWOLF', 1, ['wolf_day_speech', 'accuse', 'target_required'], [
      [
        '听完这一圈，{target}号发言最让人不踏实，处处挑刺却拿不出实锤，我怀疑{target}号是狼，今天先投{target}号。',
        'Listening around the table, Player {target} sounded the most forced—attacking others without proof. I suspect Player {target} is a wolf and vote Player {target}.',
      ],
      [
        '我觉得好人别被绕晕了，{target}号刚才那段表水明显心虚、刻意回避关键问题，这轮先把{target}号投出去。',
        'Let us not overthink this: Player {target} sounded nervous and sidestepped the main question. I suspect Player {target} and urge voting Player {target} out.',
      ],
      [
        '{target}号一直试图把风向往无辜席位引，这种打法太像藏在暗处的狼人，今日我把票挂在{target}号身上。',
        'Player {target} keeps trying to steer suspicion onto quiet villagers, which looks like classic wolf misdirection—my vote goes on Player {target}.',
      ],
    ]),
    ...expandTargeted('WEREWOLF', 2, ['wolf_day_speech', 'accuse', 'target_required'], [
      [
        '对比两轮发言与票型，{target}号前后态度大变、逻辑完全站不住脚，好人别再犹豫，今天一起出{target}号。',
        'Compare both rounds and Player {target} flipped stances with no real evidence; villagers should not hesitate—vote Player {target} out today.',
      ],
      [
        '场上局势已经很明朗，{target}号一直在带偏节奏消耗好人轮次，我认{target}号是狼，今日坚决投{target}号。',
        'The table is clear enough now: Player {target} keeps wasting rounds with shaky claims. I suspect Player {target} and am voting Player {target}.',
      ],
    ]),
    ...expandTargeted('WEREWOLF', 3, ['wolf_day_speech', 'late_push', 'accuse', 'target_required'], [
      [
        '走到最后关头容不得投错，{target}号始终拿不出令人信服的视角，这轮务必集中出{target}号。',
        'At this late hour one bad vote loses the village. Player {target} still has no credible perspective—focus the vote on Player {target} today.',
      ],
    ]),
    // Fake-Seer / cover claims (legitimate Werewolf strategy, no self-reveal!)
    ...expandTargeted('WEREWOLF', 1, ['wolf_day_speech', 'wolf_fake_seer', 'target_required'], [
      [
        '我才是真预言家！昨夜查验{target}号乃是狼人查杀，外面那个乱报验的才是假预言家，请全村跟我先出{target}号。',
        'I am the true Seer! Last night I checked Player {target} and saw a werewolf—do not trust any rival claim; vote Player {target} out with me today.',
      ],
    ]),
    // Target-free wolf day speeches (strictly clean cover, zero self-reveal)
    ...expandTargeted('WEREWOLF', 1, ['wolf_day_speech', 'general'], [
      [
        '首日信息还不多，我是普通好人，先听清楚每个人的逻辑链再定票，绝不随大流盲投。',
        'Information is scarce on day one; as an ordinary villager I want to hear everyone’s logic clearly before locking my vote.',
      ],
      [
        '夜里虽起波澜，但白天盘逻辑讲究证据。谁发言最空洞、最爱扣帽子，今天就把焦点放到谁身上。',
        'Last night was tense, yet daytime calls for proof. Watch whoever throws empty accusations and put pressure there.',
      ],
    ]),
  ];

  // Wolf-team private night chat (internal only; never picked for daytime!)
  const nightEntries = [
    ...expandTargeted('WEREWOLF', 0, ['wolf_night_chat', 'target_required'], [
      [
        '夜色已深，{target}号白日气势最盛且疑为神职，今夜先对{target}号落刀，明日白天分散站边稳住局面。',
        'Night is deep—Player {target} carries too much influence and reads like a key power role. Strike Player {target} tonight and split our cover cleanly by day.',
      ],
      [
        '今夜刀口锁定{target}号最稳妥，断其视角后明日顺势把焦点引向外置位，切记不要盲目互保暴露狼坑。',
        'Lock tonight’s kill on Player {target} to cut their info line, then shift pressure onto outer seats tomorrow without over-defending each other.',
      ],
    ]),
    ...expandTargeted('WEREWOLF', 0, ['wolf_night_chat', 'general'], [
      [
        '今夜先除掉最有威胁的发言位，天亮后一人控节奏、一人做低伏倒钩，莫要同时把票压在同一点上。',
        'Remove the biggest threat tonight; at dawn, one of us leads the table while another blends in quietly—do not clump every defense together.',
      ],
    ]),
  ];

  return [...dayEntries, ...nightEntries];
}

const POOLS = {
  villager: buildVillager(),
  werewolf: buildWerewolf(),
  seer: buildSeer(),
  witch: buildWitch(),
  hunter: buildHunter(),
  idiot: buildIdiot(),
};

const KANA_RE = /[\u3040-\u30ff]/;
const SEAT_NUM_RE = /\d+\s*号|\b(?:player|seat)\s*\d+\b/i;

const summary = {};
let total = 0;

for (const [key, entries] of Object.entries(POOLS)) {
  // Deduplicate by exact text and verify strict hygiene
  const seen = new Set();
  const clean = [];
  for (const entry of entries) {
    if (KANA_RE.test(entry.text)) {
      throw new Error(`Japanese kana detected in ${key}: ${entry.text}`);
    }
    if (SEAT_NUM_RE.test(entry.text)) {
      throw new Error(`Hardcoded seat number detected in ${key}: ${entry.text}`);
    }
    if (seen.has(entry.text)) continue;
    seen.add(entry.text);
    clean.push(entry);
  }
  writeFileSync(join(DATA_DIR, `${key}_speeches.json`), `${JSON.stringify(clean, null, 2)}\n`, 'utf8');
  summary[key.toUpperCase()] = clean.length;
  total += clean.length;
}

writeFileSync(join(DATA_DIR, 'library_summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
console.log(`Built 100% original bilingual Jianghu speech corpus: ${total} entries across 6 roles.`, summary);
