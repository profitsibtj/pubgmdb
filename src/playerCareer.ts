export interface CareerRosterRecord {
  id?: string;
  createdAt?: string;
  playerIdentity?: string;
}

export function rosterCareerId(player: CareerRosterRecord) {
  return player.playerIdentity || (player.id ? `roster:${player.id}:${player.createdAt || ""}` : undefined);
}
