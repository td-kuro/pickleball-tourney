// Tier-Based Pairings — strict same-tier rotation and exhaustion (spec
// "Strict Same-Tier Rotation and Exhaustion", Task 8 Tests 1–10).
//
// Regression target: before this change the arrangement cost ranked every
// partner/opponent repeat — across all tiers — above tier composition, so
// once any same-tier repeat loomed (round 3 or so with 8 per tier) the
// engine mixed tiers to buy novelty. Same-tier composition now ranks first
// until a tier's same-tier novelty is exhausted (sameTierNovelty). Updated
// for per-tier exhaustion (tierExhaustion.test.ts): a side may mix beyond
// the minimum once its own outer tier is exhausted.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PlayerTier, TierPlayer, TierRound, TierScoreMode, TierSession } from '../src/types';
import { noByeFeasibility } from '../src/utils/tierExemptions';
import {
  arrangeMatches,
  COST,
  computeTierStats,
  eligibleTierPlayers,
  generateTierRound,
  historyFromStats,
  isValidTierMix,
  matchPlayerIds,
  maxValidMatches,
  maxValidMatchesWithFloor,
  minimumMixedCourts,
  minimumTierMixing,
  sameTierNovelty,
  TIERS,
  validateTierRound,
  type PairHistory,
} from '../src/utils/tierPairings';
import {
  addTierPlayers,
  advanceTierRound,
  createTierSession,
  generateNextTierRound,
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
import { referenceBestCost } from './tierReference';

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

function ok(result: TierResult): TierSession {
  if (!result.ok) throw new Error(result.reason);
  return result.session;
}

function start(players: TierPlayer[], courts: number, ctx: TierContext, scoreMode: TierScoreMode = 'none'): TierSession {
  return ok(startTierSession({ ...createTierSession({ numberOfCourts: courts, scoreMode }), players }, ctx));
}

function open(s: TierSession): TierRound {
  const r = openTierRound(s);
  if (!r) throw new Error('no open round');
  return r;
}

function completed(s: TierSession): TierRound[] {
  return s.rounds.filter((r) => r.status === 'completed').sort((x, y) => x.roundNumber - y.roundNumber);
}

function play(s: TierSession, ctx: TierContext, winner?: (round: TierRound, matchIndex: number) => 'A' | 'B'): TierSession {
  const round = open(s);
  s = ok(startTierRound(s, round.id, ctx));
  if (winner && s.settings.scoreMode !== 'none') {
    open(s).matches.forEach((m, i) => {
      s = ok(recordTierResult(s, round.id, m.id, { winner: winner(open(s), i) }, ctx));
    });
  }
  return ok(advanceTierRound(s, round.id, { ...ctx, allowMissingResults: true }));
}

const FAST = { timeBudgetMs: 40, restarts: 12 };

function tiersOf(round: TierRound, m: TierRound['matches'][number]): PlayerTier[] {
  return matchPlayerIds(m).map((id) => round.playerTiers[id]);
}
function isMixed(t: PlayerTier[]): boolean {
  return t.includes('B') && (t.includes('A') || t.includes('C'));
}
function mixedCourts(round: TierRound): number {
  return round.matches.filter((m) => isMixed(tiersOf(round, m))).length;
}
function bOnMixed(round: TierRound): number {
  return round.matches.reduce((n, m) => {
    const t = tiersOf(round, m);
    return n + (isMixed(t) ? t.filter((x) => x === 'B').length : 0);
  }, 0);
}
function playingCount(round: TierRound, tier: PlayerTier): number {
  return round.matches.flatMap(matchPlayerIds).filter((id) => round.playerTiers[id] === tier).length;
}
// Per side: mixed courts and B players on them, on Top (A) and Lower (C) courts.
function sideMixing(round: TierRound, side: 'A' | 'C'): [number, number] {
  let courts = 0;
  let bs = 0;
  for (const m of round.matches) {
    const t = tiersOf(round, m);
    if (t.includes(side) && t.includes('B')) {
      courts += 1;
      bs += t.filter((x) => x === 'B').length;
    }
  }
  return [courts, bs];
}
function sideMinimum(round: TierRound, side: 'A' | 'C'): [number, number] {
  const x = playingCount(round, side);
  return [x % 4 > 0 ? 1 : 0, x % 4 === 0 ? 0 : 4 - (x % 4)];
}

function assertAutoRound(round: TierRound, players: TierPlayer[], courts: number, label = `round ${round.roundNumber}`) {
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

// Unique same-tier partners / opponents per player from completed rounds.
function sameTierVariety(s: TierSession) {
  const stats = computeTierStats(s.players, completed(s));
  const tier = new Map(s.players.map((p) => [p.id, p.tier]));
  return s.players.map((p) => {
    const st = stats.get(p.id)!;
    const partners = Object.keys(st.partnerHistory).filter((id) => tier.get(id) === p.tier);
    const opponents = Object.keys(st.opponentHistory).filter((id) => tier.get(id) === p.tier);
    const peers = s.players.filter((q) => q.id !== p.id && q.tier === p.tier).length;
    const sameTierGames = partners.reduce((n, id) => n + st.partnerHistory[id], 0);
    return { id: p.id, peers, partners: partners.length, opponents: opponents.length, sameTierGames, maxPartnerRepeat: Math.max(0, ...partners.map((id) => st.partnerHistory[id])) };
  });
}

const symmetric = (n: number, fill: (i: number, j: number) => number) => {
  const m = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) m[i][j] = m[j][i] = fill(i, j);
  return m;
};
function matrixHistory(p: number[][], o: number[][]): PairHistory {
  return { partner: (i, j) => p[i][j], opponent: (i, j) => o[i][j], partnerLast: () => false, opponentLast: () => false };
}

// --- Test 1 ----------------------------------------------------------------------------

describe('Test 1: perfect same-tier distribution (8 A / 8 B / 8 C, 6 courts)', () => {
  it('round 1 and every round until a tier is exhausted: six courts, all 24 play, every court single-tier', (t) => {
    for (let seed = 1; seed <= 5; seed++) {
      const ctx = { rng: seededRandom(seed), now: 0, arrangeOptions: FAST };
      const players = roster(8, 8, 8);
      let s = start(players, 6, ctx);
      let pureRounds = 0;
      for (let r = 1; r <= 12; r++) {
        const round = open(s);
        assertAutoRound(round, players, 6);
        assert.equal(round.matches.length, 6, `seed ${seed} r${r}: courts`);
        assert.equal(round.restingPlayerIds.length, 0, `seed ${seed} r${r}: all 24 play`);
        const exhausted = round.arrangement?.exhaustedTiers ?? [];
        // 8 / 8 / 8 needs no mixing: an A/B court only once A is exhausted,
        // a B/C court only once C is (per-tier exhaustion).
        for (const m of round.matches) {
          const tiers = tiersOf(round, m);
          if (!isMixed(tiers)) continue;
          const side = tiers.includes('A') ? 'A' : 'C';
          assert.ok(exhausted.includes(side), `seed ${seed} r${r}: ${tiers.join('')} before ${side} was exhausted (exhausted: ${exhausted.join(',') || 'none'})`);
        }
        if (mixedCourts(round) === 0) pureRounds++;
        s = play(s, ctx);
      }
      t.diagnostic(`seed ${seed}: ${pureRounds}/12 rounds fully single-tier`);
      assert.ok(pureRounds >= 7, `seed ${seed}: only ${pureRounds} single-tier rounds`);
    }
  });

  it('same-tier variety over the first 7 rounds: new partners every round, every same-tier opponent met', (t) => {
    let worstPartners = 7;
    let worstOpponents = 7;
    for (let seed = 1; seed <= 5; seed++) {
      const ctx = { rng: seededRandom(100 + seed), now: 0, arrangeOptions: FAST };
      let s = start(roster(8, 8, 8), 6, ctx);
      for (let r = 0; r < 7; r++) s = play(s, ctx);
      for (const v of sameTierVariety(s)) {
        worstPartners = Math.min(worstPartners, v.partners);
        worstOpponents = Math.min(worstOpponents, v.opponents);
        // 7 rounds, 7 same-tier peers: at most one repeat each.
        assert.ok(v.partners >= 6, `seed ${seed} ${v.id}: ${v.partners}/7 same-tier partners in 7 rounds`);
        assert.equal(v.opponents, 7, `seed ${seed} ${v.id}: ${v.opponents}/7 same-tier opponents in 7 rounds`);
        assert.ok(v.maxPartnerRepeat <= 2, `seed ${seed} ${v.id}: partnered someone ${v.maxPartnerRepeat}×`);
      }
    }
    t.diagnostic(`worst player after 7 rounds: ${worstPartners}/7 unique same-tier partners, ${worstOpponents}/7 same-tier opponents`);
  });

  it('records which tiers were exhausted, and nothing is exhausted in round 1', () => {
    const ctx = { rng: seededRandom(5), now: 0, arrangeOptions: FAST };
    let s = start(roster(8, 8, 8), 6, ctx);
    assert.equal(open(s).arrangement?.exhaustedTiers, undefined);
    let first: number | undefined;
    for (let r = 1; r <= 14 && first === undefined; r++) {
      s = play(s, ctx);
      if ((open(s).arrangement?.exhaustedTiers ?? []).length > 0) first = open(s).roundNumber;
    }
    // 28 pairs per tier, 4 partnerships a round: at least 8 rounds before
    // every pair has partnered, so round 8 is the earliest exhaustion.
    assert.ok(first !== undefined && first >= 8, `first exhausted round ${first}`);
  });
});

// --- Test 2 ----------------------------------------------------------------------------

describe('Test 2: same-tier novelty exists (repeated partners in history)', () => {
  // 8 A + 4 B on 3 courts (exhaustive search). Every A pair has already
  // partnered once and A1+A2 three times, but some A opponent pairs are
  // unused: the old cost (repeats above composition) mixed A with B to
  // find fresh partners. Same-tier novelty remains, so courts stay pure.
  const ids = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'B1', 'B2', 'B3', 'B4'];
  const tierOf = (id: string) => id[0] as PlayerTier;
  const tiers = ids.map(tierOf);
  const isA = (i: number) => i < 8;
  const partner = symmetric(12, (i, j) => (isA(i) && isA(j) ? (i === 0 && j === 1 ? 3 : 1) : 0));
  const opponent = symmetric(12, (i, j) => (isA(i) && isA(j) && !(i < 4 && j >= 4) ? 1 : 0));
  const history = matrixHistory(partner, opponent);

  it('the regression case: pure courts even though cross-tier partners would be new', () => {
    assert.equal(sameTierNovelty(tiers, history).A.exhausted, false);
    for (let seed = 1; seed <= 10; seed++) {
      for (const method of ['exhaustive', 'local-search'] as const) {
        const result = arrangeMatches(ids, tierOf, history, seededRandom(seed), { method, timeBudgetMs: 200 });
        for (const q of result.courts) {
          const t = q.map((i) => tiers[i]);
          assert.ok(!isMixed(t), `${method} seed ${seed}: mixed court ${t.join('')}`);
        }
        // A1+A2 (3×) is never chosen again while other A partners exist.
        for (const q of result.courts) {
          for (const [x, y] of [[q[0], q[1]], [q[2], q[3]]]) assert.ok(!(Math.min(x, y) === 0 && Math.max(x, y) === 1), `${method} seed ${seed}: A1+A2 again`);
        }
        assert.deepEqual(result.cost, referenceBestCost(tiers, history), `${method} seed ${seed}`);
      }
    }
  });

  it('unused same-tier opponents are used even after partnerships have repeated', () => {
    // A1–A4 opposed only A1–A4, A5–A8 only A5–A8: the unused opponent pairs
    // are exactly the cross-group ones, so every pure A court should face
    // groups against each other (cost level [4] counts repeated opponents).
    const result = arrangeMatches(ids, tierOf, history, seededRandom(3), { method: 'exhaustive' });
    assert.equal(result.cost[COST.PROTECTED], 0);
    assert.equal(result.cost[COST.SAME_OPPONENT_REPEATS], 0, 'no repeated same-tier opponent when unused ones can be arranged');
  });

  it('once every same-tier pair has partnered and opposed, mixing for variety is allowed', () => {
    const allA = symmetric(12, (i, j) => (isA(i) && isA(j) ? 1 : 0));
    const allB = symmetric(12, (i, j) => (!isA(i) && !isA(j) ? 1 : 0));
    const both = symmetric(12, (i, j) => allA[i][j] + allB[i][j]);
    const exhaustedHistory = matrixHistory(both, both);
    const novelty = sameTierNovelty(tiers, exhaustedHistory);
    assert.equal(novelty.A.exhausted, true);
    assert.equal(novelty.B.exhausted, true);
    const result = arrangeMatches(ids, tierOf, exhaustedHistory, seededRandom(1), { method: 'exhaustive' });
    assert.deepEqual(result.cost, referenceBestCost(tiers, exhaustedHistory));
    assert.ok(result.courts.some((q) => isMixed(q.map((i) => tiers[i]))), 'with A and B exhausted, fresh cross-tier partners win');
  });

  it('a session round where history has repeats still keeps tiers separate', () => {
    const ctx = { rng: seededRandom(21), now: 0, arrangeOptions: FAST };
    let s = start(roster(8, 8, 8), 6, ctx);
    for (let r = 0; r < 5; r++) {
      s = play(s, ctx);
      assert.equal(mixedCourts(open(s)), 0, `round ${open(s).roundNumber}`);
    }
    const stats = computeTierStats(s.players, completed(s));
    const repeats = [...stats.values()].some((st) => Object.values(st.opponentHistory).some((n) => n > 1));
    assert.ok(repeats, 'by round 6 some same-tier opponents have repeated — and the round is still pure');
  });
});

