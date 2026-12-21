import React, { useCallback, useEffect, useRef, useState } from 'react';
import { GamePhase, Role } from '../types';
import { getPhaseLabel } from '../constants';
import type { useGameState } from '../hooks/useGameState';
import type { useRecords } from '../hooks/useRecords';
import type { DisplayLanguage } from '../i18n';
import type { SkinProduct } from '../economy/catalog';
import type { WuxiaAvatarFrame } from '../components/WuxiaAvatar';
import { resolveVoteResult } from '../gameEngine';
import { playTick } from '../services/speechAudio';
import { PlayerCard, ROLE_GLYPHS } from '../components/PlayerCard';
import { PlayerKnowledgeBadge, WitchVictimNotice } from '../components/PlayerKnowledgeBadge';
import ActionBar from '../components/ActionBar';
import RecordsPanel from '../components/RecordsPanel';
import SpeechInput from '../components/SpeechInput';
import GameRoom, { GamePlayerSeat, MatchTimer } from '../components/GameRoom';
import GameAudioControls from '../components/GameAudioControls';
import GameLogDialog, { GameLogFeed } from '../components/GameLogDialog';
import ReplayReview from '../components/ReplayReview';
import LeaveGameDialog from '../components/LeaveGameDialog';
import RoleShowcaseModal from '../components/RoleShowcaseModal';
import RoleIdentityBadge from '../components/RoleIdentityBadge';
import NightSkillEffectOverlay from '../components/NightSkillEffectOverlay';
import PhaseAtmosphere from '../components/PhaseAtmosphere';
import PhaseWorkspace from '../components/PhaseWorkspace';
import MatchFullscreenButton from '../components/MatchFullscreenButton';
import { Button, IconButton, Seal } from '../ui';
import { CoachAnnouncer, CoachMark } from '../components/village/CoachMark';
import { useCoachMarks } from '../components/village/useCoachMarks';
import type { CoachSlot } from '../components/village/coachMarks';
import '../styles/village/votes.css';
import { GUIDED_NIGHT_END_NOTE } from '../components/village/guidedNight';
import { useDesktopRoom } from '../hooks/useDesktopRoom';
import { useGameBgm } from '../hooks/useGameBgm';
import { getTimeOfDay, useFallenPlayers, usePhaseCue } from '../motion/phaseCues';
import { isMotionReduced } from '../settings/displaySettings';
import {
  activeControlSlot, gameOverCopy, hasCastVote, matchSummaryLine, revealControl, revealKey, voteWaitingLine,
} from './gameScreenState';
import { Loader2, LogOut, Music2, Pause, Play, ScrollText } from 'lucide-react';

const MY_PLAYER_ID = 1;

export const ROLE_LABELS_EN: Record<Role, string> = {
  [Role.WEREWOLF]: 'Werewolf',
  [Role.VILLAGER]: 'Villager',
  [Role.SEER]: 'Seer',
  [Role.WITCH]: 'Witch',
  [Role.HUNTER]: 'Hunter',
  [Role.IDIOT]: 'Idiot',
};

const ROLE_DESCRIPTIONS_EN: Record<Role, string> = {
  [Role.WEREWOLF]: 'Choose a victim with your pack at night, then conceal your identity during the day.',
  [Role.VILLAGER]: 'You have no night ability. Find the werewolves through speeches, votes, and deduction.',
  [Role.SEER]: 'Check one player each night to learn whether they are a werewolf.',
  [Role.WITCH]: 'You have one antidote and one poison, and each can be used only once per game.',
  [Role.HUNTER]: 'When killed normally, you may shoot one player. You cannot shoot if poisoned.',
  [Role.IDIOT]: 'If exiled during the day, reveal and survive, but lose your vote for the rest of the game.',
};

export interface GameScreenProps {
  game: ReturnType<typeof useGameState>;
  rec: ReturnType<typeof useRecords>;
  isGuest: boolean;
  principalId: string | null;
  displayLanguage: DisplayLanguage;
  equippedSkinProduct: SkinProduct | null;
  equippedFrame?: WuxiaAvatarFrame | null;
  /** Ignored on purpose: lobby and economy toasts never render inside the game room. */
  economyFeedback: string | null | undefined;
  /** Leave the match; App owns navigation and start/leave locks. */
  onReturnToLobby: () => void;
  /** "Guided first night": quiet coach marks for this match. */
  guided?: boolean;
}

