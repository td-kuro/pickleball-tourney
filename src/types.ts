// Core data shapes for the tournament app.

// Shared across every Social Play mode (Standard Social Play, Dynamic
// Pairing Social, 5-Player King Court) for mid-session player-availability
// changes — a player going home early, getting injured, or sitting out a
// round without losing their roster slot or completed stats. Kept optional
// on the shared Player shape rather than a separate type so Tournament
// Mode's Player usage is completely unaffected (it simply never sets this;
// see canGenerateRound/createRound, which never read it). Defaults to
// 'available' when absent everywhere it's read.
// - 'available': normal — eligible for future rounds/cycles, and eligible
//   to be swapped into the current one (see the various swapPlayerInRound
//   functions).
// - 'resting-this-round': sitting out by choice, for the current round
//   only — auto-reverts to 'available' the moment a new round/cycle
//   becomes current (see revertRestingPlayers in utils/tournament.ts),
//   unless the organiser has since set something else explicitly.
// - 'late': hasn't arrived yet — excluded from round generation the same
//   way as 'unavailable', but a distinct label so the organiser can tell
//   "not here yet" apart from "here, but can't play" at a glance. Does NOT
//   auto-revert (unlike 'resting-this-round') — the app has no way to know
//   when a late player actually shows up, so "Make available" is always
//   explicit.
// - 'left-early' / 'injured' / 'unavailable': excluded from future round/
//   cycle generation until explicitly set back to 'available'. Distinct
//   labels for the organiser's benefit (why they're out); behaviourally
//   identical — all three are simply "not available", same as 'late'.
// - 'new-joiner': a player added mid-session (see addPlayerMidSession in
//   usePlayers.ts) who hasn't reached their `effectiveFromRound` yet —
//   excluded from round/cycle generation exactly like 'unavailable' (see
//   isPlayerAvailableForScheduling), except it auto-reverts to 'available'
//   the moment a round/cycle numbered >= effectiveFromRound becomes current
//   (see activateDueNewJoiners in utils/tournament.ts), the same
//   "system-driven, not organiser-driven" auto-revert pattern
//   'resting-this-round' uses. Distinct from plain 'unavailable' so the UI
//   can badge them "New" rather than implying something is wrong. A
//   mid-session addition that should play *immediately* (current round is
//   safe to fold them into) skips this status entirely and is set straight
//   to 'available' — see the "Current round join" flow.
export type PlayerAvailabilityStatus =
  | 'available'
  | 'resting-this-round'
  | 'late'
  | 'left-early'
  | 'injured'
  | 'unavailable'
  | 'new-joiner';

// Dynamic Pairing Social only (see gender-aware pairing in
// utils/dynamicPairingSocial.ts) — 'M' is the default everywhere a player's
// gender is read (getPlayerGender) or created (addPlayersBulk/
// addPlayerMidSession), since most sessions skew male and defaulting to 'M'
// keeps setup low-effort. Every other mode simply never reads this field,
// same as skillLevel/startingSeed below.
export type PlayerGender = 'M' | 'F';

// Dynamic Pairing Social only: an organiser's optional initial skill
// grouping for grading rounds (see DynamicPairingSettings.useGradingDivisions
// and the "Grading divisions" section of utils/dynamicPairingSocial.ts). A
// starting point, not a ranking — once results exist, game-lag rankings
// take over and players move freely. Unassigned entrants are treated as
// 'intermediate'.
export type GradingDivision = 'higher' | 'intermediate' | 'lower';

export interface Player {
  id: string;
  name: string;
  // Optional: a player can be added without a rating ("Unrated"). Used for
  // leaderboard sort tie-breaking only when present.
  rating?: number;
  // An organiser-assigned starting rank (1 = strongest). Originally a
  // Dynamic Pairing Social-only field (still its main consumer — see
  // generateDynamicPairingRound), but the mid-session Add Player flow
  // offers it for every mode now, so it's read generically here; modes
  // that don't rank by seed simply never read it, same as skillLevel below.
  // No longer exposed in Dynamic Pairing Social's own Setup roster UI
  // (replaced there by `gender` below — see DynamicPairingSetup.tsx) but
  // still settable via the shared mid-session Add Player flow and still a
  // valid ranking tiebreaker (sortPlayersByRanking/sortEntrantsByRanking),
  // so existing seeded rosters/localStorage keep working unchanged.
  startingSeed?: number;
  // Dynamic Pairing Social only — see PlayerGender above. Optional so old
  // localStorage data needs no migration: every reader falls back to 'M'
  // via getPlayerGender rather than requiring this to be backfilled.
  gender?: PlayerGender;
  // Dynamic Pairing Social only — see GradingDivision above. Ignored for a
  // fixed-team member (the team's own gradingDivision applies instead).
  gradingDivision?: GradingDivision;
  // Dynamic Pairing Social only: an organiser-assigned rank (1 = strongest)
  // set *after* grading rounds finish, once the organiser has actually seen
  // players compete — see isGradingPhaseComplete in
  // utils/dynamicPairingSocial.ts. Used as a ranking tiebreaker, ahead of
  // startingSeed (see sortPlayersByRanking).
  skillLevel?: number;
  // Mid-session availability — see PlayerAvailabilityStatus above.
  availabilityStatus?: PlayerAvailabilityStatus;
  // --- Mid-session addition metadata (see usePlayers.addPlayerMidSession) —
  // all absent for every player added the normal way (Setup-time roster
  // entry), so existing rosters/localStorage need no migration.
  // Freeform organiser note (e.g. "sub for Alex", "showed up late") —
  // display-only, never read by any scheduling/ranking logic.
  note?: string;
  // The round/cycle number that was current at the moment this player was
  // added — an audit fact, distinct from effectiveFromRound below (when
  // they were added vs. when they actually become schedulable).
  addedAtRound?: number;
  // The first round/cycle number this player is schedulable from. Only
  // meaningful while availabilityStatus is 'new-joiner' — see
  // activateDueNewJoiners. Absent for a player added straight into
  // 'available' (joined the current round immediately) or 'unavailable'
  // (organiser will flip them available manually, whenever that is).
  effectiveFromRound?: number;
  // True for any player added via the mid-session Add Player flow, for the
  // rest of the session — a permanent audit marker, unlike availabilityStatus
  // (which changes) or effectiveFromRound (only meaningful until reached).
  addedMidSession?: boolean;
  // Added to this player's *recorded* bye/rest count whenever a fair-bye
  // engine picks who sits out (never shown in stats). Set when the player
  // returns to 'available' mid-session so they start level with the current
  // minimum rather than being picked for bye after bye to "catch up" on
  // rounds they missed while late/unavailable — see
  // normalizeReturningByeAdjustments in utils/availability.ts.
  byeCountAdjustment?: number;
  // The last round this player missed before returning mid-session (set
  // alongside byeCountAdjustment). Bye selection treats it like their most
  // recent bye when breaking ties, so a player who has just arrived isn't
  // picked to sit out straight away as if they were "most due" — see
  // lastByeRoundWithAbsence in utils/availability.ts.
  lastAbsentRound?: number;
}

// Whether a session records full scores or just who won — see
// utils/results.ts. A winner-only result is always "winner set, scores
// absent" on whichever result shape the mode already uses (Match.winner,
// DynamicPairingCourtAssignment.winnerTeam, KingCourtGame.winnerTeam,
// PoolMatch.winnerId, ...), so full-score results recorded earlier in the
// same session stay valid if the mode is switched mid-session.
export type ScoreRecordingMode = 'full-score' | 'win-loss-only';

// What a result-entry form hands back to a mode's setter — see
// MatchResultEntry. 'A'/'B' are the form's own two sides, which each mode
// maps onto its own side identifiers (team1/team2, teamAId/teamBId, ...).
export type ResultSubmission = { kind: 'score'; scoreA: number; scoreB: number } | { kind: 'winner'; winner: 'A' | 'B' };

