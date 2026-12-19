// Tier-Based Pairings — per-tier exhaustion, cross-tier mixing after
// exhaustion, and Tier B performance placement with fair rotation (spec
// "Performance-Based Cross-Tier Rotation and Independent Tier Exhaustion",
// Task 7 Tests 1–10).
//
// Regression targets:
//   - mixing on the Top side used to need BOTH A and B exhausted (and on the
//     Lower side both C and B), so an exhausted A tier kept replaying its
//     own combinations while B still had new ones; exhaustion is now judged
//     per tier and an exhausted outer tier opens its own side;
//   - Tier B performance used to rank below cross-tier partner/opponent
//     novelty, so a lower-performing B with new opponents could take an A
//     seat from a higher-performing one; it now ranks above it, with
//     rotation among equally suitable B players.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PlayerTier, TierPlayer, TierRound, TierSession } from '../src/types';
import {
  arrangeMatches,
  computeTierStats,
  COST,
  eligibleTierPlayers,
  generateTierRound,
  historyFromStats,
  isValidTierMix,
  matchPlayerIds,
  maxValidMatches,
  maxValidMatchesWithFloor,
  tierCombinationStatus,
  TIERS,
  validateTierRound,
  type ArrangeOptions,
  type PairHistory,
} from '../src/utils/tierPairings';
import {
  addTierPlayers,
  advanceTierRound,
  createTierSession,
  normalizeTierSession,
  openTierRound,
  recordTierResult,
  regenerateTierRound,
  setTierCourts,
  setTierPlayerAvailability,
  setTierPlayerNoBye,
  setTierPlayerTier,
  startTierRound,
  startTierSession,
  swapTierPlayers,
  type TierContext,
  type TierResult,
} from '../src/utils/tierSession';
import { seededRandom } from './helpers';
import { referenceBestCost, referenceExhausted } from './tierReference';

// --- fixtures ----------------------------------------------------------------------

function roster(a: number, b: number, c: number, exempt: string[] = []): TierPlayer[] {
  const out: TierPlayer[] = [];
  for (const [tier, n] of [['A', a], ['B', b], ['C', c]] as const) {
    for (let i = 1; i <= n; i++) {
      const id = `${tier}${i}`;
      out.push({ id, name: id, tier, available: true, ...(exempt.includes(id) ? { noByeExemption: true } : {}) });
    }
  }
  return out;
}

const FAST: ArrangeOptions = { timeBudgetMs: 40, restarts: 12 };

function ok(result: TierResult): TierSession {
  if (!result.ok) throw new Error(result.reason);
  return result.session;
}

function open(s: TierSession): TierRound {
  const r = openTierRound(s);
  if (!r) throw new Error('no open round');
  return r;
}

function playSession(s: TierSession, ctx: TierContext): TierSession {
  const round = open(s);
  s = ok(startTierRound(s, round.id, ctx));
  return ok(advanceTierRound(s, round.id, { ...ctx, allowMissingResults: true }));
}

// Engine-level session: generateTierRound + mark completed, with a fixed
// Tier B lean (so performance bands don't drift with simulated results).
function simulate(
  players: TierPlayer[],
  courts: number,
  count: number,
  seed: number,
  leanOf?: (id: string) => number | null,
  rounds: TierRound[] = [],
  onRound?: (round: TierRound, before: TierRound[]) => void,
): TierRound[] {
  const rng = seededRandom(seed);
  const out = [...rounds];
  for (let r = 0; r < count; r++) {
    const round = generateTierRound({ players, rounds: out, numberOfCourts: courts, roundNumber: out.length + 1, rng, leanOf, arrangeOptions: FAST });
    onRound?.(round, out);
    out.push({ ...round, status: 'completed' });
  }
  return out;
}

const tierOfRound = (round: TierRound) => (id: string) => round.playerTiers[id];
function courtTiers(round: TierRound, m: TierRound['matches'][number]): PlayerTier[] {
  return matchPlayerIds(m).map(tierOfRound(round));
}
function isMixed(t: PlayerTier[]): boolean {
  return t.includes('B') && (t.includes('A') || t.includes('C'));
}
function sideCourts(round: TierRound, side: 'A' | 'C'): number {
  return round.matches.filter((m) => {
    const t = courtTiers(round, m);
    return t.includes(side) && t.includes('B');
  }).length;
}
function pureCourts(round: TierRound, tier: PlayerTier): number {
  return round.matches.filter((m) => courtTiers(round, m).every((t) => t === tier)).length;
}
function sideOf(round: TierRound, id: string): 'top' | 'b-only' | 'low' | 'pure' | 'rest' {
  const m = round.matches.find((x) => matchPlayerIds(x).includes(id));
  if (!m) return 'rest';
  const t = courtTiers(round, m);
  return t.includes('A') && t.includes('B') ? 'top' : t.includes('C') && t.includes('B') ? 'low' : t.every((x) => x === 'B') ? 'b-only' : 'pure';
}
function exhaustedOf(round: TierRound): PlayerTier[] {
  return round.arrangement?.exhaustedTiers ?? [];
}

