// Tier-Based Pairings — randomised, reference and stress tests for same-tier
// priority, Tier B performance, No Bye exemptions and manual overrides
// (spec Task 8). Every random source is seeded: a failure message names the
// seed that reproduces it.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PlayerTier, TierPlayer, TierRound, TierScoreMode, TierSession } from '../src/types';
import { noByeFeasibility } from '../src/utils/tierExemptions';
import {
  arrangeMatches,
  eligibleTierPlayers,
  generateTierRound,
  isValidTierMix,
  matchPlayerIds,
  maxValidMatches,
  maxValidMatchesWithFloor,
  TIERS,
  type ArrangementCost,
  type PairHistory,
} from '../src/utils/tierPairings';
import {
  advanceTierRound,
  createTierSession,
  generateNextTierRound,
  openTierRound,
  recordTierResult,
  setTierCourts,
  setTierPlayerAvailability,
  setTierPlayerNoBye,
  setTierPlayerTier,
  startTierRound,
  startTierSession,
  swapTierPlayers,
} from '../src/utils/tierSession';
import { seededRandom } from './helpers';

const FAST = { timeBudgetMs: 15, restarts: 8 };

// --- independent references ------------------------------------------------------

// Max courts with at least floor[t] players of each tier playing: a
// depth-first search over one court's tier mix at a time, independent of
// the engine's closed-form feasibility test.
function bruteForceMaxWithFloor(a: number, b: number, c: number, courts: number, floor: [number, number, number]): number {
  let best = 0;
  const rec = (ra: number, rb: number, rc: number, left: number, used: number) => {
    const pa = a - ra;
    const pb = b - rb;
    const pc = c - rc;
    if (pa >= floor[0] && pb >= floor[1] && pc >= floor[2]) best = Math.max(best, used);
    if (left === 0) return;
    for (let i = 0; i <= 4; i++) {
      for (let j = 0; j <= 4 - i; j++) {
        const l = 4 - i - j;
        if (i > ra || j > rb || l > rc || (i > 0 && l > 0)) continue;
        rec(ra - i, rb - j, rc - l, left - 1, used + 1);
      }
    }
  };
  rec(a, b, c, courts, 0);
  return best;
}

// Arrangement reference with the full 7-level cost, including Tier B lean.
function bruteForceCost(tiers: PlayerTier[], lean: number[], history: PairHistory): ArrangementCost | null {
  const strength = (i: number) => ({ A: 3, B: 2, C: 1 })[tiers[i]] + (tiers[i] === 'B' ? lean[i] / 2 : 0);
  let best: number[] | null = null;
  const less = (x: number[], y: number[]) => {
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i];
    return false;
  };
  const courtBest = (q: number[]): number[] | null => {
    const t = q.map((i) => tiers[i]);
    if (!isValidTierMix(t)) return null;
    const side = t.includes('A') ? 1 : t.includes('C') ? -1 : 0;
    const mix = side === 0 ? 0 : t.filter((x) => x === 'B').length;
    const leanCost = q.filter((i) => tiers[i] === 'B').reduce((n, i) => n + (lean[i] - side) ** 2, 0);
    let out: number[] | null = null;
    for (const [w, x, y, z] of [[q[0], q[1], q[2], q[3]], [q[0], q[2], q[1], q[3]], [q[0], q[3], q[1], q[2]]]) {
      let opp = 0;
      let oppLast = 0;
      for (const i of [w, x]) for (const j of [y, z]) {
        opp += history.opponent(i, j) ** 2;
        oppLast += history.opponentLast(i, j) ? 1 : 0;
      }
      const cost = [
        history.partner(w, x) ** 2 + history.partner(y, z) ** 2,
        (history.partnerLast(w, x) ? 1 : 0) + (history.partnerLast(y, z) ? 1 : 0),
        opp,
        oppLast,
        mix,
        leanCost,
        Math.abs(strength(w) + strength(x) - strength(y) - strength(z)),
      ];
      if (!out || less(cost, out)) out = cost;
    }
    return out;
  };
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
  rec(tiers.map((_, i) => i), [0, 0, 0, 0, 0, 0, 0]);
  return best;
}

function randomHistory(n: number, rng: () => number, density: number): PairHistory {
  const sym = () => {
    const m = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const v = rng() < density ? 1 + Math.floor(rng() * 2) : 0;
        m[i][j] = v;
        m[j][i] = v;
      }
    return m;
  };
  const p = sym();
  const o = sym();
  return { partner: (i, j) => p[i][j], opponent: (i, j) => o[i][j], partnerLast: () => false, opponentLast: () => false };
}

