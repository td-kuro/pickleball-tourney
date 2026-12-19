// Tier-Based Pairings — Tier B performance (pure). Turns recorded results
// into a soft placement hint for Inbetween (B) players: strong B players
// lean towards Top-side (A) courts, weak ones towards Lower-side (C) courts,
// the rest towards all-B courts. It never changes anyone's tier — only the
// organiser does that. The engine ranks it below court count, sit-out
// fairness and same-tier combinations, and above cross-tier partner/opponent
// novelty (see COST in tierPairings.ts).
//
// Inputs are completed rounds only: the performance that shapes the next
// round is exactly the performance shown in Player Management, and a result
// entered on the round in play counts from the moment that round completes.
import type { PlayerTier, TierPlayer, TierRound, TierScoreMode } from '../types';
import { computeTierLeaderboard } from './tierLeaderboard';

export type PerformanceBand = 'higher' | 'mid' | 'lower' | 'unranked';

export interface TierPerformance {
  playerId: string;
  name: string;
  tier: PlayerTier;
  // Completed games with a recorded result.
  recordedGames: number;
  wins: number;
  losses: number;
  winPct: number | null;
  pointsFor?: number;
  pointsAgainst?: number;
  pointDiff?: number;
  // 0..1, 0.5 = neutral. Shrunk towards 0.5 so a handful of games can't
  // swing it far (see PRIOR_GAMES). null when unranked.
  rating: number | null;
  band: PerformanceBand;
  // Leaderboard rank among everyone (win %, wins, point diff, head-to-head).
  leaderboardRank: number | null;
}

// Every player starts as if they had already played PRIOR_GAMES games at
// 50% — one result moves a rating by at most 0.1, and it takes a sustained
// record to reach a band. A player needs MIN_GAMES recorded games before
// they are placed at all; until then they are neutral ("Unranked").
export const PRIOR_GAMES = 4;
export const MIN_GAMES = 2;
// Rating at or above HIGHER_AT → higher-performing; at or below LOWER_AT →
// lower-performing; in between → mid. 5–1 rates 0.70, 3–3 rates 0.50, 1–5
// rates 0.30; 2–0 rates 0.67 but 1–0 is still unranked.
export const HIGHER_AT = 0.6;
export const LOWER_AT = 0.4;

function shrink(successes: number, trials: number): number {
  return (successes + PRIOR_GAMES * 0.5) / (trials + PRIOR_GAMES);
}

// Full Score: point share (PF / (PF + PA)) is stretched so it sits on the
// same scale as win % (a typical 11–7 game is a 0.61 share; ×2.5 around 0.5
// makes it 0.78), shrunk by games like win %, and averaged with win %. Win/
// Loss Only never sees an invented score.
function pointComponent(pf: number, pa: number, games: number): number {
  if (pf + pa === 0) return 0.5;
  const share = pf / (pf + pa);
  const stretched = Math.min(1, Math.max(0, 0.5 + (share - 0.5) * 2.5));
  return (stretched * games + PRIOR_GAMES * 0.5) / (games + PRIOR_GAMES);
}

export function bandFor(rating: number | null): PerformanceBand {
  if (rating === null) return 'unranked';
  if (rating >= HIGHER_AT) return 'higher';
  if (rating <= LOWER_AT) return 'lower';
  return 'mid';
}

// Performance for every player (all tiers — the UI shows Tier B, the
// engine only reads Tier B). No Scoring → everyone unranked/neutral.
export function computeTierPerformance(players: TierPlayer[], rounds: TierRound[], scoreMode: TierScoreMode): Map<string, TierPerformance> {
  const out = new Map<string, TierPerformance>();
  const completed = rounds.filter((r) => r.status === 'completed');
  const standings = scoreMode === 'none' ? [] : computeTierLeaderboard(players, completed);
  const byId = new Map(standings.map((s) => [s.playerId, s]));
  for (const p of players) {
    const s = byId.get(p.id);
    const games = s?.recordedGames ?? 0;
    let rating: number | null = null;
    if (s && games >= MIN_GAMES) {
      const win = shrink(s.wins, games);
      rating = s.pointDiff !== undefined && s.pointsFor !== undefined && s.pointsAgainst !== undefined
        ? (win + pointComponent(s.pointsFor, s.pointsAgainst, games)) / 2
        : win;
    }
    out.set(p.id, {
      playerId: p.id,
      name: p.name,
      tier: p.tier,
      recordedGames: games,
      wins: s?.wins ?? 0,
      losses: s?.losses ?? 0,
      winPct: s?.winPct ?? null,
      ...(s?.pointDiff !== undefined ? { pointsFor: s.pointsFor, pointsAgainst: s.pointsAgainst, pointDiff: s.pointDiff } : {}),
      rating,
      band: bandFor(rating),
      leaderboardRank: s?.rank ?? null,
    });
  }
  return out;
}

// The engine's view: +1 leans Top-side (A-oriented), -1 leans Lower-side
// (C-oriented), 0 mid-performing (prefers B-only courts), null unknown —
// unranked so far, or No Scoring — so placement falls to rotation and
// pairing variety. Only Tier B players get a lean; everyone else is null.
export function performanceLean(perf: Map<string, TierPerformance>, players: TierPlayer[]): Map<string, -1 | 0 | 1 | null> {
  const lean = new Map<string, -1 | 0 | 1 | null>();
  for (const p of players) {
    const band = p.tier === 'B' ? perf.get(p.id)?.band : undefined;
    lean.set(p.id, band === 'higher' ? 1 : band === 'lower' ? -1 : band === 'mid' ? 0 : null);
  }
  return lean;
}

export const BAND_LABELS: Record<PerformanceBand, string> = {
  higher: 'Higher-performing B',
  mid: 'Mid-performing B',
  lower: 'Lower-performing B',
  unranked: 'Unranked',
};

// Tier B players in display order: best rating first (leaderboard rank, which
// includes head-to-head, breaks equal ratings), unranked last.
export function tierBPerformanceRows(perf: Map<string, TierPerformance>, players: TierPlayer[]): TierPerformance[] {
  return players
    .filter((p) => p.tier === 'B' && !p.removed)
    .map((p) => perf.get(p.id)!)
    .sort((a, b) => {
      if (a.rating === null || b.rating === null) return (a.rating === null ? 1 : 0) - (b.rating === null ? 1 : 0) || a.name.localeCompare(b.name);
      return b.rating - a.rating || (a.leaderboardRank ?? 1e9) - (b.leaderboardRank ?? 1e9) || a.name.localeCompare(b.name);
    });
}
