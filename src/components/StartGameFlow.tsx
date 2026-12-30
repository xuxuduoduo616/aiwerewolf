import React, { useEffect, useRef, useState } from 'react';
import { DIFFICULTY_CONFIGS, type Difficulty } from '../types';
import {
  MIXED_POOL_MODEL_IDS,
  getExpressionModel,
  getAvailableExpressionModels,
  type AIExpressionModel,
  type AIExpressionModelId,
} from '../ai/modelCatalog';
import { fetchAvailableExpressionModels, getKnownExpressionModels } from '../ai/providerCapabilities';
import {
  mapGameSetupToConfig,
  type GameSetup,
} from '../lobbyFeatures';
import { Button, Panel, Segmented } from '../ui';
import AccessibleDialog from './AccessibleDialog';
import { TERRACE_BOARDS, TerraceBoardChoice, getTerraceBoard } from './village/TerraceBoard';
import { useEscapeKey } from './village/useEscapeKey';
import { GUIDED_NIGHT_LABEL, GUIDED_NIGHT_LINE, readGuidedNight, writeGuidedNight } from './village/guidedNight';
import '../styles/village/terrace.css';
import '../styles/village/start-game.css';

export type { GameSetup } from '../lobbyFeatures';

/** UI-only choices that travel with Start Game but never enter GameSetup or the engine. */
export interface StartOptions {
  guided: boolean;
}

export const createSinglePlayerConfirmation = (
  onConfirm: (setup: GameSetup) => void,
): ((setup: unknown) => boolean) => {
  let confirmed = false;
  return setup => {
    if (confirmed || !mapGameSetupToConfig(setup)) return false;
    confirmed = true;
    onConfirm(setup as GameSetup);
    return true;
  };
};

interface StartGameFlowProps {
  initialSetup?: GameSetup;
  /** Back (and the only way out besides starting) returns to the village. */
  onBackToLobby: () => void;
  onConfirm: (setup: GameSetup, models?: readonly AIExpressionModel[], options?: StartOptions) => void;
  /** Whose "Guided first night" choice to read and store; null stores nothing. */
  principalId?: string | null;
  /** True once the player has a finished match on record. */
  hasFinishedMatch?: boolean;
  /** Opens the Village Folk "How to play" scroll. */
  onOpenHowToPlay?: () => void;
}

interface GuidedNightSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** "Guided first night": a switch with its sub line kept out of the name. */
export const GuidedNightSwitch: React.FC<GuidedNightSwitchProps> = ({ checked, onChange }) => (
  <div className="terrace-guide">
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-describedby="terrace-guide-line"
      className="terrace-guide__switch"
      onClick={() => onChange(!checked)}
    >
      <span className="terrace-guide__track" aria-hidden="true"><span className="terrace-guide__knob" /></span>
      <span className="terrace-guide__label">{GUIDED_NIGHT_LABEL}</span>
    </button>
    <p id="terrace-guide-line" className="t-ui terrace-guide__line">{GUIDED_NIGHT_LINE}</p>
  </div>
);

/** New players open on Multi-AI Models. Single-model IDs stay available under More options. */
export const DEFAULT_DIALOGUE_MODEL: AIExpressionModelId = 'multi-ai-model';

const DEFAULT_SETUP: GameSetup = {
  mode: 'single',
  boardId: 'nine-player',
  difficulty: 'normal',
  expressionModel: DEFAULT_DIALOGUE_MODEL,
};

const DIFFICULTIES = Object.values(DIFFICULTY_CONFIGS) as readonly (typeof DIFFICULTY_CONFIGS)[Difficulty][];

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** One plain line per level, shortened from DIFFICULTY_CONFIGS; numbers come from the config. */
export const DIFFICULTY_LINES: Record<Difficulty, string> = {
  easy: `AI players follow their plan ${percent(DIFFICULTY_CONFIGS.easy.actionAccuracy)} of the time and wolves rarely vote together. Best for a first match.`,
  normal: `AI players follow their plan ${percent(DIFFICULTY_CONFIGS.normal.actionAccuracy)} of the time; wolves vote together about half the time.`,
  hard: `AI players follow their plan ${percent(DIFFICULTY_CONFIGS.hard.actionAccuracy)} of the time; wolves usually vote together.`,
};