// One mid-session change worth surfacing back to the organiser — a light,
// practical audit trail (not exhaustive event sourcing): each Social Play
// mode keeps its own array of these, shown as a small dismissible notice
// rather than a full history browser, per the design brief's "prefer
// simple, reliable behaviour over complex automation".
export type SessionAdjustmentType =
  | 'player-marked-unavailable'
  | 'player-marked-available'
  | 'player-swapped'
  | 'court-count-changed'
  | 'future-rounds-regenerated'
  | 'team-split'
  | 'player-added-mid-session'
  | 'score-mode-changed'
  | 'result-entered'
  | 'result-reset';

export interface SessionAdjustment {
  id: string;
  type: SessionAdjustmentType;
  roundNumber?: number;
  cycleNumber?: number;
  playerIds: string[];
  fromCourt?: number;
  toCourt?: number;
  oldValue?: string;
  newValue?: string;
  timestamp: number;
  note?: string;
  // 'player-added-mid-session' only: the round/cycle number the added
  // player actually becomes schedulable from — see Player.effectiveFromRound.
  // Absent when they joined the current round immediately (nothing to wait
  // for).
  effectiveFromRound?: number;
}

// The organiser's requested timing for a mid-session Add Player action —
// see AddPlayerMidSessionModal and each mode's own addPlayerMidSession-style
// orchestration function. 'current': join the active round/cycle right now
// if it's safe (see canRegenerateRoundInPlace in utils/tournament.ts) —
// falls back to 'next' when it isn't. 'next' (the default): become
// schedulable from the round/cycle after whichever is current. 'unavailable':
// added to the roster but excluded from scheduling until the organiser
// explicitly makes them available later.
export type MidSessionJoinTiming = 'current' | 'next' | 'unavailable';

// Common result shape every mode's addPlayerMidSession-style function
// returns, so AddPlayerMidSessionModal can show the right confirmation
// message (see section 12's example copy) without knowing which mode it's
// talking to.
export interface AddPlayerMidSessionResult {
  ok: boolean;
  // Set when ok is false (a hard failure — e.g. late joiners disabled), or
  // set alongside ok: true when the requested timing wasn't honoured
  // exactly (e.g. "Join current round" fell back to next round because the
  // current round already had a score entered).
  reason?: string;
  // True if the new player is actually playing or resting in the round/
  // cycle that's live right now.
  joinedCurrentRound?: boolean;
  // Only meaningful alongside joinedCurrentRound: true — they joined the
  // current round's bye/resting list rather than an active court.
  restingInCurrentRound?: boolean;
  // Set when they're waiting for a future round/cycle instead.
  effectiveFromRound?: number;
}

export type MatchType = 'singles' | 'doubles';

// Tournament Mode is competitive (points/wins/losses, ranked leaderboard).
// Social Play Mode is casual — same fair rotation/pairing engine, but
// ranking is de-emphasised and scoring is configurable (see
// SocialScoringMode). King Court Mode is a third, structurally separate
// mode — fixed 5-player courts running 5-game cycles with rank-based
// movement between courts — see src/utils/kingCourt.ts and
// src/hooks/useKingCourt.ts; it doesn't use Round/Match/TournamentState at
// all.
export type PlayMode = 'tournament' | 'social' | 'king-court-5';

// Only meaningful when PlayMode is 'social' (with one exception — see
// below): which flavour of Social Play is active.
// - 'standard-social': the original Social Play behaviour described above.
// - 'dynamic-pairing-social': a doubles-only, ranking-driven competitive
//   social format — see the "Dynamic Pairing Social" section near the end
//   of this file, and src/utils/dynamicPairingSocial.ts.
// - 'king-court-5': shown in the Setup UI as a third Social Format choice
//   alongside the two above (grouped there since it's conceptually a
//   social/casual format too), but selecting it actually sets
//   PlayMode to 'king-court-5' directly rather than leaving it at
//   'social' — see TournamentSetup's Social Format toggle. This keeps
//   every existing King Court code path (which all key off
//   `playMode === 'king-court-5'`) completely unchanged; socialFormat
//   only reflects the UI grouping in that case, nothing reads it.
// - 'tier-based-pairings': doubles-only A/B/C tier rotation with no scores,
//   rankings, or grading — see the "Tier-Based Pairings" section at the end
//   of this file and src/utils/tierPairings.ts. Keeps playMode 'social'.
export type SocialFormat = 'standard-social' | 'dynamic-pairing-social' | 'king-court-5' | 'tier-based-pairings';

// Only meaningful when PlayMode is 'social':
// - 'none': generate rounds only, no score entry, no points/wins tracked.
// - 'scoresOnly': scores and total points are tracked, but not used to
//   rank players competitively.
// - 'scoresAndWins': scores, points, wins, and losses are all tracked,
//   still presented as casual "Player Stats" rather than a leaderboard.
export type SocialScoringMode = 'none' | 'scoresOnly' | 'scoresAndWins';

// One side of a match: 1 player id for singles, 2 for doubles. Not the same
// thing as the Pools & Knockout `Team` below — this is just an ad-hoc pair
// of players for a single rotating-round match; that `Team` is a persistent
// named entity that plays a whole pool/bracket.
export interface MatchSide {
  playerIds: string[];
}

export interface Match {
  id: string;
  court: number;
  teamA: MatchSide;
  teamB: MatchSide;
  scoreA?: number;
  scoreB?: number;
  // Win/Loss-only result (see ScoreRecordingMode) — scores stay absent. For
  // a full-score result the winner is always derived from the scores
  // instead (see getMatchWinner), so this is never set alongside them.
  winner?: 'A' | 'B';
}

// 'upcoming' rounds are pre-generated placeholders (Social Play — see
// SessionTiming below) that haven't been reached yet; 'current' is the
// single active round; 'completed' rounds are read-only history. Exactly
// one round should be 'current' at a time.
export type RoundStatus = 'upcoming' | 'current' | 'completed';

export interface Round {
  id: string;
  roundNumber: number;
  // Match.court is the match's position (1..courts). The physical court it
  // is played on is courtNumbers[court - 1] — the selection when this round
  // was generated (see utils/courtNumbers.ts). Absent on older saves.
  courtNumbers?: number[];
  matches: Match[];
  // Players sitting out this round (didn't fit on a court, or were
  // selected for a fair bye rotation). Always populated — for fixed-team
  // byes below, this is the union of every byeTeamIds team's 2 players
  // plus any splitTeamIds team's single sitting-out player, so components
  // that only care about individual players (e.g. ByeList) don't need to
  // know about fixed teams at all.
  byePlayerIds: string[];
  // Doubles + Fixed Teams only (see createFixedTeamRound): whole teams
  // sitting out together this round.
  byeTeamIds?: string[];
  // Doubles + Fixed Teams only: teams temporarily split this round (one
  // player sits out, the other still plays) — see createFixedTeamRound's
  // bye-assignment comment for when/why this can happen.
  splitTeamIds?: string[];
  status: RoundStatus;
  // Set only when someone had to sit out two rounds in a row because no
  // fair alternative existed (see selectFairByes in utils/byeSelection.ts)
  // — shown as "Bye note: ..." in Current Round and All Rounds. Absent for
  // a normal fair rotation.
  byeNote?: string;
}

// Social Play session timing: the total booked court time, split into
// fixed-length games with a buffer between them. Used to estimate how many
// rounds fit into the session (see calculateSessionPlan in
// utils/tournament.ts). Not used in Tournament Mode, but kept on
// TournamentSettings unconditionally for the same reason as
// socialScoringMode above.
export interface SessionTiming {
  sessionTimeMinutes: number;
  gameTimeMinutes: number;
  bufferTimeMinutes: number;
}

// Result of dividing a SessionTiming's session time into game+buffer
// "round blocks" — see calculateSessionPlan.
export interface SessionPlan {
  estimatedRounds: number;
  remainingTimeMinutes: number;
}

