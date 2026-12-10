import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import type { RosterPlayer } from "./RosterManager";
import { rosterNameKey } from "../rosterImport";
import { rosterCareerId } from "../playerCareer";

export interface PreparedRoster {
  sourceKey: string;
  copied: RosterPlayer[];
  added: RosterPlayer[];
  leftOut: string[];
}

interface Props {
  tournament: string;
  teamNames: string[];
  roster: RosterPlayer[];
  editingTeam?: string;
  prepared?: PreparedRoster;
  registered?: RosterPlayer[];
  onCancel: () => void;
  onAdd: (team: string, draft: PreparedRoster) => boolean;
}

type NewPlayer = Pick<RosterPlayer, "name" | "playerIdentity" | "previousNames"> & { id: string };

export function TeamRosterSetup({ tournament, teamNames, roster, editingTeam, prepared, registered = [], onCancel, onAdd }: Props) {
  const suggestionsId = useId();
  const summary = useRef<HTMLElement>(null);
  useEffect(() => {
    if (editingTeam) summary.current?.focus();
  }, [editingTeam]);
  const [team, setTeam] = useState(editingTeam || "");
  const [sourceChoice, setSourceChoice] = useState<string | null>(prepared?.sourceKey ?? (registered.length ? "" : null));
  const [showSources, setShowSources] = useState(false);
  const [sourceQuery, setSourceQuery] = useState("");
  const [newPlayers, setNewPlayers] = useState<NewPlayer[]>(() =>
    (prepared?.added || []).map(({ name, playerIdentity, previousNames }, index) => ({
      id: String(index), name, playerIdentity, previousNames
    })));
  const [linkRow, setLinkRow] = useState("");
  const [playerQuery, setPlayerQuery] = useState("");
  const sources = useMemo(() => {
    const groups = new Map<string, { label: string; key: string; team: string; players: RosterPlayer[]; updated: string }>();
    roster.forEach(player => {
      if (!player.team?.trim() || !player.league?.trim() || rosterNameKey(player.league) === rosterNameKey(tournament)) return;
      const key = JSON.stringify([rosterNameKey(player.league), rosterNameKey(player.team)]);
      const group = groups.get(key) ?? {
        label: `${player.team} · ${player.league}`,
        key,
        team: player.team,
        players: [],
        updated: ""
      };
      group.players.push(player);
      if (player.createdAt && player.createdAt > group.updated) group.updated = player.createdAt;
      groups.set(key, group);
    });
    return [...groups.values()].sort((a, b) => b.updated.localeCompare(a.updated) || a.label.localeCompare(b.label));
  }, [roster, tournament]);
  const teamKey = rosterNameKey(team);
  const matchingSource = teamKey && sources.find(source => rosterNameKey(source.team) === teamKey);
  const sourceKey = sourceChoice ?? (matchingSource ? matchingSource.key : "");
  const source = sources.find(entry => entry.key === sourceKey);
  const [excluded, setExcluded] = useState(() => {
    const included = new Set(prepared?.copied.map(player => rosterNameKey(player.name)));
    return new Set(prepared && source
      ? source.players.map(player => rosterNameKey(player.name)).filter(name => !included.has(name))
      : []);
  });
  const sourcePlayers = source?.players ?? (sourceKey === prepared?.sourceKey ? prepared.copied : []);
  const selectedPlayers = sourcePlayers.filter(player => !excluded.has(rosterNameKey(player.name)));
  const visibleSources = showSources ? sources
    .filter(entry => rosterNameKey(entry.label).includes(rosterNameKey(sourceQuery)))
    .sort((a, b) => Number(rosterNameKey(b.team) === teamKey) - Number(rosterNameKey(a.team) === teamKey)) : [];
  const historicalPlayers = linkRow && playerQuery.trim()
    ? sources.flatMap(entry => entry.players)
      .filter(player => rosterCareerId(player) &&
        rosterNameKey(`${player.name} ${player.team} ${player.league}`).includes(rosterNameKey(playerQuery)))
      .slice(0, 12)
    : [];
  const chooseSource = (key: string) => {
    setSourceChoice(key);
    setExcluded(new Set());
    setShowSources(false);
    setSourceQuery("");
  };
  const addTeam = () => {
    const name = teamNames.find(name => rosterNameKey(name) === rosterNameKey(team)) ?? team.trim();
    const forTournament = (player: Pick<RosterPlayer, "name" | "role" | "previousNames" | "playerIdentity">): RosterPlayer => ({
      ...player, team: name, league: tournament
    });
    const copied = selectedPlayers.map(player => forTournament({
      name: player.name, role: player.role, previousNames: player.previousNames, playerIdentity: rosterCareerId(player)
    }));
    const added = newPlayers.filter(player => player.name.trim())
      .map(player => forTournament({
        name: player.name.trim(), role: "Player", playerIdentity: player.playerIdentity,
        previousNames: player.previousNames?.filter(name => rosterNameKey(name) !== rosterNameKey(player.name))
      }));
    const leftOut = sourcePlayers.filter(player => excluded.has(rosterNameKey(player.name))).map(player => player.name);
    if (!onAdd(name, { sourceKey, copied, added, leftOut })) return;
    setTeam("");
    setSourceChoice(null);
    setShowSources(false);
    setSourceQuery("");
    setExcluded(new Set());
    setNewPlayers([]);
    setLinkRow("");
    setPlayerQuery("");
  };

  return (
    <details className="advanced-match-settings" open={editingTeam ? true : undefined}>
      <summary ref={summary}>
        {editingTeam ? `${editingTeam} roster` : "Use Existing Team or Set Up Roster"}
      </summary>
      <div className="advanced-match-content">
        {!editingTeam && (
          <label className="entry-field">
            Team in {tournament}
            <datalist id={suggestionsId}>{teamNames.map(name => <option value={name} key={name} />)}</datalist>
            <input aria-label="Destination team" list={suggestionsId} value={team} onChange={event => {
              setTeam(event.target.value);
              setSourceChoice(null);
              setExcluded(new Set());
            }} />
          </label>
        )}
        {registered.length > 0 && <p><strong>Registered players</strong> {registered.map(player => player.name).join(", ")}</p>}
        {sources.length > 0 && (
          <div className="entry-lineup-actions">
            {source && <span>{source.label}</span>}
            <button type="button" className="site-button" aria-expanded={showSources} onClick={() => setShowSources(!showSources)}>
              {source ? "Change Roster" : "Choose Roster"}
            </button>
          </div>
        )}
        {showSources && (
          <div className="grid gap-2">
            <label className="entry-field">
              Search by team or tournament
              <input type="search" value={sourceQuery} onChange={event => setSourceQuery(event.target.value)} />
            </label>
            <div className="entry-lineup-actions roster-source-options" role="group" aria-label="Roster sources">
              {visibleSources.map(entry => (
                <button type="button" key={entry.key} className="site-button" aria-pressed={entry.key === sourceKey} onClick={() => chooseSource(entry.key)}>
                  {entry.label}
                </button>
              ))}
              {source && <button type="button" className="site-button" onClick={() => chooseSource("")}>Use No Roster</button>}
            </div>
            {visibleSources.length === 0 && <p>No matching rosters.</p>}
          </div>
        )}
        {sourcePlayers.length > 0 && (
          <fieldset className="invited-team-list roster-copy-players">
            <legend>Players to copy</legend>
            {sourcePlayers.map((player, index) => {
              const key = rosterNameKey(player.name);
              return (
                <label className="tournament-rule-toggle" key={player.id ?? index}>
                  <input type="checkbox" checked={!excluded.has(key)} onChange={event => {
                    const next = new Set(excluded);
                    if (event.target.checked) next.delete(key);
                    else next.add(key);
                    setExcluded(next);
                  }} />
                  {player.name}
                </label>
              );
            })}
          </fieldset>
        )}
        {newPlayers.length > 0 && (
          <div className="roster-new-players" role="group" aria-label="New players">
            {newPlayers.map((player, index) => (
              <div className="grid gap-1" key={player.id}>
                <div className="roster-new-player">
                  <label className="entry-field">
                    <input aria-label={`New player ${index + 1}`} placeholder="Player nickname" autoFocus={player.id.startsWith("new-")} value={player.name} onChange={event => {
                      const name = event.target.value;
                      setNewPlayers(previous => previous.map(row => row.id === player.id ? { ...row, name } : row));
                    }} />
                  </label>
                  <button type="button" className="site-button site-button-icon" aria-label={`Remove new player ${index + 1}`} onClick={() => {
                    setNewPlayers(previous => previous.filter(row => row.id !== player.id));
                    if (linkRow === player.id) setLinkRow("");
                  }}>
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
                {sources.length > 0 && (
                  <button type="button" className="lineup-roster-button justify-self-start"
                    aria-expanded={linkRow === player.id} onClick={() => {
                      setLinkRow(linkRow === player.id ? "" : player.id);
                      setPlayerQuery(player.name);
                    }}>
                    {player.playerIdentity ? "Profile Linked" : "Link Existing Player"}
                  </button>
                )}
                {linkRow === player.id && (
                  <div className="grid gap-2">
                    <label className="entry-field">
                      Find player by nickname, team or tournament
                      <input type="search" value={playerQuery} onChange={event => setPlayerQuery(event.target.value)} />
                    </label>
                    <div className="entry-lineup-actions">
                      {historicalPlayers.map(previous => (
                        <button type="button" className="site-button" key={previous.id} onClick={() => {
                          setNewPlayers(current => current.map(row => row.id === player.id ? {
                            ...row,
                            name: row.name.trim() || previous.name,
                            playerIdentity: rosterCareerId(previous),
                            previousNames: [...new Set([previous.name, ...(previous.previousNames || [])])]
                          } : row));
                          setLinkRow("");
                        }}>
                          {previous.name} · {previous.team} · {previous.league}
                        </button>
                      ))}
                      {player.playerIdentity && <button type="button" className="site-button" onClick={() => {
                        setNewPlayers(current => current.map(row => row.id === player.id ? { id: row.id, name: row.name } : row));
                        setLinkRow("");
                      }}>Remove Profile Link</button>}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="entry-lineup-actions">
          <button type="button" className="site-button" onClick={() => {
            const id = `new-${crypto.randomUUID()}`;
            setNewPlayers(previous => [...previous, { id, name: "" }]);
          }}><Plus size={16} aria-hidden="true" /> Add Player</button>
          {editingTeam && <button type="button" className="site-button" onClick={onCancel}>Cancel</button>}
          <button type="button" className="site-button" disabled={!team.trim()} onClick={addTeam}>
            {editingTeam ? "Update Roster" : "Add to Lineup"}
          </button>
        </div>
      </div>
    </details>
  );
}
