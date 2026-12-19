// Tier-Based Pairings — same-tier priority, Tier B performance placement,
// No Bye exemptions and unrestricted manual overrides (spec Test Groups
// A–G). Randomised/stress coverage is in tierAdvancedProperty.test.ts.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PlayerTier, TierPlayer, TierRound, TierScoreMode, TierSession } from '../src/types';
import { noByeFeasibility } from '../src/utils/tierExemptions';
import {
  arrangeMatches,
  COST,
  computeTierStats,
  generateTierRound,
  isValidTierMix,
  matchPlayerIds,
  minimumTierMixing,
  validateTierRound,
  type PairHistory,
} from '../src/utils/tierPairings';
import { computeTierPerformance, performanceLean, tierBPerformanceRows } from '../src/utils/tierPerformance';
import {
  addTierPlayers,
  advanceTierRound,
  clearTierResult,
  createTierSession,
  endTierSession,
  generateNextTierRound,
  normalizeTierSession,
  openTierRound,
  openTierRoundIssues,
  recordTierResult,
  regenerateTierRound,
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

// --- fixtures --------------------------------------------------------------------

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

// Start + record a result on every match (winner picked by `winner`) + Next Round.
function play(s: TierSession, ctx: TierContext, winner?: (round: TierRound, matchIndex: number) => 'A' | 'B' | { scoreA: number; scoreB: number }): TierSession {
  const round = open(s);
  s = ok(startTierRound(s, round.id, ctx));
  if (winner && s.settings.scoreMode !== 'none') {
    open(s).matches.forEach((m, i) => {
      const w = winner(open(s), i);
      s = ok(recordTierResult(s, round.id, m.id, typeof w === 'string' ? { winner: w } : w, ctx));
    });
  }
  return ok(advanceTierRound(s, round.id, { ...ctx, allowMissingResults: true }));
}

const tierOfId = (id: string) => id[0] as PlayerTier;
const composition = (round: TierRound) => round.matches.map((m) => matchPlayerIds(m).map((id) => round.playerTiers[id]).sort().join('')).sort();
function mixing(round: TierRound): number {
  return round.matches.reduce((n, m) => {
    const t = matchPlayerIds(m).map((id) => round.playerTiers[id]);
    return n + (t.some((x) => x !== 'B') ? t.filter((x) => x === 'B').length : 0);
  }, 0);
}
function sideOf(round: TierRound, playerId: string): 'top' | 'mid' | 'lower' | 'rest' {
  const m = round.matches.find((x) => matchPlayerIds(x).includes(playerId));
  if (!m) return 'rest';
  const t = matchPlayerIds(m).map((id) => round.playerTiers[id]);
  return t.includes('A') ? 'top' : t.includes('C') ? 'lower' : 'mid';
}

// The automatic-round contract (spec Task 8): checked against the roster
// the round was generated from.
function assertAutoRound(round: TierRound, players: TierPlayer[], courts: number) {
  assert.deepEqual(validateTierRound(round, players, courts), [], `round ${round.roundNumber}`);
  const all = [...round.matches.flatMap(matchPlayerIds), ...round.restingPlayerIds];
  assert.equal(new Set(all).size, all.length, 'no duplicate players');
  const byId = new Map(players.map((p) => [p.id, p]));
  for (const m of round.matches) {
    assert.equal(m.manualOverride, undefined, 'automatic matches are not marked manual');
    assert.equal(new Set(matchPlayerIds(m)).size, 4);
    assert.ok(isValidTierMix(matchPlayerIds(m).map((id) => byId.get(id)!.tier)), 'no A/C automatic match');
    for (const id of matchPlayerIds(m)) assert.ok(byId.get(id)!.available && !byId.get(id)!.removed, 'no unavailable player');
  }
  assert.ok(round.matches.length <= courts);
  if (noByeFeasibility(players, courts).ok && !(round.arrangement?.exemptionOverrideIds?.length)) {
    for (const p of players) if (p.noByeExemption && p.available && !p.removed) assert.ok(!round.restingPlayerIds.includes(p.id), `${p.id} has No Bye but rests`);
  }
}

const NO_HISTORY: PairHistory = { partner: () => 0, opponent: () => 0, partnerLast: () => false, opponentLast: () => false };

// --- Group A: same-tier priority ------------------------------------------------------

describe('Group A: same-tier pairing priority', () => {
  it('Scenario 1: 8 A / 8 B / 8 C on 6 courts → two all-A, two all-B, two all-C courts', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const players = roster(8, 8, 8);
      const s = start(players, 6, { rng: seededRandom(seed), now: 0 });
      const round = open(s);
      assertAutoRound(round, players, 6);
      assert.equal(round.matches.length, 6);
      assert.deepEqual(composition(round), ['AAAA', 'AAAA', 'BBBB', 'BBBB', 'CCCC', 'CCCC'], `seed ${seed}`);
    }
  });

  it('Scenario 2: 6 A / 10 B / 8 C on 6 courts → six courts, B fills only the two A gaps', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const players = roster(6, 10, 8);
      const round = open(start(players, 6, { rng: seededRandom(seed), now: 0 }));
      assertAutoRound(round, players, 6);
      assert.equal(round.matches.length, 6, 'no empty court');
      assert.equal(round.restingPlayerIds.length, 0);
      assert.equal(mixing(round), 2, `seed ${seed}: ${composition(round)}`);
      assert.equal(composition(round).filter((c) => c === 'BBBB').length, 2);
      assert.equal(composition(round).filter((c) => c === 'CCCC').length, 2);
    }
  });

  it('Scenario 3: 2 A / 4 B / 6 C on 3 courts → three valid matches, minimum mixing', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const players = roster(2, 4, 6);
      const round = open(start(players, 3, { rng: seededRandom(seed), now: 0 }));
      assertAutoRound(round, players, 3);
      assert.equal(round.matches.length, 3);
      assert.equal(mixing(round), minimumTierMixing(2, 6));
      assert.deepEqual(composition(round), ['AABB', 'BBCC', 'CCCC']);
    }
  });

  // Regression (found in the browser check): 6 A / 6 B / 6 C on 4 courts, two
  // must rest. In round 1 everyone is equally due, so resting two C (or two
  // A) players and keeping 2 B on mixed courts is as fair as resting a B
  // and a C — which needed 5 B on mixed courts. Same-tier preference must
  // decide a genuine fairness tie instead of the random draw.
  it('when sit-out fairness is tied, the rest choice minimises tier mixing', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const players = roster(6, 6, 6);
      const round = open(start(players, 4, { rng: seededRandom(seed), now: 0 }));
      assertAutoRound(round, players, 4);
      assert.equal(round.matches.length, 4);
      assert.equal(mixing(round), 2, `seed ${seed}: ${composition(round)} resting ${round.restingPlayerIds}`);
    }
    // Fairness still comes first: someone who already rested is not rested
    // again just to reduce mixing.
    const ctx = { rng: seededRandom(3), now: 0 };
    let s = start(roster(6, 6, 6), 4, ctx);
    const firstRest = open(s).restingPlayerIds;
    s = play(s, ctx);
    for (const id of firstRest) assert.ok(!open(s).restingPlayerIds.includes(id), `${id} rested twice in a row`);
  });

  it('never trades a court for tier purity (non-greedy allocation)', () => {
    // 5 A need two Top-side courts (3 B complete them); spending a B on the
    // C court greedily would lose a court. Of the two ways to seat them,
    // AAAA + ABBB keeps one all-A court (AAAB + AABB has none), so it wins.
    const players = roster(5, 3, 4);
    const round = open(start(players, 3, { rng: seededRandom(3), now: 0 }));
    assert.equal(round.matches.length, 3);
    assert.deepEqual(composition(round), ['AAAA', 'ABBB', 'CCCC']);
    // 6 A / 10 B / 8 C with only 5 courts: still 5 full courts.
    const r2 = open(start(roster(6, 10, 8), 5, { rng: seededRandom(4), now: 0 }));
    assert.equal(r2.matches.length, 5);
  });

  it('first rounds reach the minimum possible tier mixing for unusual distributions (exhaustive and local search)', () => {
    const dists: [number, number, number, number][] = [
      [1, 7, 0, 2], [3, 1, 4, 2], [7, 2, 3, 3], [9, 14, 9, 8], [3, 21, 4, 7], [13, 2, 13, 7], [0, 6, 10, 4], [11, 5, 0, 4], [5, 13, 7, 6],
    ];
    for (const [a, b, c, courts] of dists) {
      for (let seed = 1; seed <= 6; seed++) {
        const players = roster(a, b, c);
        const round = generateTierRound({ players, rounds: [], numberOfCourts: courts, roundNumber: 1, rng: seededRandom(seed) });
        assertAutoRound(round, players, courts);
        const t = round.matches.flatMap(matchPlayerIds).map(tierOfId);
        const pa = t.filter((x) => x === 'A').length;
        const pc = t.filter((x) => x === 'C').length;
        assert.equal(mixing(round), minimumTierMixing(pa, pc), `${a}/${b}/${c} on ${courts}, seed ${seed}: ${composition(round)}`);
      }
    }
  });

  it('same-tier preference ranks below partner variety: it never adds a repeat partnership', () => {
    // Round 2 of an all-A + all-B session must not repeat a partner just to
    // keep courts pure when a fresh pure arrangement exists.
    const ctx = { rng: seededRandom(8), now: 0 };
    let s = start(roster(8, 8, 0), 4, ctx);
    s = play(s, ctx);
    const r2 = open(s);
    const stats = computeTierStats(s.players, s.rounds);
    for (const m of r2.matches) {
      for (const [x, y] of [m.teamAPlayerIds, m.teamBPlayerIds]) assert.equal(stats.get(x)!.partnerHistory[y] ?? 0, 0);
    }
    assert.equal(mixing(r2), 0);
  });
});