// Only meaningful when PlayMode is 'tournament':
// - 'leaderboard': the original Tournament Mode — rotating rounds, ranked
//   by total points/wins/byes (see PlayerStats/computePlayerStats below).
// - 'pools-knockout': fixed Teams play a round-robin pool stage, then the
//   top finishers from each pool face off in a single-elimination bracket.
//   See src/utils/poolsKnockout.ts and the Pool/KnockoutBracket types below
//   — this format doesn't use Round/Match/computePlayerStats at all, it's
//   an entirely separate data model.
// - 'dynamic-team-qualifier': fixed-partner doubles Teams play a dynamic
//   (results-based, not fixed-pool) qualifying stage with a fair rest
//   rotation, then the top 4 teams face off in a small Semis/Gold/Bronze
//   medal bracket. See the "Dynamic Team Qualifier" section near the end of
//   this file and src/utils/dynamicTeamQualifier.ts — another entirely
//   separate data model, kept independent of both Leaderboard and Pools &
//   Knockout.
export type TournamentFormat = 'leaderboard' | 'pools-knockout' | 'dynamic-team-qualifier';

export interface PoolKnockoutSettings {
  numberOfPools: number;
  teamsPerPool: number;
  // How many times each pair of teams in a pool plays each other, e.g. 2 =
  // every pool match is played home-and-away.
  timesEachTeamPlays: number;
  teamsAdvancingPerPool: number;
}

// Tournament Mode + Leaderboard format only (see PairingStyle below):
// - 'balanced': the original behaviour — favour opponents/partners faced
//   the fewest times, with a light rating/performance nudge on top. See
//   createRound/createFixedTeamRound in utils/tournament.ts and
//   pairUnitsByFewestMeetings in utils/pairing.ts.
// - 'leaderboard-based': pair competitors with similar current ranking
//   (1st vs 2nd, 3rd vs 4th, ...); for rotating Doubles this instead
//   guides balanced *team* formation (strongest with weakest) rather than
//   pitting the top-ranked players directly against each other. See
//   pairUnitsByStyle/formPartnersByStyle in utils/pairing.ts.
// - 'random': shuffled pairings each round, still respecting court
//   capacity/bye fairness and avoiding an exact repeat of the immediately
//   preceding round where possible.
export type PairingStyle = 'balanced' | 'leaderboard-based' | 'random';

export interface TournamentSettings {
  playMode: PlayMode;
  // Always present (even in Tournament Mode, where it's ignored) so
  // components don't need to deal with an optional field.
  socialScoringMode: SocialScoringMode;
  // Active court COUNT — what round generation uses. The physical court
  // numbers in use are `courtNumbers` (see utils/courtNumbers.ts); always
  // courtNumbers.length === courts once normalised by useTournament.
  courts: number;
  courtNumbers?: number[];
  matchType: MatchType;
  sessionTiming: SessionTiming;
  // Both always present (even outside Tournament Mode / outside Pools &
  // Knockout, where they're ignored), same rationale as socialScoringMode.
  tournamentFormat: TournamentFormat;
  poolKnockoutSettings: PoolKnockoutSettings;
  // Tournament Mode + Leaderboard format only — ignored elsewhere, same
  // rationale as socialScoringMode above. See PairingStyle.
  pairingStyle: PairingStyle;
  // Only meaningful when playMode is 'social' — always present (same
  // rationale as socialScoringMode above) so components don't need an
  // optional check. See SocialFormat.
  socialFormat: SocialFormat;
  // Tournament Mode + Leaderboard format only — ignored elsewhere, same
  // rationale as socialScoringMode above. Gates the mid-session Add Player
  // action for that one format (see canAddLateJoiner in utils/tournament.ts);
  // Standard Social Play and every other Social format always allow it, so
  // they don't need a setting for it. Default true — casual leaderboard
  // tournaments generally want to let stragglers join in.
  allowLateJoiners: boolean;
  // Shared by Standard Social Play (only when socialScoringMode is
  // 'scoresAndWins'), Tournament Leaderboard, and Pools & Knockout.
  scoreRecordingMode: ScoreRecordingMode;
}

// A fixed competitor for the whole tournament/session (unlike the ad-hoc
// MatchSide pairing used by rotating-round Doubles). One player in
// Singles, two in Doubles. Used by Pools & Knockout (always — see
// formTeams/poolsKnockout.ts) and, when Doubles Pairing Mode is
// 'fixed-teams', by Leaderboard/Social Play's rotating rounds too (see
// createFixedTeamRound in utils/tournament.ts).
export interface Team {
  id: string;
  // User-entered, or auto-generated from the two player names (e.g.
  // "Thai / Alex") when left blank — see useTeams.addTeam.
  name: string;
  playerIds: string[];
  rating?: number;
  // True for teams the user explicitly declared via "Add Team" (see
  // useTeams). False for teams Pools & Knockout auto-pairs from the
  // player list when Doubles Pairing Mode is 'rotating-players' (see
  // formTeams) — those are fixed for that tournament's duration too, but
  // weren't a deliberate "practice with this partner" choice.
  isFixedTeam: boolean;
}

// A single doubles competitor for one round of Leaderboard/Social Play
// pairing — either a pre-declared fixed Team (see Team above) or a
// temporary pairing of two individual players formed fresh for that round
// (see buildTemporaryTeamsFromIndividuals in utils/pairing.ts). This is a
// pairing-time convenience only, not a persisted entity: once a round is
// generated, both kinds are recorded identically as a Match's MatchSide
// (just playerIds) — see generateMixedDoublesRound, which is what lets a
// mixed Doubles roster (some fixed teams, some individual players) share
// one round's courts without the rest of the app needing to know which
// side came from which.
export interface TeamInstance {
  id: string;
  playerIds: string[];
  isFixedTeam: boolean;
  // Set only when isFixedTeam is true — the Team this instance came from.
  fixedTeamId?: string;
  displayName: string;
}

export interface PoolMatch {
  id: string;
  court: number;
  teamAId: string;
  teamBId: string;
  scoreA?: number;
  scoreB?: number;
  // Win/Loss-only result — see Match.winner.
  winnerId?: string;
  // Organiser-confirmed: one of this match's teams became unavailable, so
  // the (still unplayed) match is taken off the schedule rather than
  // deleted — restorable if the team returns. Never set on a match that
  // already has a result. See skipUnplayedPoolMatchesForTeam.
  skipped?: boolean;
}

// A single pool's round-robin standings, derived from its matches — see
// computePoolStandings. `rank` and `qualifiesForKnockout` reflect the
// pool's current state, whether or not every match has been played yet
// (i.e. they're a live projection until the pool is actually complete).
export interface PoolStanding {
  teamId: string;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDifference: number;
  rank: number;
  qualifiesForKnockout: boolean;
}

export interface Pool {
  id: string;
  name: string;
  teamIds: string[];
  matches: PoolMatch[];
}

// 'pending': slots not decided yet (waiting on a previous round's winner).
// 'ready': both teams known, awaiting a score. 'completed': scored.
// 'bye': one slot had no opponent (bracket padding) — the other team
// advances automatically, no score needed.
export type KnockoutMatchStatus = 'pending' | 'ready' | 'completed' | 'bye';

export interface KnockoutMatch {
  id: string;
  roundName: string;
  teamAId?: string;
  teamBId?: string;
  scoreA?: number;
  scoreB?: number;
  winnerId?: string;
  loserId?: string;
  status: KnockoutMatchStatus;
  // Bracket-progression wiring: where this match's winner (and, only for
  // semifinal matches, loser — see thirdPlaceMatch below) gets forwarded
  // to once decided. Absent for the Final and the 3rd Place Match.
  nextMatchId?: string;
  nextMatchSlot?: 'A' | 'B';
  loserNextMatchId?: string;
  loserNextMatchSlot?: 'A' | 'B';
  isThirdPlaceMatch?: boolean;
}

export interface KnockoutRound {
  name: string;
  matches: KnockoutMatch[];
}

