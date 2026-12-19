import { useEffect, useMemo, useRef, useState } from 'react';
import type { PlayerTier, TierPlayer, TierPlayerStats, TierRound, TierScoreMode } from '../types';
import { useLocalStorage } from '../hooks/useLocalStorage';
import type { ResultInput } from '../utils/tierLeaderboard';
import { matchCourtLabel, planTierSwap, tierLabel, validateTierRound } from '../utils/tierPairings';
import { scoreModeLabel, type TierResult } from '../utils/tierSession';
import type { NoByeCheck } from '../utils/tierExemptions';
import { TierNoByeConflict } from './TierNoByeConflict';
import { TierCourtCard, TierPill } from './TierCourtCard';
import { CourtNumberChangeControl } from './CourtNumberChangeControl';
import { TierScoreModePicker } from './TierScoreModePicker';
import { TierResultEntry } from './TierResultEntry';

// Why a round may mix more than court count needs: an exhausted Top (A) or
// Lower (C) tier opens its own side to Inbetween players (see COST in
// tierPairings.ts). Inbetween being exhausted alone opens nothing.
function exhaustedNote(tiers: PlayerTier[] | undefined): string {
  if (!tiers || tiers.length === 0) return '';
  const sides = [tiers.includes('A') && 'Top / Inbetween', tiers.includes('C') && 'Lower / Inbetween'].filter(Boolean);
  return ` Every same-tier pairing already played in ${tiers.map(tierLabel).join(', ')}${sides.length > 0 ? ` — ${sides.join(' and ')} courts may mix for variety` : ''}.`;
}

interface TierPairingsRoundsPageProps {
  round: TierRound | undefined;
  players: TierPlayer[];
  stats: Map<string, TierPlayerStats>;
  numberOfCourts: number;
  issues: string[];
  scoreMode: TierScoreMode;
  courtNumbers: number[];
  ended: boolean;
  onStartRound: (roundId: string) => TierResult;
  onNextRound: (roundId: string, allowMissingResults?: boolean) => TierResult;
  onRecordResult: (roundId: string, matchId: string, input: ResultInput, correction: boolean) => TierResult;
  onClearResult: (roundId: string, matchId: string, correction: boolean) => TierResult;
  onEndSession: (allowMissingResults?: boolean) => TierResult;
  onSetScoreMode: (mode: TierScoreMode) => TierResult;
  onSetCourtNumbers: (courtNumbers: number[], applyToOpen: boolean) => TierResult;
  onShowLeaderboard: () => void;
  onRegenerate: (roundId: string, allowActive: boolean, allowExemptionRest?: boolean) => TierResult;
  onSwap: (roundId: string, a: string, b: string, confirmRestExempt?: boolean) => TierResult;
  onGenerateNext: (allowExemptionRest?: boolean) => TierResult;
  onSetNoBye: (id: string, on: boolean) => void;
  noByeCheck: NoByeCheck;
  // Available players who are not in the open round (direct replacement).
  notInRound: TierPlayer[];
  onManagePlayers: () => void;
  onFlash: (messages: string[]) => void;
}

const ROUND_ACTION_GUARD_MS = 800;

function statusLabel(round: TierRound): string {
  return round.status === 'draft' ? 'Draft — not started' : round.status === 'active' ? 'In play' : 'Completed';
}