// --- helpers ------------------------------------------------------------------------

function assertStructure(round: TierRound, label: string) {
  const all = [...round.matches.flatMap(matchPlayerIds), ...round.restingPlayerIds];
  assert.equal(new Set(all).size, all.length, `${label}: duplicate player`);
  for (const m of round.matches) assert.equal(new Set(matchPlayerIds(m)).size, 4, `${label}: court not four distinct players`);
}

// Checked right after an automatic round is generated, against the roster
// it was generated from.
function assertAutomatic(round: TierRound, players: TierPlayer[], courts: number, label: string) {
  assertStructure(round, label);
  const byId = new Map(players.map((p) => [p.id, p]));
  assert.ok(round.matches.length <= courts, `${label}: too many courts`);
  for (const m of round.matches) {
    assert.ok(!m.manualOverride, `${label}: automatic match marked manual`);
    const ids = matchPlayerIds(m);
    for (const id of ids) assert.ok(byId.get(id)?.available && !byId.get(id)?.removed, `${label}: unavailable ${id} assigned`);
    assert.ok(isValidTierMix(ids.map((id) => byId.get(id)!.tier)), `${label}: A/C automatic match`);
  }
  const eligible = eligibleTierPlayers(players);
  const count = (t: PlayerTier) => eligible.filter((p) => p.tier === t).length;
  const overrides = new Set(round.arrangement?.exemptionOverrideIds ?? []);
  if (overrides.size === 0) {
    // Court count: the most valid courts while every exempt player plays.
    const floor = TIERS.map((t) => eligible.filter((p) => p.tier === t && p.noByeExemption).length) as [number, number, number];
    assert.equal(round.matches.length, maxValidMatchesWithFloor(count('A'), count('B'), count('C'), courts, floor), `${label}: not max courts`);
    for (const p of eligible) if (p.noByeExemption) assert.ok(!round.restingPlayerIds.includes(p.id), `${label}: exempt ${p.id} rests`);
  } else {
    // Generate Anyway: max courts, and within each tier No Bye players rest
    // only after every non-exempt player of that tier is resting.
    assert.equal(round.matches.length, maxValidMatches(count('A'), count('B'), count('C'), courts), `${label}: not max courts (relaxed)`);
    for (const id of overrides) {
      const tier = byId.get(id)!.tier;
      for (const p of eligible) if (p.tier === tier && !p.noByeExemption) assert.ok(round.restingPlayerIds.includes(p.id), `${label}: ${id} rests while ${p.id} plays`);
    }
  }
}

// --- tests --------------------------------------------------------------------------

describe('Property: feasibility and court count match exhaustive references', () => {
  it('No Bye floors: engine max courts = brute force for every small roster (a,b,c ≤ 7, courts ≤ 4)', (t) => {
    let checked = 0;
    let reducedByExemptions = 0;
    for (let a = 0; a <= 7; a++)
      for (let b = 0; b <= 7; b++)
        for (let c = 0; c <= 7; c++)
          for (let courts = 1; courts <= 4; courts++)
            for (const fa of new Set([0, Math.min(a, 2), a]))
              for (const fb of new Set([0, Math.min(b, 3), b]))
                for (const fc of new Set([0, Math.min(c, 1), c])) {
                  const floor: [number, number, number] = [fa, fb, fc];
                  const expected = bruteForceMaxWithFloor(a, b, c, courts, floor);
                  assert.equal(maxValidMatchesWithFloor(a, b, c, courts, floor), expected, `${a}/${b}/${c} courts ${courts} floor ${floor}`);
                  if (expected > 0 && expected < maxValidMatches(a, b, c, courts)) reducedByExemptions++;
                  // The organiser-facing check agrees with the engine.
                  const players: TierPlayer[] = [];
                  for (const [tier, n, f] of [['A', a, fa], ['B', b, fb], ['C', c, fc]] as const) {
                    for (let i = 0; i < n; i++) players.push({ id: `${tier}${i}`, name: `${tier}${i}`, tier, available: true, ...(i < f ? { noByeExemption: true } : {}) });
                  }
                  const anyExempt = fa + fb + fc > 0;
                  assert.equal(noByeFeasibility(players, courts).ok, !anyExempt || expected > 0, `${a}/${b}/${c} courts ${courts} floor ${floor}`);
                  checked++;
                }
    t.diagnostic(`${checked} rosters checked; ${reducedByExemptions} feasible cases where honouring No Bye means fewer courts than the unconstrained maximum`);
  });

  it('arrangements with Tier B lean: exhaustive and local search reach the brute-force optimum', () => {
    const rng = seededRandom(2024);
    for (let trial = 0; trial < 24; trial++) {
      const n = trial % 3 === 0 ? 8 : 12;
      let tiers: PlayerTier[];
      do {
        tiers = Array.from({ length: n }, () => TIERS[Math.floor(rng() * 3)]);
      } while (maxValidMatches(...(TIERS.map((x) => tiers.filter((y) => y === x).length) as [number, number, number]), n / 4) < n / 4);
      const lean = tiers.map((x) => (x === 'B' ? Math.floor(rng() * 3) - 1 : 0));
      const history = randomHistory(n, rng, trial % 2 === 0 ? 0 : 0.25);
      const expected = bruteForceCost(tiers, lean, history);
      const ids = tiers.map((_, i) => `p${i}`);
      for (const method of ['exhaustive', 'local-search'] as const) {
        const result = arrangeMatches(ids, (id) => tiers[Number(id.slice(1))], history, seededRandom(trial), { method, leanOf: (id) => lean[Number(id.slice(1))], timeBudgetMs: 1000 });
        assert.deepEqual(result.cost, expected, `trial ${trial} ${method} tiers ${tiers.join('')} lean ${lean.join(',')}`);
      }
    }
  });
});