// --- Test 3 ----------------------------------------------------------------------------

describe('Test 3: mixing required for maximum participation (6 A / 10 B / 8 C, 6 courts)', () => {
  it('all six courts, all 24 play, only the one A/B court the numbers require, never A/C', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const ctx = { rng: seededRandom(seed), now: 0, arrangeOptions: FAST };
      const players = roster(6, 10, 8);
      let s = start(players, 6, ctx);
      for (let r = 1; r <= 6; r++) {
        const round = open(s);
        assertAutoRound(round, players, 6);
        assert.equal(round.matches.length, 6);
        assert.equal(round.restingPlayerIds.length, 0);
        assert.deepEqual(sideMixing(round, 'A'), [1, 2], `seed ${seed} r${r}: AAAA + AABB`);
        assert.deepEqual(sideMixing(round, 'C'), [0, 0], `seed ${seed} r${r}: C courts stay pure`);
        s = play(s, ctx);
      }
    }
  });
});

// --- Test 4 ----------------------------------------------------------------------------

describe('Test 4: insufficient same-tier players (3 A / 9 B / 8 C, 5 courts)', () => {
  it('five courts; B completes the A court (one extra A/B court once A is exhausted); C courts stay pure; no A/C', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const ctx = { rng: seededRandom(seed), now: 0, arrangeOptions: FAST };
      const players = roster(3, 9, 8);
      let s = start(players, 5, ctx);
      for (let r = 1; r <= 5; r++) {
        const round = open(s);
        assertAutoRound(round, players, 5);
        assert.equal(round.matches.length, maxValidMatches(3, 9, 8, 5));
        assert.equal(round.matches.length, 5);
        // Three A players have three A pairs: once each has partnered and
        // opposed (round 4 at the earliest), A may take one more B court.
        if ((round.arrangement?.exhaustedTiers ?? []).includes('A')) assert.ok(sideMixing(round, 'A')[0] <= 2, `seed ${seed} r${r}: at most one extra A/B court`);
        else assert.deepEqual(sideMixing(round, 'A'), [1, 1], `seed ${seed} r${r}: AAAB`);
        assert.deepEqual(sideMixing(round, 'C'), [0, 0], `seed ${seed} r${r}: CCCC × 2`);
        s = play(s, ctx);
      }
    }
  });
});

