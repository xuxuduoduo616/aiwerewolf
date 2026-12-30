import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { GAME_MODES } from '../constants';
import {
  AI_EXPRESSION_MODEL_IDS,
  AI_EXPRESSION_MODELS,
  DEFAULT_EXPRESSION_MODEL,
  getAvailableExpressionModels,
  getRecommendedExpressionModel,
} from '../ai/modelCatalog';
import { mapGameSetupToConfig, type GameSetup } from '../lobbyFeatures';
import StartGameFlow, {
  DIFFICULTY_LINES,
  ExpressionModelSelector,
  START_DISCOVERY_WAIT_MS,
  awaitModelsForStart,
  createSinglePlayerConfirmation,
  describeSetup,
  pressStart,
} from './StartGameFlow';
import { TerraceBoardChoice, boardSeatGlyphs, getTerraceBoard } from './village/TerraceBoard';

describe('single-player setup mapping', () => {
  it.each([
    ['nine-player', 'easy', '9-standard'],
    ['nine-player', 'normal', '9-standard'],
    ['nine-player', 'hard', '9-standard'],
    ['twelve-player', 'easy', '12-standard'],
    ['twelve-player', 'normal', '12-standard'],
    ['twelve-player', 'hard', '12-standard'],
  ] as const)('maps %s / %s to %s', (boardId, difficulty, expectedConfigId) => {
    const setup: GameSetup = {
      mode: 'single',
      boardId,
      difficulty,
      expressionModel: DEFAULT_EXPRESSION_MODEL,
    };
    const config = mapGameSetupToConfig(setup);
    expect(config?.id).toBe(expectedConfigId);
    expect(config).toBe(GAME_MODES.find(mode => mode.id === expectedConfigId));
    expect(setup.difficulty).toBe(difficulty);
  });

  it.each([
    null,
    { mode: 'multiplayer', boardId: 'nine-player', difficulty: 'normal' },
    { mode: 'single', boardId: 'limited-board', difficulty: 'normal' },
    { mode: 'single', boardId: 'nine-player', difficulty: 'impossible' },
    { mode: 'single', boardId: 'nine-player', difficulty: 'normal' },
    { mode: 'single', boardId: 'nine-player', difficulty: 'normal', expressionModel: 'invented-model' },
  ])('rejects invalid or unsupported setup %#', setup => {
    expect(mapGameSetupToConfig(setup)).toBeNull();
  });

  it.each(AI_EXPRESSION_MODEL_IDS)('accepts the exact expression model ID %s', expressionModel => {
    expect(mapGameSetupToConfig({
      mode: 'single',
      boardId: 'nine-player',
      difficulty: 'normal',
      expressionModel,
    })?.id).toBe('9-standard');
  });
});