function assertAutoRound(round: TierRound, players: TierPlayer[], courts: number, label: string) {
  assert.deepEqual(validateTierRound(round, players, courts), [], label);
  const all = [...round.matches.flatMap(matchPlayerIds), ...round.restingPlayerIds];
  assert.equal(new Set(all).size, all.length, `${label}: duplicate player`);
  const byId = new Map(players.map((p) => [p.id, p]));
  for (const m of round.matches) {
    assert.equal(m.manualOverride, undefined, `${label}: automatic match marked manual`);
    assert.equal(new Set(matchPlayerIds(m)).size, 4, `${label}: not four distinct players`);
    assert.ok(isValidTierMix(matchPlayerIds(m).map((id) => byId.get(id)!.tier)), `${label}: A/C automatic match`);
  }
}

const symmetric = (n: number, fill: (i: number, j: number) => number) => {
  const m = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) m[i][j] = m[j][i] = fill(i, j);
  return m;
};
function matrixHistory(p: number[][], o: number[][]): PairHistory {
  return { partner: (i, j) => p[i][j], opponent: (i, j) => o[i][j], partnerLast: () => false, opponentLast: () => false };
}
// History in which exactly the listed tiers have used every same-tier pair.
function exhaustedHistory(tiers: PlayerTier[], exhausted: PlayerTier[]): PairHistory {
  const m = symmetric(tiers.length, (i, j) => (tiers[i] === tiers[j] && exhausted.includes(tiers[i]) ? 1 : 0));
  return matrixHistory(m, m);
}

const BOTH = ['exhaustive', 'local-search'] as const;

// --- Test 1 ----------------------------------------------------------------------------

describe('Test 1: all tiers have unused combinations (8 A / 8 B / 8 C, 6 courts)', () => {
  it('all six courts filled, every court single-tier, nothing exhausted, until a tier runs out', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const players = roster(8, 8, 8);
      simulate(players, 6, 9, seed, undefined, [], (round) => {
        const label = `seed ${seed} r${round.roundNumber}`;
        assertAutoRound(round, players, 6, label);
        assert.equal(round.matches.length, 6, `${label}: courts`);
        assert.equal(round.restingPlayerIds.length, 0, `${label}: all play`);
        const ex = exhaustedOf(round);
        // Tier status recorded for every tier, consistent with the list.
        assert.deepEqual(round.arrangement?.tierStatus?.map((s) => s.tier), TIERS);
        for (const st of round.arrangement!.tierStatus!) assert.equal(st.isExhausted, ex.includes(st.tier), `${label}: ${st.tier} status`);
        if (!ex.includes('A')) assert.equal(sideCourts(round, 'A'), 0, `${label}: premature A/B mixing`);
        if (!ex.includes('C')) assert.equal(sideCourts(round, 'C'), 0, `${label}: premature B/C mixing`);
        // 28 pairs per tier, 4 partnerships a round: nothing exhausts before round 8.
        if (round.roundNumber < 8) assert.deepEqual(ex, [], `${label}: exhausted too early`);
      });
    }
  });
});

// --- Test 2 ----------------------------------------------------------------------------

describe('Test 2: only A exhausted', () => {
  it('engine: A/B mixing permitted, C-only kept, B-only kept within the one-court allowance', () => {
    // 4 A / 4 B / 4 C, A exhausted: AAAA would only repeat A pairs, so A
    // mixes with B. C still has combinations: CCCC stays pure.
    const tiers: PlayerTier[] = [...'AAAABBBBCCCC'] as PlayerTier[];
    const ids = tiers.map((t, i) => `${t}${i}`);
    const history = exhaustedHistory(tiers, ['A']);
    const status = tierCombinationStatus(tiers, history);
    assert.deepEqual(status.map((s) => s.isExhausted), [true, false, false]);
    for (let seed = 1; seed <= 6; seed++) {
      for (const method of BOTH) {
        const r = arrangeMatches(ids, (id) => id[0] as PlayerTier, history, seededRandom(seed), { method, timeBudgetMs: 300 });
        const courts = r.courts.map((q) => q.map((i) => tiers[i]));
        assert.ok(courts.some((t) => t.includes('A') && t.includes('B')), `${method} ${seed}: A/B mixing`);
        assert.ok(courts.some((t) => t.every((x) => x === 'C')), `${method} ${seed}: C-only court kept`);
        assert.deepEqual(r.cost, referenceBestCost(tiers, history), `${method} ${seed}`);
      }
    }
  });

  it('session 4 A / 12 B / 8 C on 6 courts: A mixes once exhausted, C stays pure, B-only courts preserved', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const players = roster(4, 12, 8);
      let mixedRounds = 0;
      // 7 rounds: 8 C have 28 pairs and 4 partnerships a round, so C cannot
      // be exhausted before round 8.
      simulate(players, 6, 7, 10 + seed, undefined, [], (round) => {
        const label = `seed ${seed} r${round.roundNumber}`;
        assertAutoRound(round, players, 6, label);
        assert.equal(round.matches.length, 6);
        const ex = exhaustedOf(round);
        assert.ok(!ex.includes('C'), `${label}: C cannot be exhausted yet`);
        assert.equal(sideCourts(round, 'C'), 0, `${label}: no unnecessary B/C mixing`);
        // 4 A: three splits use every A pair — exhausted from round 4.
        assert.equal(ex.includes('A'), round.roundNumber >= 4, `${label}: A exhaustion`);
        if (!ex.includes('A')) assert.equal(sideCourts(round, 'A'), 0, `${label}: AAAA while A has combinations`);
        else {
          if (sideCourts(round, 'A') > 0) mixedRounds++;
          // Least-mixed has 3 B-only courts; at most one given up.
          assert.ok(pureCourts(round, 'B') >= 2, `${label}: B-only preserved`);
        }
      });
      assert.ok(mixedRounds >= 3, `seed ${seed}: A/B mixing in only ${mixedRounds} of 4 exhausted rounds`);
    }
  });
});