// --- Group B: Tier B performance ------------------------------------------------------

describe('Group B: Tier B performance', () => {
  it('deterministic placement: higher-performing B joins the A court, lower-performing B the C court', () => {
    // 3 A + 2 B + 3 C on 2 courts: one B must complete each side.
    const ids = ['A1', 'A2', 'A3', 'Bhi', 'Blo', 'C1', 'C2', 'C3'];
    const tier = (id: string) => id[0] as PlayerTier;
    const lean = (id: string) => (id === 'Bhi' ? 1 : id === 'Blo' ? -1 : 0);
    for (let seed = 1; seed <= 20; seed++) {
      for (const method of ['exhaustive', 'local-search'] as const) {
        const result = arrangeMatches(ids, tier, NO_HISTORY, seededRandom(seed), { leanOf: lean, method });
        const courtOf = (id: string) => result.courts.find((q) => q.map((i) => ids[i]).includes(id))!.map((i) => ids[i]);
        assert.ok(courtOf('Bhi').includes('A1'), `${method} seed ${seed}`);
        assert.ok(courtOf('Blo').includes('C1'), `${method} seed ${seed}`);
        assert.equal(result.cost[COST.B_PERFORMANCE], 0, 'performance cost is zero when everyone is on their side');
      }
    }
  });

  // Regression (found while checking the browser run): with a plain
  // distance, sending a higher-performing B to a Lower court cost the same
  // as sending a neutral B there and keeping the strong one on the all-B
  // court, so performance could not choose. The squared cost must.
  it('a higher-performing B is not the one sent to complete a Lower court', () => {
    // 4 A, 5 B (one higher-performing), 3 C on 3 courts: AAAA, BBBB, CCC+B.
    const players = roster(4, 5, 3);
    for (let seed = 1; seed <= 20; seed++) {
      const round = generateTierRound({ players, rounds: [], numberOfCourts: 3, roundNumber: 1, rng: seededRandom(seed), leanOf: (id) => (id === 'B1' ? 1 : 0) });
      assert.equal(sideOf(round, 'B1'), 'mid', `seed ${seed}`);
      const low = generateTierRound({ players, rounds: [], numberOfCourts: 3, roundNumber: 1, rng: seededRandom(seed), leanOf: (id) => (id === 'B1' ? -1 : 0) });
      assert.equal(sideOf(low, 'B1'), 'lower', `seed ${seed}: a lower-performing B is the one who completes it`);
    }
  });

  it('mid-performing B players tend to all-B courts; extremes fill the gaps', () => {
    // 6 A / 6 B / 4 C on 4 courts: Top side needs 2 B, one all-B court.
    const players = roster(6, 6, 4);
    const lean = new Map<string, number>([['B1', 1], ['B2', 1], ['B3', 0], ['B4', 0], ['B5', -1], ['B6', -1]]);
    for (let seed = 1; seed <= 10; seed++) {
      const round = generateTierRound({ players, rounds: [], numberOfCourts: 4, roundNumber: 1, rng: seededRandom(seed), leanOf: (id) => lean.get(id) ?? 0 });
      assert.equal(sideOf(round, 'B1'), 'top');
      assert.equal(sideOf(round, 'B2'), 'top');
      for (const id of ['B3', 'B4', 'B5', 'B6']) assert.equal(sideOf(round, id), 'mid', `${id} seed ${seed}`);
    }
    // 4 A / 6 B / 6 C on 4 courts: Lower side needs 2 B → the two low ones.
    const players2 = roster(4, 6, 6);
    for (let seed = 1; seed <= 10; seed++) {
      const round = generateTierRound({ players: players2, rounds: [], numberOfCourts: 4, roundNumber: 1, rng: seededRandom(seed), leanOf: (id) => lean.get(id) ?? 0 });
      assert.equal(sideOf(round, 'B5'), 'lower');
      assert.equal(sideOf(round, 'B6'), 'lower');
    }
  });

  it('performance never outranks same-tier composition or court count', () => {
    // 8 A / 4 B / 8 C, 5 courts: all pure. A "higher" B still stays on the B court.
    const players = roster(8, 4, 8);
    const round = generateTierRound({ players, rounds: [], numberOfCourts: 5, roundNumber: 1, rng: seededRandom(1), leanOf: (id) => (id === 'B1' ? 1 : id === 'B2' ? -1 : 0) });
    assert.equal(round.matches.length, 5);
    assert.equal(mixing(round), 0);
    assert.equal(sideOf(round, 'B1'), 'mid');
  });

  // The spec's Ben / Sarah / Kim example: Ben 5–1, Sarah 3–3, Kim 1–5, as
  // six completed rounds in which each of them plays one match against
  // neutral filler players (f1..f9), then the next round is generated.
  function benSarahKim(scoreMode: 'win-loss-only' | 'full-score') {
    const p = (id: string, tier: PlayerTier): TierPlayer => ({ id, name: id, tier, available: true });
    const players: TierPlayer[] = [
      p('ben', 'B'), p('sarah', 'B'), p('kim', 'B'),
      ...['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9'].map((id) => p(id, 'B')),
      ...roster(3, 0, 3),
    ];
    const wins: Record<string, boolean[]> = {
      ben: [true, true, true, false, true, true],
      sarah: [true, false, true, false, true, false],
      kim: [false, false, true, false, false, false],
    };
    const fill = [['f1', 'f2', 'f3'], ['f4', 'f5', 'f6'], ['f7', 'f8', 'f9']];
    const rounds: TierRound[] = [];
    for (let n = 0; n < 6; n++) {
      const matches = (['ben', 'sarah', 'kim'] as const).map((who, i) => {
        const [x, y, z] = fill[(i + n) % 3];
        const won = wins[who][n];
        const result = scoreMode === 'full-score'
          ? { recordingMode: 'full-score' as const, winner: won ? ('A' as const) : ('B' as const), scoreA: won ? 11 : 6, scoreB: won ? 6 : 11, recordedAt: 0 }
          : { recordingMode: 'win-loss-only' as const, winner: won ? ('A' as const) : ('B' as const), recordedAt: 0 };
        return { id: `m${n}${i}`, courtNumber: i + 1, teamAPlayerIds: [who, x] as [string, string], teamBPlayerIds: [y, z] as [string, string], result };
      });
      rounds.push({
        id: `r${n + 1}`, roundNumber: n + 1, status: 'completed', matches, restingPlayerIds: roster(3, 0, 3).map((x) => x.id),
        playerTiers: Object.fromEntries(players.map((x) => [x.id, x.tier])), courtsAtGeneration: 3, createdAt: 0, regenerationCount: 0, manuallyAdjusted: false,
      });
    }
    return { ...createTierSession({ numberOfCourts: 3, scoreMode }), started: true, players, rounds };
  }

  it('Win/Loss Only: Ben → higher, Sarah → mid, Kim → lower; the next round places them that way; tiers unchanged', () => {
    const s = benSarahKim('win-loss-only');
    const perf = computeTierPerformance(s.players, s.rounds, 'win-loss-only');
    const get = (id: string) => perf.get(id)!;
    assert.deepEqual([get('ben').wins, get('ben').losses, get('sarah').wins, get('kim').wins], [5, 1, 3, 1]);
    assert.equal(get('ben').band, 'higher');
    assert.equal(get('sarah').band, 'mid');
    assert.equal(get('kim').band, 'lower');
    assert.equal(get('ben').pointDiff, undefined, 'win/loss never invents points');
    const lean = performanceLean(perf, s.players);
    assert.deepEqual([lean.get('ben'), lean.get('sarah'), lean.get('kim')], [1, 0, -1]);
    const order = tierBPerformanceRows(perf, s.players).map((r) => r.playerId);
    assert.ok(order.indexOf('ben') < order.indexOf('sarah') && order.indexOf('sarah') < order.indexOf('kim'), order.join(','));
    // Next round: ben, sarah, kim, three new B players (no history), 3 A
    // and 3 C → 12 players on 3 courts: one B completes the A court, one
    // the C court, four on the all-B court. The fillers they played
    // against have gone home, so partner/opponent history (a higher
    // priority) is neutral and performance alone decides placement.
    const avail = [
      ...s.players.map((x) => (x.id.startsWith('f') ? { ...x, available: false } : x)),
      ...['g1', 'g2', 'g3'].map((id): TierPlayer => ({ id, name: id, tier: 'B', available: true })),
    ];
    const tally = { benTop: 0, kimLow: 0, sarahMid: 0 };
    for (let seed = 1; seed <= 30; seed++) {
      const next = ok(generateNextTierRound({ ...s, players: avail }, { rng: seededRandom(seed), now: 0 }));
      const round = open(next);
      assertAutoRound(round, avail, 3);
      if (sideOf(round, 'ben') === 'top') tally.benTop++;
      if (sideOf(round, 'kim') === 'lower') tally.kimLow++;
      if (sideOf(round, 'sarah') === 'mid') tally.sarahMid++;
    }
    assert.equal(tally.benTop, 30, JSON.stringify(tally));
    assert.equal(tally.kimLow, 30, JSON.stringify(tally));
    assert.equal(tally.sarahMid, 30, JSON.stringify(tally));
    for (const id of ['ben', 'sarah', 'kim']) assert.equal(s.players.find((x) => x.id === id)!.tier, 'B');
  });

  it('Full Score: uses points too, and bigger margins rate higher for the same record', () => {
    const s = benSarahKim('full-score');
    const perf = computeTierPerformance(s.players, s.rounds, 'full-score');
    assert.equal(perf.get('ben')!.band, 'higher');
    assert.equal(perf.get('kim')!.band, 'lower');
    assert.equal(perf.get('ben')!.pointDiff, 5 * 5 - 5);
    // Same 2–2 record, different margins.
    const mk = (id: string): TierPlayer => ({ id, name: id, tier: 'B', available: true });
    const players = [mk('x'), mk('y'), mk('o1'), mk('o2'), mk('o3'), mk('o4')];
    const round = (n: number, xWins: boolean, margin: number): TierRound => ({
      id: `r${n}`, roundNumber: n, status: 'completed', restingPlayerIds: [], playerTiers: {}, courtsAtGeneration: 2, createdAt: 0, regenerationCount: 0, manuallyAdjusted: false,
      matches: [
        { id: `m${n}a`, courtNumber: 1, teamAPlayerIds: ['x', 'o1'], teamBPlayerIds: ['o2', 'o3'], result: { recordingMode: 'full-score', winner: xWins ? 'A' : 'B', scoreA: xWins ? 11 : 11 - margin, scoreB: xWins ? 11 - margin : 11, recordedAt: 0 } },
        { id: `m${n}b`, courtNumber: 2, teamAPlayerIds: ['y', 'o4'], teamBPlayerIds: ['o1', 'o2'], result: { recordingMode: 'full-score', winner: xWins ? 'A' : 'B', scoreA: xWins ? 11 : 10, scoreB: xWins ? 10 : 11, recordedAt: 0 } },
      ],
    });
    const rounds = [round(1, true, 8), round(2, true, 8), round(3, false, 1), round(4, false, 1)];
    const p = computeTierPerformance(players, rounds, 'full-score');
    assert.equal(p.get('x')!.wins, p.get('y')!.wins);
    assert.ok(p.get('x')!.rating! > p.get('y')!.rating!, 'won big, lost close → higher rating');
  });

  it('No Scoring: every B player is neutral and placement ignores results', () => {
    const players = roster(3, 4, 3);
    const s = start(players, 2, { rng: seededRandom(2), now: 0 }, 'none');
    const perf = computeTierPerformance(s.players, s.rounds, 'none');
    for (const p of s.players) assert.equal(perf.get(p.id)!.band, 'unranked');
    assert.ok([...performanceLean(perf, s.players).values()].every((v) => v === null), 'No Scoring: no lean at all (unknown, not mid)');
  });

  it('few results stay neutral: 1–0 is unranked; one result never flips a band', () => {
    const mk = (id: string): TierPlayer => ({ id, name: id, tier: 'B', available: true });
    const players = ['p', 'q', 'r', 's'].map(mk);
    const r1: TierRound = {
      id: 'r1', roundNumber: 1, status: 'completed', restingPlayerIds: [], playerTiers: {}, courtsAtGeneration: 1, createdAt: 0, regenerationCount: 0, manuallyAdjusted: false,
      matches: [{ id: 'm', courtNumber: 1, teamAPlayerIds: ['p', 'q'], teamBPlayerIds: ['r', 's'], result: { recordingMode: 'win-loss-only', winner: 'A', recordedAt: 0 } }],
    };
    const perf = computeTierPerformance(players, [r1], 'win-loss-only');
    assert.equal(perf.get('p')!.band, 'unranked');
    assert.equal(perf.get('r')!.band, 'unranked');
    // 2–1 and 1–2 are still mid — a single result doesn't move anyone a band.
    const r = (n: number, winner: 'A' | 'B'): TierRound => ({ ...r1, id: `r${n}`, roundNumber: n, matches: [{ ...r1.matches[0], id: `m${n}`, result: { recordingMode: 'win-loss-only', winner, recordedAt: 0 } }] });
    const p3 = computeTierPerformance(players, [r1, r(2, 'B'), r(3, 'A')], 'win-loss-only');
    assert.equal(p3.get('p')!.band, 'mid');
    assert.equal(p3.get('r')!.band, 'mid');
  });

  it('ties rate identically; a late joiner starts unranked; a result correction updates performance', () => {
    const ctx = { rng: seededRandom(31), now: 0 };
    let s = start(roster(4, 4, 4), 3, ctx, 'win-loss-only');
    for (let r = 0; r < 3; r++) s = play(s, ctx, () => 'A');
    s = addTierPlayers(s, [{ name: 'Late', tier: 'B' }], ctx);
    let perf = computeTierPerformance(s.players, s.rounds, 'win-loss-only');
    const late = s.players.find((p) => p.name === 'Late')!;
    assert.equal(perf.get(late.id)!.band, 'unranked');
    assert.equal(perf.get(late.id)!.recordedGames, 0);
    // Players with identical records get identical ratings and bands.
    const groups = new Map<string, number[]>();
    for (const p of perf.values()) {
      if (p.recordedGames === 0) continue;
      const k = `${p.wins}-${p.losses}`;
      groups.set(k, [...(groups.get(k) ?? []), p.rating ?? -1]);
    }
    assert.ok([...groups.values()].some((g) => g.length >= 2), 'some records are tied');
    for (const [k, g] of groups) assert.ok(g.every((r) => r === g[0]), `tied record ${k} rated differently`);

    // Correct a completed result: performance follows the new result, not both.
    const r1 = completed(s)[0];
    const m = r1.matches[0];
    const winnerBefore = perf.get(m.teamAPlayerIds[0])!;
    s = ok(recordTierResult(s, r1.id, m.id, { winner: 'B' }, { ...ctx, correction: true }));
    perf = computeTierPerformance(s.players, s.rounds, 'win-loss-only');
    const after = perf.get(m.teamAPlayerIds[0])!;
    assert.equal(after.recordedGames, winnerBefore.recordedGames);
    assert.equal(after.wins, winnerBefore.wins - 1);
    assert.equal(after.losses, winnerBefore.losses + 1);
  });

  it('10+ scored rounds: bands follow results, hard rules always hold, tiers never change', () => {
    const ctx = { rng: seededRandom(77), now: 0 };
    const players = roster(6, 6, 6);
    let s = start(players, 4, ctx, 'win-loss-only');
    // B1 always wins, B6 always loses, everyone else alternates.
    const result = (round: TierRound, i: number): 'A' | 'B' => {
      const m = round.matches[i];
      if (matchPlayerIds(m).includes('B1')) return m.teamAPlayerIds.includes('B1') ? 'A' : 'B';
      if (matchPlayerIds(m).includes('B6')) return m.teamAPlayerIds.includes('B6') ? 'B' : 'A';
      return (round.roundNumber + i) % 2 === 0 ? 'A' : 'B';
    };
    for (let r = 0; r < 10; r++) s = play(s, ctx, result);
    const perf = computeTierPerformance(s.players, s.rounds, 'win-loss-only');
    assert.equal(perf.get('B1')!.band, 'higher');
    assert.equal(perf.get('B6')!.band, 'lower');
    // Where these two actually play after round 10 is decided mostly by
    // partner/opponent variety — the six B players have all met many times,
    // and that ranks above performance — so placement is asserted where
    // history is neutral (the Ben/Sarah/Kim test) and by the brute-force
    // reference; here the contract is: rules hold, tiers never change.
    for (let r = 0; r < 12; r++) {
      assertAutoRound(open(s), s.players, 4);
      s = play(s, ctx, result);
    }
    assert.ok(s.players.every((p) => p.tier === players.find((x) => x.id === p.id)!.tier), 'no tier was changed');
  });
});