// --- Test 5 ----------------------------------------------------------------------------

describe('Test 5: Tier B performance', () => {
  it('when mixing is required: higher B to the A court, lower B to the C court, mid B stays on B courts', () => {
    // 6 A / 8 B / 6 C on 5 courts: AAAA + AABB, BBBB, CCCC + CCBB.
    const players = roster(6, 8, 6);
    const lean = new Map([['B1', 1], ['B2', 1], ['B7', -1], ['B8', -1]]);
    for (let seed = 1; seed <= 8; seed++) {
      const round = generateTierRound({ players, rounds: [], numberOfCourts: 5, roundNumber: 1, rng: seededRandom(seed), leanOf: (id) => lean.get(id) ?? 0, arrangeOptions: FAST });
      const side = (id: string) => {
        const t = tiersOf(round, round.matches.find((m) => matchPlayerIds(m).includes(id))!);
        return t.includes('A') ? 'top' : t.includes('C') ? 'lower' : 'mid';
      };
      assert.deepEqual(['B1', 'B2'].map(side), ['top', 'top'], `seed ${seed}`);
      assert.deepEqual(['B7', 'B8'].map(side), ['lower', 'lower'], `seed ${seed}`);
      for (const id of ['B3', 'B4', 'B5', 'B6']) assert.equal(side(id), 'mid', `seed ${seed} ${id}`);
    }
  });

  it('performance never causes early mixing: with 8 / 8 / 8, a strong and a weak B stay on B courts', () => {
    const players = roster(8, 8, 8);
    for (let seed = 1; seed <= 8; seed++) {
      const round = generateTierRound({ players, rounds: [], numberOfCourts: 6, roundNumber: 1, rng: seededRandom(seed), leanOf: (id) => (id === 'B1' ? 1 : id === 'B2' ? -1 : 0), arrangeOptions: FAST });
      assert.equal(mixedCourts(round), 0, `seed ${seed}`);
      assert.equal(round.matches.length, 6);
    }
  });

  it('a scored session ranks B players and the next rounds lean that way, without changing tiers', (t) => {
    // 6 A / 8 B / 6 C: B1/B2 always win, B7/B8 always lose (Win/Loss Only).
    // Variety ranks above performance (spec priorities 6 and 7), so this is
    // a lean, not a fixed seat: checked as a direction over several seeds.
    const strong = new Set(['B1', 'B2']);
    const weak = new Set(['B7', 'B8']);
    const group = (id: string) => (strong.has(id) ? 'strong' : weak.has(id) ? 'weak' : 'mid');
    const seats = { strong: { top: 0, low: 0 }, mid: { top: 0, low: 0 }, weak: { top: 0, low: 0 } };
    const winner = (round: TierRound, i: number): 'A' | 'B' => {
      const m = round.matches[i];
      const score = (ids: readonly string[]) => ids.reduce((n, id) => n + (strong.has(id) ? 2 : weak.has(id) ? -2 : 0), 0);
      return score(m.teamAPlayerIds) >= score(m.teamBPlayerIds) ? 'A' : 'B';
    };
    for (let seed = 1; seed <= 6; seed++) {
      const ctx = { rng: seededRandom(70 + seed), now: 0, arrangeOptions: FAST };
      let s = start(roster(6, 8, 6), 5, ctx, 'win-loss-only');
      for (let r = 0; r < 6; r++) s = play(s, ctx, winner);
      for (let r = 0; r < 6; r++) {
        const round = open(s);
        for (const m of round.matches) {
          const tiers = tiersOf(round, m);
          for (const id of matchPlayerIds(m)) {
            if (round.playerTiers[id] !== 'B') continue;
            if (tiers.includes('A')) seats[group(id)].top++;
            if (tiers.includes('C')) seats[group(id)].low++;
          }
        }
        s = play(s, ctx, winner);
      }
      assert.ok(s.players.filter((p) => p.id.startsWith('B')).every((p) => p.tier === 'B'), 'tiers unchanged');
    }
    t.diagnostic(`over 36 rounds — A-court seats strong/mid/weak: ${seats.strong.top}/${seats.mid.top}/${seats.weak.top}; C-court seats: ${seats.strong.low}/${seats.mid.low}/${seats.weak.low} (2 strong, 4 mid, 2 weak players)`);
    assert.ok(seats.strong.top > seats.weak.top, 'strong B players take more A-court seats than weak ones');
    assert.ok(seats.weak.low > seats.strong.low, 'weak B players take more C-court seats than strong ones');
  });
});

