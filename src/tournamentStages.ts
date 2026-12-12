export type StageKind = "group" | "gauntlet" | "survival" | "lastChance" | "final" | "custom";

export interface StageLobby {
  id: string;
  name: string;
  teams: string[];
  invitedTeams?: string[];
}

export interface DrawGroup {
  id: "A" | "B" | "C";
  name: string;
  teams: string[];
}

export const groupDrawTeamLimit = 8;

export function createDrawGroups(): DrawGroup[] {
  return (["A", "B", "C"] as const).map(letter => ({ id: letter, name: `Group ${letter}`, teams: [] }));
}

export function drawMatchups(groups: DrawGroup[]): StageLobby[] {
  return groups.flatMap((group, index) => groups.slice(index + 1).map(opponent => ({
    id: `draw-${group.id}-${opponent.id}`,
    name: `${group.name} vs ${opponent.name}`,
    teams: [...group.teams, ...opponent.teams].map(team => team.trim()).filter(Boolean)
  })));
}

export interface QualificationRange {
  from: number;
  to: number;
  outcome: "advance" | "eliminated";
  destinationId?: string;
}

export interface StageQualification {
  perGroup: boolean;
  confirmed?: boolean;
  confirmedLobbyIds?: string[];
  ranges: QualificationRange[];
}

export interface TournamentStage {
  id: string;
  name: string;
  kind: StageKind;
  lobbies: StageLobby[];
  drawGroups?: DrawGroup[];
  note?: string;
  qualification?: StageQualification;
}

export function qualificationRangeLabel(range: QualificationRange, stages: TournamentStage[]) {
  return range.outcome === "eliminated" ? "Eliminated" :
    stages.find(stage => stage.id === range.destinationId)?.name || "Advances";
}

export interface StageReference {
  stageId: string;
  stageName: string;
}

export interface MatchStage extends StageReference {
  lobbyId: string;
  lobbyName: string;
}

const groupLetters = ["A", "B", "C", "D", "E"] as const;
type GroupLetter = typeof groupLetters[number];
type GroupField = `group${GroupLetter}Text${"" | "_w2" | "_w3"}`;
type SavedLineups = Partial<Record<GroupField, string>> & {
  id: string;
  format?: string;
  activeWeek?: string;
  stages?: TournamentStage[];
  stageSettingsSaved?: boolean;
  teams16Text?: string;
  survivalStageTeamsText?: string;
  lastChanceQualifierTeamsText?: string;
  grandFinalTeamsText?: string;
};

export function getGroupTextForWeek(tournament: SavedLineups, group: GroupLetter, week: string) {
  const suffix = week === "2" ? "_w2" : week === "3" ? "_w3" : "";
  return tournament[`group${group}Text${suffix}`] || "";
}

export function savedLineupNames(text?: string, placeholder?: string) {
  return (text || "").split("\n")
    .map(team => team.trim())
    .filter((team, index) => team && (placeholder === undefined || team !== `${placeholder} ${index + 1}`));
}

export function configuredTournamentStages(tournament: SavedLineups): TournamentStage[] {
  return tournament.stageSettingsSaved || tournament.stages?.length
    ? tournament.stages ?? []
    : stagesFromSavedLineups(tournament);
}

export function stagesFromSavedLineups(tournament: SavedLineups): TournamentStage[] {
  const stages: TournamentStage[] = [];
  const addStage = (kind: StageKind, name: string, lobbies: StageLobby[]) => {
    const populated = lobbies.filter(lobby => lobby.teams.length > 0);
    if (populated.length) stages.push({ id: `${tournament.id}-${kind}`, kind, name, lobbies: populated });
  };
  const mainLobby = (teams: string[]): StageLobby => ({ id: "main", name: "Main Lobby", teams });

  if (tournament.format === "20" || tournament.format === "24") {
    const fiveGroups = tournament.format === "20";
    const letters: readonly GroupLetter[] = fiveGroups ? groupLetters : groupLetters.slice(0, 3);
    const rotations: GroupLetter[][] = fiveGroups
      ? [["A", "B", "C", "D"], ["A", "B", "C", "E"], ["A", "B", "D", "E"], ["A", "C", "D", "E"], ["B", "C", "D", "E"]]
      : [["A", "B"], ["A", "C"], ["B", "C"]];
    const lobbies = ["1", "2", "3"].flatMap(week => {
      const groups = new Map(letters.map(group => [
        group, savedLineupNames(getGroupTextForWeek(tournament, group, week), `Group ${group} Team`)
      ] as const));
      if (!fiveGroups) {
        const drawGroups = createDrawGroups().map(group => ({ ...group, teams: groups.get(group.id) ?? [] }));
        const unique = new Set(drawGroups.flatMap(group => group.teams.map(team => team.toLowerCase())));
        if (drawGroups.every(group => group.teams.length === groupDrawTeamLimit) && unique.size === 24) {
          stages.push({ id: `${tournament.id}-group-week-${week}`, name: `League Week ${week}`, kind: "group", drawGroups, lobbies: drawMatchups(drawGroups) });
          return [];
        }
      }
      const populatedRotations = rotations.filter(rotation => rotation.every(group => groups.get(group)?.length));
      return populatedRotations
        .map(rotation => ({
          id: `week-${week}-${rotation.join("")}`,
          name: `Week ${week} · ${rotation.join(" + ")}`,
          teams: rotation.flatMap(group => groups.get(group) || [])
        }))
        .concat(letters.filter(group => !populatedRotations.some(rotation => rotation.includes(group))).map(group => ({
          id: `week-${week}-${group}`,
          name: `Week ${week} · Group ${group}`,
          teams: groups.get(group) || []
        })));
    });
    addStage("group", "Group Stage", lobbies);
  } else if (tournament.format === "32") {
    addStage("group", "Group Stage", (["A", "B"] as const).map(group => ({
      id: group.toLowerCase(),
      name: `Group ${group}`,
      teams: [tournament.activeWeek ?? "1", "1", "2", "3"]
        .map(week => savedLineupNames(getGroupTextForWeek(tournament, group, week), `Group ${group} Team`))
        .find(teams => teams.length > 0) ?? []
    })));
  } else {
    addStage("group", "Group Stage", [mainLobby(savedLineupNames(tournament.teams16Text, "Team"))]);
  }
  addStage("survival", "Survival Stage", [mainLobby(savedLineupNames(tournament.survivalStageTeamsText))]);
  addStage("lastChance", "Last Chance Qualifier", [mainLobby(savedLineupNames(tournament.lastChanceQualifierTeamsText))]);
  addStage("final", "Grand Finals", [mainLobby(savedLineupNames(tournament.grandFinalTeamsText))]);
  return stages;
}