// --- Group C: No Bye exemptions --------------------------------------------------------

describe('Group C: No Bye exemptions', () => {
  it('one and two exempt players play every round; the rest rotate fairly with no back-to-back byes', () => {
    const players = roster(10, 10, 10, ['A1', 'C7']);
    const ctx = { rng: seededRandom(5), now: 0 };
    let s = start(players, 6, ctx);
    for (let r = 0; r < 15; r++) {
      assertAutoRound(open(s), s.players, 6);
      s = play(s, ctx);
    }
    const stats = computeTierStats(s.players, s.rounds);
    assert.equal(stats.get('A1')!.roundsSatOut, 0);
    assert.equal(stats.get('C7')!.roundsSatOut, 0);
    const others = [...stats.values()].filter((st) => st.playerId !== 'A1' && st.playerId !== 'C7');
    const byes = others.map((st) => st.roundsSatOut);
    assert.ok(Math.max(...byes) - Math.min(...byes) <= 1, `bye spread ${byes}`);
    const done = completed(s);
    for (let i = 1; i < done.length; i++) for (const id of done[i].restingPlayerIds) assert.ok(!done[i - 1].restingPlayerIds.includes(id), `${id} rested twice in a row`);
  });

  it('everyone exempt with enough capacity: all play', () => {
    const players = roster(8, 8, 8, roster(8, 8, 8).map((p) => p.id));
    const round = open(start(players, 6, { rng: seededRandom(1), now: 0 }));
    assert.equal(round.restingPlayerIds.length, 0);
    assertAutoRound(round, players, 6);
  });

  it('more exempt players than playing spots: refused with a capacity explanation, then Generate Anyway', () => {
    const ids = roster(9, 8, 8).map((p) => p.id);
    const players = roster(9, 8, 8, ids); // 25 exempt, 24 spots
    const base = { ...createTierSession({ numberOfCourts: 6, scoreMode: 'none' }), players };
    const refused = startTierSession(base, { rng: seededRandom(1), now: 0 });
    assert.equal(refused.ok, false);
    if (refused.ok) return;
    assert.equal(refused.exemptionConflict?.kind, 'capacity');
    assert.equal(refused.exemptionConflict?.exemptIds.length, 25);
    assert.match(refused.reason, /25 available players have No Bye/);
    assert.match(refused.reason, /24 playing spots/);
    assert.ok(refused.exemptionConflict!.suggestions.some((x) => /Use at least 7 courts/.test(x)));
    // Organiser confirms: one exempt player rests, recorded on the round.
    const s = ok(startTierSession(base, { rng: seededRandom(1), now: 0, allowExemptionRest: true }));
    const round = open(s);
    assert.equal(round.matches.length, 6);
    assert.equal(round.arrangement?.exemptionOverrideIds?.length, 1);
    assert.deepEqual(round.arrangement?.exemptionOverrideIds, round.restingPlayerIds);
    assert.deepEqual(openTierRoundIssues(s), [], 'a confirmed override is not reported as a problem');
    assert.ok(s.events.some((e) => e.type === 'round-generated' && /No Bye not honoured/.test(e.message)));
  });

  it('tier mix makes exemptions impossible: refused with a tier explanation, no invalid schedule', () => {
    // 5 exempt A players and no B: they need two all-A/B courts.
    const players = roster(5, 0, 4, ['A1', 'A2', 'A3', 'A4', 'A5']);
    const check = noByeFeasibility(players, 2);
    assert.equal(check.ok, false);
    if (check.ok) return;
    assert.equal(check.conflict.kind, 'tier-mix');
    assert.match(check.conflict.message, /Top \(A\) and Lower \(C\)/);
    const res = startTierSession({ ...createTierSession({ numberOfCourts: 2, scoreMode: 'none' }), players }, { rng: seededRandom(1) });
    assert.equal(res.ok, false);
    // Adding three B players makes it possible.
    const fixed = [...players, ...roster(0, 3, 0)];
    assert.equal(noByeFeasibility(fixed, 2).ok, true);
    const round = open(start(fixed, 2, { rng: seededRandom(1), now: 0 }));
    for (const id of ['A1', 'A2', 'A3', 'A4', 'A5']) assert.ok(!round.restingPlayerIds.includes(id));
    assertAutoRound(round, fixed, 2);
  });

  it('Next Round never resolves a conflict silently: the round completes, no new round, organiser told why', () => {
    const ctx = { rng: seededRandom(4), now: 0 };
    let s = start(roster(4, 4, 0), 1, ctx);
    // Five No Bye players for one court (four spots) — impossible.
    for (const id of ['A1', 'A2', 'B1', 'B2', 'B3']) s = setTierPlayerNoBye(s, id, true, ctx);
    const round = open(s);
    s = ok(startTierRound(s, round.id, ctx));
    const res = advanceTierRound(s, round.id, ctx);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(openTierRound(res.session), undefined, 'no round generated');
    assert.equal(completed(res.session).length, 1);
    assert.match(res.message ?? '', /No Bye/);
    const gen = generateNextTierRound(res.session, ctx);
    assert.equal(gen.ok, false);
    if (!gen.ok) assert.equal(gen.exemptionConflict?.kind, 'capacity');
  });

  it('unavailable exempt player is not forced on; setting is kept and applies again on return', () => {
    const ctx = { rng: seededRandom(6), now: 0 };
    let s = start(roster(4, 6, 4, ['B1']), 3, ctx);
    s = play(s, ctx);
    s = setTierPlayerAvailability(s, 'B1', false, ctx);
    s = play(s, ctx); // round generated before the change still had B1; next one excludes them
    const r3 = open(s);
    assert.ok(!r3.matches.flatMap(matchPlayerIds).includes('B1'), 'not forced onto a court');
    assert.ok(!r3.restingPlayerIds.includes('B1'), 'not counted as resting');
    assert.equal(s.players.find((p) => p.id === 'B1')!.noByeExemption, true);
    s = setTierPlayerAvailability(s, 'B1', true, ctx);
    s = play(s, ctx);
    for (let r = 0; r < 4; r++) {
      assert.ok(open(s).matches.flatMap(matchPlayerIds).includes('B1'));
      s = play(s, ctx);
    }
  });

  it('enabled and disabled mid-session; a draft resting an exempt player is flagged until regenerated', () => {
    const ctx = { rng: seededRandom(9), now: 0 };
    let s = start(roster(0, 14, 0), 3, ctx); // 2 rest each round
    const resting = open(s).restingPlayerIds[0];
    s = setTierPlayerNoBye(s, resting, true, ctx);
    assert.ok(openTierRoundIssues(s).some((i) => /No Bye on but/.test(i)));
    assert.equal(open(s).restingPlayerIds.includes(resting), true, 'the open round is never rewritten');
    s = ok(regenerateTierRound(s, open(s).id, ctx));
    assert.ok(!open(s).restingPlayerIds.includes(resting));
    for (let r = 0; r < 6; r++) {
      assert.ok(!open(s).restingPlayerIds.includes(resting));
      s = play(s, ctx);
    }
    s = setTierPlayerNoBye(s, resting, false, ctx);
    let rested = false;
    for (let r = 0; r < 8 && !rested; r++) {
      rested = open(s).restingPlayerIds.includes(resting);
      s = play(s, ctx);
    }
    assert.ok(rested, 'after turning it off they rotate again');
    assert.ok(s.events.some((e) => e.type === 'no-bye-changed'));
  });

  it('survives a reload (JSON round trip) and older saves without the field load as off', () => {
    const ctx = { rng: seededRandom(2), now: 0 };
    const s = start(roster(4, 4, 4, ['C2']), 3, ctx);
    const reloaded = normalizeTierSession(JSON.parse(JSON.stringify(s)));
    assert.equal(reloaded.players.find((p) => p.id === 'C2')!.noByeExemption, true);
    assert.equal(reloaded.players.find((p) => p.id === 'C1')!.noByeExemption, undefined);
    const legacy = JSON.parse(JSON.stringify(s));
    for (const p of legacy.players) delete p.noByeExemption;
    assert.ok(normalizeTierSession(legacy).players.every((p) => p.noByeExemption === undefined));
    const junk = JSON.parse(JSON.stringify(s));
    junk.players[0].noByeExemption = 'yes';
    assert.equal(normalizeTierSession(junk).players[0].noByeExemption, undefined);
  });
});