// --- Test 6 ----------------------------------------------------------------------------

describe('Test 6: same-tier combination history (20+ rounds)', () => {
  it('history updates once per completed round; drafts, regenerations and manual changes count only once played', () => {
    const ctx = { rng: seededRandom(6), now: 0, arrangeOptions: FAST };
    const players = roster(8, 8, 8);
    let s = start(players, 6, ctx);
    for (let r = 1; r <= 20; r++) {
      const before = computeTierStats(s.players, completed(s));
      // Regenerate the draft three times: history must not move.
      for (let g = 0; g < 3; g++) s = ok(regenerateTierRound(s, open(s).id, ctx));
      // A manual swap inside the A courts (partners change) on even rounds.
      if (r % 2 === 0) {
        const m = open(s).matches.find((x) => tiersOf(open(s), x).every((t) => t === 'A'));
        if (m) s = ok(swapTierPlayers(s, open(s).id, m.teamAPlayerIds[1], m.teamBPlayerIds[0], ctx));
      }
      assert.deepEqual(computeTierStats(s.players, completed(s)), before, `r${r}: unplayed draft changed history`);
      const round = open(s);
      s = play(s, ctx);
      const after = computeTierStats(s.players, completed(s));
      // Exactly this round's encounters were added.
      for (const m of round.matches) {
        for (const [team, other] of [[m.teamAPlayerIds, m.teamBPlayerIds], [m.teamBPlayerIds, m.teamAPlayerIds]] as const) {
          for (const id of team) {
            const partner = team[0] === id ? team[1] : team[0];
            assert.equal((after.get(id)!.partnerHistory[partner] ?? 0) - (before.get(id)!.partnerHistory[partner] ?? 0), 1, `r${r} ${id}+${partner}`);
            for (const o of other) assert.equal((after.get(id)!.opponentHistory[o] ?? 0) - (before.get(id)!.opponentHistory[o] ?? 0), 1, `r${r} ${id} v ${o}`);
            assert.equal(after.get(id)!.roundsPlayed - before.get(id)!.roundsPlayed, 1);
          }
        }
      }
    }
    // Tier encounter counts add up to 1 partner and 2 opponents per game.
    for (const st of computeTierStats(s.players, completed(s)).values()) {
      const p = TIERS.reduce((n, t) => n + st.partnerTierCounts[t], 0);
      const o = TIERS.reduce((n, t) => n + st.opponentTierCounts[t], 0);
      assert.equal(p, st.roundsPlayed);
      assert.equal(o, 2 * st.roundsPlayed);
    }
  });

  it('new same-tier partners and opponents are prioritised across 20 rounds', (t) => {
    const ctx = { rng: seededRandom(60), now: 0, arrangeOptions: FAST };
    let s = start(roster(8, 8, 8), 6, ctx);
    const firstFullPartners: number[] = [];
    for (let r = 1; r <= 20; r++) {
      s = play(s, ctx);
      if (firstFullPartners.length === 0 && sameTierVariety(s).every((v) => v.partners === v.peers)) firstFullPartners.push(r);
    }
    const v = sameTierVariety(s);
    for (const x of v) {
      assert.equal(x.partners, x.peers, `${x.id}: partnered ${x.partners}/${x.peers} of their tier in 20 rounds`);
      assert.equal(x.opponents, x.peers, `${x.id}: opposed ${x.opponents}/${x.peers} of their tier in 20 rounds`);
    }
    t.diagnostic(`every player had partnered every same-tier peer by round ${firstFullPartners[0] ?? 'never'} (7 is the minimum)`);
  });
});