// Current Round: large court cards (tier beside every name), who's sitting
// out with their sit-out counts, and the round controls. Reads the saved
// round as-is — nothing is generated for display.
//
// Manual override: tap a name (court, sitting out, or not in this round),
// tap a second name, check the preview, Confirm. The organiser's choice
// wins over every automatic rule (an A/C court is allowed and flagged in
// the preview); only data integrity is enforced — an unavailable player,
// a court with a recorded result or a completed round is refused before
// confirming. Resting a No Bye player asks for confirmation first.
export function TierPairingsRoundsPage(props: TierPairingsRoundsPageProps) {
  const { round, players, stats, numberOfCourts, issues, scoreMode } = props;
  // The selection is tied to the round it was made in, so Next Round /
  // Regenerate (a new key) clears a half-made swap without an effect.
  const roundKey = round ? `${round.id}:${round.regenerationCount}:${round.status}` : '';
  const [selection, setSelection] = useState<{ key: string; ids: string[] }>({ key: roundKey, ids: [] });
  const selected = selection.key === roundKey ? selection.ids : [];
  const setSelected = (update: string[] | ((prev: string[]) => string[])) =>
    setSelection((prev) => {
      const prevIds = prev.key === roundKey ? prev.ids : [];
      return { key: roundKey, ids: typeof update === 'function' ? update(prevIds) : update };
    });
  const [largeDisplay, setLargeDisplay] = useLocalStorage<boolean>('pickleball-tourney:tier:largeDisplay', false);
  // Round actions swap places on screen (Start Round becomes Next Round,
  // Next Round becomes the new round's Start Round), so a fast double-click
  // would trigger the second action by accident. Ignore round actions for a
  // moment after one runs.
  const lastRoundAction = useRef(0);
  function guarded(action: () => void) {
    const t = Date.now();
    if (t - lastRoundAction.current < ROUND_ACTION_GUARD_MS) return;
    lastRoundAction.current = t;
    action();
  }
  const playersById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelection((prev) => ({ ...prev, ids: [] }));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (props.ended) {
    return (
      <section className="card">
        <h2>Session Ended</h2>
        <p className="hint">This session is finished and read-only. All completed rounds and results are kept in All Rounds.</p>
        <button type="button" className="cta-button" onClick={props.onShowLeaderboard}>
          View Final Results
        </button>
      </section>
    );
  }

  if (!round) {
    const check = props.noByeCheck;
    return (
      <section className="card">
        <h2>Current Round</h2>
        <p className="empty-state">No round is open.</p>
        {!check.ok ? (
          <TierNoByeConflict
            conflict={check.conflict}
            players={players}
            action="next"
            onTurnOff={(id) => props.onSetNoBye(id, false)}
            onGenerateAnyway={() => {
              const result = props.onGenerateNext(true);
              if (!result.ok) props.onFlash([result.reason]);
            }}
            onManagePlayers={props.onManagePlayers}
          />
        ) : (
          <button
            type="button"
            className="cta-button"
            onClick={() => {
              const result = props.onGenerateNext(false);
              if (!result.ok) props.onFlash([result.reason]);
            }}
          >
            Generate Next Round
          </button>
        )}
      </section>
    );
  }
  const openRound = round;

  const preview = selected.length === 2 ? planTierSwap(openRound, selected[0], selected[1], players) : null;
  const liveTier = (id: string) => playersById.get(id)?.tier ?? openRound.playerTiers[id] ?? 'B';
  const roundIssues = validateTierRound(openRound, players, numberOfCourts);
  const invalidCourts = new Set(
    openRound.matches
      .filter((m) => {
        const label = matchCourtLabel(m);
        return roundIssues.some((i) => i.startsWith(`${label} `) || i.includes(`${label}.`));
      })
      .map((m) => m.id),
  );
  const scoring = scoreMode !== 'none';
  const recorded = openRound.matches.filter((m) => m.result).length;
  const info = openRound.arrangement;

  function pick(id: string) {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 2) return [id];
      return [...prev, id];
    });
  }

  function report(result: TierResult, success?: string) {
    if (!result.ok) props.onFlash([result.reason]);
    else if (result.message) props.onFlash([result.message]);
    else if (success) props.onFlash([success]);
  }

  function handleRegenerate(allowExemptionRest = false) {
    const isActive = openRound.status === 'active';
    const manualNote = openRound.manuallyAdjusted ? ' Your manual changes to this round will be discarded.' : '';
    if (isActive && !window.confirm(`Round ${openRound.roundNumber} has already started. Regenerate it anyway? Players will need to move to new courts.${manualNote}`)) return;
    if (!isActive && openRound.manuallyAdjusted && !window.confirm(`This round has manual changes. Regenerating discards them and builds a new automatic round. Continue?`)) return;
    report(props.onRegenerate(openRound.id, isActive, allowExemptionRest), `Round ${openRound.roundNumber} regenerated.`);
  }

  // Next Round / End Session with unrecorded matches: ask, then carry on
  // with those matches left unrecorded (never counted as a loss).
  // Returns whether the action went ahead.
  function withMissingCheck(run: (allowMissing: boolean) => TierResult, what: string): boolean {
    const first = run(false);
    if (first.ok || first.missingResults === undefined) {
      report(first);
      return first.ok;
    }
    const n = first.missingResults;
    if (!window.confirm(`${n} match${n === 1 ? ' has' : 'es have'} no result. ${what} anyway? ${n === 1 ? 'It stays' : 'They stay'} unrecorded — not counted as a loss.`)) return false;
    const second = run(true);
    report(second);
    return second.ok;
  }

  function handleEndSession() {
    if (!window.confirm('End this session? The final leaderboard will be shown and the session becomes read-only.')) return;
    if (withMissingCheck((allow) => props.onEndSession(allow), 'End the session')) props.onShowLeaderboard();
  }

  function handleScoreMode(mode: TierScoreMode) {
    if (mode === scoreMode) return;
    if (!window.confirm(`Switch score recording to ${scoreModeLabel(mode)}? Results already recorded are kept.`)) return;
    report(props.onSetScoreMode(mode));
  }

  function handleConfirmSwap() {
    if (!preview?.ok) return;
    let confirmRest = false;
    if (preview.restsExempt.length > 0) {
      const who = preview.restsExempt.map(nameOf).join(', ');
      if (
        !window.confirm(
          `${who} ${preview.restsExempt.length === 1 ? 'has' : 'have'} No Bye turned on. Rest ${preview.restsExempt.length === 1 ? 'them' : 'them all'} this round anyway? The No Bye setting stays on for later rounds.`,
        )
      ) {
        return;
      }
      confirmRest = true;
    }
    const result = props.onSwap(openRound.id, selected[0], selected[1], confirmRest);
    report(result);
    if (result.ok) setSelected([]);
  }

  const restingSorted = [...openRound.restingPlayerIds].sort((a, b) => (playersById.get(a)?.name ?? '').localeCompare(playersById.get(b)?.name ?? ''));
  const exemptRested = new Set([...(openRound.manualRestIds ?? []), ...(info?.exemptionOverrideIds ?? [])]);
  const nameOf = (id: string) => playersById.get(id)?.name ?? 'Unknown';

  return (
    <div className={largeDisplay ? 'tier-round-page large-display' : 'tier-round-page'}>
      <section className="card">
        <div className="section-heading-row">
          <h2>
            Round {openRound.roundNumber}{' '}
            <span className={openRound.status === 'active' ? 'mode-badge social' : 'mode-badge tournament'}>{statusLabel(openRound)}</span>
          </h2>
          <div className="tier-round-actions">
            {openRound.status === 'draft' ? (
              <button type="button" className="cta-button" onClick={() => guarded(() => report(props.onStartRound(openRound.id)))}>
                Start Round
              </button>
            ) : (
              <button
                type="button"
                className="cta-button tier-next-button"
                onClick={() => guarded(() => withMissingCheck((allow) => props.onNextRound(openRound.id, allow), 'Move to the next round'))}
              >
                Next Round
              </button>
            )}
            <button type="button" className="secondary" onClick={() => guarded(handleRegenerate)}>
              Regenerate Round
            </button>
            <button type="button" className="secondary" onClick={() => setLargeDisplay(!largeDisplay)} aria-pressed={largeDisplay}>
              {largeDisplay ? 'Normal view' : 'Big screen'}
            </button>
          </div>
        </div>

        {info && (
          <p className="hint">
            {openRound.matches.length} of {numberOfCourts} court{numberOfCourts === 1 ? '' : 's'} in use
            {openRound.matches.length > 0 && ` (${openRound.matches.map(matchCourtLabel).join(', ')})`}
            {info.tierLimitedSitOuts > 0
              ? ` — the most the A/C rule allows (${info.tierLimitedSitOuts} extra sit out${info.tierLimitedSitOuts === 1 ? 's' : ''} because of tier mix).`
              : openRound.matches.length < numberOfCourts
                ? ' — not enough players for more.'
                : '.'}{' '}
            {info.method === 'exhaustive' ? 'Pairings: best of every arrangement.' : 'Pairings: best found by search.'}
            {exhaustedNote(info.exhaustedTiers)}
            {openRound.regenerationCount > 0 && ` Regenerated ${openRound.regenerationCount}×.`}
            {openRound.manuallyAdjusted && ' Includes manual changes (marked Manual) — they are kept until you regenerate.'}
          </p>
        )}
        {info?.exemptionOverrideIds && info.exemptionOverrideIds.length > 0 && (
          <p className="hint tier-override-note">
            No Bye not honoured this round (you chose to generate anyway): {info.exemptionOverrideIds.map(nameOf).join(', ')}.
          </p>
        )}
        {openRound.status === 'draft' && !props.noByeCheck.ok && (
          <TierNoByeConflict
            conflict={props.noByeCheck.conflict}
            players={players}
            action="regenerate"
            onTurnOff={(id) => props.onSetNoBye(id, false)}
            onGenerateAnyway={() => guarded(() => handleRegenerate(true))}
            onManagePlayers={props.onManagePlayers}
          />
        )}
        {scoring && (
          <p className={recorded < openRound.matches.length && openRound.status === 'active' ? 'hint tier-results-progress pending' : 'hint tier-results-progress'}>
            Scoring: {scoreModeLabel(scoreMode)} —{' '}
            {openRound.status === 'draft'
              ? 'start the round to record results.'
              : `${recorded} of ${openRound.matches.length} results recorded.`}
          </p>
        )}

        {issues.length > 0 && (
          <div className="session-adjustment-notice tier-issues" role="alert">
            <div>
              {issues.map((issue) => (
                <p key={issue} className="hint">
                  {issue}
                </p>
              ))}
              <p className="hint">
                {openRound.status === 'draft'
                  ? 'Regenerate Round to apply the latest players, tiers and courts, or swap players by tapping names.'
                  : 'The round in play is not changed automatically — swap players, or regenerate if needed.'}
              </p>
            </div>
          </div>
        )}

        <p className="hint tier-swap-hint">
          {selected.length === 0 && 'Tap two players (on a court, sitting out, or not in this round) to swap or replace them. Your changes override the automatic tier rules.'}
          {selected.length === 1 && `Selected ${nameOf(selected[0])} — tap another player to swap with. Esc to cancel.`}
        </p>

        {preview && (
          <div className={preview.ok ? 'tier-swap-preview' : 'tier-swap-preview invalid'} role="status">
            {preview.ok ? (
              <>
                <p className="tier-swap-summary">
                  {preview.kind === 'replace' ? 'Replace' : 'Swap'} {preview.summary}
                </p>
                {preview.overrides.length > 0 && (
                  <div className="tier-override-list">
                    {preview.overrides.map((line) => (
                      <p key={line} className="hint">
                        Manual override: {line}
                      </p>
                    ))}
                  </div>
                )}
                <div className="tier-swap-diff">
                  <div>
                    <strong>Before</strong>
                    {preview.before.map((line) => (
                      <p key={line} className="hint">
                        {line}
                      </p>
                    ))}
                  </div>
                  <div>
                    <strong>After</strong>
                    {preview.after.map((line) => (
                      <p key={line} className="hint">
                        {line}
                      </p>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p className="hint error">{preview.reason}</p>
            )}
            <div className="tier-swap-actions">
              {preview.ok && (
                <button type="button" className="cta-button" onClick={handleConfirmSwap}>
                  Confirm {preview.kind === 'replace' ? 'Replacement' : 'Swap'}
                </button>
              )}
              <button type="button" className="secondary" onClick={() => setSelected([])}>
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="tier-court-grid">
          {openRound.matches.map((match) => (
            <TierCourtCard
              key={match.id}
              match={match}
              playersById={playersById}
              tierOf={liveTier}
              onPlayerClick={pick}
              selectedIds={selected}
              invalid={invalidCourts.has(match.id)}
              needsResult={scoring && openRound.status === 'active' && !match.result}
              footer={
                openRound.status === 'active' && (scoring || match.result) ? (
                  <TierResultEntry
                    key={`${match.id}:${match.result?.recordedAt ?? 'none'}:${scoreMode}`}
                    match={match}
                    scoreMode={scoreMode}
                    nameOf={nameOf}
                    locked={false}
                    onRecord={(input, correction) => props.onRecordResult(openRound.id, match.id, input, correction)}
                    onClear={(correction) => props.onClearResult(openRound.id, match.id, correction)}
                  />
                ) : undefined
              }
            />
          ))}
        </div>

        <h3 className="tier-sitting-heading">Sitting Out ({restingSorted.length})</h3>
        {restingSorted.length === 0 ? (
          <p className="empty-state">Everyone available is playing this round.</p>
        ) : (
          <ul className="tier-resting-list">
            {restingSorted.map((id) => {
              const s = stats.get(id);
              const runIfRested = (s?.consecutiveSitOuts ?? 0) + 1;
              return (
                <li key={id}>
                  <button
                    type="button"
                    className={selected.includes(id) ? 'tier-resting-chip selected' : 'tier-resting-chip'}
                    onClick={() => pick(id)}
                    aria-pressed={selected.includes(id)}
                  >
                    <span className="tier-player-name">{nameOf(id)}</span>
                    <TierPill tier={liveTier(id)} />
                    {playersById.get(id)?.noByeExemption && (
                      <span className="tier-round-flag tier-nobye-flag">{exemptRested.has(id) ? 'No Bye · rested by you' : 'No Bye'}</span>
                    )}
                    <span className="tier-resting-meta">
                      Sat out {s?.roundsSatOut ?? 0}× before
                      {runIfRested > 1 && <strong className="tier-consecutive"> · {runIfRested} in a row</strong>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {props.notInRound.length > 0 && (
          <>
            <h3 className="tier-sitting-heading">Not in this round ({props.notInRound.length})</h3>
            <p className="hint">Available but not assigned (e.g. arrived late). Tap one, then a player on a court, to replace them.</p>
            <ul className="tier-resting-list">
              {props.notInRound.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={selected.includes(p.id) ? 'tier-resting-chip tier-absent-chip selected' : 'tier-resting-chip tier-absent-chip'}
                    onClick={() => pick(p.id)}
                    aria-pressed={selected.includes(p.id)}
                  >
                    <span className="tier-player-name">{p.name}</span>
                    <TierPill tier={p.tier} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="card tier-controls">
        <h2>Session Controls</h2>
        <TierScoreModePicker value={scoreMode} onChange={handleScoreMode} />
        <CourtNumberChangeControl
          courtNumbers={props.courtNumbers}
          currentRoundQuestion={(countChanged) =>
            openRound.status === 'active' && !countChanged
              ? `Also move Round ${openRound.roundNumber} (in play) to the new courts? Players stay in the same matches.`
              : null
          }
          onApply={(nums, applyToOpen) => report(props.onSetCourtNumbers(nums, applyToOpen))}
        />
        <p className="hint">
          A draft round moves to the new courts straight away; a different number of courts applies from the next
          generated round (or Regenerate Round). Completed rounds keep their courts.
        </p>
        <div className="tier-controls-row">
          <button type="button" className="secondary" onClick={props.onManagePlayers}>
            Manage Players, Tiers & Availability
          </button>
          <button type="button" className="secondary" onClick={props.onShowLeaderboard}>
            Leaderboard
          </button>
          {/* Not guarded: it never takes another button's place, and it confirms first. */}
          <button type="button" className="danger tier-end-session" onClick={handleEndSession}>
            End Session
          </button>
        </div>
      </section>
    </div>
  );
}