/**
 * Full-screen match view. Rendered outside the application shell so it can
 * be responsive on both desktop and mobile; lazy-loaded from App so the lobby
 * and login never pay for game-room code.
 */
const GameScreen: React.FC<GameScreenProps> = ({
  game, rec, isGuest, principalId, displayLanguage, equippedSkinProduct, equippedFrame,
  onReturnToLobby, guided = false,
}) => {
  const [isGameInfoOpen, setIsGameInfoOpen] = useState(false);
  const [isLeaveGameOpen, setIsLeaveGameOpen] = useState(false);
  const [replayShowcaseOpen, setReplayShowcaseOpen] = useState(false);
  const desktopRoom = useDesktopRoom();
  const gameHeaderRef = useRef<HTMLElement>(null);
  const gameInfoTriggerRef = useRef<HTMLButtonElement>(null);
  const leaveGameTriggerRef = useRef<HTMLButtonElement>(null);
  const roleBadgeRef = useRef<HTMLButtonElement>(null);
  const roleBoxRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const speechRef = useRef<HTMLDivElement>(null);
  const phaseCue = usePhaseCue(game.phase, game.roundCount);
  const fallenIds = useFallenPlayers(game.players);
  const timeOfDay = getTimeOfDay(game.phase);
  const humanWolfNight = game.phase === GamePhase.NIGHT_WEREWOLVES && game.me?.role === Role.WEREWOLF && game.me.isAlive;
  const canSeeWitchVictim = game.witchStatus.hasSave || game.nightState.witchSaved;
  const hasVoted = hasCastVote(game.phase, game.logs);
  const coachState = {
    phase: game.phase,
    me: game.me,
    wolfKillId: game.nightState.wolfKillId,
    currentSpeakerId: game.currentSpeaker?.id ?? null,
    hasSpoken: game.spokenPlayerIds.has(MY_PLAYER_ID),
    selectedPlayerId: game.selectedPlayerId ?? null,
    hasVoted,
  };
  const coach = useCoachMarks(guided, coachState, Boolean(game.introPending || replayShowcaseOpen || isGameInfoOpen || isLeaveGameOpen || game.humanSkillCue));
  // The role hint sits under the role box (arrow up); the others sit above their controls (arrow down).
  const renderCoachMark = (slot: CoachSlot) => coach.mark?.slot === slot && (
    <CoachMark
      id={coach.mark.id}
      text={coach.mark.text}
      arrow={slot === 'role' ? 'up' : 'down'}
      onDismiss={coach.dismiss}
      onTurnOff={coach.turnOff}
    />
  );
  // When a turn, action, vote or hint starts, bring its control into view once
  // (phones scroll the room; a tall panel scrolls itself). The key holds for the
  // whole turn, so the player's own scrolling is never undone.
  // At the end it is the way back to the village.
  const gameOver = game.phase === GamePhase.GAME_OVER && Boolean(game.winner);
  const returnRef = useRef<HTMLDivElement>(null);
  const revealSlot = activeControlSlot(coachState) ?? coach.mark?.slot ?? null;
  const revealAt = game.introPending ? null : revealKey(game.phase, game.roundCount, revealSlot, coach.mark?.id ?? null);
  const revealActive = () => {
    const target = gameOver ? returnRef.current?.querySelector<HTMLElement>('.game-return-button') ?? null
      : revealSlot === 'role'
        ? roleBoxRef.current?.parentElement?.querySelector<HTMLElement>('.coach-mark') ?? roleBoxRef.current
        : revealSlot === 'actions' ? actionsRef.current : revealSlot === 'speech' ? speechRef.current : null;
    revealControl(target, isMotionReduced());
  };
  const revealLatest = useRef(revealActive);
  revealLatest.current = revealActive;
  useEffect(() => {
    if (!revealAt && !gameOver) return undefined;
    const frame = window.requestAnimationFrame(() => revealLatest.current());
    return () => window.cancelAnimationFrame(frame);
  }, [revealAt, gameOver]);
  const revealAfterLayout = useCallback(() => {
    window.requestAnimationFrame(() => revealLatest.current());
  }, []);
  const gameBgm = useGameBgm({
    phase: game.phase,
    isMuted: game.isMuted,
    volume: game.audioVolume,
    isPaused: game.isPaused,
    overlayActive: Boolean(game.introPending || replayShowcaseOpen || game.humanSkillCue),
    urgentVote: game.voteTimer !== null && game.voteTimer <= 5,
  });

  useEffect(() => {
    if (game.phase === GamePhase.GAME_OVER || game.phase === GamePhase.LOBBY || game.phase === GamePhase.LOGIN) {
      setIsLeaveGameOpen(false);
    }
    if (game.phase === GamePhase.LOBBY || game.phase === GamePhase.LOGIN || game.introPending) {
      setReplayShowcaseOpen(false);
    }
  }, [game.introPending, game.phase]);

  useEffect(() => {
    if (game.introPending && !game.me) {
      game.releaseIntro();
    }
  }, [game.introPending, game.me, game.releaseIntro]);

  // Vote-countdown tick: one short beep per second during the final 3s of the
  // human vote countdown (browser-tts-mvp). The audio service enforces mute
  // and the autoplay gesture requirement; timer semantics are untouched.
  useEffect(() => {
    if (game.voteTimer !== null && game.voteTimer >= 1 && game.voteTimer <= 3) {
      playTick();
    }
  }, [game.voteTimer]);

  const returnToLobby = () => {
    setIsLeaveGameOpen(false);
    setIsGameInfoOpen(false);
    onReturnToLobby();
  };

  const requestReturnToLobby = () => {
    if (game.phase === GamePhase.GAME_OVER) {
      returnToLobby();
      return;
    }
    setIsGameInfoOpen(false);
    setIsLeaveGameOpen(true);
  };

  // ── helpers ──────────────────────────────────────────────────────────
  const seatStyle = (index: number, total: number): React.CSSProperties => {
    const angle = -90 + (360 / total) * index;
    const rad = (angle * Math.PI) / 180;
    const isFinalTwelvePlayerShoulderSeat =
      game.phase === GamePhase.GAME_OVER && total === 12 && [2, 4, 8, 10].includes(index);
    const verticalRadius = isFinalTwelvePlayerShoulderSeat ? 40.5 : 37;
    return {
      left: `${50 + 42 * Math.cos(rad)}%`,
      top: `${50 + verticalRadius * Math.sin(rad)}%`,
      transform: 'translate(-50%, -50%)',
    };
  };

  // Latest completed vote round → structured summary in the log sidebar.
  const voteRound = game.voteRecords.length > 0
    ? Math.max(...game.voteRecords.map(v => v.round))
    : null;
  const showVoteSummary =
    voteRound !== null &&
    game.phase !== GamePhase.DAY_VOTING &&
    game.phase !== GamePhase.DAY_DISCUSSION;
  const voteSummaryEliminatedId = (() => {
    if (voteRound === null) return null;
    const tally: Record<number, number> = {};
    for (const v of game.voteRecords) {
      if (v.round === voteRound && v.targetId !== null) {
        tally[v.targetId] = (tally[v.targetId] || 0) + 1;
      }
    }
    return resolveVoteResult(tally);
  })();

  const logFeedProps = {
    logs: game.logs,
    language: displayLanguage,
    showVoteSummary,
    voteRound,
    voteRecords: game.voteRecords,
    players: game.players,
    eliminatedPlayerId: voteSummaryEliminatedId,
    isProcessingAI: (game.isProcessingAI || game.wolfThinking) && !game.isPaused,
    canViewWolfChat: game.me?.role === Role.WEREWOLF,
  };

  // The player's role: in the header on a desktop, clear of every seat and control;
  // a dock under the room on a phone.
  const roleDock = game.me && !game.introPending && (
    <div className="game-room-role-dock" role="region" aria-label="Player role badge">
      <RoleIdentityBadge
        ref={roleBadgeRef}
        role={game.me.role}
        language={game.gameLanguage}
        onOpenReplay={() => {
          if (!isLeaveGameOpen && !isGameInfoOpen) setReplayShowcaseOpen(true);
        }}
      />
    </div>
  );

  const gameHeader = (
    <header ref={gameHeaderRef} tabIndex={-1} className="game-room-header">
      <div className="game-room-phase-summary">
        <div className="game-round-indicator">
          {Math.max(1, game.roundCount)}
        </div>
        <div className="game-room-phase-text">
          <h2 className="game-room-board-name">{game.config?.name}</h2>
          <p className="game-room-phase-name">{getPhaseLabel(game.phase, 'en')}</p>
        </div>
      </div>
      {desktopRoom && roleDock}
      <div className="game-room-header-controls">
        <GameAudioControls
          voiceEnabled={game.ttsEnabled} volume={game.audioVolume} rate={game.ttsRate} muted={game.isMuted}
          onVoiceChange={game.setTtsEnabled} onVolumeChange={game.setAudioVolume}
          onRateChange={game.setTtsRate} onMuteChange={game.setIsMuted}
        />
        <IconButton
          className="game-header-button"
          onClick={gameBgm.toggleBgm}
          aria-pressed={gameBgm.bgmEnabled}
          label={gameBgm.bgmEnabled ? 'Mute background music' : 'Unmute background music'}
          data-game-bgm-movement={gameBgm.movement ?? 'none'}
          data-game-bgm-ducked={gameBgm.isDuckedForSpeech ? 'true' : 'false'}
        >
          <Music2 size={18} />
        </IconButton>
        <MatchFullscreenButton />
        <IconButton
          ref={gameInfoTriggerRef}
          onClick={() => { if (!isLeaveGameOpen) setIsGameInfoOpen(true); }}
          className="game-log-trigger game-header-button"
          data-tour-target="game-log"
          label="Open game log and records"
          aria-haspopup="dialog"
        >
          <ScrollText size={18} />
        </IconButton>
        <IconButton
          ref={leaveGameTriggerRef}
          onClick={requestReturnToLobby}
          className="game-header-button"
          data-tour-target="game-exit"
          label="exit the game"
          aria-haspopup={game.phase === GamePhase.GAME_OVER ? undefined : 'dialog'}
        >
          <LogOut size={18} />
        </IconButton>
      </div>
    </header>
  );

  const gameSidebar = (
    <aside className="game-room-sidebar bg-zinc-950/88" aria-label="Game log sidebar">
      <div className="h-16 px-4 border-b border-zinc-800 flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-bold">
          <ScrollText className="w-4 h-4" />
          {rec.showRecords ? 'My records' : 'Game log'}
        </div>
        <button
          type="button"
          onClick={() => rec.setShowRecords(!rec.showRecords)}
          className="min-h-11 min-w-11 text-xs text-zinc-400 hover:text-white"
        >
          {rec.showRecords ? 'Log' : 'Records'}
        </button>
      </div>
      {rec.showRecords ? (
        <RecordsPanel records={rec.records} show error={rec.recordError} compact isGuest={isGuest} />
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 md:p-4">
          <GameLogFeed {...logFeedProps} endRef={game.logsEndRef} />
        </div>
      )}
    </aside>
  );

  return (
    <>
      <GameRoom
        header={gameHeader}
        sidebar={gameSidebar}
        boardLabel="Werewolf seats and action console"
        timeOfDay={timeOfDay}
      >
        <PhaseWorkspace
          onSettled={revealAfterLayout}
          className={`center-console game-action-console${humanWolfNight ? ' wolf-night-console' : ''}${game.winner ? (game.winner === 'WEREWOLVES' ? ' victory-wolves' : ' victory-village') : ''}`}
          seats={game.players.map((player, index) => {
            const isHumanWolf = game.me?.role === Role.WEREWOLF && game.me?.isAlive === true;
            const isWolfTeammate = isHumanWolf && player.id !== MY_PLAYER_ID && player.camp === 'WEREWOLF';
            const justFell = fallenIds.has(player.id);
            return (
              <GamePlayerSeat key={player.id} desktopStyle={seatStyle(index, game.players.length)} className={justFell ? 'is-fallen' : undefined}>
                <PlayerCard
                  player={player} isMe={player.id === MY_PLAYER_ID}
                  equippedSkin={player.id === MY_PLAYER_ID ? equippedSkinProduct : null}
                  equippedFrame={player.id === MY_PLAYER_ID ? equippedFrame : null}
                  revealRole={game.phase === GamePhase.GAME_OVER}
                  isSelected={game.selectedPlayerId === player.id}
                  isSpeaking={game.currentSpeaker?.id === player.id || game.wolfSpeakerId === player.id}
                  hasSpoken={game.phase === GamePhase.DAY_DISCUSSION && game.spokenPlayerIds.has(player.id)}
                  compact onClick={() => game.setSelectedPlayerId(player.id)}
                  isWolfTeammate={isWolfTeammate}
                  customBadge={
                    game.nightState.wolfKillId === player.id && game.me?.role === Role.WEREWOLF
                      ? <Seal glyph="杀" size="sm" className="ink-mark" />
                      : <PlayerKnowledgeBadge
                          playerId={player.id}
                          viewer={game.me}
                          phase={game.phase}
                          nightState={game.nightState}
                          seerCheck={game.aiSeerLastCheck}
                          seerChecks={game.me?.role === Role.SEER ? game.humanSeerChecks : undefined}
                          canSeeWitchVictim={canSeeWitchVictim}
                        />
                  }
                />
                {justFell && (
                  <Seal glyph="亡" size="lg" className="ink-mark seat-fallen-stamp" />
                )}
              </GamePlayerSeat>
            );
          })}
        >
            {game.winner ? (() => {
              const result = gameOverCopy(game.winner, game.me?.camp);
              return (
                <div ref={returnRef} className={`text-center ${game.winner === 'WEREWOLVES' ? 'game-over-wolves' : 'game-over-village'}`}>
                  <Seal glyph={result.glyph} size="lg" className="mx-auto mb-3" />
                  <h1 className="text-3xl font-black">{result.title}</h1>
                  <p className="text-sm text-zinc-300 mt-2">{result.line}</p>
                  <p className="text-sm text-zinc-300 mt-2">{matchSummaryLine(game.me ? ROLE_LABELS_EN[game.me.role] : null, game.roundCount)}</p>
                  <p className="text-xs text-zinc-400 mt-2">{isGuest ? 'Guest match complete. Log in to save future matches.' : game.savedRecordId === 'failed' ? 'Record could not be saved.' : game.savedRecordId ? 'Record saved.' : 'Saving record...'}</p>
                  {guided && <p className="guide-end-note">{GUIDED_NIGHT_END_NOTE}</p>}
                  <Button variant="seal" onClick={returnToLobby} className="mt-5 game-return-button">Return to the village</Button>
                  <ReplayReview
                    isGameOver={game.phase === GamePhase.GAME_OVER && Boolean(game.winner)}
                    refreshKey={game.savedRecordId}
                  />
                </div>
              );
            })() : (
              <>
                <div className="phase-status flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div>
                    <div className="text-xs text-zinc-500">Phase</div>
                    <div key={game.phase} className="text-lg font-bold phase-label-in">{getPhaseLabel(game.phase, 'en')}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {game.wolfCountdown !== null && (
                      <MatchTimer seconds={game.wolfCountdown} paused={game.isPaused} />
                    )}
                    {game.voteTimer !== null && (
                      <MatchTimer seconds={game.voteTimer} paused={game.isPaused} />
                    )}
                    {game.speechTimer !== null && game.currentSpeaker?.id === MY_PLAYER_ID && (
                      <MatchTimer seconds={game.speechTimer} paused={game.isPaused} />
                    )}
                    <button
                      type="button"
                      onClick={game.togglePause}
                      className={`game-pause-button${game.isPaused ? ' is-paused' : ''}`}
                    >
                      {game.isPaused ? <>Resume <Play aria-hidden="true" size={15} /></> : <>Pause <Pause aria-hidden="true" size={15} /></>}
                    </button>
                  </div>
                </div>
                {game.currentSpeaker && game.currentSpeaker.id !== MY_PLAYER_ID && (
                    <button
                      type="button"
                      onClick={game.skipCurrentSpeech}
                      disabled={game.isPaused}
                      className="skip-speech-button"
                      title="Skip this AI speech and move to the next speaker"
                    >
                      Skip speech
                    </button>
                  )}
                <p className="mt-4 text-sm text-zinc-300 leading-relaxed min-h-[42px]">
                  <span role="status" className="game-pause-status">{game.isPaused ? 'AI Paused — Take your time to read' : ''}</span>
                  {!game.isPaused && !hasVoted && game.phaseHint}
                </p>
                {/* Flips once when the match view mounts, not on every phase. */}
                <div ref={roleBoxRef} data-tour-target="game-role" className="role-reveal mt-4 rounded border border-zinc-700 bg-black/35 p-3 text-xs text-zinc-300">
                  <div className="flex items-center gap-2 font-bold text-zinc-100">
                    {game.me && <Seal glyph={ROLE_GLYPHS[game.me.role]} size="xs" />}
                    <span>Your role: {game.me ? ROLE_LABELS_EN[game.me.role] : 'Unknown'}</span>
                  </div>
                  {!humanWolfNight && <p className="mt-2 text-zinc-400">{game.me ? ROLE_DESCRIPTIONS_EN[game.me.role] : ''}</p>}
                  {humanWolfNight && game.nightState.wolfKillId !== null && <p className="mt-2 text-red-200">Confirmed target: Player {game.nightState.wolfKillId}</p>}
                  {game.selectedPlayer && <p className="mt-2 text-zinc-300">Selected: Player {game.selectedPlayer.id} <span data-ui-copy-category="USER_AUTHORED" data-ui-copy-allow="USER_APP_SELECTED_PLAYER">{game.selectedPlayer.name}</span></p>}
                  <WitchVictimNotice
                    viewer={game.me}
                    phase={game.phase}
                    nightState={game.nightState}
                    canSeeWitchVictim={canSeeWitchVictim}
                  />
                </div>
                {renderCoachMark('role')}
                {renderCoachMark('actions')}
                {hasVoted && (
                  <p className="mt-4 flex items-center gap-2 text-sm text-zinc-300" role="status">
                    {!isMotionReduced() && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                    {voteWaitingLine(game.logs)}
                  </p>
                )}
                <div ref={actionsRef} data-tour-target="game-actions">
                {/* The vote is in: the waiting line above replaces the spent Vote button. */}
                {!hasVoted && (
                  <ActionBar
                    phase={game.phase} me={game.me} selectedPlayer={game.selectedPlayer}
                    isProcessingAI={game.isPaused || game.isProcessingAI} witchStatus={game.witchStatus}
                    nightState={game.nightState} roundCount={Math.max(1, game.roundCount)}
                    onAction={() => game.selectedPlayerId && game.handlePlayerAction(game.selectedPlayerId)}
                    onVoteSkip={() => game.finishVote(null)}
                    onWitchSave={game.handleWitchSave}
                    onWitchSkip={game.skipWitch}
                    onSkipWolfChat={game.skipWolfChat}
                  />
                )}
                </div>
                {renderCoachMark('speech')}
                <div ref={speechRef} data-tour-target="game-speech">
                <SpeechInput
                  key={`speech-${game.phase}-${game.roundCount}`}
                  value={game.userInput} onChange={value => { if (humanWolfNight) game.interruptWolfChat(); game.setUserInput(value); }}
                  onSubmit={humanWolfNight ? () => { rec.setShowRecords(false); game.handleWolfChatSubmit(); } : game.handleHumanSpeechSubmit}
                  onCompose={humanWolfNight ? game.interruptWolfChat : undefined}
                  wolfPlayers={humanWolfNight ? game.players : undefined}
                  submitDisabled={game.isPaused}
                  visible={humanWolfNight || (game.phase === GamePhase.DAY_DISCUSSION && game.currentSpeaker?.id === MY_PLAYER_ID)}
                  selectedPlayer={game.selectedPlayer}
                  language={displayLanguage}
                />
                </div>
              </>
            )}
        </PhaseWorkspace>
      </GameRoom>

      {!desktopRoom && roleDock}

      {guided && <CoachAnnouncer text={coach.announcement} />}

      <PhaseAtmosphere timeOfDay={timeOfDay} cue={game.introPending ? null : phaseCue} />

      <NightSkillEffectOverlay
        cue={game.introPending ? null : game.humanSkillCue}
        onDismiss={game.dismissHumanSkillCue}
      />

      {game.introPending && game.me && (
        <RoleShowcaseModal
          mode="initial"
          role={game.me.role}
          boardName={game.config?.name ?? 'AI Werewolf'}
          language={game.gameLanguage}
          players={game.players}
          isMuted={game.isMuted}
          ttsEnabled={game.ttsEnabled}
          audioVolume={game.audioVolume}
          returnFocusRef={gameHeaderRef}
          onDone={game.releaseIntro}
        />
      )}

      {!game.introPending && replayShowcaseOpen && game.me && (
        <RoleShowcaseModal
          mode="replay"
          role={game.me.role}
          boardName={game.config?.name ?? 'AI Werewolf'}
          language={game.gameLanguage}
          players={game.players}
          isMuted={game.isMuted}
          ttsEnabled={game.ttsEnabled}
          audioVolume={game.audioVolume}
          returnFocusRef={roleBadgeRef}
          onDone={() => setReplayShowcaseOpen(false)}
        />
      )}

      <GameLogDialog
        open={isGameInfoOpen && !isLeaveGameOpen}
        onClose={() => setIsGameInfoOpen(false)}
        returnFocusRef={gameInfoTriggerRef}
        records={rec.records}
        recordError={rec.recordError}
        {...logFeedProps}
      />
      {isLeaveGameOpen && (
        <LeaveGameDialog
          onCancel={() => setIsLeaveGameOpen(false)}
          onConfirm={returnToLobby}
          returnFocusRef={leaveGameTriggerRef}
        />
      )}
    </>
  );
};

export default GameScreen;