// --- Test 3 ----------------------------------------------------------------------------

describe('Test 3: only C exhausted', () => {
  it('session 8 A / 12 B / 4 C on 6 courts: B/C mixing once C is exhausted, A stays pure, B-only preserved', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const players = roster(8, 12, 4);
      let mixedRounds = 0;
      simulate(players, 6, 7, 20 + seed, undefined, [], (round) => {
        const label = `seed ${seed} r${round.roundNumber}`;
        assertAutoRound(round, players, 6, label);
        const ex = exhaustedOf(round);
        assert.equal(sideCourts(round, 'A'), 0, `${label}: A-only preserved`);
        assert.equal(ex.includes('C'), round.roundNumber >= 4, `${label}: C exhaustion`);
        if (ex.includes('C')) {
          if (sideCourts(round, 'C') > 0) mixedRounds++;
          assert.ok(pureCourts(round, 'B') >= 2, `${label}: B-only preserved`);
        } else assert.equal(sideCourts(round, 'C'), 0, `${label}: premature B/C mixing`);
      });
      assert.ok(mixedRounds >= 3, `seed ${seed}: B/C mixing in only ${mixedRounds} of 4 exhausted rounds`);
    }
  });
});

// --- Test 4 ----------------------------------------------------------------------------

describe('Test 4: only B exhausted', () => {
  it('engine: A-only and C-only courts kept; the B seats the numbers require go by performance', () => {
    // 6 A / 4 B / 2 C: AAAA + AABB + CCBB are required. B exhausted, A and C
    // not: no extra mixing; higher B to the A court, lower B to the C court.
    const tiers: PlayerTier[] = [...'AAAAAABBBBCC'] as PlayerTier[];
    const ids = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'Bhi', 'Bhi2', 'Blo', 'Blo2', 'C1', 'C2'];
    const history = exhaustedHistory(tiers, ['B']);
    const lean = (id: string) => (id.startsWith('Bhi') ? 1 : id.startsWith('Blo') ? -1 : null);
    assert.deepEqual(tierCombinationStatus(tiers, history).map((s) => s.isExhausted), [false, true, false]);
    for (let seed = 1; seed <= 6; seed++) {
      for (const method of BOTH) {
        const r = arrangeMatches(ids, (id) => id[0] as PlayerTier, history, seededRandom(seed), { method, leanOf: lean, timeBudgetMs: 300 });
        const courtOf = (id: string) => r.courts.find((q) => q.some((i) => ids[i] === id))!.map((i) => tiers[i]);
        assert.ok(r.courts.some((q) => q.every((i) => tiers[i] === 'A')), `${method} ${seed}: A-only court`);
        // Only the required mixing: 2 A on AABB and 2 C on CCBB are protected
        // (their tiers have combinations); exhausted B players are not.
        assert.equal(r.cost[COST.PROTECTED], 4);
        for (const id of ['Bhi', 'Bhi2']) assert.ok(courtOf(id).includes('A'), `${method} ${seed}: ${id} on the A court`);
        for (const id of ['Blo', 'Blo2']) assert.ok(courtOf(id).includes('C'), `${method} ${seed}: ${id} on the C court`);
        assert.deepEqual(r.cost, referenceBestCost(tiers, history, ids.map(lean)), `${method} ${seed}`);
      }
    }
  });

  it('session 8 A / 4 B / 8 C on 5 courts: B exhausts first; A-only and C-only courts stay pure', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const players = roster(8, 4, 8);
      simulate(players, 5, 7, 30 + seed, undefined, [], (round) => {
        const label = `seed ${seed} r${round.roundNumber}`;
        assertAutoRound(round, players, 5, label);
        const ex = exhaustedOf(round);
        assert.equal(ex.includes('B'), round.roundNumber >= 4, `${label}: B exhaustion`);
        assert.ok(!ex.includes('A') && !ex.includes('C'), `${label}: A/C still have combinations`);
        assert.equal(round.matches.filter((m) => isMixed(courtTiers(round, m))).length, 0, `${label}: B exhausted alone opens nothing`);
      });
    }
  });
});

// --- Test 5 ----------------------------------------------------------------------------

