import type { ReactNode } from "react";
import { Plus, X } from "lucide-react";
import type { TournamentStage } from "../tournamentStages";

export interface TournamentScoringOptions {
  leagueRankPointsEnabled?: boolean;
  leagueRankPointsTable?: number[];
  leagueRankStageId?: string;
  pmgcRaceEnabled?: boolean;
  pmgcRaceYear?: string;
  pmgcRacePointsTable?: number[];
  pmgcRaceStageId?: string;
  finalBonusMode?: "leaguePoints" | "rankTable";
  finalBonusPointsTable?: number[];
  smashRuleEnabled?: boolean;
  smashRuleLockAfterGame?: number;
  smashRuleBonus?: number;
  smashRuleTotalGames?: number;
}

interface Props {
  options: TournamentScoringOptions;
  stages: TournamentStage[];
  onChange: (update: Partial<TournamentScoringOptions>) => void;
}

function OptionalRule({ name, description, enabled, onToggle, children }: {
  name: string;
  description: string;
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  children: ReactNode;
}) {
  return (
    <section className="tournament-rule" aria-label={name}>
      <div className="entry-heading-actions">
        <div>
          <h3>{name}</h3>
          <p className="entry-hint">{description}</p>
        </div>
        <label className="tournament-rule-toggle">
          <input type="checkbox" aria-label={`Enable ${name}`} checked={enabled} onChange={event => onToggle(event.target.checked)} />
          <span>{enabled ? "Enabled" : "Off"}</span>
        </label>
      </div>
      {enabled && <div className="tournament-rule-fields">{children}</div>}
    </section>
  );
}

function RankPoints({ title, points, onChange }: {
  title: string;
  points: number[];
  onChange: (points: number[]) => void;
}) {
  return (
    <fieldset className="rank-points-editor">
      <legend>{title}</legend>
      <div className="rank-points-fields">
        {points.map((value, index) => (
          <div key={index} className="rank-points-row">
            <span aria-hidden="true">#{index + 1}</span>
            <input type="number" value={value} aria-label={`${title}, rank ${index + 1}`} onChange={event => {
              const next = [...points];
              next[index] = Number(event.target.value) || 0;
              onChange(next);
            }} />
            <button type="button" aria-label={`Remove rank ${index + 1}`} onClick={() => onChange(points.filter((_, slot) => slot !== index))}>
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
        <button type="button" className="site-button" onClick={() => onChange([...points, 0])}>
          <Plus size={14} aria-hidden="true" /> Add Rank
        </button>
      </div>
    </fieldset>
  );
}

export function GrandFinalBonusSource({ options, onChange, onFill }: {
  options: TournamentScoringOptions;
  onChange: Props["onChange"];
  onFill: () => void;
}) {
  if (!options.leagueRankPointsEnabled) return null;
  const mode = options.finalBonusMode || "leaguePoints";
  return (
    <>
      <label className="entry-field">
        Fill from
        <select aria-label="Starting bonus source" value={mode} onChange={event => onChange({
          finalBonusMode: event.target.value === "rankTable" ? "rankTable" : "leaguePoints"
        })}>
          <option value="leaguePoints">Accumulated league points</option>
          <option value="rankTable">Separate standings rank table</option>
        </select>
      </label>
      {mode === "rankTable" && (
        <RankPoints title="Starting bonus per league rank" points={options.finalBonusPointsTable ?? []} onChange={finalBonusPointsTable => onChange({ finalBonusPointsTable })} />
      )}
      <button type="button" onClick={onFill} className="site-button justify-self-start">
        {mode === "rankTable" ? "Fill from Rank Table" : "Fill from League Points"}
      </button>
    </>
  );
}

function ResultsSource({ label, fallback, stages, value, onChange }: {
  label: string;
  fallback: string;
  stages: TournamentStage[];
  value?: string;
  onChange: (id?: string) => void;
}) {
  if (!stages.length && !value) return null;
  return (
    <label className="entry-field">
      {label}
      <select aria-label={label} value={value || ""} onChange={event => onChange(event.target.value || undefined)}>
        <option value="">{fallback}</option>
        {value && !stages.some(stage => stage.id === value) && <option value={value}>Previously selected stage</option>}
        {stages.map(stage => <option value={stage.id} key={stage.id}>{stage.name}</option>)}
      </select>
    </label>
  );
}

export function TournamentScoringSettings({ options, stages, onChange }: Props) {
  return (
    <div className="tournament-rules">
      <OptionalRule
        name="SMASH Rule"
        description="An eligible team can win the Grand Finals with a Chicken Dinner after reaching the match-point target."
        enabled={!!options.smashRuleEnabled}
        onToggle={smashRuleEnabled => onChange({ smashRuleEnabled })}
      >
        <div className="tournament-rule-grid">
          <label className="entry-field">
            Set target after game
            <input type="number" min={1} value={options.smashRuleLockAfterGame ?? ""} onChange={event => onChange({ smashRuleLockAfterGame: Number(event.target.value) || undefined })} />
          </label>
          <label className="entry-field">
            Points added to leader's score
            <input type="number" value={options.smashRuleBonus ?? 0} onChange={event => onChange({ smashRuleBonus: Number(event.target.value) || 0 })} />
          </label>
          <label className="entry-field">
            Scheduled final games (optional)
            <input type="number" min={1} value={options.smashRuleTotalGames ?? ""} onChange={event => onChange({ smashRuleTotalGames: Number(event.target.value) || undefined })} />
          </label>
        </div>
      </OptionalRule>

      <OptionalRule
        name="League Rank Points"
        description="Convert each week's standings rank into league points and add them up over the tournament. Use week codes such as W1D1."
        enabled={!!options.leagueRankPointsEnabled}
        onToggle={leagueRankPointsEnabled => onChange({ leagueRankPointsEnabled })}
      >
        <ResultsSource label="League points source" fallback="Matches without a stage assignment" stages={stages.filter(stage => stage.kind !== "final")}
          value={options.leagueRankStageId} onChange={leagueRankStageId => onChange({ leagueRankStageId })} />
        <RankPoints title="Points per weekly rank" points={options.leagueRankPointsTable ?? []} onChange={leagueRankPointsTable => onChange({ leagueRankPointsTable })} />
      </OptionalRule>

      <OptionalRule
        name="PMGC Race"
        description="Award season race points from the selected results using this tournament's own rank table."
        enabled={!!options.pmgcRaceEnabled}
        onToggle={pmgcRaceEnabled => onChange({ pmgcRaceEnabled })}
      >
        <div className="tournament-rule-grid">
          <label className="entry-field">
            PMGC season year
            <input type="number" min={1} value={options.pmgcRaceYear || ""} onChange={event => onChange({ pmgcRaceYear: event.target.value })} />
          </label>
          <ResultsSource label="PMGC points source" fallback="Automatic (Grand Finals or overall)" stages={stages}
            value={options.pmgcRaceStageId} onChange={pmgcRaceStageId => onChange({ pmgcRaceStageId })} />
        </div>
        <RankPoints title="PMGC points per rank" points={options.pmgcRacePointsTable ?? []} onChange={pmgcRacePointsTable => onChange({ pmgcRacePointsTable })} />
      </OptionalRule>
    </div>
  );
}
