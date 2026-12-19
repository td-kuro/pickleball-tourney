import type { TierPlayer, TierScoreMode } from '../types';
import { BAND_LABELS, tierBPerformanceRows, type PerformanceBand, type TierPerformance } from '../utils/tierPerformance';
import { TierPill } from './TierCourtCard';

const BAND_ICON: Record<PerformanceBand, string> = { higher: '▲', mid: '●', lower: '▼', unranked: '–' };
const BAND_LEAN: Record<PerformanceBand, string> = {
  higher: 'More likely on Top-side courts',
  mid: 'More likely on Inbetween courts',
  lower: 'More likely on Lower-side courts',
  unranked: 'Neutral — not enough results yet',
};

function pct(v: number | null): string {
  return v === null ? '—' : `${Math.round(v * 1000) / 10}%`;
}

// Tier B (Inbetween) performance as the pairing engine sees it. Indicators
// are a placement hint, deliberately styled unlike tier pills: a player's
// tier only changes when the organiser changes it.
export function TierPerformanceTable({ players, performance, scoreMode }: { players: TierPlayer[]; performance: Map<string, TierPerformance>; scoreMode: TierScoreMode }) {
  const rows = tierBPerformanceRows(performance, players);
  return (
    <section className="card">
      <h2>Tier B Performance</h2>
      <p className="hint">
        {scoreMode === 'none'
          ? 'No Scoring: no results are recorded, so every Inbetween (B) player is treated as neutral. Same-tier preference and fair rotation still apply.'
          : 'From completed rounds. Higher-performing B players lean towards Top-side courts and lower-performing ones towards Lower-side courts — a soft preference used only after court count, fair sit-outs, partner/opponent variety and same-tier courts. It never changes anyone’s tier.'}
      </p>
      {rows.length === 0 ? (
        <p className="empty-state">No Inbetween (B) players.</p>
      ) : (
        <div className="tier-table-wrap">
          <table className="tier-stats-table tier-perf-table">
            <thead>
              <tr>
                <th>Player</th>
                <th>Tier</th>
                <th>Games</th>
                <th>W–L</th>
                <th>Win %</th>
                {scoreMode === 'full-score' && <th>Diff</th>}
                <th>Performance</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.playerId}>
                  <td>{r.name}</td>
                  <td>
                    <TierPill tier={r.tier} />
                  </td>
                  <td>{r.recordedGames}</td>
                  <td>{r.recordedGames > 0 ? `${r.wins}–${r.losses}` : '—'}</td>
                  <td>{pct(r.winPct)}</td>
                  {scoreMode === 'full-score' && <td>{r.pointDiff === undefined ? '—' : r.pointDiff > 0 ? `+${r.pointDiff}` : r.pointDiff}</td>}
                  <td>
                    <span className={`tier-perf-band tier-perf-${r.band}`} title={BAND_LEAN[r.band]}>
                      <span aria-hidden="true">{BAND_ICON[r.band]}</span> {BAND_LABELS[r.band]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