// --- Test 7 ----------------------------------------------------------------------------

describe('Test 7: availability, new players, tier changes and court count mid-session', () => {
  it('next round uses current settings; history intact; same-tier opportunities recalculated with new tiers', () => {
    const ctx = { rng: seededRandom(70), now: 0, arrangeOptions: FAST };
    let s = start(roster(8, 8, 8), 6, ctx);
    for (let r = 0; r < 3; r++) s = play(s, ctx);
    const historyBefore = computeTierStats(s.players, completed(s));

    // The open draft is discarded by regeneration after the changes.
    s = setTierPlayerAvailability(s, 'A1', false, ctx);
    s = setTierPlayerAvailability(s, 'C8', false, ctx);
    s = addTierPlayers(s, [{ name: 'Newbie', tier: 'B' }, { name: 'Late', tier: 'C' }], ctx);
    s = setTierPlayerTier(s, 'B1', 'A', ctx); // promoted: now A's same-tier peer
    s = setTierCourts(s, 5, ctx);
    s = ok(regenerateTierRound(s, open(s).id, ctx));
    let round = open(s);
    assertAutoRound(round, s.players, 5);
    const eligible = eligibleTierPlayers(s.players);
    const count = (tier: PlayerTier) => eligible.filter((p) => p.tier === tier).length;
    assert.equal(round.matches.length, maxValidMatches(count('A'), count('B'), count('C'), 5));
    assert.ok(!round.matches.flatMap(matchPlayerIds).includes('A1'), 'unavailable player not assigned');
    assert.ok(!round.restingPlayerIds.includes('A1'), 'unavailable is not a bye');
    // B1 now counts as Top: on an A court, and never with a C.
    const b1 = round.matches.find((m) => matchPlayerIds(m).includes('B1'));
    if (b1) assert.ok(matchPlayerIds(b1).every((id) => s.players.find((p) => p.id === id)!.tier !== 'C'));
    // Completed history is untouched by the changes.
    const historyAfter = computeTierStats(s.players, completed(s));
    for (const [id, st] of historyBefore) {
      assert.deepEqual(historyAfter.get(id)!.partnerHistory, st.partnerHistory, `${id} partners`);
      assert.deepEqual(historyAfter.get(id)!.opponentHistory, st.opponentHistory, `${id} opponents`);
    }
    // Same-tier novelty for A now includes B1's pairs with A players, judged
    // on B1's existing history (they were never on court with A players).
    const playingIds = round.matches.flatMap(matchPlayerIds);
    const tierNow = new Map(s.players.map((p) => [p.id, p.tier]));
    const novelty = sameTierNovelty(playingIds.map((id) => tierNow.get(id)!), historyFromStats(playingIds, historyAfter, completed(s).at(-1)!.roundNumber));
    if (playingIds.includes('B1')) assert.equal(novelty.A.exhausted, false);
    // Late arrivals play their first round.
    const newIds = s.players.filter((p) => p.name === 'Newbie' || p.name === 'Late').map((p) => p.id);
    for (const id of newIds) assert.ok(playingIds.includes(id), `${id} (late arrival) plays`);

    // Back again, more courts: max participation is still first.
    s = play(s, ctx);
    s = setTierPlayerAvailability(s, 'A1', true, ctx);
    s = setTierPlayerAvailability(s, 'C8', true, ctx);
    s = setTierCourts(s, 7, ctx);
    s = ok(regenerateTierRound(s, open(s).id, ctx));
    round = open(s);
    assertAutoRound(round, s.players, 7);
    const e2 = eligibleTierPlayers(s.players);
    const c2 = (tier: PlayerTier) => e2.filter((p) => p.tier === tier).length;
    assert.equal(round.matches.length, maxValidMatches(c2('A'), c2('B'), c2('C'), 7));
  });
});