describe('Property: random sessions (4–60 players, 1–10 courts)', () => {
  it('every automatic round keeps the hard rules; manual rounds keep structure; conflicts are reported, never violated', (t) => {
    const master = seededRandom(9001);
    let autoRounds = 0;
    let manualSwaps = 0;
    let conflicts = 0;
    let anyway = 0;
    for (let trial = 0; trial < 70; trial++) {
      const seed = 1000 + trial;
      const rng = seededRandom(seed);
      const n = 4 + Math.floor(master() * 57);
      const courts = 1 + Math.floor(master() * 10);
      const scoreMode: TierScoreMode = (['none', 'win-loss-only', 'full-score'] as const)[trial % 3];
      const weights = [master(), master(), master()];
      const pickTier = (): PlayerTier => {
        const r = rng() * (weights[0] + weights[1] + weights[2]);
        return r < weights[0] ? 'A' : r < weights[0] + weights[1] ? 'B' : 'C';
      };
      const players: TierPlayer[] = Array.from({ length: n }, (_, i) => ({
        id: `p${i}`, name: `P${i}`, tier: pickTier(), available: rng() > 0.1, ...(rng() < 0.15 ? { noByeExemption: true } : {}),
      }));
      const ctx = { rng, now: 0, arrangeOptions: FAST };
      const label = (r: number) => `seed ${seed}, round ${r}`;
      const base = { ...createTierSession({ numberOfCourts: courts, scoreMode }), players };
      const check = noByeFeasibility(players, courts);
      const startRes = startTierSession(base, ctx);
      if (!startRes.ok) {
        // Either no valid match at all, or a reported No Bye conflict — never an invalid round.
        if (!check.ok) {
          assert.ok(startRes.exemptionConflict, `${label(1)}: conflict not reported`);
          conflicts++;
        }
        continue;
      }
      assert.ok(check.ok, `${label(1)}: generated despite an infeasible exemption`);
      let s: TierSession = startRes.session;
      for (let r = 1; r <= 6; r++) {
        let round = openTierRound(s);
        if (!round) {
          const again = noByeFeasibility(s.players, s.settings.numberOfCourts);
          const gen = generateNextTierRound(s, ctx);
          if (gen.ok) {
            s = gen.session;
          } else if (gen.exemptionConflict) {
            assert.equal(again.ok, false, `${label(r)}: conflict reported but feasible`);
            conflicts++;
            const forced = generateNextTierRound(s, { ...ctx, allowExemptionRest: true });
            if (!forced.ok) break;
            s = forced.session;
            anyway++;
          } else break;
          round = openTierRound(s)!;
        }
        if (round.manuallyAdjusted === false && round.status === 'draft') {
          assertAutomatic(round, s.players, s.settings.numberOfCourts, label(r));
          autoRounds++;
        }
        // Random manual changes (including people not in the round).
        for (let k = 0; k < 3; k++) {
          const x = `p${Math.floor(rng() * n)}`;
          const y = `p${Math.floor(rng() * n)}`;
          const res = swapTierPlayers(s, round.id, x, y, { ...ctx, confirmRestExempt: rng() < 0.5 });
          if (res.ok) {
            s = res.session;
            manualSwaps++;
            assertStructure(openTierRound(s)!, `${label(r)} after swap ${x}/${y}`);
          }
        }
        // Random live roster changes.
        if (rng() < 0.3) s = setTierPlayerTier(s, `p${Math.floor(rng() * n)}`, TIERS[Math.floor(rng() * 3)], ctx);
        if (rng() < 0.3) s = setTierPlayerAvailability(s, `p${Math.floor(rng() * n)}`, rng() < 0.6, ctx);
        if (rng() < 0.2) s = setTierPlayerNoBye(s, `p${Math.floor(rng() * n)}`, rng() < 0.5, ctx);
        if (rng() < 0.1) s = setTierCourts(s, 1 + Math.floor(rng() * 10), ctx);
        // Play it, with random results.
        round = openTierRound(s)!;
        const started = startTierRound(s, round.id, ctx);
        if (started.ok) s = started.session;
        if (scoreMode !== 'none') {
          for (const m of openTierRound(s)!.matches) {
            if (rng() < 0.2) continue; // leave some unrecorded
            const input = scoreMode === 'full-score' ? (rng() < 0.5 ? { scoreA: 11, scoreB: Math.floor(rng() * 10) } : { scoreA: Math.floor(rng() * 10), scoreB: 11 }) : { winner: rng() < 0.5 ? ('A' as const) : ('B' as const) };
            const rec = recordTierResult(s, round.id, m.id, input, ctx);
            if (rec.ok) s = rec.session;
          }
        }
        const adv = advanceTierRound(s, round.id, { ...ctx, allowMissingResults: true });
        assert.ok(adv.ok, `${label(r)}: ${!adv.ok ? adv.reason : ''}`);
        s = adv.session;
        for (const rd of s.rounds) assertStructure(rd, `${label(r)} saved round ${rd.roundNumber}`);
      }
    }
    t.diagnostic(`${autoRounds} automatic rounds checked, ${manualSwaps} manual changes applied, ${conflicts} No Bye conflicts reported, ${anyway} generated anyway`);
    assert.ok(autoRounds > 200 && manualSwaps > 100 && conflicts > 0 && anyway > 0, 'the random sessions cover every path');
  });
});

