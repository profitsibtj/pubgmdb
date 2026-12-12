import React, { useState, useMemo } from "react";
import { Match, Team, DailyStatsEntry, ScheduleEntry } from "../types";
import { LobbyResultPicker } from "./LobbyResultPicker";
import { TeamNameFields } from "./TeamNameFields";
import { GrandFinalBonusSource, TournamentScoringSettings, type TournamentScoringOptions } from "./TournamentScoringSettings";
import { TournamentStageSettings } from "./TournamentStageSettings";
import type { RosterPlayer } from "./RosterManager";
import { configuredTournamentStages, getGroupTextForWeek, matchStageLabel, savedLineupNames, type MatchStage, type TournamentStage } from "../tournamentStages";
import { calculatePlacementPoints, calculateLeagueRankStandings, canonicalizeTeamName, canonicalCustomKey, looksLikeTimeValue, gmt7ToIso, isoToGmt7Parts, formatDateDMY } from "../utils";
import {
  Plus, Trash2, RefreshCw, Save, GripVertical,
  ChevronUp, ChevronDown, X, Crown, CalendarClock
} from "lucide-react";

interface AddMatchFormProps {
  onSave: (match: Match) => Promise<void>;
  onClose: () => void;
  isDarkMode: boolean;
  editingMatch?: Match | null;
  matches?: Match[];
  // Player Input Panel's entries - only needed here to know which stats are actually tracked per
  // league, for the MVP Score Formula aspect picker below.
  dailyStats?: DailyStatsEntry[];
  tournaments?: any[];
  onUpdateTournaments?: (updatedTournaments: any[]) => void;
  roster?: RosterPlayer[];
  onSaveRosterPlayers?: (players: RosterPlayer[]) => Promise<void>;
  onRenameTournament?: (id: string, previousName: string, nextName: string) => Promise<void>;
  // Deep-link from a Match Schedule entry ("Enter Match Result") so the league, map, date, time,
  // title and (when the schedule entry specified one) game number don't have to be retyped here
  // after already being entered once in the schedule.
  matchPrefill?: MatchPrefill | null;
  onConsumedMatchPrefill?: () => void;
  // Lets a brand-new match be saved as a not-yet-played Schedule entry instead of a full result,
  // from this same form - one place to add a match either way, instead of a separate screen.
  onSaveSchedule?: (schedule: ScheduleEntry) => Promise<void>;
  // Deep-link from a Match Schedule entry's "Edit" action - reopens this same not-yet-played entry
  // here (in schedule-only mode, locked) instead of Match Schedule's own separate edit screen, so
  // there's only ever one place to create or edit a scheduled match. Stays set for the whole
  // editing session (mirrors editingMatch) - the caller clears it via onClose. Saving updates this
  // same entry (by id) instead of creating a duplicate.
  editingSchedule?: ScheduleEntry | null;
  // "Back" button behavior - separate from onClose (which also fires after a successful save, and
  // for this form's other host, the Edit Match modal, just closes the popup). Falls back to
  // onClose when not given, so callers that don't need the distinction can skip it.
  onCancel?: () => void;
}

export type MatchPrefill = Pick<Partial<Match>,
  "league" | "map" | "date" | "time" | "matchCode" | "gameNo" | "stage" |
  "isGrandFinal" | "isSurvivalStage" | "isLastChanceQualifier"
> & { teams?: string[] };