describe('guarded confirmation', () => {
  it('calls final confirmation exactly once under rapid repeat activation', () => {
    const onConfirm = vi.fn();
    const confirm = createSinglePlayerConfirmation(onConfirm);
    const setup: GameSetup = {
      mode: 'single',
      boardId: 'twelve-player',
      difficulty: 'hard',
      expressionModel: 'gemini-3.6-flash',
    };

    expect(confirm(setup)).toBe(true);
    expect(confirm(setup)).toBe(false);
    expect(confirm(setup)).toBe(false);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(setup);
  });

  it('does not lock or invoke the callback for an invalid route', () => {
    const onConfirm = vi.fn();
    const confirm = createSinglePlayerConfirmation(onConfirm);
    expect(confirm({ mode: 'multiplayer' })).toBe(false);
    expect(onConfirm).not.toHaveBeenCalled();

    const valid: GameSetup = {
      mode: 'single',
      boardId: 'nine-player',
      difficulty: 'easy',
      expressionModel: DEFAULT_EXPRESSION_MODEL,
    };
    expect(confirm(valid)).toBe(true);
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});

type AnyElement = React.ReactElement<Record<string, unknown>>;

/** Walk a React element tree, expanding hook-free function components. */
const collect = (node: React.ReactNode, match: (element: AnyElement) => boolean, found: AnyElement[] = []): AnyElement[] => {
  if (Array.isArray(node)) {
    node.forEach(child => collect(child, match, found));
    return found;
  }
  if (!React.isValidElement(node)) return found;
  const element = node as AnyElement;
  if (typeof element.type === 'function') {
    return collect((element.type as (props: unknown) => React.ReactNode)(element.props), match, found);
  }
  if (match(element)) found.push(element);
  collect(element.props.children as React.ReactNode, match, found);
  return found;
};

describe('Star Terrace (StartGameFlow)', () => {
  const callbacks = {
    onBackToLobby: () => undefined,
    onConfirm: () => undefined,
  };
  const page = () => renderToStaticMarkup(<StartGameFlow {...callbacks} />);

  it('is a single step titled Star Terrace, with no mode choice, progress steps or review', () => {
    const html = page();
    expect(html).toMatch(/<h1[^>]*>Star Terrace<\/h1>/);
    expect(html).toContain('Choose tonight’s table. The armillary does the rest.');
    expect(html).toContain('data-tour-target="match-setup"');
    for (const removed of ['Choose Mode', 'Live Multiplayer', 'Roadmap preview', 'data-tour-target="single-player"', 'start-game-progress', 'Step 2', 'Final Confirmation', 'Review Setup']) {
      expect(html).not.toContain(removed);
    }
  });

  it('keeps one Back control (named for e2e and for its visible text) and exactly one Start Game seal', () => {
    const html = page();
    expect(html.match(/aria-label="Go back one step to the Village"/g)).toHaveLength(1);
    expect(html.match(/<button[^>]*>(?:(?!<\/button>).)*Start Game(?:(?!<\/button>).)*<\/button>/g)).toHaveLength(1);
    expect(html.match(/ui-button--seal/g)).toHaveLength(1);
    expect(html).toMatch(/ui-button--seal ui-button--lg[^"]*"[^>]*>.*Start Game/);
  });

  it('removes the locked chips and the multiplayer card', () => {
    const html = page();
    for (const removed of ['Unavailable', 'Limited board', 'Multi-Board', 'Multiplayer', 'disabled=""']) {
      expect(html).not.toContain(removed);
    }
  });

  it('offers both tables as native radios in one group, each with seals and a plain role line', () => {
    const html = page();
    const radios = html.match(/<input[^>]*name="board"[^>]*>/g) ?? [];
    expect(radios).toHaveLength(2);
    expect(radios.every(radio => radio.includes('type="radio"') && !radio.includes('disabled'))).toBe(true);
    expect(html).toContain('9-Player Standard');
    expect(html).toContain('12-Player Standard');
    expect(html).toContain('3 werewolves, Seer, Witch, Hunter, 3 villagers');
    expect(html).toContain('4 werewolves, Seer, Witch, Hunter, Idiot, 4 villagers');
    expect(boardSeatGlyphs(getTerraceBoard('nine-player')).join('')).toBe('狼狼狼卜巫猎民民民');
    expect(boardSeatGlyphs(getTerraceBoard('twelve-player')).join('')).toBe('狼狼狼狼卜巫猎痴民民民民');
  });

  it('selects a table through its radio (arrow keys move native radios in one name group)', () => {
    const onSelect = vi.fn();
    const board = getTerraceBoard('twelve-player');
    const [input] = collect(<TerraceBoardChoice board={board} checked={false} onSelect={onSelect} />, element => element.type === 'input');
    expect(input.props.name).toBe('board');
    (input.props.onChange as () => void)();
    expect(onSelect).toHaveBeenCalledWith('twelve-player');
    expect(renderToStaticMarkup(<TerraceBoardChoice board={board} checked onSelect={onSelect} />)).toContain('data-selected="true"');
  });

  it('picks difficulty from one segmented strip and shows only the selected level\'s line', () => {
    const html = page();
    expect(html).toContain('role="radiogroup" aria-label="Difficulty"');
    expect(html.match(/role="radio"/g)).toHaveLength(3);
    expect(html).toMatch(/aria-checked="true"[^>]*>Intermediate</);
    expect(html).toContain(DIFFICULTY_LINES.normal);
    expect(html).not.toContain(DIFFICULTY_LINES.easy);
    expect(html).not.toContain(DIFFICULTY_LINES.hard);
    expect(DIFFICULTY_LINES.easy).toContain('45%');
    expect(DIFFICULTY_LINES.easy).toContain('first match');
    expect(DIFFICULTY_LINES.hard).toContain('92%');
  });

  it('opens a new player on Multi-AI Models', () => {
    const html = page();
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="multi-ai-model"|<input[^>]*value="multi-ai-model"[^>]*checked=""/);
    expect(html).not.toMatch(/<input[^>]*checked=""[^>]*value="gemini-2.5-flash"|<input[^>]*value="gemini-2.5-flash"[^>]*checked=""/);
  });

  it('keeps the dialogue models behind a closed More options disclosure', () => {
    const html = page();
    expect(html).toMatch(/<details class="terrace-more"><summary[^>]*>More options<\/summary>/);
    const more = html.slice(html.indexOf('terrace-more'));
    expect(more).toContain('Multi-AI Models');
    expect(more).toContain('Gemini 2.5 Flash');
    expect(more).toContain('View participating AI models');
    expect(more).toContain('Models affect dialogue only.');
  });

  it('still selects a dialogue model from inside More options', () => {
    const onSelect = vi.fn();
    const inputs = collect(
      <ExpressionModelSelector models={AI_EXPRESSION_MODELS} selectedModel="multi-ai-model" onSelect={onSelect} />,
      element => element.type === 'input',
    );
    const gemini = inputs.find(input => input.props.value === 'gemini-3.8-flash');
    (gemini?.props.onChange as () => void)();
    expect(onSelect).toHaveBeenCalledWith('gemini-3.8-flash');
  });

  it('summarises the choice in the footer', () => {
    expect(page()).toContain('9 players, Intermediate');
    expect(describeSetup({ boardId: 'twelve-player', difficulty: 'hard' })).toBe('12 players, Expert');
    const html = renderToStaticMarkup(
      <StartGameFlow {...callbacks} initialSetup={{ mode: 'single', boardId: 'twelve-player', difficulty: 'easy', expressionModel: DEFAULT_EXPRESSION_MODEL }} />,
    );
    expect(html).toContain('12 players, Beginner');
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="twelve-player"/);
  });

  it('Start Game confirms the same setup shape once and guards a late model fetch', () => {
    const onConfirm = vi.fn();
    const confirmOnce = createSinglePlayerConfirmation(onConfirm);
    const starting = { current: false };
    const setup: GameSetup = { mode: 'single', boardId: 'nine-player', difficulty: 'normal', expressionModel: DEFAULT_EXPRESSION_MODEL };
    expect(pressStart(setup, confirmOnce, starting)).toBe(true);
    expect(starting.current).toBe(true);
    expect(onConfirm).toHaveBeenCalledWith({ mode: 'single', boardId: 'nine-player', difficulty: 'normal', expressionModel: DEFAULT_EXPRESSION_MODEL });
    expect(pressStart(setup, confirmOnce, starting)).toBe(false);
    expect(onConfirm).toHaveBeenCalledOnce();

    const rejected = { current: false };
    expect(pressStart({ ...setup, boardId: 'limited' as GameSetup['boardId'] }, createSinglePlayerConfirmation(onConfirm), rejected)).toBe(false);
    expect(rejected.current).toBe(false);
  });
});

describe('start pressed during model discovery', () => {
  it('hands the discovered models to the start', async () => {
    const models = getAvailableExpressionModels({
      default_model: 'deepseek-flash',
      models: [{ id: 'deepseek-flash', label: 'Flash' }],
      verified_models: ['deepseek-flash'],
    });
    expect(await awaitModelsForStart(Promise.resolve(models))).toBe(models);
  });

  it('stops waiting at the limit and starts with the conservative catalog', async () => {
    vi.useFakeTimers();
    try {
      const settled = vi.fn();
      void awaitModelsForStart(new Promise(() => undefined)).then(settled);
      await vi.advanceTimersByTimeAsync(START_DISCOVERY_WAIT_MS - 1);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toHaveBeenCalledWith(getAvailableExpressionModels(null));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('expression model capability gating', () => {
  const deepseekCapabilities = {
    default_model: 'deepseek-auto',
    models: [
      { id: 'deepseek-auto', label: 'Automatic' },
      { id: 'deepseek-flash', label: 'Flash' },
      { id: 'deepseek-v4-pro', label: 'Pro' },
      { id: 'gemini-2.5-flash', label: 'Gemini' },
    ],
  };
  it('recommends Multi-AI Models with the verified DeepSeek subset', () => {
    const models = getAvailableExpressionModels(deepseekCapabilities);
    expect(models.map(model => model.id)).toEqual(['multi-ai-model', 'deepseek-auto', 'deepseek-flash', 'deepseek-v4-pro', 'gemini-2.5-flash']);
    expect(getRecommendedExpressionModel(models)).toBe('multi-ai-model');
    const html = renderToStaticMarkup(<ExpressionModelSelector models={models} selectedModel="multi-ai-model" onSelect={() => undefined} />);
    expect(html).toContain('Multi-AI Models');
    expect(html).toContain('Single-Model Options');
    expect(html).toContain('DeepSeek V4.1 Flash');
    expect(html).toContain('DeepSeek V4 Pro');
  });
  it('fails closed for duplicate, unknown, invalid and inconsistent capability envelopes', () => {
    for (const capabilities of [
      null, {},
      { ...deepseekCapabilities, models: deepseekCapabilities.models.slice(1) },
      { ...deepseekCapabilities, models: [...deepseekCapabilities.models, deepseekCapabilities.models[0]] },
      { ...deepseekCapabilities, models: [...deepseekCapabilities.models, { id: 'deepseek-v4.1-flash', label: 'Wrong API ID' }] },
      { ...deepseekCapabilities, verified_models: 'malformed' },
      { ...deepseekCapabilities, verified_models: ['unimplemented-model'] },
    ]) {
      const models = getAvailableExpressionModels(capabilities);
      expect(models.map(model => model.id)).toEqual(['multi-ai-model', DEFAULT_EXPRESSION_MODEL]);
      expect(models.every(model => model.available === false)).toBe(true);
    }
  });
  it('accepts a single verified participating model and keeps backup availability truthful', () => {
    const models = getAvailableExpressionModels({ default_model: 'deepseek-flash', models: [{ id: 'deepseek-flash', label: 'Flash' }, { id: DEFAULT_EXPRESSION_MODEL, label: 'Backup' }], verified_models: ['deepseek-flash'] });
    expect(models.filter(model => model.available).map(model => model.id)).toEqual(['multi-ai-model', 'deepseek-flash']);
    expect(getRecommendedExpressionModel(models)).toBe('multi-ai-model');
  });

  it('renders Gemini 3.8, 3.6 and 2.5 inside the single-model disclosure and reflects the selected single model in the summary', () => {
    const html = renderToStaticMarkup(
      <ExpressionModelSelector
        models={AI_EXPRESSION_MODELS}
        selectedModel="gemini-3.8-flash"
        onSelect={() => undefined}
      />,
    );

    expect(html).toContain('Gemini 3.8 Flash');
    expect(html).toContain('Gemini 3.6 Flash');
    expect(html).toContain('Gemini 2.5 Flash');
    expect(html).toContain('Selected: Gemini 3.8 Flash');
    expect(html).toMatch(/class="terrace-single" data-selected="true"/);
    expect(html).toMatch(/<input[^>]+checked=""[^>]+value="gemini-3\.8-flash"/);
  });
});