describe('Test 5: all tiers exhausted', () => {
  it('engine (4 / 8 / 4, 4 courts): more variety; higher B with A, lower B with C; never A with C', () => {
    // Every tier exhausted. Variety splits A and C across courts with B; by
    // performance the two higher Bs take A seats and the two lower Bs C seats.
    const tiers: PlayerTier[] = [...'AAAABBBBBBBBCCCC'] as PlayerTier[];
    const ids = ['A1', 'A2', 'A3', 'A4', 'Bhi1', 'Bhi2', 'Bm1', 'Bm2', 'Bm3', 'Bm4', 'Blo1', 'Blo2', 'C1', 'C2', 'C3', 'C4'];
    const lean = (id: string) => (id.startsWith('Bhi') ? 1 : id.startsWith('Blo') ? -1 : id.startsWith('Bm') ? 0 : null);
    const history = exhaustedHistory(tiers, ['A', 'B', 'C']);
    assert.ok(tierCombinationStatus(tiers, history).every((s) => s.isExhausted));
    for (let seed = 1; seed <= 6; seed++) {
      const r = arrangeMatches(ids, (id) => id[0] as PlayerTier, history, seededRandom(seed), { method: 'local-search', leanOf: lean, timeBudgetMs: 300 });
      const courts = r.courts.map((q) => q.map((i) => tiers[i]));
      assert.ok(courts.every(isValidTierMix), `seed ${seed}: A/C`);
      assert.ok(courts.filter(isMixed).length >= 2, `seed ${seed}: variety — mixing on both sides`);
      const courtOf = (id: string) => r.courts.find((q) => q.some((i) => ids[i] === id))!.map((i) => tiers[i]);
      for (const id of ['Bhi1', 'Bhi2']) assert.ok(courtOf(id).includes('A'), `seed ${seed}: ${id} with A`);
      for (const id of ['Blo1', 'Blo2']) assert.ok(courtOf(id).includes('C'), `seed ${seed}: ${id} with C`);
    }
  });

  it('engine equals the reference with every tier exhausted (12 players, both methods)', () => {
    const tiers: PlayerTier[] = [...'AAAABBBBBBCC'] as PlayerTier[];
    const ids = ['A1', 'A2', 'A3', 'A4', 'Bhi', 'Bm1', 'Bm2', 'Bm3', 'Bm4', 'Blo', 'C1', 'C2'];
    const lean = (id: string) => (id === 'Bhi' ? 1 : id === 'Blo' ? -1 : 0);
    const history = exhaustedHistory(tiers, ['A', 'B', 'C']);
    for (let seed = 1; seed <= 4; seed++) {
      for (const method of BOTH) {
        const r = arrangeMatches(ids, (id) => id[0] as PlayerTier, history, seededRandom(seed), { method, leanOf: lean, timeBudgetMs: 300 });
        assert.ok(r.courts.every((q) => isValidTierMix(q.map((i) => tiers[i]))));
        const courtOf = (id: string) => r.courts.find((q) => q.some((i) => ids[i] === id))!.map((i) => tiers[i]);
        assert.ok(courtOf('Blo').includes('C'), `${method} ${seed}: lower B completes the C court`);
        assert.deepEqual(r.cost, referenceBestCost(tiers, history, ids.map(lean)), `${method} ${seed}`);
      }
    }
  });

  it('a session run past exhaustion keeps every round valid and lets B lean by performance', (t) => {
    // 4 / 8 / 4 on 4 courts, fixed bands: B1–B2 higher, B7–B8 lower.
    const players = roster(4, 8, 4);
    const lean = (id: string) => (id === 'B1' || id === 'B2' ? 1 : id === 'B7' || id === 'B8' ? -1 : 0);
    const seats = { hiTop: 0, hiLow: 0, loTop: 0, loLow: 0 };
    let allExhausted = 0;
    let exhaustedRounds = 0;
    simulate(players, 4, 24, 55, lean, [], (round) => {
      assertAutoRound(round, players, 4, `r${round.roundNumber}`);
      if (exhaustedOf(round).length === 3) allExhausted++;
      if (exhaustedOf(round).includes('A') && exhaustedOf(round).includes('C')) exhaustedRounds++;
      for (const id of ['B1', 'B2']) {
        if (sideOf(round, id) === 'top') seats.hiTop++;
        if (sideOf(round, id) === 'low') seats.hiLow++;
      }
      for (const id of ['B7', 'B8']) {
        if (sideOf(round, id) === 'top') seats.loTop++;
        if (sideOf(round, id) === 'low') seats.loLow++;
      }
    });
    t.diagnostic(`${allExhausted} rounds with every tier exhausted; seats ${JSON.stringify(seats)}`);
    assert.ok(exhaustedRounds > 0, 'reached rounds with A and C exhausted');
    assert.ok(seats.hiTop > 0 && seats.loLow > 0, `mixing happened: ${JSON.stringify(seats)}`);
    assert.equal(seats.hiLow, 0, `higher B never sent to C courts: ${JSON.stringify(seats)}`);
    assert.equal(seats.loTop, 0, `lower B never sent to A courts: ${JSON.stringify(seats)}`);
  });
});

// --- Test 6 ----------------------------------------------------------------------------