export interface KnockoutBracket {
  rounds: KnockoutRound[];
  // Only present once there's a Semifinals round with no byes in it — see
  // buildKnockoutBracket for why a bye there means no meaningful 3rd Place
  // Match can be formed.
  thirdPlaceMatch?: KnockoutMatch;
  champion?: string;
  runnerUp?: string;
  thirdPlace?: string;
  fourthPlace?: string;
}

export type TournamentStage = 'setup' | 'pool-stage' | 'knockout-stage' | 'complete';

export interface TournamentState {
  settings: TournamentSettings;
  rounds: Round[];
  // Estimated total rounds for the session, snapshotted from the Session
  // Timing settings when Start Matches is clicked (Social Play only) so it
  // doesn't drift if timing settings are edited mid-session. The current
  // round number is just the active round's `roundNumber` — no separate
  // field needed.
  plannedRounds: number | null;
}

// Aggregated stats for one player across all rounds played so far.
export interface PlayerStats {
  playerId: string;
  // Equal to pointsFor below — kept alongside it since existing UI already
  // reads totalPoints; pointsFor/pointsAgainst/pointDifferential are the
  // Leaderboard's PF/PA/+/- columns (see computePlayerStats).
  totalPoints: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDifferential: number;
  matchesPlayed: number;
  wins: number;
  losses: number;
  byes: number;
  // Unique player ids this player has had as a doubles teammate / has
  // faced as an opponent (singles or doubles), across all rounds so far.
  // (Meeting *counts*, used by the pairing engine to avoid repeats, are
  // derived separately and on demand from round history — see MeetingCounts
  // in utils/tournament.ts — rather than stored here, so there's a single
  // source of truth.)
  partnerIds: string[];
  opponentIds: string[];
}

// Aggregated stats for one fixed Team across all rounds played so far —
// the Doubles + Fixed Teams equivalent of PlayerStats, computed by
// computeTeamStats in utils/tournament.ts. Points are tracked both ways
// (PF/PA/difference), matching Pools & Knockout's PoolStanding, since a
// fixed team's results are naturally presented as a team record rather
// than points-only.
export interface TeamStats {
  teamId: string;
  gamesPlayed: number;
  byes: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDifference: number;
  // Unique team ids this team has faced, across all rounds so far.
  opponentIds: string[];
}

// --- 5-Player King Court Mode ---------------------------------------------
// A completely separate data model from Round/Match/TournamentState above —
// see src/utils/kingCourt.ts and src/hooks/useKingCourt.ts. Reuses the same
// `Player` type (id, name, optional rating) as everything else, so the
// existing PlayerForm/PlayerList roster UI works unchanged.

export interface KingCourtSettings {
  numberOfCourts: number;
  // Always 5 — kept as an explicit field (rather than a bare constant)
  // so the data model documents the constraint everywhere it's read.
  playersPerCourt: 5;
}

// Pre-Cycle-1 manual seeding: which court each player has been placed on
// during the Setup tab's Court Seeding screen. Superseded by each
// KingCourtCourtCycle's `playerIds` once Cycle 1 starts — see
// useKingCourt.startCycle1.
export interface KingCourtPlayerAssignment {
  playerId: string;
  courtNumber: number;
}

export type KingCourtGameStatus = 'pending' | 'completed';

// One of the 5 games in a court's cycle. `team1PlayerIds`/`team2PlayerIds`
// each hold exactly 2 player ids; `restingPlayerId` is the 5th player who
// sits out this game — see generateFivePlayerRotation in
// src/utils/kingCourt.ts for how these are derived from the court's A-E
// letter assignment.
export interface KingCourtGame {
  gameNumber: number;
  team1PlayerIds: string[];
  team2PlayerIds: string[];
  restingPlayerId: string;
  team1Score?: number;
  team2Score?: number;
  winnerTeam?: 1 | 2;
  status: KingCourtGameStatus;
}

export type KingCourtMovementDirection = 'up' | 'down' | 'stay';

// Per-player result for one court's cycle, ranked after all 5 games are
// scored — see calculateCourtStandings in src/utils/kingCourt.ts.
export interface KingCourtStanding {
  playerId: string;
  wins: number;
  losses: number;
  pointDifferential: number;
  rank: number;
  movementDirection: KingCourtMovementDirection;
  // True when this player is tied with at least one other player on both
  // wins and point differential — see calculateCourtStandings. The UI
  // (KingCourtMovementPreview) surfaces a manual tiebreak control for any
  // court where this is set for more than one player.
  tied?: boolean;
}

export type KingCourtMovementReason = 'up' | 'down' | 'stay' | 'top-court-stay' | 'bottom-court-stay';

// Where one player is headed for the next cycle, derived from their
// standing — see generateMovementPreview.
export interface KingCourtMovement {
  playerId: string;
  fromCourt: number;
  toCourt: number;
  reason: KingCourtMovementReason;
  rank: number;
}

// --- Dynamic Pairing Social ------------------------------------------------
// A Social Play format (see SocialFormat above): doubles-only, ranking-
// driven social competition. A completely separate data model from
// Round/Match/TournamentState above, with its own roster, its own
// `localStorage` keys, and its own logic file
// (src/utils/dynamicPairingSocial.ts) and hook
// (src/hooks/useDynamicPairingSocial.ts) — it doesn't reuse usePlayers,
// useTeams, or useTournament at all, so it can't affect any other mode.
// See README.md's "Dynamic Pairing Social" section for the full write-up.

export type DynamicGameFormat = 'timed' | 'first-to-score';

// How far a player's court can move between rounds once ranking-based
// allocation starts (see applyCourtMovementLimit) — a dampener against one
// unusually good/bad result causing a dramatic court jump.
export type CourtMovementLimit = 'unrestricted' | 'max-1' | 'max-2';

export interface DynamicPairingSettings {
  sessionName: string;
  // Active court COUNT; the physical courts are `courtNumbers` (always
  // numberOfCourts long once normalised — see utils/courtNumbers.ts).
  numberOfCourts: number;
  courtNumbers?: number[];
  // The first N rounds are "grading" rounds — see generateDynamicPairingRound.
  gradingRounds: number;
  gameFormat: DynamicGameFormat;
  gameDurationMinutes?: number;
  winningScore?: number;
  maxCourtMovement: CourtMovementLimit;
  // Placeholder for a future "organiser must confirm both teams' scores
  // before they're final" flow — always false in this version; scores are
  // accepted as entered, same as every other mode.
  scoreConfirmationRequired: boolean;
  // Predetermined-round ranking lag, a.k.a. "game lag" in the setup UI —
  // see calculateDynamicPairingRankingForRound and
  // extendDynamicPairingLookahead in utils/dynamicPairingSocial.ts. Round
  // N's competitive pairing/court order is decided from completed results
  // only up to Round N - 1 - rankingLagRounds, which is what lets Round N
  // be generated (and shown in All Rounds) before Round N - 1, or even
  // Round N - rankingLagRounds, has finished — including while the
  // grading phase is still in progress, whenever that lagged basis is
  // already available. Bye/rest fairness and partner/opponent variety are
  // never lagged — they always use every round actually completed so far,
  // independent of ranking (see the file header of
  // dynamicPairingSocial.ts). Minimum 0; empty/invalid input in the UI
  // falls back to the default of 1.
  rankingLagRounds: number;
  // See ScoreRecordingMode. Settings saved by an older version lack it —
  // useDynamicPairingSocial backfills 'full-score' on read.
  scoreRecordingMode: ScoreRecordingMode;
  // Grading rounds group entrants by their GradingDivision instead of
  // pairing at random — see generateRotationAwareGradingRound. Off by
  // default; settings saved before this existed lack it and read as off.
  useGradingDivisions?: boolean;
}