// --- Group D: manual overrides ----------------------------------------------------------

describe('Group D: unrestricted manual overrides', () => {
  // Court 1: Thai/Alex (A) vs Ben/John (A) — Court 2: Sarah/Kim (C) vs David/Matt (C)
  // Resting: Bea (B), Ann (A, No Bye), Cid (C). Not in the round: Lou (B, arrived late).
  function rally(status: TierRound['status'] = 'draft'): TierSession {
    const p = (id: string, tier: PlayerTier, extra: Partial<TierPlayer> = {}): TierPlayer => ({ id, name: id[0].toUpperCase() + id.slice(1), tier, available: true, ...extra });
    const players = [
      p('thai', 'A'), p('alex', 'A'), p('ben', 'A'), p('john', 'A'), p('ann', 'A', { noByeExemption: true }),
      p('sarah', 'C'), p('kim', 'C'), p('david', 'C'), p('matt', 'C'), p('cid', 'C'),
      p('bea', 'B'), p('lou', 'B'),
    ];
    const round: TierRound = {
      id: 'r1', roundNumber: 1, status, courtsAtGeneration: 2, createdAt: 0, regenerationCount: 0, manuallyAdjusted: false,
      matches: [
        { id: 'm1', courtNumber: 1, physicalCourt: 3, teamAPlayerIds: ['thai', 'alex'], teamBPlayerIds: ['ben', 'john'] },
        { id: 'm2', courtNumber: 2, physicalCourt: 6, teamAPlayerIds: ['sarah', 'kim'], teamBPlayerIds: ['david', 'matt'] },
      ],
      restingPlayerIds: ['bea', 'ann', 'cid'],
      playerTiers: Object.fromEntries(players.filter((x) => x.id !== 'lou').map((x) => [x.id, x.tier])),
    };
    return { ...createTierSession({ courtNumbers: [3, 6], scoreMode: 'win-loss-only' }), started: true, players, rounds: [round] };
  }
  const r = (s: TierSession) => open(s);
  function assertStructure(s: TierSession) {
    const round = r(s);
    const all = [...round.matches.flatMap(matchPlayerIds), ...round.restingPlayerIds];
    assert.equal(new Set(all).size, all.length, 'no duplicate assignment');
    for (const m of round.matches) assert.equal(new Set(matchPlayerIds(m)).size, 4);
    assert.deepEqual(validateTierRound(round, s.players, s.settings.numberOfCourts), []);
  }

  it('1–3: A↔A, A↔B and A↔C swaps all succeed', () => {
    for (const [x, y] of [['alex', 'ben'], ['alex', 'bea'], ['alex', 'kim']]) {
      const s = ok(swapTierPlayers(rally(), 'r1', x, y));
      assertStructure(s);
      assert.ok(r(s).manuallyAdjusted);
    }
  });

  it('4: Thai (A) partners Sarah (C) — accepted, flagged in the preview, never reverted', () => {
    const res = swapTierPlayers(rally(), 'r1', 'alex', 'sarah');
    const s = ok(res);
    const m1 = r(s).matches[0];
    assert.deepEqual(m1.teamAPlayerIds, ['thai', 'sarah']);
    assert.equal(m1.manualOverride, true);
    assert.equal(r(s).matches[1].manualOverride, true);
    assert.ok(s.events.at(-1)!.message.includes('mix Top (A) and Lower (C)'));
    assertStructure(s);
    // No warnings for the organiser's own A/C court, on reload or otherwise.
    assert.ok(!openTierRoundIssues(s).some((i) => /mixes Top/.test(i)));
    const reloaded = normalizeTierSession(JSON.parse(JSON.stringify(s)));
    assert.deepEqual(r(reloaded).matches, r(s).matches);
    // Starting the round and recording results leaves it exactly as set.
    let t = ok(startTierRound(s, 'r1'));
    t = ok(recordTierResult(t, 'r1', 'm1', { winner: 'A' }));
    assert.deepEqual(r(t).matches[0].teamAPlayerIds, ['thai', 'sarah']);
  });

  it('5–7: court-to-court, same-court and court-to-bye', () => {
    const cc = ok(swapTierPlayers(rally(), 'r1', 'john', 'matt'));
    assert.deepEqual(r(cc).matches[0].teamBPlayerIds, ['ben', 'matt']);
    assert.deepEqual(r(cc).matches[1].teamBPlayerIds, ['david', 'john']);
    const same = ok(swapTierPlayers(rally(), 'r1', 'alex', 'ben'));
    assert.deepEqual(r(same).matches[0].teamAPlayerIds, ['thai', 'ben']);
    assert.deepEqual(r(same).matches[0].teamBPlayerIds, ['alex', 'john']);
    const bye = ok(swapTierPlayers(rally(), 'r1', 'kim', 'bea'));
    assert.ok(r(bye).restingPlayerIds.includes('kim'));
    assert.deepEqual(r(bye).matches[1].teamAPlayerIds, ['sarah', 'bea']);
    for (const s of [cc, same, bye]) assertStructure(s);
  });

  it('direct replacement: a late arrival takes a court spot; the replaced player sits out', () => {
    const s = ok(swapTierPlayers(rally(), 'r1', 'lou', 'john'));
    assert.deepEqual(r(s).matches[0].teamBPlayerIds, ['ben', 'lou']);
    assert.ok(r(s).restingPlayerIds.includes('john'));
    assertStructure(s);
    // Replacing someone who has left (unavailable): they leave the round, not counted as a bye.
    let t = setTierPlayerAvailability(rally(), 'john', false);
    t = ok(swapTierPlayers(t, 'r1', 'john', 'lou'));
    assert.ok(!r(t).restingPlayerIds.includes('john'));
    assert.ok(!r(t).matches.flatMap(matchPlayerIds).includes('john'));
    // An unavailable player can't be brought in.
    const u = setTierPlayerAvailability(rally(), 'lou', false);
    assert.equal(swapTierPlayers(u, 'r1', 'lou', 'john').ok, false);
  });

  it('8: resting a No Bye player needs confirmation; the setting survives for later rounds', () => {
    const unconfirmed = swapTierPlayers(rally(), 'r1', 'ann', 'alex');
    assert.equal(unconfirmed.ok, true, 'moving Ann ONTO a court needs no confirmation');
    // Moving an exempt player who is on a court to rest:
    let s = ok(swapTierPlayers(rally(), 'r1', 'ann', 'alex')); // Ann plays, Alex rests
    const res = swapTierPlayers(s, 'r1', 'ann', 'bea');
    assert.equal(res.ok, false);
    assert.deepEqual('needsExemptConfirmation' in res ? res.needsExemptConfirmation : undefined, ['ann']);
    s = ok(swapTierPlayers(s, 'r1', 'ann', 'bea', { confirmRestExempt: true }));
    assert.ok(r(s).restingPlayerIds.includes('ann'));
    assert.deepEqual(r(s).manualRestIds, ['ann']);
    assert.ok(!openTierRoundIssues(s).some((i) => /No Bye/.test(i)), 'a confirmed rest is not flagged');
    assert.equal(s.players.find((p) => p.id === 'ann')!.noByeExemption, true);
    // Next automatic round: Ann plays again.
    const ctx = { rng: seededRandom(3), now: 0 };
    s = ok(startTierRound(s, 'r1', ctx));
    s = ok(advanceTierRound(s, 'r1', { ...ctx, allowMissingResults: true }));
    assert.ok(r(s).matches.flatMap(matchPlayerIds).includes('ann'));
  });

  it('9: a tier change after an override does not undo it or raise A/C warnings on it', () => {
    let s = ok(swapTierPlayers(rally(), 'r1', 'alex', 'sarah'));
    s = setTierPlayerTier(s, 'thai', 'C');
    s = setTierPlayerTier(s, 'kim', 'A');
    assert.deepEqual(r(s).matches[0].teamAPlayerIds, ['thai', 'sarah']);
    assert.ok(!openTierRoundIssues(s).some((i) => /mixes Top/.test(i)));
    assert.ok(openTierRoundIssues(s).some((i) => /Tier changed/.test(i)), 'the tier change itself is still shown');
  });

  it('completed rounds and recorded results are protected', () => {
    let s = ok(startTierRound(rally(), 'r1'));
    s = ok(recordTierResult(s, 'r1', 'm1', { winner: 'A' }));
    const res = swapTierPlayers(s, 'r1', 'alex', 'sarah');
    assert.equal(res.ok, false);
    if (!res.ok) assert.match(res.reason, /already has a result/);
    s = ok(clearTierResult(s, 'r1', 'm1'));
    assert.equal(swapTierPlayers(s, 'r1', 'alex', 'sarah').ok, true, 'after clearing it the swap is allowed');
    const done = { ...s, rounds: s.rounds.map((x) => ({ ...x, status: 'completed' as const })) };
    assert.equal(swapTierPlayers(done, 'r1', 'alex', 'sarah').ok, false);
  });

  it('played manual pairings count once in history; future automatic rounds follow the rules again', () => {
    const ctx = { rng: seededRandom(12), now: 0 };
    let s = ok(swapTierPlayers(rally(), 'r1', 'alex', 'sarah'));
    s = ok(startTierRound(s, 'r1', ctx));
    s = ok(advanceTierRound(s, 'r1', { ...ctx, allowMissingResults: true }));
    s = ok(advanceTierRound(s, 'r1', { ...ctx, allowMissingResults: true })); // repeat click: harmless
    const stats = computeTierStats(s.players, s.rounds);
    assert.equal(stats.get('thai')!.partnerHistory.sarah, 1);
    assert.equal(stats.get('sarah')!.partnerHistory.thai, 1);
    assert.equal(completed(s).length, 1);
    for (let i = 0; i < 4; i++) {
      assertAutoRound(r(s), s.players, 2);
      s = ok(advanceTierRound(ok(startTierRound(s, r(s).id, ctx)), r(s).id, { ...ctx, allowMissingResults: true }));
    }
  });

  it('regenerating a manually adjusted unplayed round discards the overrides (and says so); nothing leaks into history', () => {
    const ctx = { rng: seededRandom(13), now: 0 };
    let s = ok(swapTierPlayers(rally(), 'r1', 'alex', 'sarah'));
    s = ok(regenerateTierRound(s, 'r1', ctx));
    assert.ok(r(s).matches.every((m) => !m.manualOverride));
    assert.equal(r(s).manuallyAdjusted, false);
    assert.match(s.events.at(-1)!.message, /Manual changes were discarded/);
    const stats = computeTierStats(s.players, s.rounds);
    assert.equal(stats.get('thai')!.partnerHistory.sarah, undefined);
  });
});