describe('Test 6: Tier B performance vs cross-tier variety', () => {
  // 3 A + 5 B on 2 courts: AAA + one B, and BBBB.
  const ids = ['A1', 'A2', 'A3', 'Ben', 'Sarah', 'Kim', 'Bo', 'Bea'];
  const tiers = ids.map((id) => (id.startsWith('A') ? 'A' : 'B') as PlayerTier);
  const tierOf = (id: string) => (id.startsWith('A') ? 'A' : 'B') as PlayerTier;
  const leanBase: Record<string, number | null> = { Ben: 1, Sarah: 0, Kim: -1, Bo: 0, Bea: 0 };

  it('the higher-performing B takes the A seat even when the lower one would bring new opponents', () => {
    // Ben has partnered and opposed every A player twice; Kim has never met them.
    const isA = (i: number) => i < 3;
    const p = symmetric(8, (i, j) => ((isA(i) && j === 3) || (isA(j) && i === 3) ? 2 : 0));
    const history = matrixHistory(p, p);
    for (let seed = 1; seed <= 10; seed++) {
      for (const method of BOTH) {
        const r = arrangeMatches(ids, tierOf, history, seededRandom(seed), { method, leanOf: (id) => leanBase[id] ?? null });
        const top = r.courts.find((q) => q.some((i) => isA(i)))!.map((i) => ids[i]);
        assert.ok(top.includes('Ben'), `${method} ${seed}: ${top.join(',')}`);
        assert.deepEqual(r.cost, referenceBestCost(tiers, history, ids.map((id) => leanBase[id] ?? null)), `${method} ${seed}`);
      }
    }
  });

  it('…but a mid B with no A history still loses to the strong one, and two strong Bs rotate', () => {
    const history = matrixHistory(symmetric(8, () => 0), symmetric(8, () => 0));
    // Ben and Bo both higher-performing; Ben filled the A seat recently.
    const lean = (id: string) => (id === 'Ben' || id === 'Bo' ? 1 : id === 'Kim' ? -1 : 0);
    const side = (id: string) => (id === 'Ben' ? { topGames: 3, lowGames: 0, recentTopGames: 2, recentLowGames: 0 } : { topGames: 0, lowGames: 0, recentTopGames: 0, recentLowGames: 0 });
    for (let seed = 1; seed <= 10; seed++) {
      for (const method of BOTH) {
        const r = arrangeMatches(ids, tierOf, history, seededRandom(seed), { method, leanOf: lean, sideHistoryOf: side });
        const top = r.courts.find((q) => q.some((i) => i < 3))!.map((i) => ids[i]);
        assert.ok(top.includes('Bo'), `${method} ${seed}: Bo (equally strong, less recent) rotates in: ${top.join(',')}`);
      }
      // Only Ben is strong: he plays up again despite recent A seats.
      const r = arrangeMatches(ids, tierOf, history, seededRandom(seed), { method: 'exhaustive', leanOf: (id) => (id === 'Ben' ? 1 : 0), sideHistoryOf: side });
      assert.ok(r.courts.find((q) => q.some((i) => i < 3))!.some((i) => ids[i] === 'Ben'), `seed ${seed}: performance outranks rotation`);
    }
  });
});

// --- Test 7 ----------------------------------------------------------------------------

describe('Test 7: Tier B rotation fairness (20+ rounds)', () => {
  it('6 A / 10 B / 8 C, 6 courts, 24 rounds: A seats rotate among the four higher-performing Bs first', (t) => {
    const players = roster(6, 10, 8);
    const higher = ['B1', 'B2', 'B3', 'B4'];
    const lean = (id: string) => (higher.includes(id) ? 1 : id === 'B10' ? -1 : 0);
    const top = new Map<string, number>();
    let streak = 0;
    let midUp = 0;
    let prevTop: string[] = [];
    const rounds = simulate(players, 6, 24, 77, lean, [], (round) => {
      assertAutoRound(round, players, 6, `r${round.roundNumber}`);
      const nowTop = round.matches.flatMap(matchPlayerIds).filter((id) => id.startsWith('B') && sideOf(round, id) === 'top');
      for (const id of nowTop) top.set(id, (top.get(id) ?? 0) + 1);
      if (nowTop.some((id) => !higher.includes(id)) && higher.some((id) => !nowTop.includes(id) && sideOf(round, id) !== 'rest')) midUp++;
      // Four candidates for two seats: nobody needs three in a row.
      for (const id of nowTop) if (prevTop.includes(id)) streak = Math.max(streak, 2);
      prevTop = nowTop;
    });
    const counts = higher.map((id) => top.get(id) ?? 0);
    t.diagnostic(`A-court seats over 24 rounds: ${higher.map((id, i) => `${id}:${counts[i]}`).join(' ')}; others: ${[...top.entries()].filter(([id]) => !higher.includes(id)).length}`);
    // Mid Bs may take A seats only when every higher-performing B is already
    // up (A exhausted opens extra seats): checked round by round via midUp.
    const others = [...top.entries()].filter(([id]) => !higher.includes(id)).reduce((n, [, v]) => n + v, 0);
    assert.ok(Math.min(...counts) > others / 2, `higher-performing Bs take most A seats: ${counts.join(',')} vs ${others}`);
    assert.equal(midUp, 0, 'a mid B went up while a higher-performing B stayed B-only');
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 2, `uneven: ${counts.join(',')}`);
    // Partner variety stays reasonable: every B partnered at least 6 different Bs.
    const stats = computeTierStats(players, rounds);
    for (const p of players.filter((x) => x.tier === 'B')) {
      const partners = Object.keys(stats.get(p.id)!.partnerHistory).filter((id) => id.startsWith('B')).length;
      assert.ok(partners >= 6, `${p.id}: only ${partners} different B partners`);
    }
    assert.ok(streak <= 2);
  });

  it('No Scoring (no bands): required A seats rotate across every B evenly', (t) => {
    const players = roster(6, 10, 8);
    const top = new Map<string, number>();
    simulate(players, 6, 25, 78, undefined, [], (round) => {
      for (const id of round.matches.flatMap(matchPlayerIds)) if (id.startsWith('B') && sideOf(round, id) === 'top') top.set(id, (top.get(id) ?? 0) + 1);
    });
    const counts = players.filter((p) => p.tier === 'B').map((p) => top.get(p.id) ?? 0);
    t.diagnostic(`A-court seats (No Scoring): ${counts.join(',')}`);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 2, `uneven: ${counts.join(',')}`);
  });

  it('placement counters: A-oriented, B-only and C-oriented games add up and are tracked separately', () => {
    const players = roster(6, 10, 6);
    const rounds = simulate(players, 5, 10, 79);
    const stats = computeTierStats(players, rounds);
    for (const p of players.filter((x) => x.tier === 'B')) {
      const s = stats.get(p.id)!;
      assert.equal(s.topSideGames + s.bOnlyGames + s.lowSideGames, s.roundsPlayed, p.id);
      assert.ok(s.recentTopSideGames <= Math.min(3, s.topSideGames) && s.recentLowSideGames <= Math.min(3, s.lowSideGames), p.id);
    }
  });
});