// Aggregated, per-game (not raw-total) stats for one player across the
// whole session so far — computed fresh from `players` + `rounds` by
// calculateDynamicPairingStats/calculatePlayerRankings, the same
// "derived, not stored separately" approach utils/tournament.ts uses for
// PlayerStats, so there's a single source of truth.
export interface DynamicPairingPlayerStats {
  playerId: string;
  gamesPlayed: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDifferential: number;
  // Games with an actual score recorded — a Win/Loss-only result counts
  // toward gamesPlayed/wins/losses but not here, so the point averages
  // below are never diluted by games that had no points to record.
  scoredGamesPlayed: number;
  // Per-game rates, not raw totals — see calculateDynamicPairingStats.
  // Safe against divide-by-zero: all 0 when gamesPlayed is 0.
  // winPercentage is over gamesPlayed; the two point averages are over
  // scoredGamesPlayed.
  winPercentage: number;
  averagePointDifferential: number;
  averagePointsScored: number;
  // Rest tracking — deliberately independent of ranking, see
  // selectRestingPlayers and README's "Rest management" section.
  totalRests: number;
  lastRestRound: number | null;
  consecutiveRoundsPlayed: number;
  // Set only by calculatePlayerRankings (calculateDynamicPairingStats
  // leaves these at their placeholder default) — see that function for why
  // ranking has to be computed as a distinct pass rather than inline here.
  currentRank: number;
  previousRank: number | null;
  // The court this player was on in the most recent round they actually
  // played (not necessarily the just-finished round, if they're resting
  // now) — null if they haven't played yet.
  currentCourt: number | null;
  // playerId -> number of times partnered/faced, across all rounds so far.
  partnerHistory: Record<string, number>;
  opponentHistory: Record<string, number>;
  // Court number the player played on, once per round played, in order.
  courtHistory: number[];
}

export type DynamicPairingRoundPhase = 'grading' | 'ranking';

// How a ranking-phase round's competitive pairing/court order was decided
// — see calculateDynamicPairingRankingForRound in
// utils/dynamicPairingSocial.ts. 'baseline': not enough completed rounds
// existed yet at the required lag, so seed/rating/skill level/admin order
// (sortEntrantsByRanking's tiebreak chain, applied to zero rounds of
// results) decided instead. 'lagged-results': real results from
// includedRoundNumbers decided it. There's no separate 'admin-review'
// case — organiser-assigned skill level is already one of the tiebreakers
// folded into both cases above, not a distinct basis of its own.
export type DynamicPairingRankingBasisType = 'baseline' | 'lagged-results';

export interface DynamicPairingRankingBasis {
  type: DynamicPairingRankingBasisType;
  includedRoundNumbers: number[];
  rankingLagRounds: number;
  // The round this basis was computed for — redundant with the containing
  // DynamicPairingRound.roundNumber for a real round, but also present on
  // a 'pending-results' placeholder's basis (which has no matches yet) so
  // the placeholder's own note is self-contained.
  targetRoundNumber?: number;
  // Set only when type is 'lagged-results': the highest completed round
  // number this basis actually needed (targetRoundNumber - 1 - lag) — see
  // calculateDynamicPairingRankingForRound. On a 'pending-results'
  // placeholder, this is the round the organiser is still waiting on.
  requiredCompletedRoundNumber?: number;
  // Human-readable explanation — see rankingBasisLabel / the placeholder
  // branch of extendDynamicPairingLookahead in utils/dynamicPairingSocial.ts.
  note?: string;
}

// 'upcoming': a pre-generated round (grading or dynamic pairing — see
// generateInitialGradingRounds / extendDynamicPairingLookahead in
// utils/dynamicPairingSocial.ts) whose courts/partners are already decided
// but hasn't started yet — no score entry until it becomes 'current'.
// 'pending-results': a dynamic-pairing round whose lagged ranking basis
// isn't determinable yet from completed results — a placeholder with no
// courts, shown in All Rounds with a note on which round it's waiting for
// (see extendDynamicPairingLookahead). It's automatically replaced by a
// real 'upcoming' round the moment that basis becomes available.
// 'completed' vs 'locked': a round becomes 'locked' (read-only) the moment
// the next round is activated/generated — see lockCompletedRound.
// 'completed' is a forward-compatibility synonym this app never actually
// produces (see roundStatusLabel, which renders both identically as
// "Completed").
export type DynamicPairingRoundStatus = 'upcoming' | 'current' | 'completed' | 'locked' | 'pending-results';

export type DynamicPairingCourtStatus = 'pending' | 'completed';

export interface DynamicPairingCourtAssignment {
  courtNumber: number;
  // All 4 players on this court — team1PlayerIds ++ team2PlayerIds, kept
  // as its own field so components that just need "who's on this court"
  // (e.g. building next round's history) don't need to flatten it
  // themselves every time.
  playerIds: string[];
  team1PlayerIds: string[];
  team2PlayerIds: string[];
  // Which entrant(s) (see DynamicPairingEntrant) make up each side — a
  // fixed team occupies its side alone (one id); two individuals paired
  // into a temporary side both appear (two ids). Absent on rounds
  // generated before fixed teams existed, or whenever no fixed team was
  // involved — callers should fall back to treating each id in
  // team1PlayerIds/team2PlayerIds as its own entrant in that case (see
  // entrantIdsForSide in utils/dynamicPairingSocial.ts).
  team1EntrantIds?: string[];
  team2EntrantIds?: string[];
  score1?: number;
  score2?: number;
  winnerTeam?: 1 | 2;
  status: DynamicPairingCourtStatus;
}

export interface DynamicPairingRound {
  // Physical court for each court position (courts[].courtNumber is the
  // position) — see utils/courtNumbers.ts. Absent on older saves.
  courtNumbers?: number[];
  id: string;
  roundNumber: number;
  phase: DynamicPairingRoundPhase;
  status: DynamicPairingRoundStatus;
  courts: DynamicPairingCourtAssignment[];
  // Sitting out this round — selected independently of ranking, see
  // selectRestingPlayers. Always the full physical-player list (a resting
  // fixed team contributes both of its members here), so anything reading
  // "who's resting" at the player level keeps working unchanged.
  restingPlayerIds: string[];
  // Entrant-level view of the same rest decision — absent on rounds
  // generated before fixed teams existed. See restingPlayerIds above.
  restingEntrantIds?: string[];
  // Grading rounds only (see generateRotationAwareGradingRound in
  // utils/dynamicPairingSocial.ts) — set only when at least one repeat
  // opponent was genuinely unavoidable while building this round; absent
  // (not an empty string) whenever the round achieved a fully clean,
  // no-repeat schedule.
  rotationNote?: string;
  // Ranking-phase only (absent for 'grading' rounds, and absent on rounds
  // generated before this feature existed) — which completed rounds'
  // results decided this round's competitive pairing/court order. See
  // DynamicPairingRankingBasis / calculateDynamicPairingRankingForRound.
  // Always present (with type 'lagged-results' and no included rounds yet)
  // on a 'pending-results' placeholder — see requiredCompletedRoundNumber.
  rankingBasis?: DynamicPairingRankingBasis;
  // Set only when rest selection had to compromise — an entrant resting in
  // consecutive rounds because no fair alternative existed
  // (CONSECUTIVE_BYE_NOTE), or one extra player resting because a fixed
  // team couldn't be split to fit the courts — see selectFairByeEntrants.
  // Absent for a fair rotation (older saved rounds may carry a legacy
  // "fair rotation" string, hidden by visibleByeNote).
  byeFairnessNote?: string;
  // Grading rounds only: whether this round was grouped by grading
  // division ('divisions') or paired at random. Absent means random, which
  // is how every round saved before divisions existed was built.
  gradingMode?: 'random' | 'divisions';
  createdAt: number;
}

// A fixed pair of players who play every Dynamic Pairing Social match
// together and are ranked/graded as a single unit, rather than as two
// independent individuals. Deliberately its own type (not the shared
// `Team` used elsewhere) to keep this mode's isolation boundary intact —
// see the file header of utils/dynamicPairingSocial.ts. A team doesn't own
// a separate roster; it just references two ids already in this session's
// `players` array.
export interface DynamicPairingTeam {
  id: string;
  // Always derived as "PlayerA / PlayerB" (see dynamicPairingTeamDisplayName)
  // rather than a separate user-entered field, matching how fixed teams are
  // built everywhere else in this app.
  playerIds: [string, string];
  rating?: number;
  seed?: number;
  skillLevel?: number;
  // See GradingDivision — applies to the team as one entrant.
  gradingDivision?: GradingDivision;
}