describe('Stress: speed and termination', () => {
  it('60 players / 10 courts with No Bye and performance: each round well under a second, never hangs', (t) => {
    const players: TierPlayer[] = Array.from({ length: 60 }, (_, i) => ({
      id: `p${i}`, name: `P${i}`, tier: TIERS[i % 3], available: true, ...(i % 11 === 0 ? { noByeExemption: true } : {}),
    }));
    const ctx = { rng: seededRandom(60), now: 0 };
    let s = startTierSession({ ...createTierSession({ numberOfCourts: 10, scoreMode: 'win-loss-only' }), players }, ctx);
    assert.ok(s.ok);
    let session = s.ok ? s.session : null!;
    let worst = 0;
    for (let r = 0; r < 12; r++) {
      const round = openTierRound(session)!;
      session = (startTierRound(session, round.id, ctx) as { ok: true; session: TierSession }).session;
      for (const m of openTierRound(session)!.matches) {
        const rec = recordTierResult(session, round.id, m.id, { winner: (r + m.courtNumber) % 2 ? 'A' : 'B' }, ctx);
        if (rec.ok) session = rec.session;
      }
      const t0 = Date.now();
      const adv = advanceTierRound(session, round.id, ctx);
      worst = Math.max(worst, Date.now() - t0);
      assert.ok(adv.ok);
      session = adv.session;
      assertAutomatic(openTierRound(session)!, session.players, 10, `stress round ${r + 2}`);
    }
    t.diagnostic(`slowest Next Round (complete + generate) at 60 players / 10 courts: ${worst}ms`);
    assert.ok(worst < 1000, `slowest round ${worst}ms`);
  });

  it('a generation for an impossible configuration returns promptly with a reason instead of looping', () => {
    const players: TierPlayer[] = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, tier: i % 2 ? 'A' : 'C', available: true, noByeExemption: true }));
    const t0 = Date.now();
    const res = startTierSession({ ...createTierSession({ numberOfCourts: 3, scoreMode: 'none' }), players }, { rng: seededRandom(1) });
    assert.equal(res.ok, false);
    assert.ok(Date.now() - t0 < 200);
    assert.throws(() => generateTierRound({ players, rounds: [], numberOfCourts: 3, roundNumber: 1, rng: seededRandom(1) }), /No Bye/);
  });
});