// --- Test 8 ----------------------------------------------------------------------------

describe('Test 8: player changes recalculate exhaustion', () => {
  const ctx = (seed: number): TierContext & { arrangeOptions: ArrangeOptions } => ({ rng: seededRandom(seed), now: 0, arrangeOptions: FAST });
  const startS = (players: TierPlayer[], courts: number, c: TierContext) => ok(startTierSession({ ...createTierSession({ numberOfCourts: courts, scoreMode: 'none' }), players }, c));

  it('a late A arrival, a B promoted to A, and a returning A player each reopen A combinations', () => {
    const c = ctx(81);
    let s = startS(roster(4, 12, 8), 6, c);
    for (let r = 0; r < 3; r++) s = playSession(s, c);
    assert.ok(exhaustedOf(open(s)).includes('A'), 'A exhausted after three rounds');

    // Late arrival (four of them, so A can fill two courts).
    let late = addTierPlayers(s, [1, 2, 3, 4].map((i) => ({ name: `NewA${i}`, tier: 'A' as const })), c);
    late = ok(regenerateTierRound(late, open(late).id, c));
    assert.ok(!exhaustedOf(open(late)).includes('A'), 'new A players bring unused A pairs');
    assertAutoRound(open(late), late.players, 6, 'late');

    // Tier change: B1 promoted. 5 A now play AAAA + AABB-type; A has unused pairs.
    let promoted = setTierPlayerTier(s, 'B1', 'A', c);
    promoted = ok(regenerateTierRound(promoted, open(promoted).id, c));
    assert.ok(!exhaustedOf(open(promoted)).includes('A'), 'B1 has never partnered A players');
    assertAutoRound(open(promoted), promoted.players, 6, 'promoted');
  });

  it('an unavailable A player is ignored; on return their unused pairs count again; court count changes respected', () => {
    const c = ctx(82);
    let s = startS(roster(5, 11, 8), 6, c);
    s = setTierPlayerAvailability(s, 'A5', false, c);
    s = ok(regenerateTierRound(s, open(s).id, c));
    for (let r = 0; r < 3; r++) s = playSession(s, c);
    assert.ok(exhaustedOf(open(s)).includes('A'), 'the four present A players exhausted');
    assert.ok(!open(s).restingPlayerIds.includes('A5') && !open(s).matches.flatMap(matchPlayerIds).includes('A5'), 'unavailable not assigned');
    s = setTierPlayerAvailability(s, 'A5', true, c);
    s = ok(regenerateTierRound(s, open(s).id, c));
    const back = open(s);
    if (back.matches.flatMap(matchPlayerIds).includes('A5')) assert.ok(!exhaustedOf(back).includes('A'), 'returning A5 reopens A');
    // Fewer courts: exhaustion judged on who plays; rounds stay maximal.
    s = setTierCourts(s, 4, c);
    s = ok(regenerateTierRound(s, open(s).id, c));
    const e = eligibleTierPlayers(s.players);
    const n = (t: PlayerTier) => e.filter((p) => p.tier === t).length;
    assert.equal(open(s).matches.length, maxValidMatches(n('A'), n('B'), n('C'), 4));
    assertAutoRound(open(s), s.players, 4, '4 courts');
  });

  it('No Bye exemptions hold while sides open after exhaustion', () => {
    const c = ctx(83);
    // 4 / 13 / 8 on 6 courts: one sits out each round; A1, B1, C1 never do.
    const players = roster(4, 13, 8, ['A1', 'B1', 'C1']);
    let s = startS(players, 6, c);
    for (let r = 0; r < 8; r++) {
      const round = open(s);
      assertAutoRound(round, s.players, 6, `r${round.roundNumber}`);
      for (const id of ['A1', 'B1', 'C1']) assert.ok(!round.restingPlayerIds.includes(id), `r${round.roundNumber}: ${id} rests`);
      s = playSession(s, c);
    }
    s = setTierPlayerNoBye(s, 'B2', true, c);
    s = ok(regenerateTierRound(s, open(s).id, c));
    assert.ok(!open(s).restingPlayerIds.includes('B2'));
  });

  it('recorded status matches an independent recomputation from history every round', () => {
    const players = roster(5, 9, 6);
    simulate(players, 5, 14, 84, undefined, [], (round, before) => {
      const playing = round.matches.flatMap(matchPlayerIds);
      const stats = computeTierStats(players, before);
      const history = historyFromStats(playing, stats, before.at(-1)?.roundNumber);
      const expected = referenceExhausted(playing.map(tierOfRound(round)), history);
      for (const st of round.arrangement!.tierStatus!) {
        if (st.players === 0) continue;
        assert.equal(st.isExhausted, expected[st.tier], `r${round.roundNumber} ${st.tier}`);
      }
    });
  });
});

// --- Test 9 ----------------------------------------------------------------------------