// --- Test 8 ----------------------------------------------------------------------------

describe('Test 8: manual A/C overrides', () => {
  it('accepted, never reverted, saved identically for Current Round and All Rounds, and the next automatic round is strict again', () => {
    const ctx = { rng: seededRandom(80), now: 0, arrangeOptions: FAST };
    const players = roster(8, 8, 8);
    let s = start(players, 6, ctx);
    s = play(s, ctx);
    const round = open(s);
    const aCourt = round.matches.find((m) => tiersOf(round, m).every((t) => t === 'A'))!;
    const cCourt = round.matches.find((m) => tiersOf(round, m).every((t) => t === 'C'))!;
    // Partner an A with a C.
    s = ok(swapTierPlayers(s, round.id, aCourt.teamAPlayerIds[1], cCourt.teamAPlayerIds[0], ctx));
    const edited = open(s);
    const mixedAC = edited.matches.filter((m) => {
      const t = matchPlayerIds(m).map((id) => players.find((p) => p.id === id)!.tier);
      return t.includes('A') && t.includes('C');
    });
    assert.equal(mixedAC.length, 2);
    assert.ok(mixedAC.every((m) => m.manualOverride));
    assert.deepEqual(validateTierRound(edited, players, 6), [], 'manual A/C is not reported as a violation');

    // Saved state round-trips (refresh) and both views read the same round.
    const reloaded = normalizeTierSession(JSON.parse(JSON.stringify(s)));
    assert.deepEqual(openTierRound(reloaded), edited, 'Current Round after refresh');
    assert.deepEqual(reloaded.rounds.find((r) => r.id === edited.id), edited, 'All Rounds after refresh');

    // Starting and completing the round keeps the manual courts exactly.
    s = ok(startTierRound(reloaded, edited.id, ctx));
    assert.deepEqual(s.rounds.find((r) => r.id === edited.id)!.matches, edited.matches);
    s = ok(advanceTierRound(s, edited.id, { ...ctx, allowMissingResults: true }));
    const done = s.rounds.find((r) => r.id === edited.id)!;
    assert.deepEqual(done.matches, edited.matches, 'completed as edited');
    // The A–C partnership counts as history once played.
    const stats = computeTierStats(s.players, completed(s));
    const a = aCourt.teamAPlayerIds[0];
    const c = cCourt.teamAPlayerIds[0];
    assert.equal(stats.get(a)!.partnerHistory[c], 1);

    // Next automatic round: strict again.
    const next = open(s);
    assertAutoRound(next, players, 6);
    assert.equal(mixedCourts(next), 0);
  });
});

