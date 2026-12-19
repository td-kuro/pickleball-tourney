import { courtLabel } from './utils/courtNumbers';
import { useEffect, useState } from 'react';
import './App.css';
import './tierPairings.css';
import './courtNumbers.css';
import type { AddPlayerMidSessionResult, MidSessionJoinTiming, PlayerAvailabilityStatus, PlayerTier } from './types';
import { CourtSeeding } from './components/CourtSeeding';
import { DynamicPairingRankings } from './components/DynamicPairingRankings';
import { DynamicPairingRestingPlayers } from './components/DynamicPairingRestingPlayers';
import { DynamicPairingRoundsPage } from './components/DynamicPairingRoundsPage';
import { DynamicPairingSessionHistory } from './components/DynamicPairingSessionHistory';
import { DynamicPairingSetup } from './components/DynamicPairingSetup';
import { DynamicTeamQualifierFinalResults } from './components/DynamicTeamQualifierFinalResults';
import { DynamicTeamQualifierMedalBracket } from './components/DynamicTeamQualifierMedalBracket';
import { DynamicTeamQualifierRoundsPage } from './components/DynamicTeamQualifierRoundsPage';
import { DynamicTeamQualifierSetup } from './components/DynamicTeamQualifierSetup';
import { DynamicTeamQualifierStandings } from './components/DynamicTeamQualifierStandings';
import { DynamicTeamRoster } from './components/DynamicTeamRoster';
import { FinalResults } from './components/FinalResults';
import { FlashMessage } from './components/FlashMessage';
import { FixedTeamResults } from './components/FixedTeamResults';
import { KingCourtCycleHistory } from './components/KingCourtCycleHistory';
import { KingCourtRoundsPage } from './components/KingCourtRoundsPage';
import { KingCourtSetup } from './components/KingCourtSetup';
import { KingCourtStandings } from './components/KingCourtStandings';
import { Leaderboard } from './components/Leaderboard';
import { PickleballLogo } from './components/PickleballLogo';
import { PlayerStats } from './components/PlayerStats';
import { PoolsKnockoutPage } from './components/PoolsKnockoutPage';
import { RosterSetup } from './components/RosterSetup';
import { RoundsPage } from './components/RoundsPage';
import { SessionControls } from './components/SessionControls';
import { ThemeToggle } from './components/ThemeToggle';
import { TierPairingsAllRounds } from './components/TierPairingsAllRounds';
import { TierPairingsLeaderboard } from './components/TierPairingsLeaderboard';
import { TierPairingsPlayers } from './components/TierPairingsPlayers';
import { TierPairingsRoundsPage } from './components/TierPairingsRoundsPage';
import { TierPairingsSetup } from './components/TierPairingsSetup';
import { NumberOfCourtsSetup, SocialSessionSetup, TournamentSetup } from './components/TournamentSetup';
import { useDynamicPairingSocial } from './hooks/useDynamicPairingSocial';
import { useDynamicTeamQualifier } from './hooks/useDynamicTeamQualifier';
import { useKingCourt } from './hooks/useKingCourt';
import { usePlayers } from './hooks/usePlayers';
import { usePoolsKnockout } from './hooks/usePoolsKnockout';
import { useTeams } from './hooks/useTeams';
import { useTheme } from './hooks/useTheme';
import { useTierPairings } from './hooks/useTierPairings';
import { unrecordedMatchCount } from './utils/tierLeaderboard';
import { useTournament } from './hooks/useTournament';
import {
  availabilityChangeMessage,
  changeAffectsFutureRounds,
  currentRoundHasResultMessage,
  isAwayStatus,
  normalizeReturningByeAdjustments,
  statusOf,
} from './utils/availability';
import { playerHasRemainingGamesOnCourt, waitingPlayers } from './utils/kingCourt';
import { validatePoolsKnockoutSetup } from './utils/poolsKnockout';
import {
  activateDueNewJoiners,
  availabilityStatusLabel,
  canAddLateJoiner,
  canGenerateRound,
  canRegenerateRoundInPlace,
  computePlayerStats,
  effectiveScoreRecordingMode,
  hasMatchResult,
  playersNeededPerMatch,
  revertRestingPlayers,
} from './utils/tournament';

type View =
  | 'setup'
  | 'rounds'
  | 'results'
  | 'kc-court'
  | 'kc-standings'
  | 'kc-history'
  | 'dp-rounds'
  | 'dp-rankings'
  | 'dp-resting'
  | 'dp-history'
  | 'dtq-rounds'
  | 'dtq-standings'
  | 'dtq-bracket'
  | 'dtq-results'
  | 'tier-rounds'
  | 'tier-all'
  | 'tier-leaderboard'
  | 'tier-players';
const KING_COURT_VIEWS: View[] = ['setup', 'kc-court', 'kc-standings', 'kc-history'];
const STANDARD_VIEWS: View[] = ['setup', 'rounds', 'results'];
const DYNAMIC_PAIRING_VIEWS: View[] = ['setup', 'dp-rounds', 'dp-rankings', 'dp-resting', 'dp-history'];
const DYNAMIC_TEAM_QUALIFIER_VIEWS: View[] = ['setup', 'dtq-rounds', 'dtq-standings', 'dtq-bracket', 'dtq-results'];
const TIER_PAIRINGS_VIEWS: View[] = ['setup', 'tier-rounds', 'tier-all', 'tier-leaderboard', 'tier-players'];