/**
 * Start Game: confirm the current setup once. Marks the flow as starting so a
 * late model fetch cannot change the setup, and unmarks it if confirmation fails.
 */
export const pressStart = (
  setup: GameSetup,
  confirmOnce: (candidate: unknown) => boolean,
  starting: { current: boolean },
): boolean => {
  starting.current = true;
  const accepted = confirmOnce(setup);
  if (!accepted) starting.current = false;
  return accepted;
};

/** Longest a pressed Start Game waits for model discovery before starting without it. */
export const START_DISCOVERY_WAIT_MS = 8_000;

/**
 * Seats get their models once, when the match starts. A Multi-AI start pressed
 * while discovery is still running waits for its answer; past the limit it
 * starts with the conservative catalog and the built-in dialogue.
 */
export const awaitModelsForStart = (
  discovery: Promise<readonly AIExpressionModel[]>,
  waitMs = START_DISCOVERY_WAIT_MS,
): Promise<readonly AIExpressionModel[]> => new Promise(resolve => {
  const fallback = () => resolve(getAvailableExpressionModels(null));
  const timer = setTimeout(fallback, waitMs);
  void discovery.then(resolve, fallback).finally(() => clearTimeout(timer));
});

/** The footer line: "9 players, Intermediate". */
export const describeSetup = (setup: Pick<GameSetup, 'boardId' | 'difficulty'>): string =>
  `${getTerraceBoard(setup.boardId).players} players, ${DIFFICULTY_CONFIGS[setup.difficulty].labelEn}`;

interface ExpressionModelSelectorProps {
  models: readonly AIExpressionModel[];
  selectedModel: AIExpressionModelId;
  onSelect: (model: AIExpressionModelId) => void;
}

export const ExpressionModelSelector: React.FC<ExpressionModelSelectorProps> = ({
  models,
  selectedModel,
  onSelect,
}) => {
  const renderChoice = (model: AIExpressionModel) => (
    <label className="terrace-model" data-selected={selectedModel === model.id || undefined} key={model.id}>
      <input
        className="terrace-model__input"
        type="radio"
        name="expression-model"
        value={model.id}
        checked={selectedModel === model.id}
        onChange={() => onSelect(model.id)}
      />
      <span className="terrace-model__name">{model.label}</span>
      <span className="terrace-model__line">{model.description}</span>
    </label>
  );
  const multiModel = models.find(model => model.id === 'multi-ai-model');
  const singleModels = models.filter(model => model.id !== 'multi-ai-model');
  const selectedSingleModel = singleModels.find(model => model.id === selectedModel)
    ?? (selectedModel !== 'multi-ai-model' ? getExpressionModel(selectedModel) : undefined);
  return (
    <fieldset className="terrace-fieldset">
      <legend className="terrace-label">Dialogue model</legend>
      <div className="terrace-models">
        {multiModel && renderChoice(multiModel)}
        {singleModels.length > 0 && (
          <details className="terrace-single" data-selected={selectedSingleModel ? true : undefined}>
            <summary className="terrace-single__summary">
              <span className="terrace-model__name">Single-Model Options</span>
              <span className="terrace-model__line">
                {selectedSingleModel
                  ? `Selected: ${selectedSingleModel.label}. ${selectedSingleModel.description}`
                  : 'Choose one specific dialogue model for every AI seat.'}
              </span>
            </summary>
            <div className="terrace-models terrace-models--single">{singleModels.map(renderChoice)}</div>
          </details>
        )}
      </div>
    </fieldset>
  );
};

/**
 * Keeps the terrace inside the viewport whatever chrome sits above it, so the
 * footer with Start Game never needs a scroll: the body scrolls instead. It
 * writes one custom property, --terrace-top, the terrace's offset from the top
 * of the document.
 */
export const useTerraceFit = (ref: React.RefObject<HTMLElement>): void => {
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof window === 'undefined') return;
    const measure = () => {
      const top = element.getBoundingClientRect().top + window.scrollY;
      element.style.setProperty('--terrace-top', `${Math.max(0, Math.round(top))}px`);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [ref]);
};