// --- Group E: fairness and rotation with No Bye --------------------------------------------

describe('Group E: 30 rounds, 30 players, 6 courts, mixed tiers, 3 No Bye players', () => {
  it('max courts, fair byes, accurate history, no double counting after regeneration', () => {
    const exempt = ['A2', 'B5', 'C9'];
    const players = roster(9, 11, 10, exempt);
    const ctx = { rng: seededRandom(30), now: 0 };
    let s = start(players, 6, ctx);
    for (let i = 0; i < 30; i++) {
      if (i % 5 === 2) s = ok(regenerateTierRound(s, open(s).id, ctx));
      const round = open(s);
      assertAutoRound(round, s.players, 6);
      assert.equal(round.matches.length, 6, 'all six courts every round');
      s = play(s, ctx);
    }
    const done = completed(s);
    assert.equal(done.length, 30);
    assert.equal(new Set(s.rounds.map((x) => x.roundNumber)).size, s.rounds.length, 'no duplicate rounds');
    const stats = computeTierStats(s.players, s.rounds);
    for (const id of exempt) assert.equal(stats.get(id)!.roundsSatOut, 0, id);
    const byes = [...stats.values()].filter((st) => !exempt.includes(st.playerId)).map((st) => st.roundsSatOut);
    assert.ok(Math.max(...byes) - Math.min(...byes) <= 1, `bye spread ${Math.min(...byes)}–${Math.max(...byes)}`);
    for (let i = 1; i < done.length; i++) for (const id of done[i].restingPlayerIds) assert.ok(!done[i - 1].restingPlayerIds.includes(id), `${id} back-to-back byes`);
    // Independent recount of history from the completed rounds.
    const partner = new Map<string, number>();
    const opp = new Map<string, number>();
    const key = (x: string, y: string) => `${x}|${y}`;
    for (const round of done) {
      for (const m of round.matches) {
        for (const [team, other] of [[m.teamAPlayerIds, m.teamBPlayerIds], [m.teamBPlayerIds, m.teamAPlayerIds]]) {
          partner.set(key(team[0], team[1]), (partner.get(key(team[0], team[1])) ?? 0) + 1);
          partner.set(key(team[1], team[0]), (partner.get(key(team[1], team[0])) ?? 0) + 1);
          for (const x of team) for (const y of other) opp.set(key(x, y), (opp.get(key(x, y)) ?? 0) + 1);
        }
      }
    }
    for (const st of stats.values()) {
      for (const [y, n] of Object.entries(st.partnerHistory)) assert.equal(n, partner.get(key(st.playerId, y)));
      for (const [y, n] of Object.entries(st.opponentHistory)) assert.equal(n, opp.get(key(st.playerId, y)));
    }
    const totalPartnerships = [...stats.values()].reduce((n, st) => n + Object.values(st.partnerHistory).reduce((a, b) => a + b, 0), 0) / 2;
    assert.equal(totalPartnerships, 30 * 6 * 2, 'two partnerships per match, regenerations never counted');
    // No back-to-back partners at all over 30 rounds.
    for (let i = 1; i < done.length; i++) {
      const prev = new Set(done[i - 1].matches.flatMap((m) => [m.teamAPlayerIds, m.teamBPlayerIds].map((t) => [...t].sort().join('+'))));
      for (const m of done[i].matches) for (const t of [m.teamAPlayerIds, m.teamBPlayerIds]) assert.ok(!prev.has([...t].sort().join('+')), `round ${done[i].roundNumber} repeats a partnership from the round before`);
    }
  });
});