describe('Test 9: manual overrides after exhaustion', () => {
  it('A/C manual pairing accepted and persisted; the next automatic round obeys the rules again', () => {
    const c = { rng: seededRandom(91), now: 0, arrangeOptions: FAST };
    const players = roster(4, 12, 8);
    let s = ok(startTierSession({ ...createTierSession({ numberOfCourts: 6, scoreMode: 'none' }), players }, c));
    for (let r = 0; r < 4; r++) s = playSession(s, c);
    const round = open(s);
    assert.ok(exhaustedOf(round).includes('A'));
    const aCourt = round.matches.find((m) => courtTiers(round, m).includes('A'))!;
    const cCourt = round.matches.find((m) => courtTiers(round, m).includes('C'))!;
    const [a, stays] = matchPlayerIds(aCourt).filter((id) => id.startsWith('A'));
    const cId = matchPlayerIds(cCourt).find((id) => id.startsWith('C'))!;
    s = ok(swapTierPlayers(s, round.id, a, cId, c));
    const edited = open(s);
    assert.ok(edited.manuallyAdjusted);
    assert.ok(edited.matches.some((m) => m.manualOverride && courtTiers(edited, m).includes('A') && courtTiers(edited, m).includes('C')));
    assert.deepEqual(validateTierRound(edited, players, 6), []);
    // Refresh: identical for Current Round and All Rounds.
    const reloaded = normalizeTierSession(JSON.parse(JSON.stringify(s)));
    assert.deepEqual(openTierRound(reloaded), edited);
    assert.deepEqual(reloaded.rounds.find((r) => r.id === edited.id), edited);
    // Played as edited; the A–C encounter is history.
    s = playSession(reloaded, c);
    const done = s.rounds.find((r) => r.id === edited.id)!;
    assert.deepEqual(done.matches, edited.matches);
    const stats = computeTierStats(s.players, s.rounds);
    // cId took a's seat, so the A player who stayed on that court met cId.
    assert.equal((stats.get(stays)!.opponentHistory[cId] ?? 0) + (stats.get(stays)!.partnerHistory[cId] ?? 0), 1, 'A–C encounter recorded');
    const next = open(s);
    assertAutoRound(next, players, 6, 'next');
    assert.equal(sideCourts(next, 'C'), 0, 'C still pure automatically');
    assert.ok(pureCourts(next, 'B') >= 2, 'B-only allowance applies again');
  });
});

// --- Test 10 ---------------------------------------------------------------------------