export type DynamicPairingEntrantType = 'individual-player' | 'fixed-team';

// One ranked/scheduled competitor in Dynamic Pairing Social — either a lone
// individual player or a DynamicPairingTeam. This is always a *derived*
// view (see buildDynamicPairingEntrants in utils/dynamicPairingSocial.ts),
// never itself persisted — `players` and `teams` remain the source of
// truth, so there's nothing here that can drift out of sync with them.
export interface DynamicPairingEntrant {
  id: string; // player.id for an individual, team.id for a fixed team
  type: DynamicPairingEntrantType;
  displayName: string;
  playerIds: string[]; // length 1 (individual) or 2 (fixed team)
  seed?: number;
  skillLevel?: number;
  rating?: number;
  gradingDivision?: GradingDivision;
}

// Conceptual shape of the whole session — documentation only, same as
// TournamentState above: useDynamicPairingSocial actually persists
// `settings`, `players`, and `rounds` as three separate localStorage-backed
// pieces of React state (see that hook) rather than one combined object.
// `stats`, `rankings`, `restHistory`, and `matchHistory` are all derived on
// demand from `players` + `rounds` (calculateDynamicPairingStats /
// calculatePlayerRankings) rather than stored, so there's a single source
// of truth and no risk of them drifting out of sync with the rounds that
// actually happened.
export interface DynamicPairingState {
  settings: DynamicPairingSettings;
  players: Player[];
  stats: DynamicPairingPlayerStats[];
  rounds: DynamicPairingRound[];
  currentRoundNumber: number;
  rankings: DynamicPairingPlayerStats[];
  restHistory: DynamicPairingPlayerStats[];
  matchHistory: DynamicPairingRound[];
}

// One court's slice of a cycle: its 5 players (in A-E letter order), that
// cycle's 5 games, and — once all 5 games are scored — the resulting
// standings and movement preview.
export interface KingCourtCourtCycle {
  courtNumber: number;
  playerIds: string[];
  games: KingCourtGame[];
  standings: KingCourtStanding[];
  movementPreview: KingCourtMovement[];
}

// 'in-progress': games 1-5 still being played (across all courts, in
// lockstep — see currentGameNumber). 'awaiting-movement': every court has
// finished all 5 games and standings/movement previews are computed, but
// the organiser hasn't confirmed movement yet. 'completed': movement
// confirmed, superseded by the next cycle. Only the last cycle in a
// session is ever not 'completed' — mirrors Round['status'] in
// utils/tournament.ts.
export type KingCourtCycleStatus = 'in-progress' | 'awaiting-movement' | 'completed';

export interface KingCourtCycle {
  cycleNumber: number;
  // Physical court for each court position (courts[].courtNumber is the
  // position; higher position = stronger court) — see
  // utils/courtNumbers.ts. Absent on older saves.
  courtNumbers?: number[];
  courts: KingCourtCourtCycle[];
  // Shared across every court — all courts play Game 1, then all play
  // Game 2, and so on, together (see the "App flow" walkthrough in the
  // README).
  currentGameNumber: number;
  status: KingCourtCycleStatus;
}

// Aggregated King Court stats for one player across the whole session
// (every cycle so far) — the King Court equivalent of PlayerStats above.
// See computeKingCourtPlayerStats in src/utils/kingCourt.ts.
export interface KingCourtPlayerStats {
  playerId: string;
  totalWins: number;
  totalLosses: number;
  totalPointDifferential: number;
  gamesPlayed: number;
  gamesRested: number;
  // playerId -> number of times partnered together, across all cycles.
  partnerHistory: Record<string, number>;
  // Court number the player was on at the end of each cycle, in order.
  courtHistory: number[];
}

// --- Dynamic Team Qualifier ------------------------------------------------
// A Tournament Mode format (see TournamentFormat above): fixed-partner
// doubles Teams (not individually-paired players) play a dynamic — i.e.
// results-based, not a fixed round-robin pool — qualifying stage with a
// fair rest rotation, then the top 4 teams face off in a small Semis /
// Gold / Bronze medal bracket. A completely separate data model from
// Round/Match/TournamentState *and* from Pools & Knockout's Pool/
// KnockoutBracket — own localStorage keys, own logic file
// (src/utils/dynamicTeamQualifier.ts) and hook
// (src/hooks/useDynamicTeamQualifier.ts). See README.md's "Dynamic Team
// Qualifier" section for the full write-up.

export interface DynamicTeamQualifierSettings {
  divisionName: string;
  // Active court COUNT; the physical courts are `courtNumbers` (position i
  // → courtNumbers[i - 1]). Both lock when qualifying starts, so the saved
  // selection is also the record of where each match was played.
  numberOfCourts: number;
  courtNumbers?: number[];
  // The number of teams the organiser is planning for — a planning target
  // only. The actual schedule is always generated from however many teams
  // are checked in and non-withdrawn when Round 1 starts (see
  // lockRosterAndGenerateSchedule), so this doesn't need to match exactly.
  numberOfTeams: number;
  qualifyingRounds: number;
  qualifyingGameDurationMinutes: number;
  resultBufferMinutes: number;
  // Planning-only echo of the default 18-team/6-court/9-round math (6 games
  // + 3 rests per team) — see calculateQualifyingPlan. The actual per-team
  // rest quota is always derived from the checked-in roster, not read from
  // this field directly.
  gamesPerTeam: number;
  restsPerTeam: number;
  // Only 4 ("Top 4") is implemented in this version — see MedalBracket,
  // whose shape (semifinal1/semifinal2/goldMatch/bronzeMatch) is hardcoded
  // to a 4-team bracket. Kept as a field for forward compatibility.
  bracketSize: number;
  bracketGameTarget: number;
  bracketWinBy: number;
  bracketCap: number;
  // Deterministic seed for every randomised decision in this mode (rest
  // schedule shuffling, Round 1-2 seeded-random pairing, tiebreak ordering)
  // — see makeSeededRandom in utils/dynamicTeamQualifier.ts. Regenerated
  // (not reused) each time the organiser clicks "Regenerate Rest Schedule",
  // so a fresh attempt actually produces a different schedule.
  randomSeed: number;
  // See ScoreRecordingMode — 'win-loss-only' needs explicit organiser
  // confirmation here, since this format's official tiebreaks use point
  // differential. Backfilled to 'full-score' for older saved settings.
  scoreRecordingMode: ScoreRecordingMode;
}

// A fixed doubles competitor for the whole qualifier — the ranking and
// pairing unit (never individual players). Distinct from the shared `Team`
// type above: this mode needs its own fields (teamCode, check-in,
// withdrawal, partner-lock) that don't apply to Leaderboard/Pools &
// Knockout teams.
export interface DynamicTeam {
  id: string;
  // Display identifier assigned in registration order — "T01", "T02", ...
  // — see makeTeamCode. Purely cosmetic/display; `id` is the stable
  // identity used by every reference (RestAssignment, QualifyingMatch, ...).
  teamCode: string;
  // User-entered, or auto-generated from the two player names when left
  // blank (mirrors useTeams' Team.name behaviour).
  displayName: string;
  playerAName: string;
  playerBName: string;
  seed?: number;
  rating?: number;
  checkedIn: boolean;
  // Functional in this version — set any time before Round 1 starts (see
  // "Only checked-in, non-withdrawn teams can be scheduled"). Mid-
  // tournament withdrawal/injury retirement is a future placeholder only —
  // see the disabled "Withdraw Team" control once qualifying has started.
  withdrawn: boolean;
  // Locked (organiser can no longer edit playerAName/playerBName) once this
  // team has a completed qualifying match — see lockPartnersForPlayedTeams.
  // Emergency substitution with an audit trail is a future placeholder.
  partnerLocked: boolean;
  // Set once qualifying has started and the director flags this team as
  // unavailable: the locked schedule is deliberately NOT changed
  // automatically — this only surfaces a "needs director review" warning on
  // every affected future round. Cleared when the team is flagged available
  // again. Pre-start, `withdrawn` above is the functional equivalent.
  unavailableNeedsReview?: boolean;
}