// --- Group F: results and rankings ----------------------------------------------------------

describe('Group F: results, rankings and performance together', () => {
  it('missing results are not zeros; clearing and editing update performance; tiers never change; winner stays correct', () => {
    const ctx = { rng: seededRandom(40), now: 0 };
    let s = start(roster(4, 4, 4), 3, ctx, 'full-score');
    // Round 1: record only the first match.
    const round = open(s);
    s = ok(startTierRound(s, round.id, ctx));
    s = ok(recordTierResult(s, round.id, round.matches[0].id, { scoreA: 11, scoreB: 3 }, ctx));
    const blocked = advanceTierRound(s, round.id, ctx);
    assert.equal(blocked.ok, false, 'asks before completing with missing results');
    s = ok(advanceTierRound(s, round.id, { ...ctx, allowMissingResults: true }));
    let perf = computeTierPerformance(s.players, s.rounds, 'full-score');
    const unrecorded = round.matches[1].teamAPlayerIds[0];
    assert.equal(perf.get(unrecorded)!.recordedGames, 0, 'unrecorded match counts as nothing');
    assert.equal(perf.get(unrecorded)!.winPct, null);
    // Clear the one result: back to no results at all.
    s = ok(clearTierResult(s, round.id, round.matches[0].id, { ...ctx, correction: true }));
    perf = computeTierPerformance(s.players, s.rounds, 'full-score');
    assert.ok([...perf.values()].every((p) => p.recordedGames === 0));
    // Play on and end the session.
    for (let i = 0; i < 4; i++) s = play(s, ctx, (_round, k) => (k % 2 === 0 ? { scoreA: 11, scoreB: 6 } : { scoreA: 9, scoreB: 11 }));
    const ended = ok(endTierSession(s, { ...ctx, allowMissingResults: true }));
    assert.ok(ended.finalStandings!.winnerIds.length >= 1);
    const top = ended.finalStandings!.standings.filter((x) => x.rank === 1);
    assert.deepEqual(top.map((x) => x.playerId).sort(), [...ended.finalStandings!.winnerIds].sort());
    assert.deepEqual(ended.players.map((p) => p.tier), s.players.map((p) => p.tier));
  });
});

