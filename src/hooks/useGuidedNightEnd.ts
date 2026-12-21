import { useEffect, useRef } from 'react';
import { GamePhase } from '../types';
import { writeGuidedNight } from '../components/village/guidedNight';
import type { useEconomy } from './useEconomy';

type Economy = Pick<ReturnType<typeof useEconomy>, 'finishTutorial'> & {
  state: Pick<ReturnType<typeof useEconomy>['state'], 'tutorialSeen'>;
};

interface GuidedNightEndInput {
  economy: Economy;
  principalId: string | null;
  guided: boolean;
  phase: GamePhase;
  winner: string | null;
}

type StorageLike = Parameters<typeof writeGuidedNight>[2];

/**
 * One check of the end of a guided match; `handled` makes it run once per
 * match and resets in the lobby. Returns true when it granted and stored.
 */
export const settleGuidedNight = (
  handled: { current: boolean },
  { economy, principalId, guided, phase, winner }: GuidedNightEndInput,
  storage?: StorageLike,
): boolean => {
  if (phase === GamePhase.LOBBY || phase === GamePhase.LOGIN) {
    handled.current = false;
    return false;
  }
  if (!guided || phase !== GamePhase.GAME_OVER || !winner || handled.current) return false;
  handled.current = true;
  writeGuidedNight(principalId, false, storage);
  if (!economy.state.tutorialSeen) void economy.finishTutorial();
  return true;
};

/**
 * When a guided match ends (win or lose): grant the old new-player reward once
 * (finishTutorial: 200 coins, guest ledger and account server alike, at most
 * once per player) and remember that the guided night is done, so the Star
 * Terrace switch starts off next time. Runs once per match.
 */
export const useGuidedNightEnd = ({ economy, principalId, guided, phase, winner }: GuidedNightEndInput): void => {
  const handledRef = useRef(false);
  const economyRef = useRef(economy);
  economyRef.current = economy;

  useEffect(() => {
    settleGuidedNight(handledRef, { economy: economyRef.current, principalId, guided, phase, winner });
  }, [guided, phase, principalId, winner]);
};
