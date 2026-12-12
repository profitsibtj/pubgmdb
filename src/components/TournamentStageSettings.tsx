import { useMemo, useState } from "react";
import { countTournamentTeams, createDrawGroups, drawMatchups, groupDrawTeamLimit, inferStageKind, type DrawGroup, type QualificationRange, type StageLobby, type StageQualification, type TournamentStage } from "../tournamentStages";
import { newRosterPlayers, rosterNameKey } from "../rosterImport";
import { TeamNameFields } from "./TeamNameFields";
import { TeamRosterSetup, type PreparedRoster } from "./TeamRosterSetup";
import type { RosterPlayer } from "./RosterManager";

interface Props {
  stages: TournamentStage[];
  onApply: (stages: TournamentStage[], players: RosterPlayer[]) => Promise<void>;
  tournament: string;
  teamNames: string[];
  roster: RosterPlayer[];
  suggestionsId?: string;
}

const newLobby = (): StageLobby => ({ id: crypto.randomUUID(), name: "Main Lobby", teams: [] });

function SwapDrawTeams({ groups, onChange }: { groups: DrawGroup[]; onChange: (groups: DrawGroup[]) => void }) {
  const [firstKey, setFirstKey] = useState("");
  const [secondKey, setSecondKey] = useState("");
  const slots = groups.flatMap(group => group.teams.flatMap((name, index) => name.trim() ? [{
    key: `${group.id}-${index}`, group, name, index
  }] : []));
  const first = slots.find(slot => slot.key === firstKey);
  const second = slots.find(slot => slot.key === secondKey);
  if (slots.length < 2) return null;
  return (
    <details className="advanced-match-settings">
      <summary>Swap Teams</summary>
      <div className="stage-actions">
        <label>First team
          <select value={first?.key ?? ""} onChange={event => {
            setFirstKey(event.target.value);
            setSecondKey("");
          }}>
            <option value="">Select a team</option>
            {slots.map(slot => <option value={slot.key} key={slot.key}>{slot.name} · {slot.group.name}</option>)}
          </select>
        </label>
        <label>Second team
          <select value={second?.key ?? ""} disabled={!first} onChange={event => setSecondKey(event.target.value)}>
            <option value="">Select a team</option>
            {slots.filter(slot => slot.group.id !== first?.group.id).map(slot => (
              <option value={slot.key} key={slot.key}>{slot.name} · {slot.group.name}</option>
            ))}
          </select>
        </label>
        <button type="button" className="site-button" disabled={!first || !second} onClick={() => {
          if (!first || !second) return;
          onChange(groups.map(group => ({
            ...group,
            teams: group.teams.map((name, index) => {
              if (group.id === first.group.id && index === first.index) return second.name;
              if (group.id === second.group.id && index === second.index) return first.name;
              return name;
            })
          })));
          setFirstKey("");
          setSecondKey("");
        }}>Swap Teams</button>
      </div>
    </details>
  );
}