export function countTournamentTeams(stages: TournamentStage[]): number {
  const names = new Set<string>();
  for (const stage of stages) {
    for (const lobby of stage.lobbies) {
      for (const team of lobby.teams) {
        const name = team.trim().toLowerCase();
        if (name) names.add(name);
      }
    }
  }
  return names.size;
}

export function inferStageKind(name: string): StageKind | undefined {
  const normalized = name.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
  if (/\b(?:last chance|lcq)\b/.test(normalized)) return "lastChance";
  if (/\bsurvival\b/.test(normalized)) return "survival";
  if (/\bgrand finals?\b/.test(normalized) || /^finals?$/.test(normalized)) return "final";
  if (/\bgauntlet\b/.test(normalized)) return "gauntlet";
  if (/^group\b/.test(normalized)) return "group";
  return undefined;
}

export function matchStageLabel(stage: MatchStage) {
  return !stage.lobbyName || stage.lobbyName === "Main Lobby"
    ? stage.stageName : `${stage.stageName} · ${stage.lobbyName}`;
}

export interface PlayerStatsPeriod {
  stage?: StageReference;
  date?: string;
  week?: string;
  tournamentWide?: boolean;
  isGrandFinal?: boolean;
  isSurvivalStage?: boolean;
  isLastChanceQualifier?: boolean;
}

const statsStages = {
  group: { label: "Group Stage", prefix: "" },
  survival: { label: "Survival Stage", prefix: "SS_" },
  lcq: { label: "Last Chance Qualifier", prefix: "LC_" },
  final: { label: "Grand Final", prefix: "GF_" },
};

function legacyStatsStage(entry: PlayerStatsPeriod): keyof typeof statsStages {
  if (entry.isGrandFinal) return "final";
  if (entry.isSurvivalStage) return "survival";
  if (entry.isLastChanceQualifier) return "lcq";
  return "group";
}

export function playerStatsStageKey(entry: PlayerStatsPeriod) {
  return entry.stage?.stageId ? `stage:${entry.stage.stageId}` : legacyStatsStage(entry);
}

export function playerStatsStageLabel(entry: PlayerStatsPeriod) {
  return entry.stage?.stageName || statsStages[legacyStatsStage(entry)].label;
}

export function playerStatsStageOptions(entries: PlayerStatsPeriod[]) {
  const stages = new Map<string, string>();
  entries.forEach(entry => {
    const key = playerStatsStageKey(entry);
    if (!stages.has(key)) stages.set(key, playerStatsStageLabel(entry));
  });
  return Array.from(stages, ([key, label]) => ({ key, label }));
}

export function playerStatsCodePrefix(entry: PlayerStatsPeriod) {
  return entry.stage?.stageId
    ? `DAILY_STAGE_${encodeURIComponent(entry.stage.stageId)}_`
    : `DAILY_${statsStages[legacyStatsStage(entry)].prefix}`;
}

export function playerStatsPeriodCode(entry: PlayerStatsPeriod & { matchCode: string }) {
  const prefix = playerStatsCodePrefix(entry);
  return (entry.matchCode.startsWith(prefix)
    ? entry.matchCode.slice(prefix.length)
    : entry.matchCode.replace(/^DAILY_(?:GF_|SS_|LC_)?/i, "")).toUpperCase();
}
