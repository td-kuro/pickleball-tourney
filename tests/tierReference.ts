// Independent brute-force reference for the Tier-Based Pairings arrangement
// objective (src/utils/tierPairings.ts, stage 3). Written separately from
// the engine — no shared helpers — so the engine's exhaustive and local
// search can be checked against it: every grouping into courts, every team
// split, scored with the documented 21-level cost tuple (COST).
import type { PlayerTier } from '../src/types';
import type { ArrangementCost, PairHistory } from '../src/utils/tierPairings';

const LEVELS = 21;

// Per-tier exhaustion, re-derived: every same-tier pair among the players
// has both partnered and opposed (a tier with no pair is exhausted).
export function referenceExhausted(tiers: PlayerTier[], history: PairHistory): Record<PlayerTier, boolean> {
  const out = { A: true, B: true, C: true };
  for (let i = 0; i < tiers.length; i++)
    for (let j = i + 1; j < tiers.length; j++)
      if (tiers[i] === tiers[j] && (history.partner(i, j) === 0 || history.opponent(i, j) === 0)) out[tiers[i]] = false;
  return out;
}

export interface ReferenceSide {
  topGames: number[];
  lowGames: number[];
  recentTop: number[];
  recentLow: number[];
}

// lean: +1 / 0 / -1 per player, null = unknown (no preference).
export function referenceBestCost(
  tiers: PlayerTier[],
  history: PairHistory,
  lean: (number | null)[] = tiers.map(() => null),
  sideHist?: ReferenceSide,
): ArrangementCost | null {
  const ex = referenceExhausted(tiers, history);
  const zero = tiers.map(() => 0);
  const top = sideHist?.topGames ?? zero;
  const low = sideHist?.lowGames ?? zero;
  const rTop = sideHist?.recentTop ?? zero;
  const rLow = sideHist?.recentLow ?? zero;
  const n = { A: 0, B: 0, C: 0 };
  for (const t of tiers) n[t]++;
  const k = tiers.length / 4;
  const baseline = k - Math.ceil(n.A / 4) - Math.ceil(n.C / 4);
  const allowance = ex.B ? Infinity : (ex.A && n.A > 0 ? 1 : 0) + (ex.C && n.C > 0 ? 1 : 0);
  const leanOf = (i: number) => (tiers[i] === 'B' ? lean[i] : null);
  const strength = (i: number) => ({ A: 3, B: 2, C: 1 })[tiers[i]] + (leanOf(i) ?? 0) / 2;
  const less = (x: number[], y: number[]) => {
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i];
    return false;
  };
  // Courts carry their B-only flag at [1]; the round total converts it.
  const courtBest = (q: number[]): number[] | null => {
    const t = q.map((i) => tiers[i]);
    if (t.includes('A') && t.includes('C')) return null;
    const outer = t.includes('A') ? 'A' : t.includes('C') ? 'C' : null;
    const side = outer === 'A' ? 1 : outer === 'C' ? -1 : 0;
    const bs = q.filter((i) => tiers[i] === 'B');
    const mixed = outer !== null && bs.length > 0;
    let out: number[] | null = null;
    for (const [w, x, y, z] of [[q[0], q[1], q[2], q[3]], [q[0], q[2], q[1], q[3]], [q[0], q[3], q[1], q[2]]]) {
      const c = new Array(LEVELS).fill(0);
      if (mixed) for (const i of q) c[0] += tiers[i] === 'B' ? (!ex.B && !ex[outer!] ? 1 : 0) : ex[tiers[i]] ? 0 : 1;
      c[1] = bs.length === 4 ? 1 : 0;
      const base = (i: number, j: number) => (tiers[i] !== tiers[j] ? 14 : ex[tiers[i]] ? 7 : 3);
      for (const [i, j] of [[w, x], [y, z]]) {
        c[base(i, j)] += history.partnerLast(i, j) ? 1 : 0;
        c[base(i, j) + 1] += history.partner(i, j) ** 2;
      }
      for (const i of [w, x])
        for (const j of [y, z]) {
          c[base(i, j) + 2] += history.opponent(i, j) ** 2;
          c[base(i, j) + 3] += history.opponentLast(i, j) ? 1 : 0;
        }
      for (const i of bs) {
        const l = leanOf(i);
        if (l !== null) c[2] += (l - side) ** 2;
        if (mixed) {
          c[11] += (side === 1 ? rTop[i] : rLow[i]) ** 2;
          c[12] += (side === 1 ? top[i] : low[i]) ** 2;
          c[13] += (top[i] + low[i]) ** 2;
        }
      }
      c[18] = mixed ? 1 : 0;
      c[19] = mixed ? bs.length : 0;
      c[20] = Math.abs(strength(w) + strength(x) - strength(y) - strength(z));
      if (!out || less(c, out)) out = c;
    }
    return out;
  };
  const finish = (total: number[]) => {
    const out = [...total];
    out[1] = Math.max(0, baseline - total[1] - allowance);
    return out;
  };
  let best: number[] | null = null;
  const rec = (remaining: number[], total: number[]) => {
    if (remaining.length === 0) {
      const f = finish(total);
      if (!best || less(f, best)) best = f;
      return;
    }
    const [first, ...rest] = remaining;
    for (let i = 0; i < rest.length; i++)
      for (let j = i + 1; j < rest.length; j++)
        for (let l = j + 1; l < rest.length; l++) {
          const cost = courtBest([first, rest[i], rest[j], rest[l]]);
          if (cost) rec(rest.filter((_, m) => m !== i && m !== j && m !== l), total.map((v, m) => v + cost[m]));
        }
  };
  rec(tiers.map((_, i) => i), new Array(LEVELS).fill(0));
  return best;
}
