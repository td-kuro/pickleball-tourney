// Independent brute-force reference for the Tier-Based Pairings arrangement
// objective (src/utils/tierPairings.ts, stage 3). Written separately from
// the engine — no shared helpers — so the engine's exhaustive and local
// search can be checked against it: every grouping into courts, every team
// split, scored with the documented 14-level cost tuple.
import type { PlayerTier } from '../src/types';
import type { ArrangementCost, PairHistory } from '../src/utils/tierPairings';

// Same-tier novelty, re-derived: a tier is exhausted when it cannot fill a
// court of its own (A/C: fewer than 4; B: fewer than 4 left after the B
// players the A and C courts need), or when every same-tier pair has both
// partnered and opposed at least once.
export function referenceExhausted(tiers: PlayerTier[], history: PairHistory): Record<PlayerTier, boolean> {
  const n = { A: 0, B: 0, C: 0 };
  for (const t of tiers) n[t]++;
  const need = (x: number) => (x % 4 === 0 ? 0 : 4 - (x % 4));
  const pure = { A: n.A >= 4, B: n.B - need(n.A) - need(n.C) >= 4, C: n.C >= 4 };
  const out = { A: true, B: true, C: true };
  for (const t of ['A', 'B', 'C'] as PlayerTier[]) {
    if (!pure[t]) continue;
    for (let i = 0; i < tiers.length; i++)
      for (let j = i + 1; j < tiers.length; j++)
        if (tiers[i] === t && tiers[j] === t && (history.partner(i, j) === 0 || history.opponent(i, j) === 0)) out[t] = false;
  }
  return out;
}

export function referenceBestCost(tiers: PlayerTier[], history: PairHistory, lean: number[] = tiers.map(() => 0)): ArrangementCost | null {
  const ex = referenceExhausted(tiers, history);
  const lockTop = !(ex.A && ex.B);
  const lockLow = !(ex.C && ex.B);
  const strength = (i: number) => ({ A: 3, B: 2, C: 1 })[tiers[i]] + (tiers[i] === 'B' ? lean[i] / 2 : 0);
  const less = (x: number[], y: number[]) => {
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i];
    return false;
  };
  const courtBest = (q: number[]): number[] | null => {
    const t = q.map((i) => tiers[i]);
    if (t.includes('A') && t.includes('C')) return null;
    const side = t.includes('A') ? 1 : t.includes('C') ? -1 : 0;
    const bs = t.filter((x) => x === 'B').length;
    const mixed = side !== 0 && bs > 0 ? 1 : 0;
    const locked = (side === 1 && lockTop) || (side === -1 && lockLow);
    const leanCost = q.filter((i) => tiers[i] === 'B').reduce((s, i) => s + (lean[i] - side) ** 2, 0);
    let out: number[] | null = null;
    for (const [w, x, y, z] of [[q[0], q[1], q[2], q[3]], [q[0], q[2], q[1], q[3]], [q[0], q[3], q[1], q[2]]]) {
      const c = new Array(14).fill(0);
      c[0] = locked ? mixed : 0;
      c[1] = locked ? mixed * bs : 0;
      for (const [i, j] of [[w, x], [y, z]]) {
        // Partners: latest-round repeat first, then repeats².
        const base = tiers[i] === tiers[j] ? 2 : 6;
        c[base] += history.partnerLast(i, j) ? 1 : 0;
        c[base + 1] += history.partner(i, j) ** 2;
      }
      for (const i of [w, x]) for (const j of [y, z]) {
        const base = tiers[i] === tiers[j] ? 4 : 8;
        c[base] += history.opponent(i, j) ** 2;
        c[base + 1] += history.opponentLast(i, j) ? 1 : 0;
      }
      c[10] = mixed;
      c[11] = mixed * bs;
      c[12] = leanCost;
      c[13] = Math.abs(strength(w) + strength(x) - strength(y) - strength(z));
      if (!out || less(c, out)) out = c;
    }
    return out;
  };
  let best: number[] | null = null;
  const rec = (remaining: number[], total: number[]) => {
    if (remaining.length === 0) {
      if (!best || less(total, best)) best = total;
      return;
    }
    const [first, ...rest] = remaining;
    for (let i = 0; i < rest.length; i++)
      for (let j = i + 1; j < rest.length; j++)
        for (let l = j + 1; l < rest.length; l++) {
          const cost = courtBest([first, rest[i], rest[j], rest[l]]);
          if (cost) rec(rest.filter((_, k) => k !== i && k !== j && k !== l), total.map((v, k) => v + cost[k]));
        }
  };
  rec(tiers.map((_, i) => i), new Array(14).fill(0));
  return best;
}