// --- Test 9 ----------------------------------------------------------------------------

describe('Test 9: No Bye exemptions', () => {
  it('feasible exemptions are honoured every round; same-tier preference does not override them', () => {
    // 9 A / 8 B / 8 C, 6 courts: one player must rest each round. A2, B3, C4
    // are exempt; resting rotates among the rest without repeats back to back.
    const ctx = { rng: seededRandom(90), now: 0, arrangeOptions: FAST };
    const players = roster(9, 8, 8, ['A2', 'B3', 'C4']);
    let s = start(players, 6, ctx);
    const rests = new Map<string, number>();
    let prev: string[] = [];
    for (let r = 1; r <= 12; r++) {
      const round = open(s);
      assertAutoRound(round, players, 6);
      assert.equal(round.matches.length, 6);
      for (const id of ['A2', 'B3', 'C4']) assert.ok(!round.restingPlayerIds.includes(id), `r${r}: ${id} rests`);
      for (const id of round.restingPlayerIds) {
        rests.set(id, (rests.get(id) ?? 0) + 1);
        assert.ok(!prev.includes(id), `r${r}: ${id} rests twice running`);
      }
      // 25 eligible: the min mixing given who plays.
      for (const side of ['A', 'C'] as const) if (!(round.arrangement?.exhaustedTiers ?? []).includes(side)) assert.deepEqual(sideMixing(round, side), sideMinimum(round, side), `r${r} ${side} side`);
      prev = round.restingPlayerIds;
      s = play(s, ctx);
    }
    assert.ok(Math.max(...rests.values()) <= 2, `rests spread: ${[...rests.entries()].map(([k, v]) => `${k}:${v}`).join(' ')}`);
  });

  it('impossible exemptions produce an organiser warning, not a broken schedule', () => {
    // 5 A all No Bye with only 1 court: at most 4 can play.
    const players = roster(5, 0, 3, ['A1', 'A2', 'A3', 'A4', 'A5']);
    assert.equal(noByeFeasibility(players, 1).ok, false);
    const result = startTierSession({ ...createTierSession({ numberOfCourts: 1 }), players }, { rng: seededRandom(1) });
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.reason, /No Bye|exempt|rest/i);
    // Generate anyway: still valid, exempt players rest only when unavoidable.
    const anyway = ok(startTierSession({ ...createTierSession({ numberOfCourts: 1 }), players }, { rng: seededRandom(1), allowExemptionRest: true }));
    assertAutoRound(open(anyway), players, 1);
  });

  it('turning No Bye on mid-session takes effect next round', () => {
    const ctx = { rng: seededRandom(91), now: 0, arrangeOptions: FAST };
    let s = start(roster(9, 8, 8), 6, ctx);
    s = play(s, ctx);
    const resting = open(s).restingPlayerIds[0];
    s = setTierPlayerNoBye(s, resting, true, ctx);
    s = ok(regenerateTierRound(s, open(s).id, ctx));
    assert.ok(!open(s).restingPlayerIds.includes(resting));
  });
});

// --- Test 10 ---------------------------------------------------------------------------

