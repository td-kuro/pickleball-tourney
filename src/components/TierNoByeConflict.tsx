import type { TierPlayer } from '../types';
import type { NoByeConflict } from '../utils/tierExemptions';
import { TierPill } from './TierCourtCard';

interface TierNoByeConflictProps {
  conflict: NoByeConflict;
  players: TierPlayer[];
  // What "generate anyway" does here: 'start' the session, generate the
  // 'next' round, or 'regenerate' the open one.
  action: 'start' | 'next' | 'regenerate';
  onTurnOff: (playerId: string) => void;
  // Generate with this round's exemptions relaxed — confirmed here first.
  onGenerateAnyway?: () => void;
  onManagePlayers?: () => void;
}

// Shown whenever the available No Bye players cannot all be seated by an
// automatic round. Never resolved silently: the organiser picks a fix —
// turn some exemptions off, change courts/availability, or generate anyway
// (No Bye players then rest only when unavoidable, for this round only).
export function TierNoByeConflict({ conflict, players, action, onTurnOff, onGenerateAnyway, onManagePlayers }: TierNoByeConflictProps) {
  const byId = new Map(players.map((p) => [p.id, p]));
  const affected = conflict.exemptIds.map((id) => byId.get(id)).filter((p): p is TierPlayer => p !== undefined);
  const verb = action === 'start' ? 'Start anyway' : action === 'regenerate' ? 'Regenerate anyway' : 'Generate anyway';

  function generateAnyway() {
    if (
      !window.confirm(
        `${verb}? Some No Bye players will sit out this round only — those who have to will be chosen so the fewest possible rest. Their No Bye setting stays on for later rounds.`,
      )
    ) {
      return;
    }
    onGenerateAnyway?.();
  }

  return (
    <div className="tier-nobye-conflict" role="alert">
      <p className="tier-nobye-title">No Bye can't be honoured for everyone</p>
      <p className="hint">{conflict.message}</p>
      <ul className="tier-nobye-affected" aria-label="Players with No Bye">
        {affected.map((p) => (
          <li key={p.id}>
            <span className="tier-player-name">{p.name}</span>
            <TierPill tier={p.tier} />
            <button type="button" className="secondary" onClick={() => onTurnOff(p.id)}>
              Turn off No Bye
            </button>
          </li>
        ))}
      </ul>
      <p className="hint">
        <strong>To resolve:</strong> {conflict.suggestions.join(' ')}
      </p>
      <div className="tier-nobye-actions">
        {onManagePlayers && (
          <button type="button" className="secondary" onClick={onManagePlayers}>
            Manage Players & Courts
          </button>
        )}
        {onGenerateAnyway && (
          <button type="button" className="secondary" onClick={generateAnyway}>
            {verb} (rest some this round)
          </button>
        )}
      </div>
    </div>
  );
}