function QualificationSettings({ stage, stages, onChange }: {
  stage: TournamentStage;
  stages: TournamentStage[];
  onChange: (qualification: StageQualification) => void;
}) {
  const config = stage.qualification ?? { perGroup: !stage.drawGroups && stage.lobbies.length > 1, ranges: [] };
  const destinations = stages.filter(option => option.id !== stage.id && option.name.trim());
  const changeRange = (index: number, updates: Partial<QualificationRange>) => onChange({
    ...config, ranges: config.ranges.map((range, i) => i === index ? { ...range, ...updates } : range)
  });
  return (
    <details className="advanced-match-settings">
      <summary>Qualification</summary>
      <div className="advanced-match-content">
        {!stage.drawGroups && stage.lobbies.length > 1 && (
          <label className="entry-field">
            Qualification ranking
            <select value={config.perGroup ? "group" : "stage"} onChange={event => onChange({
              ...config, perGroup: event.target.value === "group", confirmed: false, confirmedLobbyIds: []
            })}>
              <option value="group">Rank within each group</option>
              <option value="stage">Rank across the stage</option>
            </select>
          </label>
        )}
        {config.ranges.map((range, index) => (
          <div key={index} className="qualification-range-editor">
            <label className="entry-field">From rank
              <input type="number" min={1} value={range.from || ""} onChange={event => changeRange(index, { from: Number(event.target.value) })} />
            </label>
            <label className="entry-field">To rank
              <input type="number" min={1} value={range.to || ""} onChange={event => changeRange(index, { to: Number(event.target.value) })} />
            </label>
            <label className="entry-field">Outcome
              <select value={range.outcome === "eliminated" ? "eliminated" : range.destinationId || ""} onChange={event => {
                const destination = event.target.value;
                changeRange(index, destination === "eliminated"
                  ? { outcome: "eliminated", destinationId: undefined }
                  : { outcome: "advance", destinationId: destination });
              }}>
                <option value="">Select a destination</option>
                {destinations.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
                <option value="eliminated">Eliminated</option>
              </select>
            </label>
            <button type="button" className="site-button" aria-label={`Remove qualification range ${index + 1}`}
              onClick={() => onChange({ ...config, ranges: config.ranges.filter((_, i) => i !== index) })}>
              Remove
            </button>
          </div>
        ))}
        <button type="button" className="site-button justify-self-start" onClick={() => {
          const rank = Math.max(0, ...config.ranges.map(range => range.to)) + 1;
          onChange({ ...config, ranges: [...config.ranges, { from: rank, to: rank, outcome: "advance" }] });
        }}>Add Rank Range</button>
        {config.ranges.length > 0 && (
          config.perGroup && stage.lobbies.length > 1 ? (
            <fieldset className="qualification-confirmations">
              <legend>Confirm groups after results are final</legend>
              {stage.lobbies.map(lobby => (
                <label className="tournament-rule-toggle" key={lobby.id}>
                  <input type="checkbox" checked={config.confirmedLobbyIds?.includes(lobby.id) || false}
                    onChange={event => {
                      const ids = new Set(config.confirmedLobbyIds);
                      if (event.target.checked) ids.add(lobby.id);
                      else ids.delete(lobby.id);
                      onChange({ ...config, confirmedLobbyIds: [...ids] });
                    }} />
                  {lobby.name}
                </label>
              ))}
            </fieldset>
          ) : (
            <label className="tournament-rule-toggle">
              <input type="checkbox" checked={!!config.confirmed}
                onChange={event => onChange({ ...config, confirmed: event.target.checked })} />
              Stage results are final
            </label>
          )
        )}
      </div>
    </details>
  );
}

export function TournamentStageSettings({ stages, onApply, tournament, teamNames, roster, suggestionsId }: Props) {
  const [unsavedStages, setDraft] = useState<TournamentStage[] | null>(null);
  const draft = unsavedStages ?? stages;
  const [message, setMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [pendingRosters, setPendingRosters] = useState<Map<string, PreparedRoster>>(() => new Map());
  const [editingTeamKey, setEditingTeamKey] = useState("");
  const [stageId, setStageId] = useState("");
  const [lobbyId, setLobbyId] = useState("");
  const stage: TournamentStage | undefined = draft.find(item => item.id === stageId) || draft[0];
  const editableGroups = stage?.drawGroups ?? stage?.lobbies ?? [];
  const lobby: StageLobby | undefined = editableGroups.find(item => item.id === lobbyId) || editableGroups[0];
  const lineupLimit = stage?.drawGroups ? groupDrawTeamLimit : 16;
  const tournamentTeams = countTournamentTeams(draft);
  const lobbyTeams = [...new Set((lobby?.teams || []).map(team => team.trim()).filter(Boolean))];
  const invited = new Set((lobby?.invitedTeams || []).map(team => team.toLowerCase()));
  const editingTeam = lobbyTeams.find(name => rosterNameKey(name) === editingTeamKey);
  const tournamentRoster = useMemo(() =>
    roster.filter(player => rosterNameKey(player.league) === rosterNameKey(tournament)),
  [roster, tournament]);
  const registeredFor = (team: string) => tournamentRoster.filter(player => rosterNameKey(player.team) === team);
  const lineupNames = new Map<string, string>(draft.flatMap(item => item.lobbies.flatMap(group => group.teams))
    .map(name => [rosterNameKey(name), name.trim()] as const));
  lineupNames.delete("");
  const savedLineupNames = new Map<string, string>(stages.flatMap(item => item.lobbies.flatMap(group => group.teams))
    .map(name => [rosterNameKey(name), name.trim()] as const));
  savedLineupNames.delete("");
  const lineupAdditions = [...lineupNames].filter(([key]) => !savedLineupNames.has(key)).map(([, name]) => name);
  const lineupRemovals = [...savedLineupNames].filter(([key]) => !lineupNames.has(key)).map(([, name]) => name);
  const rosterChanges = Array.from<[string, PreparedRoster]>(pendingRosters.entries()).filter(([key]) => lineupNames.has(key));

  const stageKindForSave = (item: TournamentStage) => {
    if (item.drawGroups) return "group";
    const saved = stages.find(previous => previous.id === item.id);
    return saved && saved.name.trim().toLowerCase() === item.name.trim().toLowerCase()
      ? saved.kind : inferStageKind(item.name) ?? item.kind;
  };

  const updateStage = (id: string, update: Partial<TournamentStage>) => {
    setMessage("");
    setDraft(draft.map(stage => stage.id === id ? { ...stage, ...update } : stage));
  };

  const updateLobby = (stage: TournamentStage, id: string, update: Partial<Omit<StageLobby, "id">>) => {
    if (stage.drawGroups) {
      updateDraw(stage, stage.drawGroups.map(group => group.id === id ? { ...group, ...update } : group));
      return;
    }
    updateStage(stage.id, { lobbies: stage.lobbies.map(lobby => lobby.id === id ? { ...lobby, ...update } : lobby) });
  };

  const updateDraw = (stage: TournamentStage, drawGroups: DrawGroup[]) => {
    updateStage(stage.id, { drawGroups, lobbies: drawMatchups(drawGroups) });
  };

  const queueTeam = (team: string, prepared: PreparedRoster) => {
    if (!stage || !lobby) return false;
    const key = rosterNameKey(team);
    const isInLineup = lobbyTeams.some(name => rosterNameKey(name) === key);
    if (!isInLineup && lobbyTeams.length >= lineupLimit) {
      setMessage(`This lineup already has ${lineupLimit} teams.`);
      return false;
    }
    const nextRosters = new Map<string, PreparedRoster>(rosterChanges);
    const players = [...prepared.copied, ...prepared.added];
    if (players.length || editingTeam) nextRosters.set(key, prepared);
    try {
      newRosterPlayers([...nextRosters.values()].flatMap(draft => [...draft.copied, ...draft.added]), tournamentRoster);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Check the players in this lineup.");
      return false;
    }
    if (!isInLineup) {
      const teams = [...lobby.teams];
      const empty = teams.findIndex(name => !name.trim());
      if (empty === -1) teams.push(team);
      else teams[empty] = team;
      updateLobby(stage, lobby.id, { teams });
    }
    setPendingRosters(nextRosters);
    setEditingTeamKey("");
    setMessage(players.length ? `${team}: ${players.length} players ready to save.` : `${team} is in the lineup.`);
    return true;
  };

  const apply = async () => {
    const cleaned = draft.map(stage => {
      const name = stage.name.trim();
      if (stage.drawGroups) {
        const drawGroups = stage.drawGroups.map(group => ({
          ...group,
          teams: group.teams.map(team => team.trim()).filter(Boolean)
        }));
        return { ...stage, name, kind: stageKindForSave(stage), drawGroups, lobbies: drawMatchups(drawGroups) };
      }
      return {
        ...stage,
        name,
        kind: stageKindForSave(stage),
        lobbies: stage.lobbies.map(lobby => {
          const teams = lobby.teams.map(team => team.trim()).filter(Boolean);
          const tagged = new Set((lobby.invitedTeams || []).map(team => team.trim().toLowerCase()));
          const invitedTeams = teams.filter(team => tagged.has(team.toLowerCase()));
          return {
            ...lobby,
            name: lobby.name.trim(),
            teams,
            invitedTeams: invitedTeams.length > 0 ? invitedTeams : undefined
          };
        })
      };
    });
    if (cleaned.some(stage => !stage.name || stage.lobbies.some(lobby => !lobby.name))) {
      setMessage("Enter a name for each stage and lobby.");
      return;
    }
    for (const stage of cleaned) {
      if (stage.drawGroups) {
        const unevenGroup = stage.drawGroups.find(group => group.teams.length !== groupDrawTeamLimit);
        if (unevenGroup) {
          setMessage(`${stage.name} / ${unevenGroup.name} needs ${groupDrawTeamLimit} teams.`);
          return;
        }
        const drawnTeams = stage.drawGroups.flatMap(group => group.teams.map(rosterNameKey));
        if (new Set(drawnTeams).size !== drawnTeams.length) {
          setMessage(`${stage.name}: assign each team to one draw group.`);
          return;
        }
      }
      const ranges = [...(stage.qualification?.ranges ?? [])].sort((a, b) => a.from - b.from);
      for (const [index, range] of ranges.entries()) {
        if (!Number.isSafeInteger(range.from) || !Number.isSafeInteger(range.to) ||
          range.from < 1 || range.to < range.from || (index > 0 && ranges[index - 1].to >= range.from)) {
          setMessage(`${stage.name}: enter valid qualification ranks with no overlapping ranges.`);
          return;
        }
        if (range.outcome === "advance" && !cleaned.some(option => option.id !== stage.id && option.id === range.destinationId)) {
          setMessage(`${stage.name}: select a destination stage for each qualifying range.`);
          return;
        }
      }
      for (const lobby of stage.lobbies) {
        const uniqueTeams = new Set(lobby.teams.map(team => team.toLowerCase()));
        if (uniqueTeams.size !== lobby.teams.length || lobby.teams.length > 16) {
          setMessage(`${stage.name} / ${lobby.name} must have at most 16 teams with no duplicates.`);
          return;
        }
      }
    }
    const lineupTeams = new Set(cleaned.flatMap(stage => stage.lobbies.flatMap(lobby => lobby.teams)).map(rosterNameKey));
    const players = [...pendingRosters.entries()]
      .filter(([team]) => lineupTeams.has(team))
      .flatMap(([, roster]) => [...roster.copied, ...roster.added].map(player => ({ ...player, league: tournament })));
    setIsSaving(true);
    try {
      await onApply(cleaned, players);
      setDraft(null);
      setPendingRosters(new Map());
      setEditingTeamKey("");
      setMessage("Stage settings applied.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save the lineup and roster.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className="stage-settings" aria-label="Tournament Stages" aria-busy={isSaving}>
      <fieldset className="grid min-w-0 gap-3" disabled={isSaving}>
        <div className="entry-heading-actions">
          <div>
            <h3>Tournament Stages</h3>
            {draft.length > 0
              ? <p>{tournamentTeams} {tournamentTeams === 1 ? "team" : "unique teams"} across all stage lineups</p>
              : <p>Add a stage to enter its team lineup.</p>}
          </div>
          <div className="stage-actions">
            <button type="button" className="site-button" onClick={() => {
              const id = crypto.randomUUID();
              setDraft([...draft, { id, name: "", kind: "custom", lobbies: [newLobby()] }]);
              setStageId(id);
              setLobbyId("");
              setMessage("");
            }}>Add Stage</button>
            <button type="button" className="site-button" onClick={() => {
              const id = crypto.randomUUID();
              const previousDraw = [...draft].reverse().find(item => item.drawGroups);
              const week = Math.max(0, ...draft.map(item => Number(/^League Week (\d+)$/i.exec(item.name.trim())?.[1] || 0))) + 1;
              const drawGroups = previousDraw?.drawGroups ?? createDrawGroups();
              setDraft([...draft, { id, name: `League Week ${week}`, kind: "group", drawGroups, lobbies: drawMatchups(drawGroups) }]);
              setStageId(id);
              setLobbyId("");
              setEditingTeamKey("");
              setMessage(previousDraw ? `Teams copied from ${previousDraw.name}. Update the groups for Week ${week}.` : "");
            }}>Add Group Draw</button>
          </div>
        </div>

        {stage && (
          <section className="stage-editor" aria-label="Stage details">
            <div className="stage-actions">
              <label>Stage
                <select aria-label="Stage to edit" value={stage.id} onChange={event => {
                  setStageId(event.target.value);
                  setLobbyId("");
                }}>
                  {draft.map((item, index) => <option key={item.id} value={item.id}>{item.name || `Stage ${index + 1}`}</option>)}
                </select>
              </label>
              <label>Stage name<input aria-label="Stage name" value={stage.name} onChange={event => updateStage(stage.id, { name: event.target.value })} /></label>
              <button type="button" className="site-button" onClick={() => {
                setDraft(draft.filter(item => item.id !== stage.id));
                setStageId("");
                setLobbyId("");
                setMessage("");
              }}>Remove Stage</button>
            </div>
            {stage.note && <p>{stage.note}</p>}
            <QualificationSettings stage={stage} stages={draft} onChange={qualification => updateStage(stage.id, { qualification })} />
            {lobby && (
              <section className="stage-lineup" aria-label={stage.drawGroups ? "Group draw" : "Stage lineup"}>
                {stage.drawGroups && (
                  <>
                    <h4>Group Draw</h4>
                    <p className="entry-hint">Enter eight teams per group. You can paste one team per line into the team fields.</p>
                    <p className="entry-hint">Matchups · {stage.lobbies.map(matchup => `${matchup.name} (${matchup.teams.length}/16)`).join(" · ")}</p>
                    <div key={stage.id}>
                      <SwapDrawTeams groups={stage.drawGroups} onChange={groups => updateDraw(stage, groups)} />
                    </div>
                  </>
                )}
                {editableGroups.length > 1 && (
                  <div className="stage-actions">
                    <label>Group
                      <select aria-label="Group to edit" value={lobby.id} onChange={event => {
                        setLobbyId(event.target.value);
                        setEditingTeamKey("");
                      }}>
                        {editableGroups.map((item, index) => <option key={item.id} value={item.id}>{item.name || `Group ${index + 1}`}</option>)}
                      </select>
                    </label>
                    {!stage.drawGroups && (
                      <>
                        <label>Group name<input aria-label="Group name" value={lobby.name} onChange={event => updateLobby(stage, lobby.id, { name: event.target.value })} /></label>
                        <button type="button" className="site-button" onClick={() => {
                          updateStage(stage.id, { lobbies: stage.lobbies.filter(item => item.id !== lobby.id) });
                        }}>Remove Group</button>
                      </>
                    )}
                  </div>
                )}
                <h4>Teams <span className="entry-hint">({lobby.teams.filter(team => team.trim()).length}/{lineupLimit})</span></h4>
                <div key={`${stage.id}-${lobby.id}-${editingTeam || ""}`}>
                  <TeamRosterSetup
                    tournament={tournament}
                    teamNames={teamNames}
                    roster={roster}
                    editingTeam={editingTeam}
                    prepared={editingTeam ? pendingRosters.get(editingTeamKey) : undefined}
                    registered={editingTeam ? registeredFor(editingTeamKey) : undefined}
                    onCancel={() => setEditingTeamKey("")}
                    onAdd={queueTeam}
                  />
                </div>
                <TeamNameFields
                  names={lobby.teams}
                  slots={stage.drawGroups ? groupDrawTeamLimit : undefined}
                  onChange={teams => updateLobby(stage, lobby.id, { teams })}
                  suggestionsId={suggestionsId}
                  teamAction={name => {
                    const key = rosterNameKey(name);
                    const prepared = pendingRosters.get(key);
                    const count = new Set([...registeredFor(key), ...(prepared?.copied || []), ...(prepared?.added || [])]
                      .map(player => rosterNameKey(player.name))).size;
                    const label = count === 1 ? "1 player" : `${count} players`;
                    return (
                      <button type="button" className="lineup-roster-button" aria-label={`${name} roster, ${label}`}
                        aria-pressed={editingTeamKey === key} onClick={() => setEditingTeamKey(editingTeamKey === key ? "" : key)}>
                        {count ? label : "Set roster"}
                      </button>
                    );
                  }}
                />
                {stageKindForSave(stage) === "final" && lobbyTeams.length > 0 && (
                  <details key={lobby.id} className="advanced-match-settings invited-teams">
                    <summary>Invited Teams <span className="entry-hint">({lobbyTeams.filter(team => invited.has(team.toLowerCase())).length})</span></summary>
                    <p className="entry-hint">Mark direct invitees from this final lineup.</p>
                    <div className="invited-team-list">
                      {lobbyTeams.map(team => (
                        <label className="tournament-rule-toggle" key={team}>
                          <input type="checkbox" checked={invited.has(team.toLowerCase())} onChange={event => {
                            const next = new Set(invited);
                            if (event.target.checked) next.add(team.toLowerCase());
                            else next.delete(team.toLowerCase());
                            updateLobby(stage, lobby.id, { invitedTeams: lobbyTeams.filter(name => next.has(name.toLowerCase())) });
                          }} />
                          {team}
                        </label>
                      ))}
                    </div>
                  </details>
                )}
                {!stage.drawGroups && <button type="button" className="site-button justify-self-start" onClick={() => {
                  const groups = stage.lobbies.map(item =>
                    stage.lobbies.length === 1 && item.name === "Main Lobby" ? { ...item, name: "Group 1" } : item
                  );
                  let number = groups.length + 1;
                  while (groups.some(item => item.name.trim().toLowerCase() === `group ${number}`)) number++;
                  const added = { ...newLobby(), name: `Group ${number}` };
                  updateStage(stage.id, { lobbies: [...groups, added] });
                  setLobbyId(added.id);
                }}>Add Group</button>}
              </section>
            )}
          </section>
        )}

        {(lineupAdditions.length > 0 || lineupRemovals.length > 0 || rosterChanges.length > 0) && (
          <section className="tournament-rule" aria-label="Review lineup and roster changes">
            <h3>Review Changes</h3>
            {lineupAdditions.length > 0 && <p><strong>Teams added</strong> · {lineupAdditions.join(", ")}</p>}
            {lineupRemovals.length > 0 && <p><strong>Teams removed from lineup</strong> · {lineupRemovals.join(", ")}</p>}
            {rosterChanges.length > 0 && (
              <ul className="roster-change-list">
                {rosterChanges.map(([key, draft]) => {
                  const existing = new Set(registeredFor(key).map(player => rosterNameKey(player.name)));
                  const copied = draft.copied.filter(player => !existing.has(rosterNameKey(player.name)));
                  const added = draft.added.filter(player => !existing.has(rosterNameKey(player.name)));
                  return (
                    <li key={key}>
                      <strong>{lineupNames.get(key)}</strong>
                      <span>{[copied.length && `${copied.length} copied`, added.length && `${added.length} new`, draft.leftOut.length && `${draft.leftOut.length} left out`].filter(Boolean).join(" · ") || "No new players"}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
        <div className="stage-actions">
          <button type="button" className="site-button site-button-primary" onClick={apply}>{isSaving ? "Saving…" : "Apply Stage Settings"}</button>
          {message && <p role="status">{message}</p>}
        </div>
      </fieldset>
    </section>
  );
}