describe('Test 10: randomised property testing (seeded)', () => {
  it('random sessions 4–60 players / 1–10 courts: hard rules, max courts, exemptions, same-tier priority', (t) => {
    const master = seededRandom(424242);
    let rounds = 0;
    let lockedSides = 0;
    let slowest = 0;
    for (let trial = 0; trial < 60; trial++) {
      const rng = seededRandom(5000 + trial);
      const n = 4 + Math.floor(master() * 57);
      const courts = 1 + Math.floor(master() * 10);
      const w = [master(), master(), master()];
      const pick = (): PlayerTier => {
        const r = rng() * (w[0] + w[1] + w[2]);
        return r < w[0] ? 'A' : r < w[0] + w[1] ? 'B' : 'C';
      };
      let players: TierPlayer[] = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, tier: pick(), available: rng() > 0.1, ...(rng() < 0.1 ? { noByeExemption: true } : {}) }));
      if (eligibleTierPlayers(players).length < 4) continue;
      const ctx = { rng, now: 0, arrangeOptions: FAST, allowExemptionRest: true };
      const started = startTierSession({ ...createTierSession({ numberOfCourts: courts }), players }, ctx);
      if (!started.ok) continue;
      let s = started.session;
      for (let r = 0; r < 8; r++) {
        const round = open(s);
        players = s.players;
        const label = `trial ${trial} (seed ${5000 + trial}) r${round.roundNumber}`;
        assertAutoRound(round, players, courts, label);
        const eligible = eligibleTierPlayers(players);
        const cnt = (tier: PlayerTier) => eligible.filter((p) => p.tier === tier).length;
        if (!round.arrangement?.exemptionOverrideIds) {
          const floor = TIERS.map((x) => eligible.filter((p) => p.tier === x && p.noByeExemption).length) as [number, number, number];
          assert.equal(round.matches.length, maxValidMatchesWithFloor(cnt('A'), cnt('B'), cnt('C'), courts, floor), `${label}: max courts`);
          for (const p of eligible) if (p.noByeExemption) assert.ok(!round.restingPlayerIds.includes(p.id), `${label}: exempt rests`);
        } else {
          assert.equal(round.matches.length, maxValidMatches(cnt('A'), cnt('B'), cnt('C'), courts), `${label}: max courts (relaxed)`);
        }
        // Same-tier priority: on a side whose outer tier is not exhausted,
        // mixing is exactly the minimum the playing mix requires; while B is
        // not exhausted, each exhausted outer tier costs at most one B-only
        // court.
        const ex = round.arrangement?.exhaustedTiers ?? [];
        for (const side of ['A', 'C'] as const) {
          if (ex.includes(side)) continue;
          lockedSides++;
          assert.deepEqual(sideMixing(round, side), sideMinimum(round, side), `${label}: ${side} side mixed more than needed`);
        }
        const pa = playingCount(round, 'A');
        const pc = playingCount(round, 'C');
        if (!ex.includes('B')) {
          const pureB = round.matches.filter((m) => tiersOf(round, m).every((x) => x === 'B')).length;
          const allowance = (ex.includes('A') && pa > 0 ? 1 : 0) + (ex.includes('C') && pc > 0 ? 1 : 0);
          assert.ok(pureB >= round.matches.length - Math.ceil(pa / 4) - Math.ceil(pc / 4) - allowance, `${label}: B-only courts not preserved`);
        }
        if (ex.length === 0) {
          assert.equal(mixedCourts(round), minimumMixedCourts(pa, pc), `${label}: mixed courts`);
          assert.equal(bOnMixed(round), minimumTierMixing(pa, pc), `${label}: B on mixed courts`);
        }
        rounds++;
        // Random churn between rounds.
        if (rng() < 0.3) {
          const p = s.players[Math.floor(rng() * s.players.length)];
          s = setTierPlayerAvailability(s, p.id, !p.available, ctx);
        }
        if (rng() < 0.15) {
          const p = s.players[Math.floor(rng() * s.players.length)];
          s = setTierPlayerTier(s, p.id, TIERS[Math.floor(rng() * 3)], ctx);
        }
        const t0 = performance.now();
        const next = advanceTierRound(ok(startTierRound(s, round.id, ctx)), round.id, { ...ctx, allowMissingResults: true });
        slowest = Math.max(slowest, performance.now() - t0);
        if (!next.ok) break;
        s = next.session;
        if (!openTierRound(s)) {
          const g = generateNextTierRound(s, ctx);
          if (!g.ok) break;
          s = g.session;
        }
      }
    }
    t.diagnostic(`${rounds} random rounds checked (${lockedSides} locked-side checks); slowest Next Round ${slowest.toFixed(0)} ms`);
    assert.ok(rounds > 200);
  });

  it('small cases: engine (exhaustive and local search) equals the independent brute-force reference', () => {
    const rng = seededRandom(31337);
    let checked = 0;
    for (let trial = 0; trial < 40; trial++) {
      const n = trial % 2 === 0 ? 8 : 12;
      let tiers: PlayerTier[];
      do tiers = Array.from({ length: n }, () => TIERS[Math.floor(rng() * 3)]);
      while (maxValidMatches(...(TIERS.map((x) => tiers.filter((y) => y === x).length) as [number, number, number]), n / 4) < n / 4);
      // Histories from sparse to saturated, so locked and unlocked sides both occur.
      const density = [0, 0.3, 0.7, 1][trial % 4];
      const p = symmetric(n, () => (rng() < density ? 1 + Math.floor(rng() * 2) : 0));
      const o = symmetric(n, () => (rng() < density ? 1 + Math.floor(rng() * 2) : 0));
      const history = matrixHistory(p, o);
      const lean = tiers.map((x) => (x === 'B' ? Math.floor(rng() * 3) - 1 : 0));
      const expected = referenceBestCost(tiers, history, lean);
      const ids = tiers.map((_, i) => `p${i}`);
      for (const method of ['exhaustive', 'local-search'] as const) {
        const result = arrangeMatches(ids, (id) => tiers[Number(id.slice(1))], history, seededRandom(trial), { method, leanOf: (id) => lean[Number(id.slice(1))], timeBudgetMs: 1000 });
        assert.deepEqual(result.cost, expected, `trial ${trial} ${method} ${tiers.join('')}`);
      }
      checked++;
    }
    assert.equal(checked, 40);
  });

  it('performance: 60 players / 10 courts, 15 rounds — every Next Round within budget', (t) => {
    const ctx = { rng: seededRandom(606), now: 0 };
    let s = start(roster(20, 20, 20, ['A1', 'B1', 'C1']), 10, ctx);
    const times: number[] = [];
    for (let r = 0; r < 15; r++) {
      const t0 = performance.now();
      s = play(s, ctx);
      times.push(performance.now() - t0);
      assertAutoRound(open(s), s.players, 10);
    }
    times.sort((x, y) => x - y);
    t.diagnostic(`Next Round (default budget): median ${times[7].toFixed(0)} ms, max ${times[14].toFixed(0)} ms`);
    assert.ok(times[14] < 1500, `slowest ${times[14]} ms`);
  });
});