export const AddMatchForm: React.FC<AddMatchFormProps> = ({
  onSave,
  onClose,
  onCancel,
  isDarkMode,
  editingMatch,
  matches = [],
  dailyStats = [],
  tournaments: passedTournaments,
  onUpdateTournaments,
  roster = [],
  onSaveRosterPlayers,
  onRenameTournament,
  matchPrefill,
  onConsumedMatchPrefill,
  onSaveSchedule,
  editingSchedule
}) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [bonusTeamName, setBonusTeamName] = useState("");

  const [scheduleTeamsInput, setScheduleTeamsInput] = useState("");
  const [loadedStage, setLoadedStage] = useState<MatchStage | undefined>(editingMatch?.stage || editingSchedule?.stage || matchPrefill?.stage);
  const [loadedLeague, setLoadedLeague] = useState(editingMatch?.league || editingSchedule?.league || matchPrefill?.league || "");
  const [scheduledLineup, setScheduledLineup] = useState("");
  const [selectedStageId, setSelectedStageId] = useState("");
  const [selectedLobbyId, setSelectedLobbyId] = useState("");
  // Set once a brand-new entry has been deep-linked from a Schedule's "Enter Match Result" button
  // (matchPrefill) - keeps this form in full-result mode from then on, overriding the date/time
  // auto-detection below, since that action always means "enter the real result now" regardless
  // of whether the scheduled time has technically passed yet.
  const [forceFullResultMode, setForceFullResultMode] = useState(false);

  const getTodayDateString = () => {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, "0");
    const day = String(today.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  // Manual Mode State
  const [meta, setMeta] = useState({
    date: getTodayDateString(),
    time: "",
    matchCode: "",
    league: "",
    totalGame: "1",
    gameNo: "1",
    map: "Erangel",
    liveLink: ""
  });

  // Auto-detects "hasn't happened yet" straight from the Date/Time fields instead of a separate
  // manual toggle - a match dated/timed in the future is always a schedule entry, so there's only
  // one thing to fill in instead of a field plus a checkbox that could disagree with it. No Time
  // filled in falls back to comparing Date alone, so "today" without a time defaults to a real
  // result (the common case: entering today's match after it's already been played).
  const isFutureSchedule = (): boolean => {
    if (!meta.date) return false;
    if (meta.time) {
      const dt = new Date(`${meta.date}T${meta.time}`);
      if (!Number.isNaN(dt.getTime())) return dt.getTime() > Date.now();
    }
    return meta.date > getTodayDateString();
  };

  // Deep-linking in from "Enter Match Result" (forceFullResultMode) or editing an already-saved
  // match (editingMatch) always overrides the auto-detection above; editing an existing schedule
  // entry (editingSchedule) always forces it on, regardless of what its date/time say. Starts
  // correct immediately for editingSchedule so there's no flash of the wrong form on mount.
  const [isScheduleOnly, setIsScheduleOnly] = useState(() => !!editingSchedule);

  // Applies the mode above, debounced for the plain auto-detect case: typing a Time fires onChange
  // more than once as the browser's HH/MM segments fill in (e.g. a transient "21:02" on the way to
  // "21:20"), and switching which form is rendered mid-keystroke unmounts the focused input,
  // stealing/misdirecting whatever's still being typed. Waiting for a short pause in typing avoids
  // that; the forced cases below don't need to wait since they're not driven by fast typing.
  React.useEffect(() => {
    if (editingMatch) {
      setIsScheduleOnly(false);
      return;
    }
    if (editingSchedule) {
      setIsScheduleOnly(true);
      return;
    }
    if (forceFullResultMode || !onSaveSchedule) {
      setIsScheduleOnly(false);
      return;
    }
    const timeout = setTimeout(() => setIsScheduleOnly(isFutureSchedule()), 500);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta.date, meta.time, editingMatch, editingSchedule, forceFullResultMode, onSaveSchedule]);

  // Marks this match as part of the Grand Final stage, kept separate from the
  // overall/regular-season standings for the same league in Standings.
  const [isGrandFinal, setIsGrandFinal] = useState(false);

  // Marks this match as part of the Survival Stage - a separate, fresh-points stage some
  // tournaments run between Group Stage and Grand Final, also kept out of the overall/
  // regular-season standings.
  const [isSurvivalStage, setIsSurvivalStage] = useState(false);

  // Marks this match as part of the Last Chance Qualifier - a separate, fresh-points stage
  // feeding a limited number of teams into the main event, also kept out of the overall/
  // regular-season standings.
  const [isLastChanceQualifier, setIsLastChanceQualifier] = useState(false);

  const [showRosterSettings, setShowRosterSettings] = useState(false);
  const [settingsSection, setSettingsSection] = useState<"lineups" | "rules" | "advanced">("lineups");

  const createEmptyTeam = (name = "", placement = 1): Team => ({
    name,
    placement,
    placementPoints: calculatePlacementPoints(placement),
    eliminationPoints: 0,
    bonusPoints: 0,
    totalPoints: calculatePlacementPoints(placement),
    wwcd: placement === 1,
    players: []
  });

  const [teams, setTeams] = useState<Team[]>([]);

  interface TournamentPreset extends TournamentScoringOptions {
    id: string;
    name: string;
    teamCount?: number;
    stages?: TournamentStage[];
    format: "16" | "20" | "24" | "32";
    activeMatchup: string;
    activeGroup: string;
    activeWeek?: string; // "1" | "2" | "3"
    stageSettingsSaved?: boolean;
    tiebreaker?: "WWCD-PlacementPoint-Kill" | "WWCD-Kill-PlacementPoint";
    // Manual "this is the current/featured tournament" flag, set by an admin (not date-based) -
    // used to auto-select and badge this league across Match Standings, Player Stats, Squad
    // Roster, Comparisons, and Drop Zone Simulator. Match Results is intentionally excluded.
    highlighted?: boolean;
    // Opt-in per tournament: shows the "Filter Group" control on Match Standings, splitting the
    // table by Group A/B/C/etc instead of always one combined table. Off by default even for a
    // format with groups configured (20/24/32), since Group A-E's team lists here are only
    // reliably filled in for tournaments where an admin has actually maintained them - for others,
    // a stale/incomplete group roster would surface a filter that misleadingly shows only 1-2
    // teams in a group instead of the real full lineup.
    groupStandingsEnabled?: boolean;
    // How many top teams advance out of the Survival Stage - varies per tournament, and doesn't
    // necessarily mean straight to Grand Final (some formats route a lower slice through the Last
    // Chance Qualifier instead - e.g. top 6 of 16 go direct to Grand Final, the rest to LCQ). Only
    // used to highlight the advancing teams in Standings; undefined just skips that highlight.
    survivalStageAdvanceCount?: number;
    // Which stage(s) that Survival Stage count actually feeds into - lets Standings name the real
    // destination ("advance to Grand Final") instead of a vague "advance to the next stage" when
    // the admin hasn't said. Undefined stays vague, matching every preset saved before this existed.
    survivalStageAdvanceDestination?: "final" | "lcq" | "both";
    // Same idea for the Last Chance Qualifier - how many top teams advance into Grand Final from there.
    lastChanceQualifierAdvanceCount?: number;
    // Each of these three later stages gets its own free-form team list (one name per line, no
    // fixed count) instead of sharing Group Stage's teams16Text/format-driven groups below - their
    // team counts differ from Group Stage and from each other, and change as the bracket plays out,
    // so reusing one shared list would mean overwriting one stage's roster to enter another's.
    grandFinalTeamsText?: string;
    survivalStageTeamsText?: string;
    lastChanceQualifierTeamsText?: string;
    teams16Text: string;
    groupAText: string;
    groupBText: string;
    groupCText: string;
    groupDText?: string;
    groupEText?: string;
    // Week 2
    groupAText_w2?: string;
    groupBText_w2?: string;
    groupCText_w2?: string;
    groupDText_w2?: string;
    groupEText_w2?: string;
    // Week 3
    groupAText_w3?: string;
    groupBText_w3?: string;
    groupCText_w3?: string;
    groupDText_w3?: string;
    groupEText_w3?: string;
    // One starting bonus per team, added to the Grand Finals total.
    grandFinalBonusByTeam?: Record<string, number>;
    // Player Stats' MVP Score column: a weighted sum of "this player's share of the league's total
    // for a stat" per aspect below. Only stats actually tracked via Player Input Panel for this
    // league can be picked (see numericStatOptions). Admin-only to configure, since only admins can
    // enter the underlying data anyway - Player Stats itself only reads this, never edits it.
    mvpFormula?: { key: string; label: string; weight: number }[];
    // Registered team ABBR -> full team name (set in Squad Roster), used to auto-correct an
    // abbreviation typed for a Schedule entry's teams back to the full registered name.
    teamAbbreviations?: Record<string, string>;
    // Canonical team name (as used in THIS tournament) -> comma-separated list of other names
    // that same roster competes under in OTHER tournaments (set in Squad Roster) - e.g. this
    // preset's "Bigetron by Vitality" also playing as "Team Vitality" at a world event. Used to
    // merge that team's stats across leagues in Player Stats/Comparisons - see
    // buildGlobalTeamAliasMap in utils.ts.
    teamAliases?: Record<string, string>;
    // Canonical team name (as used in THIS tournament) -> region label (e.g. "Indonesia") set in
    // Squad Roster. Used purely to group/filter PMGC Race standings by region - see
    // buildGlobalTeamRegionMap in utils.ts.
    teamRegions?: Record<string, string>;
    // Not every tournament tracks player stats at both granularities - each is independently opt-in.
    // Missing/undefined defaults to day-only (matches pre-existing behavior for older presets).
    playerStatsDayEnabled?: boolean;
    playerStatsWeekEnabled?: boolean;
  }

  const [tournaments, setTournaments] = useState<TournamentPreset[]>(passedTournaments ?? []);
  React.useEffect(() => {
    if (passedTournaments) setTournaments(passedTournaments);
  }, [passedTournaments]);

  const [selectedTournamentId, setSelectedTournamentId] = useState<string>(() => tournaments[0]?.id || "");
  const activeTournament = tournaments.find(t => t.id === selectedTournamentId) || tournaments[0];
  const [renameDraft, setRenameDraft] = useState<{ id: string; name: string } | null>(null);
  const [isRenaming, setIsRenaming] = useState(false);
  const tournamentName = renameDraft && renameDraft.id === activeTournament?.id ? renameDraft.name : activeTournament?.name || "";
  const renameTournament = async () => {
    if (!activeTournament || !onRenameTournament || isRenaming) return;
    const nextName = tournamentName.trim();
    if (!nextName || nextName === activeTournament.name) return;
    setErrorMsg("");
    setSuccessMsg("");
    setIsRenaming(true);
    try {
      await onRenameTournament(activeTournament.id, activeTournament.name, nextName);
      setRenameDraft(null);
      setSuccessMsg("Tournament and its records renamed.");
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : "Could not rename the tournament.");
    } finally {
      setIsRenaming(false);
    }
  };
  const stagesForEditing = useMemo(() => {
    if (!activeTournament) return [];
    return configuredTournamentStages(activeTournament);
  }, [activeTournament]);
  const configuredStages = stagesForEditing;
  const selectedStage = configuredStages.find(stage => stage.id === selectedStageId);
  const selectedLobby = selectedStage?.lobbies.find(lobby => lobby.id === selectedLobbyId);
  const useConfiguredStage = Boolean(loadedStage || (
    !editingMatch && !editingSchedule && !forceFullResultMode && activeTournament &&
    (activeTournament.stages !== undefined || configuredStages.length > 0)
  ));
  const stageSnapshot = loadedStage ?? (useConfiguredStage && selectedStage && selectedLobby ? {
    stageId: selectedStage.id,
    stageName: selectedStage.name,
    lobbyId: selectedLobby.id,
    lobbyName: selectedLobby.name
  } : undefined);
  const selectedLineup = loadedStage ? scheduledLineup : selectedLobby?.teams.join("\n") || "";
  const selectTournament = (id: string) => {
    setBonusTeamName("");
    setSelectedTournamentId(id);
    setSelectedStageId("");
    setSelectedLobbyId("");
  };

  React.useEffect(() => {
    if (!loadedStage || !loadedLeague) return;
    const tournament = tournaments.find(item => item.name.trim().toLowerCase() === loadedLeague.trim().toLowerCase());
    if (tournament) setSelectedTournamentId(tournament.id);
  }, [loadedStage, loadedLeague, tournaments]);

  // Keep selectedTournamentId in sync if it's not found in the current tournament list - and the
  // first time a highlighted tournament becomes available (the real tournaments list can arrive
  // async from the server after this form's own local/default state is set up), prefer it over
  // tournaments[0] so this form defaults to the admin's manually-marked current tournament
  // instead of whichever preset just happens to be first. Runs before the "editing prefill" effect
  // below, so opening this form to edit an existing match still overrides this with that match's
  // own league.
  const hasAppliedHighlightDefault = React.useRef(false);
  React.useEffect(() => {
    if (tournaments.length === 0) return;
    const highlighted = tournaments.find(t => t.highlighted);
    if (!hasAppliedHighlightDefault.current && highlighted) {
      hasAppliedHighlightDefault.current = true;
      setSelectedTournamentId(highlighted.id);
      return;
    }
    if (!tournaments.some(t => t.id === selectedTournamentId)) {
      setSelectedTournamentId(tournaments[0].id);
    }
  }, [tournaments]);

  // Consume a one-time prefill deep-linked from a Match Schedule entry: pick the matching
  // tournament (which drives the auto-populated team list) and seed the remaining meta fields.
  // Older schedule entries (saved before Game/Match No existed there) carry no game number - Game/
  // Match No is then left to auto-increment below instead of always landing on the field's default
  // "1", which otherwise silently saves every game of the day as "Game 1" unless manually
  // corrected each time.
  React.useEffect(() => {
    if (!matchPrefill) return;
    setForceFullResultMode(true);
    setLoadedStage(matchPrefill.stage);
    setLoadedLeague(matchPrefill.league || "");
    setScheduledLineup((matchPrefill.teams || []).join("\n"));
    if (matchPrefill.league) {
      const matched = tournaments.find(t => t.name === matchPrefill.league);
      if (matched) setSelectedTournamentId(matched.id);
    }
    // Carries the stage the schedule entry was created under (Group/Survival/LCQ/Grand Final) into
    // the full result form, instead of always resetting to Group Stage - which also used to mean
    // the wrong team list (Group Stage's) got auto-populated for a Grand Final/Survival Stage/LCQ
    // schedule entry the moment "Enter Match Result" was clicked.
    setIsGrandFinal(!!matchPrefill.isGrandFinal);
    setIsSurvivalStage(!!matchPrefill.isSurvivalStage);
    setIsLastChanceQualifier(!!matchPrefill.isLastChanceQualifier);
    // Normalized league comparison (trim + case-insensitive) - an exact `===` here could undercount
    // how many games this day already has (whenever the schedule entry's league string differed by
    // stray whitespace/casing from the matches already saved for it), suggesting a Game/Match No
    // that collides with an already-used one instead of the real next number. Two real matches
    // sharing the same (date, Game/Match No) then silently collapse into one "game" everywhere that
    // counts distinct Grand Final games (e.g. Smash Rule's total games played).
    const existingGamesForDay = matchPrefill.league && matchPrefill.date
      ? matches.filter(m => !m.isDailyStats && (m.league || "").trim().toLowerCase() === matchPrefill.league!.trim().toLowerCase() && m.date === matchPrefill.date).length
      : 0;
    const nextGameNo = matchPrefill.gameNo || String(existingGamesForDay + 1);
    setMeta(prev => ({
      ...prev,
      ...(matchPrefill.map ? { map: matchPrefill.map } : {}),
      ...(matchPrefill.date ? { date: matchPrefill.date } : {}),
      ...(matchPrefill.time ? { time: matchPrefill.time } : {}),
      ...(matchPrefill.matchCode ? { matchCode: matchPrefill.matchCode } : {}),
      gameNo: nextGameNo,
      totalGame: nextGameNo
    }));
    if (onConsumedMatchPrefill) onConsumedMatchPrefill();
  }, [matchPrefill]);

  // Deep-link from a Match Schedule entry's "Edit" action: load that entry's own data into the
  // schedule-only fields (locked into schedule mode below) instead of Match Schedule's own
  // separate edit form, so there's one place to create or edit a not-yet-played match. Stays
  // applied for as long as editingSchedule is set (the parent clears it via onClose) - guarded by
  // id here so it doesn't re-stomp in-progress edits if the parent's schedules list happens to
  // re-render with a new object for the same entry.
  const prevEditingScheduleIdRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    const id = editingSchedule?.id || null;
    if (!editingSchedule || prevEditingScheduleIdRef.current === id) return;
    prevEditingScheduleIdRef.current = id;
    setLoadedStage(editingSchedule.stage);
    setLoadedLeague(editingSchedule.league || "");
    if (editingSchedule.league) {
      const matched = tournaments.find(t => t.name === editingSchedule.league);
      if (matched) setSelectedTournamentId(matched.id);
    }
    setIsGrandFinal(!!editingSchedule.isGrandFinal);
    setIsSurvivalStage(!!editingSchedule.isSurvivalStage);
    setIsLastChanceQualifier(!!editingSchedule.isLastChanceQualifier);
    const gmt7Parts = isoToGmt7Parts(editingSchedule.scheduledAt);
    setMeta(prev => ({
      ...prev,
      matchCode: editingSchedule.matchCode || "",
      gameNo: editingSchedule.gameNo || "1",
      totalGame: editingSchedule.gameNo || "1",
      ...(gmt7Parts ? { date: gmt7Parts.date } : {}),
      time: gmt7Parts?.time || "",
      ...(editingSchedule.map ? { map: editingSchedule.map } : {}),
      liveLink: editingSchedule.liveLink || ""
    }));
    setScheduleTeamsInput((editingSchedule.teams || []).join("\n"));
  }, [editingSchedule, tournaments]);

  const activeWeek = activeTournament?.activeWeek || "1";

  const latestTournaments = React.useRef(tournaments);
  latestTournaments.current = tournaments;
  const updateActiveTournament = (updates: Partial<TournamentPreset>) => {
    const updated = latestTournaments.current.map(t => t.id === selectedTournamentId ? { ...t, ...updates } : t);
    latestTournaments.current = updated;
    setTournaments(updated);

    if (onUpdateTournaments) {
      onUpdateTournaments(updated);
    }
  };

  const handleCreateTournament = () => {
    const newId = `tournament_${Date.now()}`;
    const newTour: TournamentPreset = {
      id: newId,
      name: `New Tournament ${tournaments.length + 1}`,
      format: "16",
      activeMatchup: "A_B",
      activeGroup: "A",
      activeWeek: "1",
      tiebreaker: "WWCD-PlacementPoint-Kill",
      stages: [],
      teams16Text: "",
      groupAText: "",
      groupBText: "",
      groupCText: ""
    };
    const updated = [...tournaments, newTour];
    setTournaments(updated);
    setSelectedTournamentId(newId);

    if (onUpdateTournaments) {
      onUpdateTournaments(updated);
    }
    
    setSuccessMsg("New tournament created successfully!");
    setTimeout(() => setSuccessMsg(""), 2000);
  };

  const handleDeleteTournament = (idToDelete?: string) => {
    const targetId = idToDelete || selectedTournamentId;
    if (tournaments.length <= 1) {
      setErrorMsg("Failed to delete! At least 1 tournament must remain registered.");
      setTimeout(() => setErrorMsg(""), 3000);
      return;
    }
    const updated = tournaments.filter(t => t.id !== targetId);
    setTournaments(updated);
    if (targetId === selectedTournamentId) {
      setSelectedTournamentId(updated[0].id);
    }

    if (onUpdateTournaments) {
      onUpdateTournaments(updated);
    }
    setSuccessMsg("Tournament deleted successfully!");
    setTimeout(() => setSuccessMsg(""), 2000);
  };

  const getTeamsFromActiveTournament = (tour: TournamentPreset): string[] => {
    if (tour.format === "16") return savedLineupNames(tour.teams16Text, "Team").slice(0, 16);
    const groups = {
      A: savedLineupNames(getGroupTextForWeek(tour, "A", tour.activeWeek || "1"), "Group A Team"),
      B: savedLineupNames(getGroupTextForWeek(tour, "B", tour.activeWeek || "1"), "Group B Team"),
      C: savedLineupNames(getGroupTextForWeek(tour, "C", tour.activeWeek || "1"), "Group C Team"),
      D: savedLineupNames(getGroupTextForWeek(tour, "D", tour.activeWeek || "1"), "Group D Team"),
      E: savedLineupNames(getGroupTextForWeek(tour, "E", tour.activeWeek || "1"), "Group E Team")
    };
    if (tour.format === "32") return groups[tour.activeGroup === "B" ? "B" : "A"].slice(0, 16);
    const matchup = tour.format === "20"
      ? (["ABCD", "ABCE", "ABDE", "ACDE", "BCDE"].includes(tour.activeMatchup) ? tour.activeMatchup : "ABCD")
      : (["A_B", "A_C"].includes(tour.activeMatchup) ? tour.activeMatchup.replace("_", "") : "BC");
    const limit = tour.format === "20" ? 4 : 8;
    return Array.from(matchup).flatMap(group => groups[group as keyof typeof groups].slice(0, limit));
  };
  // Which team list feeds the "MODIFY LOBBY STANDINGS" grid depends on which stage is currently
  // checked (Grand Final / Survival Stage / Last Chance Qualifier all get their own free-form list,
  // set up in Tournament Settings, instead of reusing Group Stage's format-driven teams16Text/
  // groupA-E - their rosters differ in count and composition, so sharing one list would mean
  // overwriting one stage's roster to enter another's). Falls back to Group Stage's format-driven
  // list when none of those flags are checked.
  const getTeamsForCurrentStage = (tour: TournamentPreset): string[] => {
    const stageText = isGrandFinal ? tour.grandFinalTeamsText
      : isSurvivalStage ? tour.survivalStageTeamsText
      : isLastChanceQualifier ? tour.lastChanceQualifierTeamsText
      : undefined;
    if (stageText !== undefined) {
      return stageText.split("\n").map(t => t.trim()).filter(t => t.length > 0);
    }
    return getTeamsFromActiveTournament(tour);
  };

  const knownTournamentTeams = useMemo(() =>
    [...new Set(stagesForEditing.flatMap(stage => stage.lobbies.flatMap(lobby => lobby.teams)))].sort(),
  [stagesForEditing]);
  const historicalTeams = useMemo(() => [...new Set([
    ...tournaments.flatMap(tournament => configuredTournamentStages(tournament)
      .flatMap(stage => stage.lobbies.flatMap(lobby => lobby.teams))),
    ...matches.flatMap(match => match.teams.map(team => team.name)),
    ...roster.map(player => player.team)
  ].filter(Boolean))].sort(), [tournaments, matches, roster]);

  // Shared between the full result form and the schedule-only form (both need to pick which stage
  // a match belongs to) - one row instead of 3 stacked checkboxes, since a match can only be in one
  // of these at a time (or none, the default Group Stage). Picking a stage here also drives which
  // team list auto-fills below (Group Stage's format-driven lobby/group, or Grand Final/Survival
  // Stage/LCQ's own free-form list), so scheduling e.g. a Grand Final match here doesn't
  // accidentally fill in Group Stage's roster instead.
  const renderMatchStageBar = () => useConfiguredStage ? (
    <section className="match-stage-picker" aria-label="Match stage and lobby">
      {loadedStage ? (
        <p><strong>Stage</strong> · {matchStageLabel(loadedStage)}</p>
      ) : configuredStages.length === 0 ? (
        <p>Add a stage and lineup in Tournament Settings.</p>
      ) : (
        <>
          <label>Stage
            <select aria-label="Stage" value={selectedStageId} onChange={event => {
              const stage = configuredStages.find(item => item.id === event.target.value);
              setSelectedStageId(event.target.value);
              setSelectedLobbyId(stage?.lobbies.length === 1 ? stage.lobbies[0].id : "");
              setIsGrandFinal(stage?.kind === "final");
              setIsSurvivalStage(stage?.kind === "survival");
              setIsLastChanceQualifier(stage?.kind === "lastChance");
            }}>
              <option value="">Select a stage</option>
              {configuredStages.map(stage => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
            </select>
          </label>
          {selectedStage && selectedStage.lobbies.length > 1 && (
            <label>{selectedStage.drawGroups ? "Matchup" : "Group"}
              <select aria-label={selectedStage.drawGroups ? "Matchup" : "Group"} value={selectedLobbyId} onChange={event => setSelectedLobbyId(event.target.value)}>
                <option value="">{selectedStage.drawGroups ? "Select a matchup" : "Select a group"}</option>
                {selectedStage.lobbies.map(lobby => <option key={lobby.id} value={lobby.id}>{lobby.name}</option>)}
              </select>
            </label>
          )}
          {selectedStage?.note && <p>{selectedStage.note}</p>}
          {selectedLobby && selectedLobby.teams.length === 0 && <p>Add the stage lineup in Tournament Settings before entering a result.</p>}
        </>
      )}
    </section>
  ) : (
    <div className={`flex flex-wrap items-center gap-3 p-3 rounded-xl border transition-all ${
      isDarkMode ? "bg-slate-950/40 border-slate-850" : "bg-slate-50 border-slate-200"
    }`}>
      <span className="text-[10px] font-mono font-bold text-slate-500 uppercase shrink-0">Match Stage:</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {([
          ["group", "Group Stage"],
          ["survival", "Survival Stage"],
          ["lcq", "Last Chance Qualifier"],
          ["final", "Grand Final"]
        ] as const).map(([key, label]) => {
          const isActive = key === "group" ? (!isGrandFinal && !isSurvivalStage && !isLastChanceQualifier)
            : key === "survival" ? isSurvivalStage
            : key === "lcq" ? isLastChanceQualifier
            : isGrandFinal;
          const activeClass = key === "survival" ? "bg-teal-500 border-teal-500 text-slate-950"
            : key === "lcq" ? "bg-indigo-500 border-indigo-500 text-slate-950"
            : key === "final" ? "bg-amber-500 border-amber-500 text-slate-950"
            : isDarkMode ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-slate-300 border-slate-300 text-slate-900";
          return (
            <button
              key={key}
              type="button"
              onClick={() => {
                setIsGrandFinal(key === "final");
                setIsSurvivalStage(key === "survival");
                setIsLastChanceQualifier(key === "lcq");
              }}
              title={
                key === "survival" ? "Its own fresh-points table in Standings, separate from Overall and Grand Final"
                : key === "lcq" ? "Its own fresh-points table in Standings, separate from Overall, Survival Stage and Grand Final"
                : key === "final" ? "Separated from the overall standings of the same league in Standings"
                : undefined
              }
              className={`px-3 py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase tracking-wide transition-all cursor-pointer border ${
                isActive ? activeClass : isDarkMode ? "bg-slate-900 border-slate-800 text-slate-400 hover:text-white" : "bg-white border-slate-200 text-slate-600 hover:text-slate-900"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

    </div>
  );

  // Auto-populate teams to standings on change of tournament settings, format, or which stage is
  // checked (only if not editing an existing match) - each stage pulls from its own team list.
  React.useEffect(() => {
    if (!editingMatch && useConfiguredStage && !editingSchedule) {
      setTeams(selectedLineup.split("\n").filter(Boolean).map((name, index) => createEmptyTeam(name, index + 1)));
    } else if (!editingMatch && !useConfiguredStage && activeTournament) {
      const names = getTeamsForCurrentStage(activeTournament);
      const newTeams: Team[] = names.map((name, idx) => {
        const placement = idx + 1;
        return {
          name,
          placement,
          placementPoints: calculatePlacementPoints(placement),
          eliminationPoints: 0,
          bonusPoints: 0,
          totalPoints: calculatePlacementPoints(placement),
          wwcd: placement === 1,
          players: []
        };
      });
      setTeams(newTeams);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTournamentId, activeTournament?.format, activeTournament?.activeMatchup, activeTournament?.activeGroup, activeWeek, editingMatch, editingSchedule, isGrandFinal, isSurvivalStage, isLastChanceQualifier, useConfiguredStage, selectedStageId, selectedLobbyId, selectedLineup]);

  // Auto-fill the schedule-mode Participating Teams from whichever stage is currently picked in
  // the Match Stage bar (Group Stage's format-driven lobby/group, or Grand Final/Survival Stage/
  // LCQ's own free-form list - same source getTeamsForCurrentStage already gives the full form
  // above), whenever schedule mode turns on, the league changes, or the stage picked changes - so
  // scheduling e.g. a Grand Final match doesn't silently fill in Group Stage's roster instead.
  // Still freely editable afterward (only re-fills on that change, not on every keystroke).
  // Skipped while editing an existing schedule entry - that entry's own team list was already
  // loaded by the editingSchedule effect above and shouldn't be replaced with the stage default.
  React.useEffect(() => {
    if (!isScheduleOnly || !activeTournament || editingSchedule) return;
    setScheduleTeamsInput(useConfiguredStage ? selectedLineup : getTeamsForCurrentStage(activeTournament).join("\n"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isScheduleOnly, selectedTournamentId, activeTournament?.activeGroup, activeTournament?.activeMatchup, activeWeek, isGrandFinal, isSurvivalStage, isLastChanceQualifier, useConfiguredStage, selectedStageId, selectedLobbyId, selectedLineup]);

  // Sync current metadata league to the active tournament name
  React.useEffect(() => {
    const league = loadedStage && loadedLeague ? loadedLeague : activeTournament?.name;
    if (league) handleMetaChange("league", league);
  }, [selectedTournamentId, activeTournament?.name, loadedStage, loadedLeague]);

  const applyFormatAndTeamsToLobby = () => {
    if (!activeTournament) return;
    const teamNames = useConfiguredStage ? selectedLineup.split("\n").filter(Boolean) : getTeamsForCurrentStage(activeTournament);
    const newTeams: Team[] = teamNames.map((name, idx) => {
      const placement = idx + 1;
      return {
        name,
        placement,
        placementPoints: calculatePlacementPoints(placement),
        eliminationPoints: 0,
        bonusPoints: 0,
        totalPoints: calculatePlacementPoints(placement),
        wwcd: placement === 1,
        players: []
      };
    });

    setTeams(newTeams);
  };

  // Update team names/lineup from current lobby settings while keeping
  // whatever kills, placement order, and player data have already been entered.
  const handleUpdateTeamsFromLobby = () => {
    if (!activeTournament) return;
    const teamNames = useConfiguredStage ? selectedLineup.split("\n").filter(Boolean) : getTeamsForCurrentStage(activeTournament);

    setTeams(prev => teamNames.map((name, idx) => {
      const existing = prev[idx];
      if (existing) {
        return { ...existing, name };
      }
      const placement = idx + 1;
      return createEmptyTeam(name, placement);
    }));

    setSuccessMsg("Teams updated successfully! Kills & player data already entered remain saved.");
    setTimeout(() => setSuccessMsg(""), 2500);
  };

  // Seeds the Grand Final starting bonus (see grandFinalBonusByTeam) from the tournament's overall
  // regular-season standing - a one-time, tournament-level value, not tied to any single match.
  // Two sources, per finalBonusMode: the raw accumulated League Points total (default), or a
  // separate bonus value per final standing (leagueStandings is already sorted by rank, so its
  // index directly maps to finalBonusPointsTable).
  const handleFillGrandFinalBonus = () => {
    if (!activeTournament?.leagueRankPointsEnabled) return;
    const leagueStandings = calculateLeagueRankStandings(
      matches,
      activeTournament.name,
      activeTournament.leagueRankPointsTable || [],
      activeTournament.tiebreaker || "WWCD-PlacementPoint-Kill",
      undefined,
      activeTournament.leagueRankStageId
    );
    if (leagueStandings.length === 0) {
      setErrorMsg("No weekly standings found for the selected league points source.");
      setSuccessMsg("");
      return;
    }
    const useRankTable = activeTournament.finalBonusMode === "rankTable";
    const finalBonusPointsTable = activeTournament.finalBonusPointsTable || [];
    const bonusByTeam = { ...activeTournament.grandFinalBonusByTeam };
    leagueStandings.forEach((s, idx) => {
      bonusByTeam[s.team] = useRankTable ? (finalBonusPointsTable[idx] || 0) : s.totalLeaguePoints;
    });

    updateActiveTournament({ grandFinalBonusByTeam: bonusByTeam });
    setErrorMsg("");
    setSuccessMsg("Grand Finals starting bonus filled in.");
    setTimeout(() => setSuccessMsg(""), 2500);
  };

  // Stats actually tracked (via Player Input Panel's customColumns) for the currently selected
  // league - only these make sense to divide/weight as an MVP Score aspect.
  const numericStatOptions = useMemo(() => {
    const seen = new Map<string, { key: string; label: string }>();
    const league = (activeTournament?.name || meta.league || "").trim().toLowerCase();
    if (!league) return [];
    dailyStats.forEach((d) => {
      if ((d.league || "").trim().toLowerCase() !== league) return;
      (d.customColumns || []).forEach((c) => {
        if (c.key === "name" || c.key === "team") return;
        const isUsable = c.type === "number" || c.type === "time" ||
          (c.type === "string" && (d.teams || []).some((t) => (t.players || []).some((p: any) => looksLikeTimeValue(p[c.key]))));
        if (!isUsable) return;
        const canonicalKey = canonicalCustomKey(c.key, c.label);
        if (seen.has(canonicalKey)) return;
        seen.set(canonicalKey, { key: canonicalKey, label: c.label });
      });
    });
    return Array.from(seen.values());
  }, [dailyStats, activeTournament?.name, meta.league]);

  const mvpFormula = activeTournament?.mvpFormula || [];

  const handleUpdateMvpFormula = (newFormula: { key: string; label: string; weight: number }[]) => {
    updateActiveTournament({ mvpFormula: newFormula });
  };

  const handleAddMvpAspect = () => {
    const firstOption = numericStatOptions.find((o) => !mvpFormula.some((a) => a.key === o.key)) || numericStatOptions[0];
    if (!firstOption) return;
    handleUpdateMvpFormula([...mvpFormula, { key: firstOption.key, label: firstOption.label, weight: 0 }]);
  };

  const handleRemoveMvpAspect = (idx: number) => {
    handleUpdateMvpFormula(mvpFormula.filter((_, i) => i !== idx));
  };

  const handleChangeMvpAspectKey = (idx: number, key: string) => {
    const opt = numericStatOptions.find((o) => o.key === key);
    if (!opt) return;
    handleUpdateMvpFormula(mvpFormula.map((a, i) => (i === idx ? { ...a, key: opt.key, label: opt.label } : a)));
  };

  const handleChangeMvpAspectWeight = (idx: number, weight: number) => {
    handleUpdateMvpFormula(mvpFormula.map((a, i) => (i === idx ? { ...a, weight } : a)));
  };

  // Drag and Drop State
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [touchOverIndex, setTouchOverIndex] = useState<number | null>(null);
  const [resultPickerIndex, setResultPickerIndex] = useState<number | null>(null);
  const pickerTeam = resultPickerIndex === null ? null : teams[resultPickerIndex];

  const reorderTeams = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= teams.length) return;
    setTeams(prev => {
      const updated = [...prev];
      const draggedItem = updated[fromIndex];
      updated.splice(fromIndex, 1);
      updated.splice(toIndex, 0, draggedItem);

      // Auto-update placements based on new index/order
      return updated.map((t, idx) => {
        const placement = idx + 1;
        const elims = Number(t.eliminationPoints) || 0;
        const bonus = Number(t.bonusPoints) || 0;
        const placementPoints = calculatePlacementPoints(placement);
        return {
          ...t,
          placement,
          placementPoints,
          totalPoints: placementPoints + elims + bonus,
          wwcd: placement === 1,
          players: t.players || []
        };
      });
    });
  };

  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === index) return;
    reorderTeams(draggedIndex, index);
    setDraggedIndex(null);
  };

  // Touch (mobile) drag-and-drop support — native HTML5 DnD does not fire on touch devices,
  // so the grip handle is reordered manually by tracking the row under the finger.
  const handleGripTouchStart = (index: number) => {
    setDraggedIndex(index);
    setTouchOverIndex(index);
  };

  const handleGripTouchMove = (e: React.TouchEvent) => {
    if (draggedIndex === null) return;
    const touch = e.touches[0];
    if (!touch) return;
    const el = document.elementFromPoint(touch.clientX, touch.clientY);
    const row = el?.closest("tr[data-team-index]") as HTMLElement | null;
    if (row) {
      const overIdx = Number(row.dataset.teamIndex);
      if (!Number.isNaN(overIdx)) {
        setTouchOverIndex(overIdx);
      }
    }
  };

  const handleGripTouchEnd = () => {
    if (draggedIndex !== null && touchOverIndex !== null) {
      reorderTeams(draggedIndex, touchOverIndex);
    }
    setDraggedIndex(null);
    setTouchOverIndex(null);
  };

  const prevEditingMatchRef = React.useRef<Match | null>(null);

  // Handle editing prefill
  React.useEffect(() => {
    const prev = prevEditingMatchRef.current;
    prevEditingMatchRef.current = editingMatch || null;

    if (editingMatch) {
      if (!prev || prev.id !== editingMatch.id) {
        const matchLeague = editingMatch.league || "";
        setMeta({
          date: editingMatch.date || getTodayDateString(),
          time: editingMatch.time || "",
          matchCode: editingMatch.matchCode || "",
          league: matchLeague,
          totalGame: editingMatch.totalGame || "1",
          gameNo: editingMatch.gameNo || "1",
          map: editingMatch.map || "Erangel",
          liveLink: editingMatch.liveLink || ""
        });
        setIsGrandFinal(!!editingMatch.isGrandFinal);
        setLoadedStage(editingMatch.stage);
        setLoadedLeague(matchLeague);
        setIsSurvivalStage(!!editingMatch.isSurvivalStage);
        setIsLastChanceQualifier(!!editingMatch.isLastChanceQualifier);

        // Find matching tournament preset by name to keep dropdown synchronized
        const matchingTour = tournaments.find(t => t.name.toLowerCase().trim() === matchLeague.toLowerCase().trim());
        if (matchingTour) {
          setSelectedTournamentId(matchingTour.id);
        }

        if (editingMatch.teams) {
          setTeams(editingMatch.teams.map(t => {
            const bonus = Number(t.bonusPoints) || 0;
            return {
              name: t.name || "",
              placement: t.placement || 1,
              placementPoints: calculatePlacementPoints(t.placement || 1),
              eliminationPoints: t.eliminationPoints || 0,
              bonusPoints: bonus,
              totalPoints: (calculatePlacementPoints(t.placement || 1)) + (t.eliminationPoints || 0) + bonus,
              wwcd: t.placement === 1,
              players: t.players || []
            };
          }));
        }
      }
    } else {
      if (prev !== null) {
        setMeta({
          date: getTodayDateString(),
          time: "",
          matchCode: "",
          league: activeTournament?.name || "",
          totalGame: "1",
          gameNo: "1",
          map: "Erangel",
          liveLink: ""
        });
        setIsGrandFinal(false);
        setIsSurvivalStage(false);
        setIsLastChanceQualifier(false);
        applyFormatAndTeamsToLobby();
      }
    }
  }, [editingMatch, tournaments, activeTournament]);

  const handleMetaChange = (field: string, value: string) => {
    setMeta(prev => ({ ...prev, [field]: value }));
  };

  const handleTeamChange = (teamIdx: number, field: keyof Team, value: any) => {
    setTeams(prev => {
      const updated = [...prev];
      if (field === "placement") {
        const placement = Number(value) || 16;
        const elims = Number(updated[teamIdx].eliminationPoints) || 0;
        const bonus = Number(updated[teamIdx].bonusPoints) || 0;
        const placementPoints = calculatePlacementPoints(placement);
        updated[teamIdx] = {
          ...updated[teamIdx],
          placement,
          placementPoints,
          totalPoints: placementPoints + elims + bonus,
          wwcd: placement === 1
        };
      } else if (field === "eliminationPoints") {
        const elims = Number(value) || 0;
        const bonus = Number(updated[teamIdx].bonusPoints) || 0;
        const placementPoints = calculatePlacementPoints(updated[teamIdx].placement);
        updated[teamIdx] = {
          ...updated[teamIdx],
          eliminationPoints: elims,
          totalPoints: placementPoints + elims + bonus
        };
      } else {
        updated[teamIdx] = {
          ...updated[teamIdx],
          [field]: value
        };
      }
      return updated;
    });
  };

  // Saves the "hasn't happened yet" toggle's simplified fields as a Schedule entry instead of a
  // full match result. Reuses meta.date/meta.time (the same fields the full form already has)
  // rather than asking for the scheduled time a second time.
  const handleSubmitSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");
    if (!onSaveSchedule) {
      setErrorMsg("Schedule saving isn't available right now.");
      return;
    }
    setIsSubmitting(true);
    try {
      if (!meta.league.trim()) throw new Error("Select a tournament in Tournament Settings.");
      if (useConfiguredStage && !stageSnapshot) throw new Error("Select a stage and lobby.");
      // Include the saved lineups across stages so a Grand
      // Final/Survival Stage/LCQ team name - or an ABBR for one - canonicalizes correctly too.
      const teams = scheduleTeamsInput.split("\n").map(t => t.trim()).filter(Boolean)
        .map(t => canonicalizeTeamName(t, knownTournamentTeams, activeTournament?.teamAbbreviations));
      if (stageSnapshot && (teams.length > 16 || new Set(teams.map(team => team.toLowerCase())).size !== teams.length)) {
        throw new Error("A lobby can have up to 16 teams with no duplicates.");
      }
      const scheduledAtIso = gmt7ToIso(meta.date, meta.time);

      await onSaveSchedule({
        id: editingSchedule?.id,
        league: meta.league.trim(),
        matchCode: meta.matchCode.trim(),
        gameNo: meta.gameNo.trim() || undefined,
        teams,
        map: meta.map,
        scheduledAt: scheduledAtIso,
        liveLink: meta.liveLink.trim(),
        isFinished: editingSchedule?.isFinished ?? false,
        stage: stageSnapshot,
        isGrandFinal,
        isSurvivalStage,
        isLastChanceQualifier
      });
      setSuccessMsg(editingSchedule ? "Schedule updated successfully!" : "Match scheduled successfully!");
      setTimeout(() => onClose(), 1200);
    } catch (err: any) {
      console.error(err);
      setErrorMsg(err.message || "An error occurred while saving the schedule.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submit Logic
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");
    setIsSubmitting(true);

    try {
      // Validate manual mode
      if (!meta.league.trim()) throw new Error("Select a tournament in Tournament Settings.");
      if (useConfiguredStage && !stageSnapshot) throw new Error("Select a stage and lobby.");
      if (teams.length === 0 || (stageSnapshot && teams.length > 16)) {
        throw new Error("Add between 1 and 16 teams to the lobby before saving a match result.");
      }
      if (teams.some(t => !t.name.trim())) {
        throw new Error("All team names must be filled in.");
      }

      // Catches the same (league, Match Code, Game/Match No, stage) combo being saved twice for two
      // genuinely different matches - a real data-entry mistake within the same session/day label.
      // Deliberately keyed on Match Code, NOT Date: Match Code is a game's original session/day
      // label (e.g. "D7") and stays put even when a match gets postponed to a different calendar
      // Date - only Date/Time change to reflect when it actually happened. A postponed match
      // keeping its original Game/Match No can then legitimately land on the same calendar Date as
      // that new day's own native game with the same number (two different real games sharing a
      // Date+gameNo pair by coincidence) - that's expected, not an error, so Date is not part of
      // this check. Two matches silently sharing one true (matchCode, gameNo) slot get merged into
      // a single "game" everywhere that counts distinct Grand Final games (e.g. Smash Rule's
      // replay), undercounting the total and scrambling its game-by-game math - so this is caught
      // here, at save time, instead of surfacing confusingly much later in Standings.
      const trimmedGameNo = meta.gameNo.trim();
      const trimmedMatchCode = meta.matchCode.trim();
      const trimmedLeague = meta.league.trim();
      const collision = matches.find(m =>
        m.id !== editingMatch?.id &&
        !m.isDailyStats &&
        (m.league || "").trim().toLowerCase() === trimmedLeague.toLowerCase() &&
        (m.matchCode || "").trim().toLowerCase() === trimmedMatchCode.toLowerCase() &&
        (m.gameNo || "").trim() === trimmedGameNo &&
        (m.stage && stageSnapshot
          ? m.stage.stageId === stageSnapshot.stageId && m.stage.lobbyId === stageSnapshot.lobbyId
          : !!m.isGrandFinal === isGrandFinal && !!m.isSurvivalStage === isSurvivalStage && !!m.isLastChanceQualifier === isLastChanceQualifier)
      );
      if (collision) {
        throw new Error(`Match "${collision.matchCode}" (${formatDateDMY(collision.date)}, ${collision.time || "no time set"}) already uses Game/Match No ${trimmedGameNo || "(empty)"} for this league/stage. Give this match a different Game/Match No.`);
      }

      // Auto-calculate final values for each team
      const processedTeams = teams.map(t => {
        const eliminationPoints = Number(t.eliminationPoints) || 0;
        const bonusPoints = Number(t.bonusPoints) || 0;
        const placementPoints = calculatePlacementPoints(t.placement);
        return {
          ...t,
          eliminationPoints,
          bonusPoints,
          totalPoints: placementPoints + eliminationPoints + bonusPoints,
          wwcd: t.placement === 1,
          players: t.players || []
        };
      });

      const newMatch: Match = {
        id: editingMatch?.id,
        date: meta.date,
        time: meta.time,
        matchCode: meta.matchCode.trim(),
        league: meta.league.trim(),
        totalGame: meta.totalGame.trim(),
        gameNo: meta.gameNo.trim(),
        map: meta.map,
        patch: "", // Removed as requested
        liveLink: meta.liveLink.trim(),
        stage: stageSnapshot,
        isGrandFinal,
        isSurvivalStage,
        isLastChanceQualifier,
        teams: processedTeams.sort((a, b) => a.placement - b.placement)
      };

      await onSave(newMatch);
      setSuccessMsg("Match saved successfully!");
      setTimeout(() => onClose(), 1200);
    } catch (err: any) {
      console.error(err);
      setErrorMsg(err.message || "An error occurred while processing the data.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const scheduleMode = isScheduleOnly && !editingMatch;
  const legacyFormat = useConfiguredStage || isGrandFinal || isSurvivalStage || isLastChanceQualifier ? undefined : activeTournament?.format;
  const matchups = legacyFormat === "20" ? ["ABCD", "ABCE", "ABDE", "ACDE", "BCDE"] : ["A_B", "A_C", "B_C"];

  const renderTournamentSelect = () => (
    <label className="entry-field">
      Tournament
      <select aria-label="Tournament" value={selectedTournamentId} onChange={event => selectTournament(event.target.value)} disabled={!!loadedStage || tournaments.length === 0}>
        {tournaments.length === 0 && <option value="">No tournaments yet</option>}
        {tournaments.map(tournament => <option key={tournament.id} value={tournament.id}>{tournament.name}</option>)}
      </select>
    </label>
  );

  return (
    <div className="entry-panel match-entry">
      <datalist id="known-tournament-teams">
        {knownTournamentTeams.map(team => <option key={team} value={team} />)}
      </datalist>
      <div className="entry-heading entry-heading-actions">
        <h2 className="dashboard-section-title">
          {showRosterSettings ? "Tournament Settings" : editingMatch ? "Edit Match Result" : editingSchedule ? "Edit Schedule" : "Add Match Data"}
        </h2>
        <button type="button" className="site-button" onClick={() => setShowRosterSettings(open => !open)}>
          {showRosterSettings ? "Back to Match Entry" : "Tournament Settings"}
        </button>
      </div>

      {showRosterSettings ? (
        <div className="match-entry-content">
          <div className="match-settings-toolbar">
            {renderTournamentSelect()}
            <label className="entry-field tournament-team-count">
              Tournament team count
              <input
                type="number"
                min={1}
                step={1}
                placeholder="Optional"
                value={activeTournament?.teamCount ?? ""}
                disabled={!!loadedStage || !activeTournament}
                onChange={event => {
                  const { value, validity } = event.currentTarget;
                  if (validity.badInput) return;
                  if (!value) {
                    updateActiveTournament({ teamCount: undefined });
                    return;
                  }
                  const count = Number(value);
                  if (Number.isSafeInteger(count) && count > 0) updateActiveTournament({ teamCount: count });
                }}
              />
            </label>
            <div className="entry-lineup-actions">
              <button type="button" className="site-button" onClick={handleCreateTournament} disabled={!!loadedStage}>
                <Plus size={16} aria-hidden="true" /> New Tournament
              </button>
              <button type="button" className="site-button text-red-400" onClick={() => handleDeleteTournament()} disabled={!!loadedStage || !activeTournament || tournaments.length <= 1}>
                <Trash2 size={16} aria-hidden="true" /> Delete Tournament
              </button>
            </div>
          </div>
          <div className="admin-options tournament-settings-tabs" role="group" aria-label="Tournament settings sections">
            {([
              ["lineups", "Stages & Lineups"],
              ["rules", "Rules & Points"],
              ["advanced", "Advanced"]
            ] as const).map(([section, label]) => (
              <button type="button" key={section} aria-pressed={settingsSection === section} onClick={() => setSettingsSection(section)}>
                {label}
              </button>
            ))}
          </div>
          {activeTournament && !loadedStage && (
            <div key={activeTournament.id} hidden={settingsSection !== "lineups"}>
              <TournamentStageSettings
                stages={stagesForEditing}
                tournament={activeTournament.name}
                teamNames={historicalTeams}
                roster={roster}
                onApply={async (stages, players) => {
                  if (players.length) {
                    if (!onSaveRosterPlayers) throw new Error("Roster editing is unavailable here.");
                    await onSaveRosterPlayers(players);
                  }
                  updateActiveTournament({ stages, stageSettingsSaved: true });
                }}
                suggestionsId="known-tournament-teams"
              />
            </div>
          )}
          {settingsSection === "lineups" && loadedStage && <p className="entry-hint">Switch to a new match to edit the tournament lineup.</p>}
          {settingsSection === "rules" && activeTournament && (
            <TournamentScoringSettings options={activeTournament} stages={configuredStages} onChange={updateActiveTournament} />
          )}
          {!activeTournament && <p className="entry-hint">Create a tournament to set up its stages and teams.</p>}
          {settingsSection === "advanced" && activeTournament && (
            <div className="advanced-match-content">
              <section className="tournament-rule" aria-label="Tournament details">
                <div className="tournament-rule-grid">
                  <label className="entry-field">
                    Tournament name
                    <input
                      type="text"
                      value={tournamentName}
                      onChange={event => activeTournament && setRenameDraft({ id: activeTournament.id, name: event.target.value })}
                      disabled={isRenaming || !!loadedStage || !onRenameTournament}
                      onKeyDown={event => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void renameTournament();
                        }
                      }}
                    />
                  </label>
                  <button type="button" className="site-button self-end justify-self-start"
                    disabled={isRenaming || !!loadedStage || !onRenameTournament || !tournamentName.trim() || tournamentName.trim() === activeTournament?.name}
                    onClick={renameTournament}>
                    {isRenaming ? "Renaming…" : "Rename Tournament"}
                  </button>
                  <label className="entry-field">
                    Standings tiebreaker
                    <select
                      value={activeTournament?.tiebreaker || "WWCD-PlacementPoint-Kill"}
                      onChange={event => updateActiveTournament({ tiebreaker: event.target.value as TournamentPreset["tiebreaker"] })}
                    >
                      <option value="WWCD-PlacementPoint-Kill">WWCD → Placement → Kills</option>
                      <option value="WWCD-Kill-PlacementPoint">WWCD → Kills → Placement</option>
                    </select>
                  </label>
                </div>
                <label className="tournament-rule-toggle">
                  <input
                    type="checkbox"
                    checked={!!activeTournament?.highlighted}
                    onChange={event => updateActiveTournament({ highlighted: event.target.checked })}
                  />
                  Highlight this tournament in the dashboard
                </label>
              </section>

              {(() => {
                const bonuses = activeTournament?.grandFinalBonusByTeam || {};
                const finals = stagesForEditing.filter(stage => stage.kind === "final");
                const grandFinalTeams = [...new Map([
                  ...finals.flatMap(stage => stage.lobbies.flatMap(lobby => lobby.teams)),
                  ...matches.filter(match =>
                    match.league?.trim().toLowerCase() === activeTournament?.name.trim().toLowerCase() &&
                    (match.isGrandFinal || finals.some(stage => stage.id === match.stage?.stageId))
                  ).flatMap(match => match.teams.map(team => team.name)),
                  ...Object.keys(bonuses)
                ].map(team => team.trim()).filter(Boolean).map(team => [team.toLowerCase(), team])).values()];
                const enteredTeam = canonicalizeTeamName(bonusTeamName, knownTournamentTeams, activeTournament?.teamAbbreviations);
                const canAddTeam = Boolean(activeTournament && bonusTeamName.trim() &&
                  !grandFinalTeams.some(team => team.toLowerCase() === enteredTeam.toLowerCase()));
                const addBonusTeam = () => {
                  if (!canAddTeam) return;
                  updateActiveTournament({ grandFinalBonusByTeam: { ...bonuses, [enteredTeam]: 0 } });
                  setBonusTeamName("");
                };
                return (
                  <details className="advanced-match-settings">
                    <summary>Grand Finals Starting Bonus</summary>
                    <div className="advanced-match-content">
                      <p className="entry-hint">These points are added once to each team's Grand Finals total.</p>
                      {activeTournament && <GrandFinalBonusSource options={activeTournament} onChange={updateActiveTournament} onFill={handleFillGrandFinalBonus} />}
                      <div className="entry-lineup-actions">
                        <label className="entry-field">
                          Team
                          <input
                            aria-label="Team for starting bonus"
                            list="known-tournament-teams"
                            value={bonusTeamName}
                            onChange={event => setBonusTeamName(event.target.value)}
                            onKeyDown={event => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                addBonusTeam();
                              }
                            }}
                          />
                        </label>
                        <button type="button" className="site-button self-end" disabled={!canAddTeam} onClick={addBonusTeam}>Add Team</button>
                      </div>
                      {grandFinalTeams.length > 0 && (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          {grandFinalTeams.map((team: string) => (
                            <label key={team} className="entry-field">
                              <span className="truncate" title={team}>{team}</span>
                              <input
                                type="number"
                                aria-label={`Starting bonus for ${team}`}
                                step="any"
                                value={bonuses[team] || ""}
                                placeholder="0"
                                onChange={event => updateActiveTournament({
                                  grandFinalBonusByTeam: {
                                    ...bonuses,
                                    [team]: Number(event.target.value) || 0
                                  }
                                })}
                              />
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  </details>
                );
              })()}

              {/* Player Stats' MVP Score: per-league weighted formula, admin-only since only
                  admins can enter the underlying data (Player Input Panel) anyway. */}
              <div className="bg-slate-950/20 p-4 rounded-xl border border-slate-850/60 space-y-3">
                <div className="flex items-center gap-2">
                  <Crown className="w-4 h-4 text-amber-500 shrink-0" />
                  <span className="text-[10px] font-mono font-bold text-amber-500 uppercase tracking-wider">MVP Score Formula — {activeTournament?.name || meta.league}</span>
                </div>
                <p className="text-[9px] text-slate-500 leading-relaxed">
                  MVP Score (shown in Player Stats) = sum of, for each aspect below, (this player's total ÷ everyone's total for that stat) × weight.
                  Only stats already tracked in Player Input Panel for this league can be picked.
                </p>

                {mvpFormula.length === 0 ? (
                  <p className="text-xs text-slate-500 font-mono">No aspects configured yet - MVP Score stays hidden in Player Stats until you add at least one.</p>
                ) : (
                  <div className="space-y-2">
                    {mvpFormula.map((aspect, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <select
                          value={aspect.key}
                          onChange={(e) => handleChangeMvpAspectKey(idx, e.target.value)}
                          className={`flex-1 p-2 rounded-lg text-xs font-mono border focus:outline-none focus:ring-1 focus:ring-amber-500 cursor-pointer ${isDarkMode ? "bg-slate-900 border-slate-800 text-slate-100" : "bg-white border-slate-300 text-slate-900"}`}
                        >
                          {numericStatOptions.map((opt) => (
                            // Normalized to a consistent case here - a custom column's label is
                            // free text (e.g. "KNOCK" vs "Kills"), so left as-is it renders
                            // visually inconsistent next to the standard labels.
                            <option key={opt.key} value={opt.key}>{opt.label.toUpperCase()}</option>
                          ))}
                        </select>
                        <span className="text-[10px] text-slate-500 font-mono uppercase shrink-0">weight</span>
                        <input
                          type="number"
                          step="0.01"
                          value={aspect.weight}
                          onChange={(e) => handleChangeMvpAspectWeight(idx, Number(e.target.value) || 0)}
                          className={`w-20 p-2 rounded-lg text-xs font-mono border focus:outline-none focus:ring-1 focus:ring-amber-500 ${isDarkMode ? "bg-slate-900 border-slate-800 text-amber-400" : "bg-white border-slate-300 text-amber-600"}`}
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveMvpAspect(idx)}
                          className="p-2 rounded-lg border border-red-900/30 bg-red-950/20 hover:bg-red-900/30 text-red-400 cursor-pointer transition-all shrink-0"
                          title="Remove aspect"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleAddMvpAspect}
                  disabled={numericStatOptions.length === 0}
                  className="px-2.5 py-1 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed text-amber-500 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer border border-amber-500/20"
                >
                  <Plus className="w-3 h-3" />
                  Add Aspect
                </button>
              </div>

            </div>
          )}
          {(errorMsg || successMsg) && (
            <p role={errorMsg ? "alert" : "status"} className={errorMsg ? "entry-message entry-error" : "entry-message"}>
              {errorMsg || successMsg}
            </p>
          )}
        </div>
      ) : (
        <form onSubmit={scheduleMode ? handleSubmitSchedule : handleSubmit} className="match-entry-content">
          <section className="match-entry-section" aria-label="Competition">
            <h3>Competition</h3>
            <div className="match-entry-competition">
              {renderTournamentSelect()}
              {renderMatchStageBar()}
            </div>
            {(legacyFormat === "20" || legacyFormat === "24" || legacyFormat === "32") && (
              <div className="match-entry-rotation">
                {legacyFormat !== "32" && (
                  <label className="entry-field">
                    Week
                    <select value={activeWeek} onChange={event => updateActiveTournament({ activeWeek: event.target.value })}>
                      {["1", "2", "3"].map(week => <option value={week} key={week}>Week {week}</option>)}
                    </select>
                  </label>
                )}
                <label className="entry-field">
                  Lobby
                  {legacyFormat === "32" ? (
                    <select value={activeTournament.activeGroup || "A"} onChange={event => updateActiveTournament({ activeGroup: event.target.value })}>
                      <option value="A">Group A</option><option value="B">Group B</option>
                    </select>
                  ) : (
                    <select value={matchups.includes(activeTournament.activeMatchup) ? activeTournament.activeMatchup : legacyFormat === "20" ? "ABCD" : "B_C"} onChange={event => updateActiveTournament({ activeMatchup: event.target.value })}>
                      {matchups.map(matchup => <option key={matchup} value={matchup}>
                        {legacyFormat === "20" ? "Groups " + matchup.split("").join(" + ") : "Group " + matchup.replace("_", " vs ")}
                      </option>)}
                    </select>
                  )}
                </label>
              </div>
            )}
          </section>

          <section className="match-entry-section" aria-label="Match details">
            <div className="entry-heading-actions">
              <h3>Match Details</h3>
              <span className="entry-mode" data-schedule={scheduleMode}>{scheduleMode ? "Scheduled Match" : "Match Result"}</span>
            </div>
            <div className="match-entry-metadata">
              <label className="entry-field">
                Match code
                <input type="text" value={meta.matchCode} onChange={event => handleMetaChange("matchCode", event.target.value)} placeholder={scheduleMode ? "Week 1 Day 2" : "e.g. W1D1"} required />
              </label>
              <label className="entry-field">
                Game number
                <input type="text" value={meta.gameNo} onChange={event => {
                  handleMetaChange("gameNo", event.target.value);
                  if (!scheduleMode) handleMetaChange("totalGame", event.target.value);
                }} required={!scheduleMode} />
              </label>
              <label className="entry-field">
                Map
                <select value={meta.map} onChange={event => handleMetaChange("map", event.target.value)}>
                  {["Erangel", "Miramar", "Sanhok", "Rondo"].map(map => <option value={map} key={map}>{map}</option>)}
                </select>
              </label>
              <div className="entry-field">
                <label htmlFor="match-entry-date">Date</label>
                <div className="entry-date">
                  <input id="match-entry-date" type="date" value={meta.date} onChange={event => handleMetaChange("date", event.target.value)} required />
                  <button type="button" className="site-button" onClick={() => handleMetaChange("date", getTodayDateString())}>Today</button>
                </div>
              </div>
              <label className="entry-field">
                {scheduleMode ? "Time" : "Time (optional)"}
                <input type="time" value={meta.time} onChange={event => handleMetaChange("time", event.target.value)} required={scheduleMode} />
              </label>
              <label className="entry-field">
                Stream link (optional)
                <input type={scheduleMode ? "text" : "url"} value={meta.liveLink} onChange={event => handleMetaChange("liveLink", event.target.value)} placeholder="https://youtube.com/..." />
              </label>
            </div>
            {!editingMatch && !editingSchedule && !forceFullResultMode && onSaveSchedule && (
              <p className="entry-hint">A future date or time switches this form to scheduling.</p>
            )}
          </section>

          {scheduleMode ? (
            <section className="match-entry-section" aria-label="Participating teams">
              <h3>Participating Teams</h3>
              <p className="entry-hint">The selected lobby fills these slots. Edit individual teams if the lineup changes.</p>
              <TeamNameFields names={scheduleTeamsInput.split("\n")} onChange={names => setScheduleTeamsInput(names.join("\n"))} suggestionsId="known-tournament-teams" />
            </section>
          ) : (
            <section className="match-entry-section" aria-label="Lobby results">
              <div className="entry-heading-actions">
                <h3>Lobby Results <span className="entry-hint">({teams.length})</span></h3>
                {!editingMatch && (
                  <div className="entry-lineup-actions">
                    <button type="button" className="site-button" onClick={handleUpdateTeamsFromLobby} title="Refresh the names from the selected lobby while keeping the scores in each row">Refresh Lineup</button>
                    <button type="button" className="site-button" onClick={applyFormatAndTeamsToLobby} title="Restore the lobby lineup and clear match scores">Reset Lobby</button>
                  </div>
                )}
              </div>
              {teams.length > 0 ? (
                <>
                  <p className="entry-hint">Click a team to set its rank and kills.</p>
            <div className="match-results-table">
              <div className="overflow-x-auto w-full">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className={`text-left border-b ${isDarkMode ? "bg-slate-950 border-slate-850 text-slate-400" : "bg-slate-50 border-slate-200 text-slate-500"}`}>
                      <th className="py-2 px-1 w-12 text-center"><span className="sr-only">Reorder</span></th>
                      <th className="py-2 px-1.5 w-8 text-center font-bold uppercase text-[9px] tracking-wider">Rank</th>
                      <th className="py-2 px-2 min-w-[105px] font-bold uppercase text-[9px] tracking-wider">Team</th>
                      <th className="py-2 px-1 w-12 text-center font-bold uppercase text-[9px] tracking-wider">Kills</th>
                      <th className="py-2 px-2 w-16 text-center font-bold uppercase text-[9px] tracking-wider">Points</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${isDarkMode ? "divide-slate-850" : "divide-slate-100"}`}>
                    {teams.map((team, tIdx) => {
                      const placementPoints = calculatePlacementPoints(team.placement);
                      const elims = Number(team.eliminationPoints) || 0;
                      const bonus = Number(team.bonusPoints) || 0;
                      const isDraggingThis = draggedIndex === tIdx;
                      const isTouchDropTarget = draggedIndex !== null && draggedIndex !== tIdx && touchOverIndex === tIdx;

                      return (
                        <tr
                          key={tIdx}
                          data-team-index={tIdx}
                          draggable
                          onDragStart={(e) => handleDragStart(e, tIdx)}
                          onDragOver={handleDragOver}
                          onDrop={(e) => handleDrop(e, tIdx)}
                          className={`transition-all ${
                            isDraggingThis
                              ? "bg-amber-500/10 opacity-40 border-y-2 border-dashed border-amber-500"
                              : isTouchDropTarget
                              ? "bg-amber-500/10 border-y-2 border-dashed border-amber-500"
                              : isDarkMode ? "hover:bg-slate-900/40" : "hover:bg-slate-50/40"
                          }`}
                        >
                          {/* Grip Handle for Drag and Drop (mouse: HTML5 DnD, touch: manual tracking) + Up/Down reorder buttons */}
                          <td className="py-1.5 px-1 text-center" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-center gap-0.5">
                              <div className="flex flex-col">
                                <button
                                  type="button"
                                  onClick={() => reorderTeams(tIdx, tIdx - 1)}
                                  disabled={tIdx === 0}
                                  title="Move up"
                                  className="text-slate-500 hover:text-amber-500 disabled:opacity-20 disabled:hover:text-slate-500 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                >
                                  <ChevronUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => reorderTeams(tIdx, tIdx + 1)}
                                  disabled={tIdx === teams.length - 1}
                                  title="Move down"
                                  className="text-slate-500 hover:text-amber-500 disabled:opacity-20 disabled:hover:text-slate-500 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                >
                                  <ChevronDown className="w-3 h-3" />
                                </button>
                              </div>
                              <div
                                className="flex items-center justify-center cursor-grab active:cursor-grabbing text-slate-500 hover:text-amber-500 transition-colors touch-none"
                                style={{ touchAction: "none" }}
                                onTouchStart={() => handleGripTouchStart(tIdx)}
                                onTouchMove={handleGripTouchMove}
                                onTouchEnd={handleGripTouchEnd}
                                onTouchCancel={handleGripTouchEnd}
                              >
                                <GripVertical className="w-3 h-3" />
                              </div>
                            </div>
                          </td>
                          <td className="py-1.5 px-1.5 text-center text-slate-500 font-bold font-mono">
                            {team.placement}
                          </td>
                          <td className="py-1.5 px-2">
                            <button
                              type="button"
                              className="lobby-control lobby-team-button"
                              aria-haspopup="dialog"
                              onClick={() => setResultPickerIndex(tIdx)}
                            >
                              {team.name || `Select team (rank ${tIdx + 1})`}
                            </button>
                          </td>
                          <td className="py-1.5 px-1 text-center" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="lobby-control"
                              aria-label={`Edit kills for ${team.name || `rank ${tIdx + 1}`}, current count ${elims}`}
                              aria-haspopup="dialog"
                              onClick={() => setResultPickerIndex(tIdx)}
                            >
                              {elims}
                            </button>
                          </td>
                          <td className="py-1.5 px-2 text-center font-extrabold font-mono text-amber-500 text-[11px]">
                            {placementPoints + elims + bonus} <span className="text-[8px] text-slate-500 font-normal">pts</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
                </>
              ) : <p className="entry-hint">Select a lobby with teams to enter results.</p>}
              {resultPickerIndex !== null && pickerTeam && (
                <LobbyResultPicker
                  team={pickerTeam}
                  availableTeams={knownTournamentTeams.filter(name => !teams.some(team => team.name === name))}
                  lobbySize={teams.length}
                  onApply={(name, rank, kills) => {
                    const index = resultPickerIndex;
                    if (name !== pickerTeam.name) handleTeamChange(index, "name", name);
                    handleTeamChange(index, "eliminationPoints", kills);
                    if (rank !== pickerTeam.placement) reorderTeams(index, rank - 1);
                  }}
                  onClose={() => setResultPickerIndex(null)}
                />
              )}
            </section>
          )}

          {(errorMsg || successMsg) && (
            <p role={errorMsg ? "alert" : "status"} className={errorMsg ? "entry-message entry-error" : "entry-message"}>
              {errorMsg || successMsg}
            </p>
          )}
          <div className="entry-form-actions">
            <button type="button" onClick={onCancel || onClose} className="site-button">Back</button>
            <button type="submit" disabled={isSubmitting} className="site-button site-button-primary">
              {isSubmitting ? <RefreshCw size={16} className="animate-spin" aria-hidden="true" /> : scheduleMode ? <CalendarClock size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
              {isSubmitting ? "Saving..." : scheduleMode ? editingSchedule ? "Update Schedule" : "Save Schedule" : "Save Match Logs"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