describe('Test 10: randomised regression (seeded)', () => {
  it('random sessions 4–60 players / 1–10 courts with results, churn and bands: rules, exhaustion and B-only preservation', (t) => {
    const master = seededRandom(2026);
    let rounds = 0;
    let openSides = 0;
    let slowest = 0;
    for (let trial = 0; trial < 50; trial++) {
      const seed = 9000 + trial;
      const rng = seededRandom(seed);
      const n = 4 + Math.floor(master() * 57);
      const initialCourts = 1 + Math.floor(master() * 10);
      const w = [master(), master(), master()];
      const scoreMode = (['none', 'win-loss-only', 'full-score'] as const)[trial % 3];
      const pick = (): PlayerTier => {
        const r = rng() * (w[0] + w[1] + w[2]);
        return r < w[0] ? 'A' : r < w[0] + w[1] ? 'B' : 'C';
      };
      const players: TierPlayer[] = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, tier: pick(), available: rng() > 0.1, ...(rng() < 0.08 ? { noByeExemption: true } : {}) }));
      if (eligibleTierPlayers(players).length < 4) continue;
      const ctx = { rng, now: 0, arrangeOptions: FAST, allowExemptionRest: true };
      const started = startTierSession({ ...createTierSession({ numberOfCourts: initialCourts, scoreMode }), players }, ctx);
      if (!started.ok) continue;
      let s = started.session;
      for (let r = 0; r < 12; r++) {
        const round = open(s);
        const label = `trial ${trial} (seed ${seed}) r${round.roundNumber}`;
        const courts = s.settings.numberOfCourts;
        assertAutoRound(round, s.players, courts, label);
        const eligible = eligibleTierPlayers(s.players);
        const cnt = (x: PlayerTier) => eligible.filter((p) => p.tier === x).length;
        if (!round.arrangement?.exemptionOverrideIds) {
          const floor = TIERS.map((x) => eligible.filter((p) => p.tier === x && p.noByeExemption).length) as [number, number, number];
          assert.equal(round.matches.length, maxValidMatchesWithFloor(cnt('A'), cnt('B'), cnt('C'), courts, floor), `${label}: max courts`);
          for (const p of eligible) if (p.noByeExemption) assert.ok(!round.restingPlayerIds.includes(p.id), `${label}: exempt rests`);
        }
        // Exhaustion recorded = independent recomputation.
        const playing = round.matches.flatMap(matchPlayerIds);
        const completedNow = s.rounds.filter((x) => x.status === 'completed');
        const hist = historyFromStats(playing, computeTierStats(s.players, completedNow), completedNow.at(-1)?.roundNumber);
        const ref = referenceExhausted(playing.map(tierOfRound(round)), hist);
        const ex = exhaustedOf(round);
        for (const x of TIERS) if (playing.some((id) => round.playerTiers[id] === x)) assert.equal(ex.includes(x), ref[x], `${label}: ${x} exhausted`);
        // Sides: minimum mixing unless that side's outer tier is exhausted.
        const pa = playing.filter((id) => round.playerTiers[id] === 'A').length;
        const pc = playing.filter((id) => round.playerTiers[id] === 'C').length;
        for (const [side, x] of [['A', pa], ['C', pc]] as const) {
          if (ex.includes(side)) {
            openSides++;
            continue;
          }
          assert.equal(sideCourts(round, side), x % 4 > 0 ? 1 : 0, `${label}: ${side} side mixed while ${side} has combinations`);
        }
        if (!ex.includes('B')) {
          const allowance = (ex.includes('A') && pa > 0 ? 1 : 0) + (ex.includes('C') && pc > 0 ? 1 : 0);
          assert.ok(pureCourts(round, 'B') >= round.matches.length - Math.ceil(pa / 4) - Math.ceil(pc / 4) - allowance, `${label}: B-only courts`);
        }
        // Sit-out fairness: nobody rests twice running while someone who
        // played last round could rest instead (same tier, not exempt).
        const prev = completedNow.at(-1);
        if (prev) {
          for (const id of round.restingPlayerIds) {
            if (!prev.restingPlayerIds.includes(id)) continue;
            const tier = s.players.find((p) => p.id === id)!.tier;
            const swappable = playing.some((q) => {
              const p = s.players.find((x) => x.id === q)!;
              return p.tier === tier && !p.noByeExemption && !prev.restingPlayerIds.includes(q);
            });
            assert.ok(!swappable || round.arrangement?.exemptionOverrideIds, `${label}: ${id} rests twice running`);
          }
        }
        rounds++;
        // Results (random winners) so bands form in scored modes.
        s = ok(startTierRound(s, round.id, ctx));
        if (scoreMode !== 'none') {
          for (const m of open(s).matches) {
            const win = rng() < 0.5 ? 'A' : 'B';
            const res = scoreMode === 'full-score' ? { winner: win as 'A' | 'B', teamAScore: win === 'A' ? 11 : 5, teamBScore: win === 'A' ? 5 : 11 } : { winner: win as 'A' | 'B' };
            const rec = recordTierResult(s, round.id, m.id, res, ctx);
            if (rec.ok) s = rec.session;
          }
        }
        if (rng() < 0.3) {
          const p = s.players[Math.floor(rng() * s.players.length)];
          s = setTierPlayerAvailability(s, p.id, !p.available, ctx);
        }
        if (rng() < 0.15) {
          const p = s.players[Math.floor(rng() * s.players.length)];
          s = setTierPlayerTier(s, p.id, TIERS[Math.floor(rng() * 3)], ctx);
        }
        if (rng() < 0.1) s = setTierCourts(s, 1 + Math.floor(rng() * 10), ctx);
        const t0 = performance.now();
        const next = advanceTierRound(s, round.id, { ...ctx, allowMissingResults: true });
        slowest = Math.max(slowest, performance.now() - t0);
        if (!next.ok) break;
        s = next.session;
        if (!openTierRound(s)) break;
      }
    }
    t.diagnostic(`${rounds} random rounds; ${openSides} open-side rounds; slowest Next Round ${slowest.toFixed(0)} ms`);
    assert.ok(rounds > 300);
    assert.ok(openSides > 50, 'exhausted sides were exercised');
    assert.ok(slowest < 2000, `slowest ${slowest} ms`);
  });

  it('small cases with lean (incl. unknown) and B placement history: engine equals the brute-force reference', () => {
    const rng = seededRandom(4242);
    for (let trial = 0; trial < 60; trial++) {
      const n = trial % 2 === 0 ? 8 : 12;
      let tiers: PlayerTier[];
      do tiers = Array.from({ length: n }, () => TIERS[Math.floor(rng() * 3)]);
      while (maxValidMatches(...(TIERS.map((x) => tiers.filter((y) => y === x).length) as [number, number, number]), n / 4) < n / 4);
      // Exhaust a random subset of tiers fully, sprinkle the rest.
      const full = TIERS.filter(() => rng() < 0.5);
      const fill = () => symmetric(n, (i, j) => (tiers[i] === tiers[j] && full.includes(tiers[i]) ? 1 + Math.floor(rng() * 2) : rng() < 0.3 ? Math.floor(rng() * 3) : 0));
      const history = matrixHistory(fill(), fill());
      const lean = tiers.map((x) => (x === 'B' ? [null, -1, 0, 1][Math.floor(rng() * 4)] : null));
      const side = { topGames: tiers.map(() => Math.floor(rng() * 4)), lowGames: tiers.map(() => Math.floor(rng() * 4)), recentTop: tiers.map(() => Math.floor(rng() * 2)), recentLow: tiers.map(() => Math.floor(rng() * 2)) };
      const expected = referenceBestCost(tiers, history, lean, side);
      const ids = tiers.map((_, i) => `p${i}`);
      const idx = (id: string) => Number(id.slice(1));
      for (const method of BOTH) {
        const r = arrangeMatches(ids, (id) => tiers[idx(id)], history, seededRandom(trial), {
          method,
          timeBudgetMs: 1000,
          leanOf: (id) => lean[idx(id)],
          sideHistoryOf: (id) => ({ topGames: side.topGames[idx(id)], lowGames: side.lowGames[idx(id)], recentTopGames: side.recentTop[idx(id)], recentLowGames: side.recentLow[idx(id)] }),
        });
        assert.deepEqual(r.cost, expected, `trial ${trial} ${method} ${tiers.join('')} exhausted ${full.join('')}`);
      }
    }
  });
});