// --- Group G: round state and persistence ---------------------------------------------------

describe('Group G: round lifecycle and persistence', () => {
  it('generate → override → reload → complete → next: overrides kept, no duplicates, history once', () => {
    const ctx = { rng: seededRandom(50), now: 0 };
    let s = start(roster(4, 4, 4, ['B1']), 3, ctx, 'win-loss-only');
    const round = open(s);
    const a = round.matches[0].teamAPlayerIds[0];
    const c = round.matches.find((m) => matchPlayerIds(m).some((id) => id.startsWith('C')))!.teamBPlayerIds[0];
    s = ok(swapTierPlayers(s, round.id, a, c, ctx));
    const manualCourts = JSON.stringify(open(s).matches);
    s = normalizeTierSession(JSON.parse(JSON.stringify(s)));
    assert.equal(JSON.stringify(open(s).matches), manualCourts, 'reload keeps the override');
    s = setTierPlayerTier(s, 'B2', 'A', ctx);
    s = setTierPlayerAvailability(s, 'C4', false, ctx);
    s = setTierPlayerNoBye(s, 'B3', true, ctx);
    assert.equal(JSON.stringify(open(s).matches), manualCourts, 'live roster changes never rewrite it');
    s = ok(startTierRound(s, open(s).id, ctx));
    for (const m of open(s).matches) s = ok(recordTierResult(s, open(s).id, m.id, { winner: 'A' }, ctx));
    s = ok(advanceTierRound(s, round.id, ctx));
    s = normalizeTierSession(JSON.parse(JSON.stringify(s)));
    const playedManual = completed(s)[0];
    assert.equal(JSON.stringify(playedManual.matches.map((m) => [m.teamAPlayerIds, m.teamBPlayerIds, m.manualOverride])), JSON.stringify(JSON.parse(manualCourts).map((m: TierRound['matches'][number]) => [m.teamAPlayerIds, m.teamBPlayerIds, m.manualOverride])));
    assertAutoRound(open(s), s.players, 3);
    assert.equal(s.rounds.length, 2);
    assert.equal(new Set(s.rounds.map((x) => x.id)).size, 2);
    const stats = computeTierStats(s.players, s.rounds);
    assert.equal(stats.get(a)!.roundsPlayed, 1);
  });
});