function App() {
  const {
    players,
    addPlayersBulk,
    setPlayersBulk,
    addExistingPlayers,
    addPlayerMidSession,
    updatePlayer,
    removePlayer,
    removePlayers,
    removeAllPlayers,
  } = usePlayers();
  const { teams, teamPlayers, addTeamFromPlayers, updateTeamPlayer, removeTeam, removeTeamKeepPlayers, removeAllTeams } =
    useTeams();

  // Promotes two already-added individual players into a fixed team — see
  // ParticipantList's checkbox-select-two-players flow and
  // useTeams.addTeamFromPlayers. A no-op if either id can't be found (e.g.
  // a stale selection after one of the two was removed elsewhere).
  function handleMakeTeam(player1Id: string, player2Id: string) {
    const player1 = players.find((p) => p.id === player1Id);
    const player2 = players.find((p) => p.id === player2Id);
    if (!player1 || !player2) return;
    addTeamFromPlayers(player1, player2);
    removePlayers([player1Id, player2Id]);
  }

  // Undoes handleMakeTeam — see ParticipantList's "Split Team" button and
  // useTeams.removeTeamKeepPlayers.
  function handleUnmakeTeam(teamId: string) {
    const result = removeTeamKeepPlayers(teamId);
    if (!result) return;
    addExistingPlayers(result);
  }
  const {
    settings,
    updateSettings,
    rounds,
    plannedRounds,
    nextRound,
    resumeSavedCurrentRound,
    startSession,
    setMatchResult,
    recordAvailabilityChange,
    resetTournament,
    sessionAdjustments,
    regenerateFutureRounds,
    regenerateCurrentRound,
    recordPlayerAddedMidSession,
    changeCourtNumbers,
    swapPlayerInCurrentRound,
  } = useTournament();
  const poolsKnockout = usePoolsKnockout();
  const kingCourt = useKingCourt();
  const dynamicPairing = useDynamicPairingSocial();
  const dynamicTeamQualifier = useDynamicTeamQualifier();
  const tierPairings = useTierPairings();
  const { theme, toggleTheme } = useTheme();
  const isPoolsKnockout = settings.playMode === 'tournament' && settings.tournamentFormat === 'pools-knockout';
  const isDynamicTeamQualifier = settings.playMode === 'tournament' && settings.tournamentFormat === 'dynamic-team-qualifier';
  const isKingCourt = settings.playMode === 'king-court-5';
  // Dynamic Pairing Social is a Social Format (see SocialFormat in
  // types.ts), not its own PlayMode — see TournamentSetup's Social Format
  // toggle. It has its own roster/settings/rounds entirely (useDynamicPairingSocial)
  // rather than reusing usePlayers/useTeams/useTournament, so it can't affect
  // any other mode's data.
  const isDynamicPairingSocial = settings.playMode === 'social' && settings.socialFormat === 'dynamic-pairing-social';
  // Tier-Based Pairings: also a Social Format with its own isolated state
  // (useTierPairings — one localStorage key, no shared roster or rounds).
  const isTierPairings = settings.playMode === 'social' && settings.socialFormat === 'tier-based-pairings';
  // "Social" groups two underlying playMode values — 'social' (Standard
  // Social Play / Dynamic Pairing Social) and 'king-court-5' (5-Player King
  // Court) — same grouping TournamentSetup's Social Format toggle uses.
  // Drives which of the top nav's Tournament/Social buttons is highlighted.
  const isSocialGroup = settings.playMode === 'social' || isKingCourt;
  // Doubles roster shape: "fixed teams only" and "mixed" are two of the
  // three shapes the Participants roster can take (see ParticipantSetup),
  // not an exclusive mode switch. `isDoublesFixedOnly` keeps the original
  // Fixed Teams-only behaviour (Team Leaderboard/Dedicated Pairing Stats —
  // see FixedTeamResults) for the common case where no individual players
  // were added at all. Pools & Knockout also uses the mixed Participants
  // roster now (see RosterSetup), but keeps its own separate labelling —
  // it's never "Team Leaderboard"/"Pairing Stats", so isDoublesFixedOnly
  // stays scoped to Leaderboard/Social Play only.
  const isDoublesFixedOnly = !isPoolsKnockout && settings.matchType === 'doubles' && teams.length > 0 && players.length === 0;
  const isFixedTeams = isDoublesFixedOnly;
  // Whichever roster the current mode actually plays with: individual
  // players for Singles, the players embedded in each fixed team for
  // Doubles + Fixed Teams-only, or the union of both otherwise — every
  // human who can take the court, regardless of whether they came from the
  // player list or a declared team (see canGenerateRound/
  // generateMixedDoublesRound and validatePoolsKnockoutSetup/formTeams,
  // which combine the same way) — see useTeams and utils/pairing.ts. King
  // Court always uses the plain player list (see KingCourtSetup).
  const effectivePlayers = isDoublesFixedOnly ? teamPlayers : [...players, ...teamPlayers];
  // Surfaces confirmMovementAndAdvance's validation failure (e.g. a court
  // left short by an availability change) — see KingCourtManageCourts.
  const [kcConfirmError, setKcConfirmError] = useState<string | null>(null);
  // Confirmation messages for actions whose effect lands on a different
  // screen (e.g. availability changes regenerating future rounds) — see
  // FlashMessage. Replaced by each new action, cleared on dismiss.
  const [flashMessages, setFlashMessages] = useState<string[]>([]);
  const [view, setView] = useState<View>(
    isKingCourt
      ? kingCourt.started
        ? 'kc-court'
        : 'setup'
      : isDynamicPairingSocial
        ? dynamicPairing.started
          ? 'dp-rounds'
          : 'setup'
        : isDynamicTeamQualifier
          ? dynamicTeamQualifier.started
            ? 'dtq-rounds'
            : 'setup'
          : isTierPairings
            ? tierPairings.started
              ? 'tier-rounds'
              : 'setup'
          : rounds.length > 0 || poolsKnockout.stage !== 'setup'
            ? 'rounds'
            : 'setup',
  );

  const started = isKingCourt
    ? kingCourt.started
    : isDynamicPairingSocial
      ? dynamicPairing.started
      : isDynamicTeamQualifier
        ? dynamicTeamQualifier.started
        : isTierPairings
          ? tierPairings.started
        : isPoolsKnockout
          ? poolsKnockout.stage !== 'setup'
          : rounds.length > 0;
  const reachedRounds = rounds.filter((round) => round.status !== 'upcoming');
  const startCheck = isPoolsKnockout
    ? validatePoolsKnockoutSetup(players, settings, teams, teamPlayers)
    : canGenerateRound(effectivePlayers, settings, undefined, teams);
  const resultsLabel = isPoolsKnockout
    ? 'Final Results'
    : isFixedTeams
      ? settings.playMode === 'tournament'
        ? 'Team Leaderboard'
        : 'Pairing Stats'
      : settings.playMode === 'tournament'
        ? 'Leaderboard'
        : 'Player Stats';
  const tournamentLabel = isPoolsKnockout ? 'Tournament' : 'Rounds';
  const isSocial = settings.playMode === 'social';
  const resetLabel = isKingCourt
    ? 'Reset King Court'
    : isDynamicPairingSocial
      ? 'Reset Dynamic Pairing Social'
      : isDynamicTeamQualifier
        ? 'Reset Dynamic Team Qualifier'
        : isTierPairings
          ? 'Reset Tier-Based Pairings'
        : isSocial
          ? 'Reset Social Play'
          : 'Reset Tournament';

  // Defense in depth: Rounds / results (or, in King Court Mode, King
  // Court / Standings / Cycle History; in Dynamic Pairing Social, Rounds /
  // Rankings / Resting Players / Session History; or, in Dynamic Team
  // Qualifier, Rounds / Standings / Medal Bracket / Final Results) are only
  // ever reachable once matches have actually started for the current
  // mode. If `view` ever ends up on a screen that doesn't belong to the
  // current mode (e.g. the Play Mode/Tournament Format was switched
  // mid-session) or without an active session/cycle — e.g. leftover state —
  // snap back to Setup instead of rendering a broken screen.
  useEffect(() => {
    const validViews = isKingCourt
      ? KING_COURT_VIEWS
      : isDynamicPairingSocial
        ? DYNAMIC_PAIRING_VIEWS
        : isDynamicTeamQualifier
          ? DYNAMIC_TEAM_QUALIFIER_VIEWS
          : isTierPairings
            ? TIER_PAIRINGS_VIEWS
          : STANDARD_VIEWS;
    if (!validViews.includes(view) || (view !== 'setup' && !started)) {
      setView('setup');
    }
  }, [view, started, isKingCourt, isDynamicPairingSocial, isDynamicTeamQualifier, isTierPairings]);

  function handleStartMatches() {
    if (isPoolsKnockout) {
      poolsKnockout.startPoolStage(players, settings, teams);
    } else {
      startSession(players, teams, teamPlayers);
    }
    setView('rounds');
  }

  function handleFinishSession() {
    setView('results');
  }

  // Recorded byes per individual player over rounds actually reached (not
  // pre-generated upcoming ones) — the input normalizeReturningByeAdjustments
  // levels a returning player against.
  function recordedByesLookup(): (playerId: string) => number {
    const byesById = new Map(computePlayerStats(players, reachedRounds).map((st) => [st.playerId, st.byes]));
    return (playerId) => byesById.get(playerId) ?? 0;
  }

  // Availability change for Standard Social Play and Tournament Leaderboard
  // (the two formats sharing usePlayers/useTournament). Updates the status,
  // levels a returning player's bye count (see
  // normalizeReturningByeAdjustments), regenerates every still-'upcoming'
  // round against the updated roster (a no-op for Tournament Leaderboard,
  // which builds each round on demand from whoever is available), logs the
  // change, and — only if the organiser confirms and the current round has
  // no result yet — rebuilds the current round too. Computed against a
  // local copy rather than read back from `players` state (which won't
  // reflect the change until the next render) so everything stays in sync
  // within one click. 'resting-this-round' skips the current-round prompt:
  // that case is handled by the swap flow instead (pulling in a specific
  // replacement, not a full regeneration).
  function handleSetPlayerAvailability(playerId: string, status: PlayerAvailabilityStatus) {
    const player = players.find((p) => p.id === playerId);
    if (!player) return;
    const oldStatus = statusOf(player);
    if (oldStatus === status) return;

    const changed = players.map((p) => (p.id === playerId ? { ...p, availabilityStatus: status } : p));
    const updatedPlayers = normalizeReturningByeAdjustments(players, changed, recordedByesLookup(), {
      absentThroughRound: (rounds.find((round) => round.status === 'current')?.roundNumber ?? 1) - 1,
    });
    setPlayersBulk(updatedPlayers);
    // Resting this round <-> available never changes a future round (see
    // changeAffectsFutureRounds), so the saved schedule is left exactly as
    // All Rounds shows it rather than reshuffled.
    const affectsFuture = changeAffectsFutureRounds(oldStatus, status);
    const regenerated = affectsFuture && regenerateFutureRounds(updatedPlayers, teams, teamPlayers);

    const outcome = regenerated
      ? 'Future rounds have been updated.'
      : !affectsFuture
        ? 'Future rounds are unchanged.'
        : status === 'available'
        ? 'They will be included from the next round.'
        : 'They will be left out of future rounds.';
    const message = availabilityChangeMessage(player.name, status, availabilityStatusLabel(status), outcome);
    const messages = [message];
    recordAvailabilityChange(player, oldStatus, status, message);

    const currentRound = rounds.find((round) => round.status === 'current');
    if (currentRound && status !== 'resting-this-round') {
      const currentMatch = currentRound.matches.find(
        (match) => match.teamA.playerIds.includes(playerId) || match.teamB.playerIds.includes(playerId),
      );
      const canRebuild = canRegenerateRoundInPlace(currentRound);
      if (isAwayStatus(status) && currentMatch) {
        if (hasMatchResult(currentMatch)) {
          messages.push(currentRoundHasResultMessage(player.name));
        } else if (!canRebuild) {
          messages.push(`The current round already has results, so it wasn't changed. Swap ${player.name} out from Current Round if needed.`);
        } else if (
          window.confirm(`${player.name} is playing in the current round. Regenerate the current round without them? Existing match assignments for this round will change.`)
        ) {
          regenerateCurrentRound(updatedPlayers, teams, teamPlayers);
          messages.push('The current round was regenerated.');
        } else {
          messages.push(`The current round was left as is — swap ${player.name} out from Current Round if needed.`);
        }
      } else if (status === 'available' && oldStatus !== 'available' && canRebuild) {
        if (window.confirm(`${player.name} is available again. Also add them to the current round now? The current round has no results yet, so it can be safely regenerated.`)) {
          regenerateCurrentRound(updatedPlayers, teams, teamPlayers);
          messages.push(`The current round was regenerated to include ${player.name}.`);
        }
      }
    }
    setFlashMessages(messages);
  }

  // King Court's availability change. King Court never pre-generates future
  // cycles and never auto-rewrites the live one (its 5-game rotation is
  // fixed per court) — so a player going away is left out of the *next*
  // cycle's seating (see useKingCourt.confirmMovementAndAdvance, which
  // reports any court that ends up short) and a returning player joins the
  // waiting pool for the next cycle. Every message says exactly that
  // instead of claiming rounds were regenerated.
  function handleSetKingCourtAvailability(playerId: string, status: PlayerAvailabilityStatus) {
    const player = players.find((p) => p.id === playerId);
    if (!player) return;
    const oldStatus = statusOf(player);
    if (oldStatus === status) return;
    const updatedPlayers = players.map((p) => (p.id === playerId ? { ...p, availabilityStatus: status } : p));
    setPlayersBulk(updatedPlayers);

    const cycle = kingCourt.currentCycle;
    const courtWithGamesLeft = cycle?.courts.find((c) => playerHasRemainingGamesOnCourt(cycle, c.courtNumber, playerId));
    const outcome =
      status === 'available'
        ? 'They are in the waiting pool and can be placed on a court from the next cycle.'
        : 'They will be left out of future cycles.';
    const message = availabilityChangeMessage(player.name, status, availabilityStatusLabel(status), outcome);
    const messages = [message];
    if (status !== 'available' && courtWithGamesLeft) {
      messages.push(
        `${player.name} still has games on ${courtLabel(cycle?.courtNumbers, courtWithGamesLeft.courtNumber)} this cycle — substitute a waiting player in Manage Courts / Players. The next game can't be scored with them missing, and the next cycle needs exactly 5 valid players on every court.`,
      );
    }
    if (status === 'available') {
      const waiting = waitingPlayers(updatedPlayers, cycle, kingCourt.assignments);
      if (waiting.length >= 5) {
        messages.push(`${waiting.length} players are waiting — enough to add another court of 5. Consider increasing the court count.`);
      }
    }
    kingCourt.recordAvailabilityChange(player, oldStatus, status, message);
    setFlashMessages(messages);
  }

  function handleChangeCourtNumbers(courtNumbers: number[], applyToCurrent: boolean) {
    changeCourtNumbers(courtNumbers, players, teams, teamPlayers, applyToCurrent);
  }

  function handleSwapPlayer(activePlayerId: string, byePlayerId: string) {
    return swapPlayerInCurrentRound(activePlayerId, byePlayerId, teams);
  }

  // "Add Player Mid-Session" for Standard Social Play + Tournament
  // Leaderboard (the two formats sharing useTournament/usePlayers — see
  // README's "Mid-session player additions"). `players` in this closure is
  // this render's snapshot; the newly created player is appended to a local
  // copy rather than re-read from state, same pattern handleSetPlayerAvailability
  // already uses, since usePlayers.addPlayerMidSession's setPlayers call
  // won't be reflected in `players` until the next render.
  function handleAddPlayerMidSession(
    fields: { name: string; rating?: number; startingSeed?: number; note?: string },
    joinTiming: MidSessionJoinTiming,
  ): AddPlayerMidSessionResult {
    if (fields.name.trim() === '') return { ok: false, reason: 'Enter a name before adding this player.' };
    const lateJoinCheck = canAddLateJoiner(settings);
    if (!lateJoinCheck.ok) return lateJoinCheck;

    const currentRoundEntity = rounds.find((round) => round.status === 'current');
    const currentRoundNumber = currentRoundEntity?.roundNumber;

    if (joinTiming === 'unavailable') {
      const player = addPlayerMidSession({ ...fields, availabilityStatus: 'unavailable', addedAtRound: currentRoundNumber });
      recordPlayerAddedMidSession(player, false, undefined);
      return { ok: true };
    }

    if (joinTiming === 'current' && canRegenerateRoundInPlace(currentRoundEntity)) {
      const player = addPlayerMidSession({ ...fields, availabilityStatus: 'available', addedAtRound: currentRoundNumber });
      const freshCurrent = regenerateCurrentRound([...players, player], teams, teamPlayers);
      if (freshCurrent) {
        const resting = freshCurrent.byePlayerIds.includes(player.id);
        recordPlayerAddedMidSession(player, true, undefined);
        return { ok: true, joinedCurrentRound: true, restingInCurrentRound: resting };
      }
    }

    const effectiveFromRound = (currentRoundNumber ?? 0) + 1;
    const player = addPlayerMidSession({
      ...fields,
      availabilityStatus: 'new-joiner',
      addedAtRound: currentRoundNumber,
      effectiveFromRound,
    });
    regenerateFutureRounds([...players, player], teams, teamPlayers);
    recordPlayerAddedMidSession(player, false, effectiveFromRound);
    return {
      ok: true,
      effectiveFromRound,
      reason:
        joinTiming === 'current' ? 'Current round cannot be safely changed. Player will join from the next round.' : undefined,
    };
  }

  // "Add Player Mid-Session" for King Court. 'current' is never actually
  // sent here (KingCourtManageCourts' AddPlayerMidSessionButton is given
  // offerCurrentRoundJoin={false} — see its own comment on why: the
  // current cycle's 5-game rotation is never auto-regenerated, only
  // substituted into, via the separate "Substitute a Player This Cycle"
  // form), but is still handled the same as 'next' defensively rather than
  // silently doing nothing if that ever changes.
  function handleAddPlayerMidSessionKingCourt(
    fields: { name: string; rating?: number; startingSeed?: number; note?: string },
    joinTiming: MidSessionJoinTiming,
  ): AddPlayerMidSessionResult {
    if (fields.name.trim() === '') return { ok: false, reason: 'Enter a name before adding this player.' };
    const currentCycleNumber = kingCourt.currentCycle?.cycleNumber;

    if (joinTiming === 'unavailable') {
      const player = addPlayerMidSession({ ...fields, availabilityStatus: 'unavailable', addedAtRound: currentCycleNumber });
      kingCourt.recordPlayerAddedMidSession(player, undefined);
      return { ok: true };
    }

    const effectiveFromCycle = (currentCycleNumber ?? 0) + 1;
    const player = addPlayerMidSession({
      ...fields,
      availabilityStatus: 'new-joiner',
      addedAtRound: currentCycleNumber,
      effectiveFromRound: effectiveFromCycle,
    });
    kingCourt.recordPlayerAddedMidSession(player, effectiveFromCycle);
    return { ok: true, effectiveFromRound: effectiveFromCycle };
  }

  // "Add Player Mid-Session" for Pools & Knockout — singles only (see
  // PoolsKnockoutPage's own comment on why Doubles is blocked before this
  // is ever called). `joinTiming` is accepted for signature compatibility
  // with the shared modal but unused — Pools & Knockout's pool matches
  // aren't scheduled into rounds at all (see poolsKnockout.ts), so "current
  // round vs. next round" doesn't apply; PoolsKnockoutPage passes
  // showJoinTiming={false} accordingly.
  function handleAddPlayerMidSessionPoolsKnockout(fields: {
    name: string;
    rating?: number;
  }): AddPlayerMidSessionResult {
    if (fields.name.trim() === '') return { ok: false, reason: 'Enter a name before adding this player.' };
    return poolsKnockout.addSinglesTeamMidSession(fields.name, fields.rating, settings);
  }

  // Pools & Knockout availability (per team — a player, in Singles). The
  // strictest rotating format: pool-stage schedule changes need explicit
  // organiser confirmation, and nothing changes automatically once the
  // knockout bracket exists.
  function handlePoolsTeamAvailability(teamId: string, available: boolean) {
    const team = poolsKnockout.teams.find((t) => t.id === teamId);
    if (!team) return;
    const inPoolStage = poolsKnockout.stage === 'pool-stage';
    const updateSchedule =
      inPoolStage && window.confirm('Pool schedule changes can affect fairness. Regenerate future unplayed pool matches?');
    poolsKnockout.setTeamAvailability(teamId, available, updateSchedule);

    const status = available ? 'is now available.' : 'has been marked unavailable.';
    const detail = !inPoolStage
      ? 'Knockout bracket has started. Player availability changes will not automatically alter completed or active bracket matches.'
      : updateSchedule
        ? available
          ? 'Their skipped pool matches have been restored to the schedule.'
          : 'Their unplayed pool matches have been taken off the schedule. Completed matches are unchanged.'
        : 'The pool schedule was not changed.';
    setFlashMessages([`${team.name} ${status} ${detail}`]);
  }

  // Tier-Based Pairings live roster changes. The open round is never rewritten
  // automatically; when the change matters to it, the flash message points
  // at Regenerate Round (draft) or a manual swap (in play).
  function tierChangeAdvice(playerId: string): string | null {
    const round = tierPairings.currentRound;
    if (!round || !tierPairings.started) return null;
    const inRound =
      round.restingPlayerIds.includes(playerId) ||
      round.matches.some((m) => [...m.teamAPlayerIds, ...m.teamBPlayerIds].includes(playerId));
    if (!inRound && round.status === 'active') return null;
    return round.status === 'draft'
      ? `Round ${round.roundNumber} hasn't started — use Regenerate Round to apply this now, or it applies from the next round.`
      : `Round ${round.roundNumber} is in play and was not changed. Swap players if needed; this applies from the next round.`;
  }

  function handleTierChange(playerId: string, tier: PlayerTier) {
    const player = tierPairings.players.find((p) => p.id === playerId);
    tierPairings.setTier(playerId, tier);
    const advice = tierChangeAdvice(playerId);
    if (player && advice) setFlashMessages([`${player.name} is now ${tier}.`, advice]);
  }

  function handleTierAvailability(playerId: string, available: boolean) {
    const player = tierPairings.players.find((p) => p.id === playerId);
    tierPairings.setAvailability(playerId, available);
    const advice = tierChangeAdvice(playerId);
    if (player && advice) setFlashMessages([`${player.name} is ${available ? 'available' : 'unavailable'}.`, advice]);
  }

  // No Bye / Always Play. Like tier changes, it never rewrites the open
  // round: a draft shows the resting player as an issue (Regenerate Round
  // applies it); a round in play keeps going.
  function handleTierNoBye(playerId: string, on: boolean) {
    const player = tierPairings.players.find((p) => p.id === playerId);
    tierPairings.setNoBye(playerId, on);
    const round = tierPairings.currentRound;
    if (player && on && round?.restingPlayerIds.includes(playerId)) {
      setFlashMessages([
        `${player.name} now has No Bye.`,
        round.status === 'draft'
          ? `They are sitting out Round ${round.roundNumber} — Regenerate Round or swap them in to apply it now.`
          : `Round ${round.roundNumber} is in play and was not changed; it applies from the next round.`,
      ]);
    }
  }

  function handleTierRemove(playerId: string) {
    const player = tierPairings.players.find((p) => p.id === playerId);
    if (tierPairings.started && !window.confirm(`Remove ${player?.name ?? 'this player'}? Their completed rounds are kept.`)) return;
    const result = tierPairings.removePlayer(playerId);
    if (!result.ok) setFlashMessages([result.reason]);
  }

  function handleReset() {
    // Tier-Based Pairings only clears its own rounds/history — it never
    // touches other modes' data, and keeps the roster for the next session.
    if (isTierPairings) {
      if (
        window.confirm(
          'Reset Tier-Based Pairings? This clears all rounds and history. Players, tiers and courts are kept so you can start a new session.',
        )
      ) {
        tierPairings.reset();
        setView('setup');
      }
      return;
    }
    const confirmed = window.confirm(
      isKingCourt
        ? 'Are you sure you want to reset King Court? This will clear all players, court assignments, cycles, scores, and stats.'
        : isDynamicPairingSocial
          ? 'Are you sure you want to reset Dynamic Pairing Social? This will clear all players, settings, rounds, scores, rankings, and rest history.'
          : isDynamicTeamQualifier
            ? 'Are you sure you want to reset Dynamic Team Qualifier? This will clear all teams, check-in status, the rest schedule, rounds, scores, standings, and the medal bracket.'
            : isSocial
              ? 'Are you sure you want to reset Social Play? This will clear all players, teams, rounds, scores, and stats.'
              : 'Are you sure you want to reset the tournament? This will clear all players, teams, rounds, scores, and stats.',
    );
    if (confirmed) {
      resetTournament();
      poolsKnockout.resetPoolsKnockout();
      kingCourt.resetKingCourt();
      dynamicPairing.resetDynamicPairing();
      dynamicTeamQualifier.resetDynamicTeamQualifier();
      removeAllPlayers();
      removeAllTeams();
      setView('setup');
    }
  }

  // Top nav's Tournament/Social buttons — replaces the old single "Setup"
  // tab plus the in-page Play Mode toggle that used to live on
  // TournamentSetup: picking a mode and landing on Setup are now the same
  // click. Mirrors the removed toggle's exact behaviour: switching to
  // Social from Tournament defaults into Standard Social Play; re-clicking
  // Social while already somewhere in the social group (Standard, Dynamic
  // Pairing, or King Court) is a no-op on playMode — only the Social
  // Format toggle on the Setup screen switches between those three.
  function handleGoToTournamentSetup() {
    updateSettings({ ...settings, playMode: 'tournament' });
    setView('setup');
  }

  function handleGoToSocialSetup() {
    if (!isSocialGroup) {
      updateSettings({ ...settings, playMode: 'social', socialFormat: 'standard-social' });
    }
    setView('setup');
  }

  return (
    <div className="app">
      <header className="app-header">
        <div className="app-header-row">
          <div className="brand">
            <PickleballLogo size={40} />
            <div>
              <h1>PickleRounds</h1>
              <p className="subtitle">Fair pickleball rounds for social play and tournaments.</p>
            </div>
          </div>
          <ThemeToggle theme={theme} onToggle={toggleTheme} />
        </div>
        <div className="brand-bar" aria-hidden="true" />
      </header>

      <FlashMessage messages={flashMessages} onDismiss={() => setFlashMessages([])} />

      <div className="tab-bar">
        <nav className="tabs" aria-label="View">
          <button
            type="button"
            className={view === 'setup' && !isSocialGroup ? 'tab active' : 'tab'}
            onClick={handleGoToTournamentSetup}
          >
            Tournament
          </button>
          <button
            type="button"
            className={view === 'setup' && isSocialGroup ? 'tab active' : 'tab'}
            onClick={handleGoToSocialSetup}
          >
            Social
          </button>
          {isKingCourt ? (
            <>
              <button
                type="button"
                className={view === 'kc-court' ? 'tab active' : 'tab'}
                onClick={() => setView('kc-court')}
                disabled={!started}
              >
                Rounds
              </button>
              <button
                type="button"
                className={view === 'kc-standings' ? 'tab active' : 'tab'}
                onClick={() => setView('kc-standings')}
                disabled={!started}
              >
                Standings
              </button>
              <button
                type="button"
                className={view === 'kc-history' ? 'tab active' : 'tab'}
                onClick={() => setView('kc-history')}
                disabled={!started}
              >
                Cycle History
              </button>
            </>
          ) : isDynamicPairingSocial ? (
            <>
              <button
                type="button"
                className={view === 'dp-rounds' ? 'tab active' : 'tab'}
                onClick={() => setView('dp-rounds')}
                disabled={!started}
              >
                Rounds
              </button>
              <button
                type="button"
                className={view === 'dp-rankings' ? 'tab active' : 'tab'}
                onClick={() => setView('dp-rankings')}
                disabled={!started}
              >
                Rankings
              </button>
              <button
                type="button"
                className={view === 'dp-resting' ? 'tab active' : 'tab'}
                onClick={() => setView('dp-resting')}
                disabled={!started}
              >
                Resting Players
              </button>
              <button
                type="button"
                className={view === 'dp-history' ? 'tab active' : 'tab'}
                onClick={() => setView('dp-history')}
                disabled={!started}
              >
                Session History
              </button>
            </>
          ) : isTierPairings ? (
            <>
              <button
                type="button"
                className={view === 'tier-rounds' ? 'tab active' : 'tab'}
                onClick={() => setView('tier-rounds')}
                disabled={!started}
              >
                Current Round
              </button>
              <button
                type="button"
                className={view === 'tier-all' ? 'tab active' : 'tab'}
                onClick={() => setView('tier-all')}
                disabled={!started}
              >
                All Rounds
              </button>
              <button
                type="button"
                className={view === 'tier-leaderboard' ? 'tab active' : 'tab'}
                onClick={() => setView('tier-leaderboard')}
                disabled={!started}
              >
                Leaderboard
              </button>
              <button
                type="button"
                className={view === 'tier-players' ? 'tab active' : 'tab'}
                onClick={() => setView('tier-players')}
                disabled={!started}
              >
                Players
              </button>
            </>
          ) : isDynamicTeamQualifier ? (
            <>
              <button
                type="button"
                className={view === 'dtq-rounds' ? 'tab active' : 'tab'}
                onClick={() => setView('dtq-rounds')}
                disabled={!started}
              >
                Rounds
              </button>
              <button
                type="button"
                className={view === 'dtq-standings' ? 'tab active' : 'tab'}
                onClick={() => setView('dtq-standings')}
                disabled={!started}
              >
                Standings
              </button>
              <button
                type="button"
                className={view === 'dtq-bracket' ? 'tab active' : 'tab'}
                onClick={() => setView('dtq-bracket')}
                disabled={!started || !dynamicTeamQualifier.medalBracket}
              >
                Medal Bracket
              </button>
              <button
                type="button"
                className={view === 'dtq-results' ? 'tab active' : 'tab'}
                onClick={() => setView('dtq-results')}
                disabled={!started}
              >
                Final Results
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={view === 'rounds' ? 'tab active' : 'tab'}
                onClick={() => setView('rounds')}
                disabled={!started}
              >
                {tournamentLabel}
              </button>
              <button
                type="button"
                className={view === 'results' ? 'tab active' : 'tab'}
                onClick={() => setView('results')}
                disabled={!started}
              >
                {resultsLabel}
              </button>
            </>
          )}
        </nav>

        {started && (
          <button type="button" className="reset-button" onClick={handleReset}>
            {resetLabel}
          </button>
        )}
      </div>

      {view === 'setup' && (
        <div className="setup-view">
          <TournamentSetup
            settings={settings}
            onChange={updateSettings}
            playerCount={players.length}
            fixedTeamCount={teams.length}
            tournamentInProgress={started}
          />

          {!isKingCourt && !isDynamicPairingSocial && !isDynamicTeamQualifier && !isTierPairings && (
            <NumberOfCourtsSetup settings={settings} onChange={updateSettings} />
          )}

          {isKingCourt ? (
            <>
              <KingCourtSetup
                players={players}
                onAddPlayersBulk={addPlayersBulk}
                onUpdatePlayer={updatePlayer}
                onRemovePlayer={removePlayer}
                onRemoveAllPlayers={removeAllPlayers}
                numberOfCourts={kingCourt.numberOfCourts}
                courtNumbers={kingCourt.courtNumbers}
                onCourtNumbersChange={(nums) => {
                  kingCourt.setCourtNumbers(nums);
                  kingCourt.pruneAssignments(players);
                }}
                locked={kingCourt.started}
                scoreRecordingMode={kingCourt.scoreRecordingMode}
                onScoreRecordingModeChange={kingCourt.setScoreRecordingMode}
              />

              {!kingCourt.started && (
                <CourtSeeding
                  players={players}
                  numberOfCourts={kingCourt.numberOfCourts}
                  courtNumbers={kingCourt.courtNumbers}
                  assignments={kingCourt.assignments}
                  onAssign={kingCourt.assignPlayerToCourt}
                  onReorderInCourt={kingCourt.reorderPlayerInCourt}
                  onStartCycle1={() => {
                    kingCourt.startCycle1(players);
                    setView('kc-court');
                  }}
                />
              )}

              {kingCourt.started && (
                <section className="card start-matches-card">
                  <button type="button" className="cta-button start-button" onClick={() => setView('kc-court')}>
                    Go to King Court
                  </button>
                </section>
              )}
            </>
          ) : isDynamicPairingSocial ? (
            <DynamicPairingSetup
              settings={dynamicPairing.settings}
              onChangeSettings={dynamicPairing.updateSettings}
              players={dynamicPairing.players}
              onAddPlayersBulk={dynamicPairing.addPlayersBulk}
              onUpdatePlayer={dynamicPairing.updatePlayer}
              onRemovePlayer={dynamicPairing.removePlayer}
              onRemoveAllPlayers={dynamicPairing.removeAllPlayers}
              teams={dynamicPairing.teams}
              onMakeTeam={dynamicPairing.makeTeam}
              onUnmakeTeam={dynamicPairing.unmakeTeam}
              onUpdateTeamSeedAndRating={dynamicPairing.updateTeamSeedAndRating}
              onUpdateEntrantSkillLevel={dynamicPairing.updateEntrantSkillLevel}
              onUpdateEntrantDivision={dynamicPairing.updateEntrantDivision}
              onStartSession={() => {
                dynamicPairing.startSession();
                setView('dp-rounds');
              }}
              started={dynamicPairing.started}
              gradingPhaseComplete={dynamicPairing.gradingPhaseComplete}
              onGoToRounds={() => setView('dp-rounds')}
            />
          ) : isTierPairings ? (
            <TierPairingsSetup
              players={tierPairings.players}
              numberOfCourts={tierPairings.settings.numberOfCourts}
              started={tierPairings.started}
              ended={tierPairings.ended}
              startError={tierPairings.startError}
              onAddPlayers={tierPairings.addPlayers}
              onSetTier={handleTierChange}
              onSetAvailability={handleTierAvailability}
              onSetNoBye={handleTierNoBye}
              noByeCheck={tierPairings.noByeCheck}
              onStartAnyway={() => {
                const result = tierPairings.startSession(true);
                if (result.ok) setView('tier-rounds');
                else setFlashMessages([result.reason]);
              }}
              onRename={tierPairings.renamePlayer}
              onRemove={handleTierRemove}
              onRemoveAll={tierPairings.removeAllPlayers}
              courtNumbers={tierPairings.settings.courtNumbers}
              onSetCourtNumbers={(nums) => tierPairings.setCourtNumbers(nums)}
              scoreMode={tierPairings.settings.scoreMode}
              onSetScoreMode={tierPairings.setScoreMode}
              onStart={() => {
                const result = tierPairings.startSession();
                if (result.ok) setView('tier-rounds');
                else setFlashMessages([result.reason]);
              }}
              onGoToRounds={() => setView(tierPairings.ended ? 'tier-leaderboard' : 'tier-rounds')}
            />
          ) : isDynamicTeamQualifier ? (
            <>
              <DynamicTeamQualifierSetup
                settings={dynamicTeamQualifier.settings}
                onChangeSettings={dynamicTeamQualifier.updateSettings}
                started={dynamicTeamQualifier.started}
              />
              <DynamicTeamRoster
                teams={dynamicTeamQualifier.teams}
                settings={dynamicTeamQualifier.settings}
                onAddTeamsBulk={dynamicTeamQualifier.addTeamsBulk}
                onUpdateTeam={dynamicTeamQualifier.updateTeam}
                onSetCheckedIn={dynamicTeamQualifier.setCheckedIn}
                onSetWithdrawn={dynamicTeamQualifier.setWithdrawn}
                onCheckInAllTeams={dynamicTeamQualifier.checkInAllTeams}
                onRemoveTeam={dynamicTeamQualifier.removeTeam}
                onRemoveAllTeams={dynamicTeamQualifier.removeAllTeams}
                started={dynamicTeamQualifier.started}
                startError={dynamicTeamQualifier.startError}
                onStartQualifying={() => {
                  const result = dynamicTeamQualifier.startQualifying();
                  if (result.ok) setView('dtq-rounds');
                }}
                onRegenerateSeed={dynamicTeamQualifier.regenerateRandomSeed}
                onGoToRounds={() => setView('dtq-rounds')}
              />
            </>
          ) : (
            <>
              <RosterSetup
                settings={settings}
                players={players}
                onAddPlayersBulk={addPlayersBulk}
                onUpdatePlayer={updatePlayer}
                onRemovePlayer={removePlayer}
                onRemoveAllPlayers={removeAllPlayers}
                teams={teams}
                teamPlayers={teamPlayers}
                onMakeTeam={handleMakeTeam}
                onUpdateTeamPlayer={updateTeamPlayer}
                onRemoveTeam={removeTeam}
                onUnmakeTeam={handleUnmakeTeam}
                onRemoveAllTeams={removeAllTeams}
              />

              {settings.playMode === 'social' && <SocialSessionSetup settings={settings} onChange={updateSettings} />}

              <section className="card start-matches-card">
                {!started ? (
                  <>
                    <button
                      type="button"
                      className="cta-button start-button"
                      onClick={handleStartMatches}
                      disabled={!startCheck.ok}
                    >
                      Start Matches
                    </button>
                    {!startCheck.ok && <p className="hint error">{startCheck.reason}</p>}
                  </>
                ) : (
                  <button type="button" className="cta-button start-button" onClick={() => setView('rounds')}>
                    Go to Rounds
                  </button>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {view === 'kc-court' && kingCourt.started && kingCourt.currentCycle && (
        <KingCourtRoundsPage
          players={players}
          numberOfCourts={kingCourt.numberOfCourts}
          cycles={kingCourt.cycles}
          currentCycle={kingCourt.currentCycle}
          sessionAdjustments={kingCourt.sessionAdjustments}
          nextCycleStaging={kingCourt.assignments}
          confirmError={kcConfirmError}
          onSetGameResult={kingCourt.setGameResult}
          scoreRecordingMode={kingCourt.scoreRecordingMode}
          onAdvanceGame={kingCourt.advanceGame}
          onSetManualTiebreakOrder={kingCourt.setManualTiebreakOrder}
          onSetManualMovementOverride={kingCourt.setManualMovementOverride}
          onConfirmMovement={() => {
            // Any mid-session-added 'new-joiner' whose effectiveFromRound
            // (cycle number) has now arrived becomes 'available' the moment
            // the next cycle actually starts — see activateDueNewJoiners.
            const upcomingCycleNumber = (kingCourt.currentCycle?.cycleNumber ?? 0) + 1;
            const updatedPlayers = activateDueNewJoiners(players, upcomingCycleNumber);
            if (updatedPlayers !== players) setPlayersBulk(updatedPlayers);
            const result = kingCourt.confirmMovementAndAdvance(updatedPlayers);
            setKcConfirmError(result.ok ? null : result.reason);
          }}
          onSetAvailability={handleSetKingCourtAvailability}
          onSubstitute={kingCourt.substitutePlayer}
          courtNumbers={kingCourt.courtNumbers}
          onChangeCourtNumbers={kingCourt.changeCourtNumbersSession}
          onStageForNextCycle={kingCourt.assignPlayerToCourt}
          onAddPlayerMidSession={handleAddPlayerMidSessionKingCourt}
        />
      )}

      {view === 'kc-standings' && (
        <KingCourtStandings players={players} cycles={kingCourt.cycles} scoreRecordingMode={kingCourt.scoreRecordingMode} />
      )}

      {view === 'kc-history' && (
        <KingCourtCycleHistory players={players} cycles={kingCourt.cycles} scoreRecordingMode={kingCourt.scoreRecordingMode} />
      )}

      {view === 'dp-rounds' && started && (
        <DynamicPairingRoundsPage
          rounds={dynamicPairing.rounds}
          currentRound={dynamicPairing.currentRound}
          players={dynamicPairing.players}
          teams={dynamicPairing.teams}
          onSetResult={(courtNumber, result) => {
            if (!dynamicPairing.currentRound) return;
            dynamicPairing.setCourtResult(dynamicPairing.currentRound.id, courtNumber, result);
          }}
          scoreRecordingMode={dynamicPairing.settings.scoreRecordingMode}
          onGenerateNextRound={dynamicPairing.generateNextRound}
          onSetAvailability={(playerId, status) => setFlashMessages(dynamicPairing.setAvailabilityStatus(playerId, status))}
          onPreviewSwap={dynamicPairing.previewSwap}
          onSwapPlayers={(playerAId, playerBId, options) => {
            const result = dynamicPairing.swapPlayers(playerAId, playerBId, options);
            if (result.ok) {
              setFlashMessages([
                `Swapped ${result.summary}.`,
                ...(options.refreshUpcoming ? ['Upcoming rounds were refreshed to account for the swap.'] : []),
              ]);
            }
            return result;
          }}
          onResetResult={dynamicPairing.resetCourtResult}
          onResumeSavedRound={dynamicPairing.resumeSavedCurrentRound}
        />
      )}

      {view === 'dp-rankings' && started && (
        <DynamicPairingRankings
          players={dynamicPairing.players}
          teams={dynamicPairing.teams}
          rounds={dynamicPairing.rounds}
          scoreRecordingMode={dynamicPairing.settings.scoreRecordingMode}
          useGradingDivisions={dynamicPairing.settings.useGradingDivisions}
        />
      )}

      {view === 'dp-resting' && started && (
        <DynamicPairingRestingPlayers
          players={dynamicPairing.players}
          teams={dynamicPairing.teams}
          rounds={dynamicPairing.rounds}
          currentRound={dynamicPairing.currentRound}
          numberOfCourts={dynamicPairing.settings.numberOfCourts}
          courtNumbers={dynamicPairing.settings.courtNumbers ?? []}
          sessionAdjustments={dynamicPairing.sessionAdjustments}
          onSetAvailability={(playerId, status) => setFlashMessages(dynamicPairing.setAvailabilityStatus(playerId, status))}
          onChangeCourtNumbers={dynamicPairing.changeCourtNumbers}
          onSwap={dynamicPairing.swapPlayerInCurrentRound}
          onAddPlayerMidSession={dynamicPairing.addPlayerMidSession}
        />
      )}

      {view === 'dp-history' && started && (
        <DynamicPairingSessionHistory settings={dynamicPairing.settings} rounds={dynamicPairing.rounds} />
      )}

      {view === 'tier-rounds' && started && (
        <TierPairingsRoundsPage
          round={tierPairings.currentRound}
          players={tierPairings.players}
          stats={tierPairings.stats}
          numberOfCourts={tierPairings.settings.numberOfCourts}
          issues={tierPairings.issues}
          scoreMode={tierPairings.settings.scoreMode}
          courtNumbers={tierPairings.settings.courtNumbers}
          ended={tierPairings.ended}
          onStartRound={tierPairings.startRound}
          onNextRound={tierPairings.nextRound}
          onRecordResult={tierPairings.recordResult}
          onClearResult={tierPairings.clearResult}
          onEndSession={tierPairings.endSession}
          onSetScoreMode={tierPairings.setScoreMode}
          onSetCourtNumbers={tierPairings.setCourtNumbers}
          onShowLeaderboard={() => setView('tier-leaderboard')}
          onRegenerate={tierPairings.regenerateRound}
          onSwap={tierPairings.swapPlayers}
          onGenerateNext={tierPairings.generateNext}
          onSetNoBye={handleTierNoBye}
          noByeCheck={tierPairings.noByeCheck}
          notInRound={tierPairings.notInRound}
          onManagePlayers={() => setView('tier-players')}
          onFlash={setFlashMessages}
        />
      )}

      {view === 'tier-all' && started && (
        <TierPairingsAllRounds
          rounds={tierPairings.rounds}
          players={tierPairings.players}
          scoreMode={tierPairings.settings.scoreMode}
          ended={tierPairings.ended}
          onRecordResult={tierPairings.recordResult}
          onClearResult={tierPairings.clearResult}
        />
      )}

      {view === 'tier-leaderboard' && started && (
        <TierPairingsLeaderboard
          standings={tierPairings.leaderboard}
          scoreMode={tierPairings.settings.scoreMode}
          final={tierPairings.finalStandings}
          unrecordedMatches={tierPairings.settings.scoreMode === 'none' ? 0 : unrecordedMatchCount(tierPairings.rounds)}
        />
      )}

      {view === 'tier-players' && started && (
        <TierPairingsPlayers
          players={tierPairings.players}
          stats={tierPairings.stats}
          hasOpenRound={tierPairings.currentRound !== undefined}
          canGenerateNext={tierPairings.currentRound === undefined}
          onGenerateNext={() => {
            const result = tierPairings.generateNext();
            if (result.ok) setView('tier-rounds');
            else setFlashMessages([result.reason]);
          }}
          onAddPlayers={(entries) => {
            tierPairings.addPlayers(entries);
            const round = tierPairings.currentRound;
            if (round?.status === 'draft') {
              setFlashMessages([
                `Added ${entries.map((e) => e.name.trim()).join(', ')}. Regenerate Round to include them in Round ${round.roundNumber}, or they join from the next round.`,
              ]);
            }
          }}
          onSetTier={handleTierChange}
          onSetAvailability={handleTierAvailability}
          onSetNoBye={handleTierNoBye}
          onRename={tierPairings.renamePlayer}
          onRemove={handleTierRemove}
          performance={tierPairings.performance}
          scoreMode={tierPairings.settings.scoreMode}
          noByeCheck={tierPairings.noByeCheck}
          onGenerateAnyway={() => {
            const result = tierPairings.generateNext(true);
            if (result.ok) setView('tier-rounds');
            else setFlashMessages([result.reason]);
          }}
        />
      )}

      {view === 'dtq-rounds' && started && (
        <DynamicTeamQualifierRoundsPage
          courtNumbers={dynamicTeamQualifier.settings.courtNumbers}
          teams={dynamicTeamQualifier.teams}
          rounds={dynamicTeamQualifier.rounds}
          restAssignments={dynamicTeamQualifier.restAssignments}
          medalBracket={dynamicTeamQualifier.medalBracket}
          qualifyingRounds={dynamicTeamQualifier.settings.qualifyingRounds}
          stage={dynamicTeamQualifier.stage}
          onSetScore={(matchId, result) => dynamicTeamQualifier.setMatchScore(matchId, result)}
          onCloseRound={dynamicTeamQualifier.closeCurrentRound}
          onGenerateNextRound={dynamicTeamQualifier.generateNextRound}
          onGenerateMedalBracket={dynamicTeamQualifier.startMedalBracket}
          scoreRecordingMode={dynamicTeamQualifier.settings.scoreRecordingMode}
          onSetTeamUnavailableForReview={(teamId, unavailable) => {
            dynamicTeamQualifier.setTeamUnavailableForReview(teamId, unavailable);
            const team = dynamicTeamQualifier.teams.find((t) => t.id === teamId);
            setFlashMessages([
              `${team?.displayName ?? 'Team'} ${unavailable ? 'has been flagged unavailable' : 'is available again'}. Dynamic Team Qualifier uses a locked team schedule. Future schedule requires director review.`,
            ]);
          }}
        />
      )}

      {view === 'dtq-standings' && started && (
        <DynamicTeamQualifierStandings
          courtNumbers={dynamicTeamQualifier.settings.courtNumbers}
          teams={dynamicTeamQualifier.teams}
          rounds={dynamicTeamQualifier.rounds}
          restAssignments={dynamicTeamQualifier.restAssignments}
          stage={dynamicTeamQualifier.stage}
          scoreRecordingMode={dynamicTeamQualifier.settings.scoreRecordingMode}
        />
      )}

      {view === 'dtq-bracket' && started && (
        <DynamicTeamQualifierMedalBracket
          bracket={dynamicTeamQualifier.medalBracket}
          teams={dynamicTeamQualifier.teams}
          onSetResult={dynamicTeamQualifier.setBracketResult}
          scoreRecordingMode={dynamicTeamQualifier.settings.scoreRecordingMode}
        />
      )}

      {view === 'dtq-results' && started && (
        <DynamicTeamQualifierFinalResults bracket={dynamicTeamQualifier.medalBracket} teams={dynamicTeamQualifier.teams} />
      )}

      {view === 'rounds' &&
        started &&
        (isPoolsKnockout ? (
          <PoolsKnockoutPage
            courtNumbers={poolsKnockout.courtNumbers}
            teams={poolsKnockout.teams}
            pools={poolsKnockout.pools}
            bracket={poolsKnockout.bracket}
            stage={poolsKnockout.stage}
            matchType={settings.matchType}
            teamsAdvancingPerPool={settings.poolKnockoutSettings.teamsAdvancingPerPool}
            onSetPoolMatchResult={poolsKnockout.setPoolMatchResult}
            onAdvanceToKnockout={() =>
              poolsKnockout.advanceToKnockout(settings.poolKnockoutSettings.teamsAdvancingPerPool, settings.scoreRecordingMode)
            }
            onSetKnockoutResult={poolsKnockout.setKnockoutMatchResult}
            onAddPlayerMidSession={handleAddPlayerMidSessionPoolsKnockout}
            scoreRecordingMode={settings.scoreRecordingMode}
            unavailableTeamIds={poolsKnockout.unavailableTeamIds}
            onSetTeamAvailability={handlePoolsTeamAvailability}
          />
        ) : (
          <>
            <RoundsPage
              players={effectivePlayers}
              settings={settings}
              rounds={rounds}
              plannedRounds={plannedRounds}
              onNextRound={() => {
                // "This round" is ending — resting-this-round players are
                // available again starting now (see revertRestingPlayers'
                // file comment), and any mid-session-added 'new-joiner'
                // whose effectiveFromRound has now arrived becomes
                // 'available' too (see activateDueNewJoiners). Computed and
                // applied before generating so the new round's scheduling
                // sees both immediately, not one round late.
                const upcomingRoundNumber = (rounds.find((round) => round.status === 'current')?.roundNumber ?? 0) + 1;
                // Anyone becoming available right now (a due new joiner, a
                // player back from resting) starts level on byes — see
                // normalizeReturningByeAdjustments.
                const updatedPlayers = normalizeReturningByeAdjustments(
                  players,
                  activateDueNewJoiners(revertRestingPlayers(players), upcomingRoundNumber),
                  recordedByesLookup(),
                  { absentThroughRound: upcomingRoundNumber - 1 },
                );
                if (updatedPlayers !== players) setPlayersBulk(updatedPlayers);
                nextRound(updatedPlayers, teams, teamPlayers);
              }}
              onFinishSession={handleFinishSession}
              onSetResult={setMatchResult}
              teams={teams}
              onSetAvailability={handleSetPlayerAvailability}
              onSwap={handleSwapPlayer}
              onResumeSavedRound={resumeSavedCurrentRound}
            />
            {(settings.playMode === 'social' || settings.tournamentFormat === 'leaderboard') && (
              <SessionControls
                players={players}
                teams={teams}
                teamPlayers={teamPlayers}
                playersPerCourt={playersNeededPerMatch(settings.matchType)}
                currentRound={rounds.find((round) => round.status === 'current')}
                courts={settings.courts}
                courtNumbers={settings.courtNumbers ?? []}
                sessionAdjustments={sessionAdjustments}
                onSetAvailability={handleSetPlayerAvailability}
                onChangeCourtNumbers={handleChangeCourtNumbers}
                onSwap={handleSwapPlayer}
                onAddPlayerMidSession={handleAddPlayerMidSession}
                addPlayerDisabledReason={canAddLateJoiner(settings).ok ? undefined : 'Late joiners are disabled for this tournament.'}
                title={settings.playMode === 'tournament' ? 'Tournament Controls' : 'Session Controls'}
              />
            )}
          </>
        ))}

      {view === 'results' &&
        started &&
        (isPoolsKnockout ? (
          <FinalResults
            teams={poolsKnockout.teams}
            pools={poolsKnockout.pools}
            bracket={poolsKnockout.bracket}
            teamsAdvancingPerPool={settings.poolKnockoutSettings.teamsAdvancingPerPool}
            scoreRecordingMode={settings.scoreRecordingMode}
          />
        ) : isFixedTeams ? (
          <FixedTeamResults teams={teams} rounds={reachedRounds} settings={settings} />
        ) : settings.playMode === 'tournament' ? (
          // Stats only reflect rounds actually reached (current/completed)
          // — Social Play pre-generates "upcoming" rounds it hasn't played
          // yet, and those shouldn't count toward byes/games-played/etc.
          <Leaderboard players={effectivePlayers} rounds={reachedRounds} scoreRecordingMode={effectiveScoreRecordingMode(settings)} />
        ) : (
          <PlayerStats players={effectivePlayers} rounds={reachedRounds} settings={settings} />
        ))}
    </div>
  );
}

export default App;