// One team's scheduled rest for one qualifying round — the full set for
// every round is generated up front (see generateRestSchedule) so the
// organiser can see the whole plan (and All Rounds can show resting teams
// for rounds whose pairings haven't been generated yet) before Round 1
// starts.
export interface RestAssignment {
  teamId: string;
  roundNumber: number;
  // 'schedule': part of the original generated schedule. 'repair': added
  // by a fallback rest-slot swap when a round's pairing would otherwise
  // create an unavoidable repeat matchup — see generateQualifyingPairings.
  source: 'schedule' | 'repair';
  // True once the round it belongs to has been played — a past rest can't
  // be edited by a later repair, only future ones.
  locked: boolean;
}

export type QualifyingMatchStatus = 'pending' | 'completed';

export interface QualifyingMatch {
  id: string;
  roundNumber: number;
  courtNumber: number;
  teamAId: string;
  teamBId: string;
  scoreA?: number;
  scoreB?: number;
  winnerId?: string;
  // The organiser enters the final score directly (e.g. "9-8"), already
  // including any golden point — this flag is a record-keeping marker, not
  // an automatic score transformer.
  goldenPoint: boolean;
  forfeit: boolean;
  status: QualifyingMatchStatus;
  submittedAt?: number;
  // Placeholder for future auth — always undefined in this version.
  submittedBy?: string;
  // Which pairing pass produced this match — bumped whenever a round's
  // pairings are (re)generated, so stale UI state referencing a since-
  // regenerated match can be detected. Always 1 in this version (pairings
  // are never regenerated once published), kept for forward compatibility.
  sourcePairingVersion: number;
}

// 'upcoming': listed (from the rest schedule) but pairings not generated
// yet — pairings depend on standings as of the previous round's close, so
// only Round 1 (and, for the seeded-random Rounds 1-2, arguably Round 2)
// can ever be pre-paired; every later round's `matches` stays empty with
// only `restingTeamIds` populated until generateNextQualifyingRound runs.
// 'current': the single active round, pairings generated, score entry
// open. 'completed': every match scored, organiser has clicked "Close
// Round" but the next round hasn't been generated yet. 'locked': the next
// round has been generated — permanently read-only from here on.
export type QualifyingRoundStatus = 'upcoming' | 'current' | 'completed' | 'locked';

export interface QualifyingRound {
  roundNumber: number;
  stage: 'qualifying';
  startTime?: number;
  durationMinutes: number;
  status: QualifyingRoundStatus;
  restingTeamIds: string[];
  matches: QualifyingMatch[];
}

// Per-team qualifying-stage record, computed fresh from `matches` (never
// stored separately — same "derived, not duplicated" approach as
// DynamicPairingPlayerStats) — see calculateProvisionalStandings /
// calculateFinalStandings in utils/dynamicTeamQualifier.ts.
export interface TeamStanding {
  teamId: string;
  gamesPlayed: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  winPercentage: number;
  // Average win % of every opponent this team has faced so far — a
  // strength-of-schedule tiebreaker, see calculateOpponentWinPercentage.
  opponentWinPercentage: number;
  // Sum of each match's per-game differential, capped at +7 for the winner
  // and -7 for the loser — see calculateCappedPointDifferential. The raw
  // score is still stored on QualifyingMatch; only this ranking figure is
  // capped.
  cappedPointDifferential: number;
  totalPointsScored: number;
  restCount: number;
  rank: number;
}

export type MedalBracketMatchLabel = 'semifinal1' | 'semifinal2' | 'gold' | 'bronze';
export type MedalBracketMatchStatus = 'upcoming' | 'current' | 'completed';

export interface MedalBracketMatch {
  id: string;
  label: MedalBracketMatchLabel;
  roundName: string;
  teamAId?: string;
  teamBId?: string;
  scoreA?: number;
  scoreB?: number;
  winnerId?: string;
  loserId?: string;
  status: MedalBracketMatchStatus;
}

// Fixed Semis / Gold / Bronze structure for the top 4 qualifying teams —
// see generateMedalBracket. Unlike Pools & Knockout's generic
// power-of-two KnockoutBracket, this shape is hardcoded to exactly 4 teams
// (matching bracketSize's only supported value in this version): Semifinal
// 1 is Seed 1 vs. Seed 4, Semifinal 2 is Seed 2 vs. Seed 3 — both playable
// at once, unlike a normal single-elimination bracket's strictly one
// "current" match at a time.
export interface MedalBracket {
  semifinal1: MedalBracketMatch;
  semifinal2: MedalBracketMatch;
  goldMatch: MedalBracketMatch;
  bronzeMatch: MedalBracketMatch;
  champion?: string;
  runnerUp?: string;
  thirdPlace?: string;
  fourthPlace?: string;
}

// Placeholder audit trail for future score-correction / substitution /
// withdrawal workflows — recorded but not yet surfaced in any UI beyond
// what's needed for those future features.
export interface AuditEvent {
  id: string;
  actor?: string;
  timestamp: number;
  eventType: string;
  oldValue?: string;
  newValue?: string;
  reason?: string;
}

// 'setup' covers both team registration and check-in (the same screen —
// see DynamicTeamQualifierSetup) since there's nothing to structurally
// distinguish "still registering" from "checking teams in" until Round 1
// actually starts. 'qualifying': Rounds 1..N in progress. 'final-standings':
// every qualifying round is locked and final standings are ready to review,
// but the medal bracket hasn't been generated yet. 'medal-bracket': Semis/
// Gold/Bronze in progress. 'complete': Gold and Bronze matches both
// completed.
export type DynamicTeamQualifierStage = 'setup' | 'qualifying' | 'final-standings' | 'medal-bracket' | 'complete';

// --- Tier-Based Pairings ---------------------------------------------------
// A Social Format (see SocialFormat) with its own roster, settings, and
// rounds — never shares Player/Round/DynamicPairing* state, so it cannot
// affect any other mode. Doubles only, no scores, no rankings. The pairing
// engine (utils/tierPairings.ts) and the session operations
// (utils/tierSession.ts) are pure functions over these plain-JSON types so the
// same logic can later sit behind Firestore instead of localStorage.

// A = Top, B = Inbetween, C = Lower. A and C never share a match.
export type PlayerTier = 'A' | 'B' | 'C';

export interface TierPlayer {
  id: string;
  name: string;
  tier: PlayerTier;
  // Unavailable players are never assigned to newly generated rounds, and
  // rounds they miss don't count as sit-outs.
  available: boolean;
  // Round number of the first round generated after they were added (late
  // arrivals). Informational — fairness is measured from the rounds a
  // player was actually eligible for, so no history is invented.
  joinedAtRound?: number;
  // Removed mid-session after already appearing in a round: hidden from
  // management and never assigned, but kept so old rounds still show names.
  removed?: boolean;
  // No Bye / Always Play: the automatic engine never rests them while a
  // valid allocation exists (see utils/tierExemptions.ts). Absent = off, so
  // older saves load unchanged. Only the organiser turns it on or off.
  noByeExemption?: boolean;
}

