// Tier-Based Pairings — No Bye / Always Play feasibility (pure). Before any
// automatic round is generated, this checks that every available No Bye
// player can actually be seated: enough playing spots (numerical capacity)
// AND a valid court mix with them all on court (Top (A) and Lower (C)
// players never share an automatic match). It uses the engine's own exact
// court-count search, so "feasible" here means the engine will honour every
// exemption, and "infeasible" means no valid automatic round can.
import type { PlayerTier, TierPlayer } from '../types';
import { eligibleTierPlayers, maxValidMatches, maxValidMatchesWithFloor, TIERS, type TierFloor } from './tierPairings';

export type NoByeConflictKind = 'capacity' | 'tier-mix';

export interface NoByeConflict {
  kind: NoByeConflictKind;
  // The available No Bye players who cannot all be honoured.
  exemptIds: string[];
  // Playing spots this round could offer at most (4 × courts that can be
  // filled from the available players), ignoring exemptions.
  playingSpots: number;
  courts: number;
  // Organiser-facing explanation of why.
  message: string;
  // What would fix it, for the UI.
  suggestions: string[];
}

export type NoByeCheck =
  | { ok: true; exemptIds: string[]; maxMatches: number; unconstrainedMaxMatches: number }
  | { ok: false; conflict: NoByeConflict };

function names(players: TierPlayer[]): string {
  const list = players.map((p) => p.name);
  return list.length <= 2 ? list.join(' and ') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

export function noByeFeasibility(players: TierPlayer[], courts: number): NoByeCheck {
  const eligible = eligibleTierPlayers(players);
  const exempt = eligible.filter((p) => p.noByeExemption);
  const count = (list: TierPlayer[], tier: PlayerTier) => list.filter((p) => p.tier === tier).length;
  const [a, b, c] = TIERS.map((t) => count(eligible, t));
  const floor = TIERS.map((t) => count(exempt, t)) as TierFloor;
  const unconstrained = maxValidMatches(a, b, c, courts);
  if (exempt.length === 0) return { ok: true, exemptIds: [], maxMatches: unconstrained, unconstrainedMaxMatches: unconstrained };
  const withFloor = maxValidMatchesWithFloor(a, b, c, courts, floor);
  if (withFloor > 0) return { ok: true, exemptIds: exempt.map((p) => p.id), maxMatches: withFloor, unconstrainedMaxMatches: unconstrained };

  const spots = 4 * unconstrained;
  const courtWord = (n: number) => `${n} court${n === 1 ? '' : 's'}`;
  const who = names(exempt);
  if (exempt.length > spots) {
    const needCourts = Math.ceil(exempt.length / 4);
    return {
      ok: false,
      conflict: {
        kind: 'capacity',
        exemptIds: exempt.map((p) => p.id),
        playingSpots: spots,
        courts: unconstrained,
        message: `${exempt.length} available players have No Bye turned on (${who}), but this round has only ${spots} playing spot${spots === 1 ? '' : 's'} (${courtWord(unconstrained)}). At least ${exempt.length - spots} of them would have to sit out.`,
        suggestions: [
          `Turn off No Bye for at least ${exempt.length - spots} of them.`,
          courts < needCourts ? `Use at least ${courtWord(needCourts)} (currently ${courtWord(courts)}).` : 'Mark more players available so more courts can be filled.',
          'Or generate anyway and rest some No Bye players this round only.',
        ],
      },
    };
  }
  // Enough spots, but not in a valid mix: the exempt A and C players need
  // separate courts, and there aren't enough courts or same-side players
  // (A/B for Top courts, C/B for Lower courts) to complete them.
  const topCourts = Math.ceil(floor[0] / 4);
  const lowCourts = Math.ceil(floor[2] / 4);
  const detail =
    topCourts + lowCourts > courts
      ? `the No Bye Top (A) players need ${courtWord(topCourts)} and the No Bye Lower (C) players need ${courtWord(lowCourts)} of their own, but only ${courtWord(courts)} ${courts === 1 ? 'is' : 'are'} in use`
      : 'there are not enough Top/Inbetween or Lower/Inbetween players available to complete their courts without putting Top (A) and Lower (C) players in the same match';
  return {
    ok: false,
    conflict: {
      kind: 'tier-mix',
      exemptIds: exempt.map((p) => p.id),
      playingSpots: spots,
      courts: unconstrained,
      message: `No valid round can include every No Bye player (${who}): ${detail}.`,
      suggestions: [
        'Turn off No Bye for some of these players.',
        topCourts + lowCourts > courts ? `Use at least ${courtWord(topCourts + lowCourts)}.` : 'Mark more Inbetween (B) players available, or change a tier.',
        'Or generate anyway and rest some No Bye players this round only, or set the courts by hand with swaps.',
      ],
    },
  };
}