/**
 * The Star Terrace: fullscreen match setup under the armillary. One step only,
 * since the only match type is single-player against AI. Start Game stays
 * pinned in view.
 */
const StartGameFlow: React.FC<StartGameFlowProps> = ({
  initialSetup = DEFAULT_SETUP,
  onBackToLobby,
  onConfirm,
  principalId = null,
  hasFinishedMatch = false,
  onOpenHowToPlay,
}) => {
  const [guided, setGuided] = useState(() => readGuidedNight(principalId, hasFinishedMatch));
  const guidedRef = useRef(guided);
  guidedRef.current = guided;
  const [isStarting, setIsStarting] = useState(false);
  const [isAwaitingModels, setIsAwaitingModels] = useState(false);
  const [showModels, setShowModels] = useState(false);
  const modelsButtonRef = useRef<HTMLButtonElement>(null);
  const [setup, setSetup] = useState<GameSetup>(() => (
    initialSetup.expressionModel
      ? initialSetup
      : { ...initialSetup, expressionModel: DEFAULT_DIALOGUE_MODEL }
  ));
  const [knownModels] = useState(getKnownExpressionModels);
  const [availableExpressionModels, setAvailableExpressionModels] = useState<readonly AIExpressionModel[]>(
    () => knownModels ?? getAvailableExpressionModels(null),
  );
  const modelsRef = useRef(availableExpressionModels);
  /** The running discovery; null once its answer is in modelsRef. */
  const discoveryRef = useRef<Promise<readonly AIExpressionModel[]> | null>(null);
  const mountedRef = useRef(false);
  const startingRef = useRef(false);
  const onConfirmRef = useRef(onConfirm);
  const modelWasSelected = useRef(false);
  onConfirmRef.current = onConfirm;
  const confirmOnceRef = useRef<((candidate: unknown) => boolean) | null>(null);
  if (!confirmOnceRef.current) {
    confirmOnceRef.current = createSinglePlayerConfirmation(candidate => onConfirmRef.current(candidate, modelsRef.current, { guided: guidedRef.current }));
  }
  // The participating-models dialog takes Esc first (capture phase) and stops it.
  useEscapeKey(onBackToLobby);
  const terraceRef = useRef<HTMLElement>(null);
  useTerraceFit(terraceRef);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (knownModels) return undefined;
    let active = true;
    const discovery = fetchAvailableExpressionModels();
    discoveryRef.current = discovery;
    void discovery.then(models => {
      if (!active) return;
      discoveryRef.current = null;
      if (startingRef.current) return;
      modelsRef.current = models;
      setAvailableExpressionModels(models);
      setSetup(current => (
        modelWasSelected.current
          ? current
          : { ...current, expressionModel: DEFAULT_DIALOGUE_MODEL }
      ));
    });
    return () => {
      active = false;
    };
  }, []);

  const changeSetup = (patch: Partial<GameSetup>) => {
    if (startingRef.current) return;
    setSetup(current => ({ ...current, ...patch }));
  };

  const start = () => {
    const confirmOnce = confirmOnceRef.current;
    if (!confirmOnce || startingRef.current) return;
    const discovery = discoveryRef.current;
    if (!discovery || setup.expressionModel !== 'multi-ai-model') {
      if (pressStart(setup, confirmOnce, startingRef)) setIsStarting(true);
      return;
    }
    startingRef.current = true;
    setIsStarting(true);
    setIsAwaitingModels(true);
    void awaitModelsForStart(discovery).then(models => {
      // Leaving the terrace while waiting cancels the start.
      if (!mountedRef.current) return;
      modelsRef.current = models;
      setIsAwaitingModels(false);
      if (!pressStart(setup, confirmOnce, startingRef)) setIsStarting(false);
    });
  };

  return (
    <main ref={terraceRef} className="terrace" aria-labelledby="start-game-title">
      <Panel as="section" className="terrace__panel" aria-labelledby="start-game-title" data-tour-target="match-setup">
        <header className="terrace__header">
          <div className="terrace__nav">
            <Button variant="text" className="terrace__back" onClick={onBackToLobby} aria-label="Go back one step to the Village">
              <span aria-hidden="true">←</span> Village
            </Button>
            {onOpenHowToPlay && (
              <Button variant="text" className="terrace__howto" onClick={onOpenHowToPlay}>How to play</Button>
            )}
          </div>
          <h1 id="start-game-title" className="t-h2 terrace__title">Star Terrace</h1>
          <p className="t-body terrace__lede">Choose tonight&rsquo;s table. The armillary does the rest.</p>
        </header>

        <div className="terrace__body">
          <fieldset className="terrace-fieldset">
            <legend className="terrace-label">Table</legend>
            <div className="terrace-boards">
              {TERRACE_BOARDS.map(board => (
                <TerraceBoardChoice
                  key={board.id}
                  board={board}
                  checked={setup.boardId === board.id}
                  onSelect={boardId => changeSetup({ boardId })}
                />
              ))}
            </div>
          </fieldset>

          <div className="terrace-difficulty">
            <p className="terrace-label">Difficulty</p>
            <Segmented<Difficulty>
              label="Difficulty"
              className="terrace-difficulty__strip"
              options={DIFFICULTIES.map(difficulty => ({ value: difficulty.id, label: difficulty.labelEn }))}
              value={setup.difficulty}
              onChange={difficulty => changeSetup({ difficulty })}
            />
            <p className="t-ui terrace-difficulty__line" aria-live="polite">{DIFFICULTY_LINES[setup.difficulty]}</p>
            <GuidedNightSwitch
              checked={guided}
              onChange={next => {
                if (startingRef.current) return;
                setGuided(next);
                writeGuidedNight(principalId, next);
              }}
            />
          </div>

          <details className="terrace-more">
            <summary className="terrace-more__summary">More options</summary>
            <div className="terrace-more__body">
              <ExpressionModelSelector
                models={availableExpressionModels}
                selectedModel={setup.expressionModel}
                onSelect={expressionModel => {
                  if (startingRef.current) return;
                  modelWasSelected.current = true;
                  changeSetup({ expressionModel });
                }}
              />
              <Button ref={modelsButtonRef} variant="text" className="terrace-more__models" onClick={() => setShowModels(true)}>
                View participating AI models
              </Button>
              <p className="t-ui terrace-more__note" role="status">
                Models affect dialogue only.
                {' '}{setup.expressionModel === 'multi-ai-model'
                  ? 'If no verified model gives a usable reply, that player uses a built-in line.'
                  : 'This single-model option uses local dialogue if the model cannot respond.'}
              </p>
              <p className="t-ui terrace-more__note">
                Difficulty changes checks, night kills, Hunter shots and votes; the rules and the Witch&rsquo;s potions stay the same. With DeepSeek models, AI players also think longer at higher levels.
              </p>
            </div>
          </details>
          <AccessibleDialog open={showModels} onClose={() => setShowModels(false)} title="Participating AI models"
            description="Each AI seat starts with a preferred model. If a reply fails, another verified model can take over. The seat shows the model that produced the accepted reply."
            closeLabel="Close participating AI models" returnFocusRef={modelsButtonRef}>
            <ul className="participating-model-list">
              {MIXED_POOL_MODEL_IDS.map(id => <li key={id}>
                <strong>{getExpressionModel(id).label}</strong>
                <span>{availableExpressionModels.some(model => model.id === id && model.available) ? 'Available' : 'Unavailable'}</span>
              </li>)}
            </ul>
            <p>Gemini 2.5 Flash can take over when verified and is also the default single-model option. If no verified model gives a usable reply, that player uses a built-in line.</p>
          </AccessibleDialog>
        </div>

        <footer className="terrace__footer">
          <p className="t-ui terrace__summary" aria-live="polite">
            {isAwaitingModels ? 'Getting AI players ready…' : describeSetup(setup)}
          </p>
          <Button
            variant="seal"
            size="lg"
            className="terrace__start"
            disabled={isStarting}
            onClick={start}
          >
            {isStarting ? 'Starting game…' : 'Start Game'}
          </Button>
        </footer>
      </Panel>
    </main>
  );
};

export default StartGameFlow;