export interface TierMatch {
  id: string;
  // Position of the match within its round (1 = first court used).
  courtNumber: number;
  // The physical court it is played on (e.g. 3 or 6) — the session's
  // selected court numbers in order (see utils/courtNumbers.ts). Kept
  // current while the round is a draft, frozen once it is in play or
  // completed so history keeps the real court.
  physicalCourt?: number;
  teamAPlayerIds: [string, string];
  teamBPlayerIds: [string, string];
  // The single source of truth for results — the leaderboard is derived
  // from these. Absent = not recorded (never treated as a loss or draw).
  result?: TierMatchResult;
  // Set when the organiser changed this match by hand. Automatic tier rules
  // (A/C separation, same-tier preference) are not enforced or reported on
  // it — the organiser's choice stands. Structural rules still apply.
  manualOverride?: boolean;
}

// Tier-Based Pairings' own scoring setting. Separate from the shared
// ScoreRecordingMode (which has no "none" option and is used by other
// modes).
export type TierScoreMode = 'none' | 'win-loss-only' | 'full-score';

export interface TierMatchResult {
  // The mode the result was recorded under.
  recordingMode: 'win-loss-only' | 'full-score';
  winner: 'A' | 'B'; // team A or team B of the match
  // Only for full-score results — never fabricated for win/loss.
  scoreA?: number;
  scoreB?: number;
  recordedAt: number;
}

// draft: generated, not yet started — can be regenerated freely.
// active: organiser started it — regenerating needs confirmation.
// completed: played — never changed; the only rounds history counts.
export type TierRoundStatus = 'draft' | 'active' | 'completed';

export interface TierRound {
  id: string;
  roundNumber: number;
  status: TierRoundStatus;
  matches: TierMatch[];
  // Available players not on a court. Unavailable players appear in neither
  // list, so they are not counted as sitting out.
  restingPlayerIds: string[];
  // Each assigned/resting player's tier when the round was generated (kept
  // up to date by manual swaps), so history shows the tier that applied then.
  playerTiers: Record<string, PlayerTier>;
  courtsAtGeneration: number;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  // How many times this round was regenerated before it was played.
  regenerationCount: number;
  manuallyAdjusted: boolean;
  // No Bye players the organiser deliberately put on rest for this round
  // only (after a confirmation). Their exemption setting is unchanged.
  manualRestIds?: string[];
  // Search outcome — see TierArrangementInfo. Surfaced in the UI so the
  // app never claims a proven optimum it didn't prove.
  arrangement?: TierArrangementInfo;
}

export interface TierArrangementInfo {
  // 'exhaustive' = every arrangement was checked (proven best for the
  // partner/opponent/balance objective); 'local-search' = best found within
  // the search budget. Court count and sit-out choice are exact either way.
  method: 'exhaustive' | 'local-search';
  maxMatches: number;
  // Players who had to sit out only because of the A/C rule (there were
  // enough players for more courts, but not in a valid tier mix).
  tierLimitedSitOuts: number;
  // No Bye players resting because the organiser chose to generate anyway
  // when their exemptions could not all be honoured.
  exemptionOverrideIds?: string[];
  // Tiers whose same-tier combinations were exhausted when this round was
  // generated (see tierCombinationStatus in tierPairings.ts): only then may
  // automatic rounds mix that tier beyond what court count requires.
  exhaustedTiers?: PlayerTier[];
  // Per-tier combination status of the players arranged (older saves: absent).
  tierStatus?: TierCombinationStatus[];
}

// Same-tier combination status of one tier, for the players about to be
// arranged. Partner and opponent history are judged independently.
export interface TierCombinationStatus {
  tier: PlayerTier;
  players: number;
  hasUnusedPartners: boolean;
  hasUnusedOpponents: boolean;
  // Some unused same-tier partner or opponent pair can be put on court this
  // round (any two players of a tier with 2+ playing can share a court).
  hasFeasibleUnusedCombinations: boolean;
  isExhausted: boolean;
}

export interface TierSettings {
  sessionName: string;
  // Active court COUNT — always courtNumbers.length.
  numberOfCourts: number;
  // Physical court numbers in use, sorted (e.g. [3, 6]).
  courtNumbers: number[];
  scoreMode: TierScoreMode;
}

export type TierEventType =
  | 'session-started'
  | 'round-generated'
  | 'round-regenerated'
  | 'round-started'
  | 'round-completed'
  | 'player-added'
  | 'player-removed'
  | 'tier-changed'
  | 'availability-changed'
  | 'courts-changed'
  | 'score-mode-changed'
  | 'result-recorded'
  | 'result-corrected'
  | 'result-cleared'
  | 'session-ended'
  | 'no-bye-changed'
  | 'swap';

export interface TierEvent {
  id: string;
  type: TierEventType;
  at: number;
  roundNumber?: number;
  playerId?: string;
  message: string;
  // round-regenerated: the discarded assignments, for audit only — never
  // counted as played encounters or sit-outs.
  discarded?: { matches: TierMatch[]; restingPlayerIds: string[] };
  // result-corrected / result-cleared: the result that was replaced.
  previousResult?: TierMatchResult;
  matchId?: string;
}

export interface TierSession {
  version: 1;
  started: boolean;
  // Set by End Session. An ended session is read-only.
  endedAt?: number;
  // Standings frozen at End Session (see utils/tierLeaderboard.ts).
  finalStandings?: TierFinalStandings;
  settings: TierSettings;
  players: TierPlayer[];
  rounds: TierRound[];
  events: TierEvent[];
}

// Derived from completed rounds only (see computeTierStats) — never stored,
// so a round can't be counted twice.
export interface TierPlayerStats {
  playerId: string;
  roundsPlayed: number;
  roundsSatOut: number;
  // Completed rounds the player was available for (played + sat out).
  eligibleRounds: number;
  consecutiveSitOuts: number;
  lastPlayedRound?: number;
  lastSitOutRound?: number;
  // Fair-share of sit-outs: for every eligible completed round, the
  // fraction of that round's eligible players who sat out. A player resting
  // exactly as often as everyone else has roundsSatOut ≈ expectedSitOuts.
  expectedSitOuts: number;
  partnerHistory: Record<string, number>;
  opponentHistory: Record<string, number>;
  lastPartnerRound: Record<string, number>;
  lastOpponentRound: Record<string, number>;
  // Historical tier encounters: completed games with a partner / against an
  // opponent of each tier, using the tiers that applied when it was played
  // (the round's playerTiers snapshot). Same-tier novelty is judged on the
  // pair histories above with current tiers, so a tier change keeps history.
  partnerTierCounts: Record<PlayerTier, number>;
  opponentTierCounts: Record<PlayerTier, number>;
  // Tier B placement: completed games this player played as a B on a court
  // with A players (A-oriented / Top side), on an all-B court (B-only), or
  // with C players (C-oriented / Lower side); the same for the latest
  // RECENT_SIDE_WINDOW completed rounds; and the latest round of each side.
  // Used to rotate which comparable B players fill A and C seats.
  topSideGames: number;
  bOnlyGames: number;
  lowSideGames: number;
  recentTopSideGames: number;
  recentLowSideGames: number;
  lastTopSideRound?: number;
  lastLowSideRound?: number;
}

// One player's line on the Tier-Based Pairings leaderboard, derived from
// recorded results (see computeTierLeaderboard).
export interface TierStanding {
  playerId: string;
  name: string;
  tier: PlayerTier;
  gamesPlayed: number; // every completed game, recorded or not
  recordedGames: number; // games with a result
  wins: number;
  losses: number;
  // null when the player has no recorded result — shown as unranked.
  winPct: number | null;
  // Present only when every recorded game of theirs has a full score.
  pointsFor?: number;
  pointsAgainst?: number;
  pointDiff?: number;
  sitOuts: number;
  // Competition ranking (1, 1, 3, ...); null = unranked.
  rank: number | null;
  // Which rule separated this player from the one above, for display.
  decidedBy?: 'win-pct' | 'wins' | 'point-diff' | 'head-to-head' | 'tied';
}

export interface TierFinalStandings {
  endedAt: number;
  scoreMode: TierScoreMode;
  standings: TierStanding[];
  // Everyone ranked 1 (joint winners if more than one). Empty when the
  // session had no recorded results or used No Scoring.
  winnerIds: string[];
  unrecordedMatches: number;
}
