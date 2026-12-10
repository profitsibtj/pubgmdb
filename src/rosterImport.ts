import type { RosterPlayer } from "./components/RosterManager";

export const rosterNameKey = (name: string) => name.trim().toLowerCase();

export function rosterLeagueFilter(league: string) {
  return league.replace(/[\\%_]/g, "\\$&");
}

export function newRosterPlayers(requested: RosterPlayer[], existing: RosterPlayer[]): RosterPlayer[] {
  const players = new Map(existing.map(player => [rosterNameKey(player.name), player]));
  const additions: RosterPlayer[] = [];
  for (const player of requested) {
    const { name, team, league } = player;
    if (!name?.trim() || !team?.trim() || !league?.trim()) {
      throw new Error("Every roster player needs a name, team, and tournament.");
    }
    const key = rosterNameKey(name);
    const previous = players.get(key);
    if (previous && rosterNameKey(previous.team) !== rosterNameKey(team)) {
      throw new Error(`${name} is already assigned to ${previous.team} in ${league}.`);
    }
    if (previous) continue;
    players.set(key, player);
    additions.push({
      name: name.trim(),
      team: team.trim(),
      league: league.trim(),
      role: player.role || "Player",
      previousNames: player.previousNames,
      ...(player.playerIdentity && { playerIdentity: player.playerIdentity })
    });
  }
  return additions;
}

export function rosterImportLeague(players: RosterPlayer[]) {
  const league = players[0]?.league?.trim();
  if (!league || players.some(player => player?.league?.trim() !== league)) {
    throw new Error("Select one destination tournament for these players.");
  }
  return league;
}
