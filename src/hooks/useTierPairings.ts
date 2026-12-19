import { useMemo } from 'react';
import type { PlayerTier, TierScoreMode, TierSession } from '../types';
import { computeTierLeaderboard, type ResultInput } from '../utils/tierLeaderboard';
import { computeTierStats, eligibleTierPlayers, matchPlayerIds } from '../utils/tierPairings';
import { noByeFeasibility } from '../utils/tierExemptions';
import { computeTierPerformance } from '../utils/tierPerformance';
import {
  addTierPlayers,
  advanceTierRound,
  clearTierResult,
  endTierSession,
  recordTierResult,
  setTierCourtNumbers,
  setTierScoreMode,
  canStartTierSession,
  createTierSession,
  generateNextTierRound,
  normalizeTierSession,
  openTierRound,
  openTierRoundIssues,
  regenerateTierRound,
  removeAllTierPlayers,
  removeTierPlayer,
  renameTierPlayer,
  resetTierSession,
  setTierCourts,
  setTierPlayerAvailability,
  setTierPlayerNoBye,
  setTierPlayerTier,
  startTierRound,
  startTierSession,
  swapTierPlayers,
  type NewTierPlayer,
  type TierResult,
} from '../utils/tierSession';
import { useLocalStorage } from './useLocalStorage';

// One key holding the whole session (settings, roster, rounds, event log) so
// every change is saved atomically — a reload can never see a round without
// the roster change that produced it. The same object maps directly onto a
// single Firestore document later.
const SESSION_KEY = 'pickleball-tourney:tier:session';

// If the saved value can't be parsed, keep a copy under a backup key before
// anything overwrites it — a corrupted save is never silently destroyed.
// (Values that parse but are partly invalid are repaired field by field by
// normalizeTierSession instead.)
function backUpUnreadableSession() {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (raw === null) return;
    try {
      JSON.parse(raw);
    } catch {
      window.localStorage.setItem(`${SESSION_KEY}:unreadable-backup-${Date.now()}`, raw);
    }
  } catch {
    // storage unavailable (private mode etc.) — nothing to protect
  }
}
// Module load happens before any component reads the key.
if (typeof window !== 'undefined') backUpUnreadableSession();

// Tier-Based Pairings' own state, separate from every other mode. All logic
// lives in utils/tierSession.ts and utils/tierPairings.ts; this hook only
// persists the result. Saved rounds are never regenerated on load or on
// view changes, so refreshing shows exactly the same assignments.
export function useTierPairings() {
  const [stored, setStored] = useLocalStorage<TierSession>(SESSION_KEY, createTierSession());
  const session = useMemo(() => normalizeTierSession(stored), [stored]);
  const stats = useMemo(() => computeTierStats(session.players, session.rounds), [session.players, session.rounds]);
  const currentRound = openTierRound(session);
  const issues = useMemo(() => openTierRoundIssues(session), [session]);
  const leaderboard = useMemo(() => computeTierLeaderboard(session.players, session.rounds), [session.players, session.rounds]);
  // Tier B performance exactly as the engine will use it for the next round.
  const performance = useMemo(
    () => computeTierPerformance(session.players, session.rounds, session.settings.scoreMode),
    [session.players, session.rounds, session.settings.scoreMode],
  );
  // Live No Bye check for the next automatic round (current roster/courts).
  const noByeCheck = useMemo(() => noByeFeasibility(session.players, session.settings.numberOfCourts), [session.players, session.settings.numberOfCourts]);
  // Available players not in the open round — candidates for a direct
  // replacement (late arrivals, players back from a break).
  const notInRound = useMemo(() => {
    if (!currentRound) return [];
    const inRound = new Set([...currentRound.matches.flatMap(matchPlayerIds), ...currentRound.restingPlayerIds]);
    return eligibleTierPlayers(session.players).filter((p) => !inRound.has(p.id));
  }, [currentRound, session.players]);

  function apply(op: (s: TierSession) => TierResult): TierResult {
    const result = op(session);
    if (result.ok && result.session !== session) setStored(result.session);
    return result;
  }

  function update(op: (s: TierSession) => TierSession) {
    const next = op(session);
    if (next !== session) setStored(next);
  }

  return {
    session,
    settings: session.settings,
    players: session.players,
    rounds: session.rounds,
    events: session.events,
    started: session.started,
    ended: session.endedAt !== undefined,
    finalStandings: session.finalStandings,
    stats,
    leaderboard,
    performance,
    noByeCheck,
    notInRound,
    currentRound,
    issues,
    addPlayers: (entries: NewTierPlayer[]) => update((s) => addTierPlayers(s, entries)),
    renamePlayer: (id: string, name: string) => update((s) => renameTierPlayer(s, id, name)),
    setTier: (id: string, tier: PlayerTier) => update((s) => setTierPlayerTier(s, id, tier)),
    setAvailability: (id: string, available: boolean) => update((s) => setTierPlayerAvailability(s, id, available)),
    setNoBye: (id: string, on: boolean) => update((s) => setTierPlayerNoBye(s, id, on)),
    removePlayer: (id: string) => apply((s) => removeTierPlayer(s, id)),
    removeAllPlayers: () => update(removeAllTierPlayers),
    setCourts: (courts: number) => update((s) => setTierCourts(s, courts)),
    // allowExemptionRest: the organiser confirmed generating although not
    // every No Bye player can play (see tierExemptions.ts).
    startSession: (allowExemptionRest = false) => apply((s) => startTierSession(s, { allowExemptionRest })),
    startError: (() => {
      if (session.started) return null;
      const check = canStartTierSession(session);
      return check.ok ? null : check.reason;
    })(),
    generateNext: (allowExemptionRest = false) => apply((s) => generateNextTierRound(s, { allowExemptionRest })),
    startRound: (roundId: string) => apply((s) => startTierRound(s, roundId)),
    nextRound: (roundId: string, allowMissingResults = false) => apply((s) => advanceTierRound(s, roundId, { allowMissingResults })),
    endSession: (allowMissingResults = false) => apply((s) => endTierSession(s, { allowMissingResults })),
    setCourtNumbers: (courtNumbers: number[], applyToOpen = false) => apply((s) => setTierCourtNumbers(s, courtNumbers, { applyToOpen })),
    setScoreMode: (mode: TierScoreMode) => apply((s) => setTierScoreMode(s, mode)),
    recordResult: (roundId: string, matchId: string, input: ResultInput, correction = false) =>
      apply((s) => recordTierResult(s, roundId, matchId, input, { correction })),
    clearResult: (roundId: string, matchId: string, correction = false) => apply((s) => clearTierResult(s, roundId, matchId, { correction })),
    regenerateRound: (roundId: string, allowActive: boolean, allowExemptionRest = false) =>
      apply((s) => regenerateTierRound(s, roundId, { allowActive, allowExemptionRest })),
    swapPlayers: (roundId: string, a: string, b: string, confirmRestExempt = false) => apply((s) => swapTierPlayers(s, roundId, a, b, { confirmRestExempt })),
    reset: () => update(resetTierSession),
  };
}

export type TierPairingsApi = ReturnType<typeof useTierPairings>;
