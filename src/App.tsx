import { useState, useEffect, useRef, useMemo, lazy, Suspense } from "react";
import { Activity, Users, PlusCircle, LogOut, Lock } from "lucide-react";
import { Match, ScheduleEntry, DailyStatsEntry } from "./types";
import type { PlayerStatsPeriod } from "./tournamentStages";
import { AuthScreen } from "./components/AuthScreen";
import type { MatchPrefill } from "./components/AddMatchForm";
import { SiteBrand, ThemeButton } from "./components/SiteChrome";
import type { RosterPlayer } from "./components/RosterManager";
import { MatchExplorer } from "./components/MatchExplorer";
import { MatchSchedule } from "./components/MatchSchedule";
import { ApiError, apiRequest } from "./api";

import { createPlayerIdentityResolver, isoToGmt7Parts, gmt7ToIso, getMatchScheduleKey, sameLeague } from "./utils";

const AddMatchForm = lazy(() => import("./components/AddMatchForm").then(module => ({ default: module.AddMatchForm })));
const PlayerStats = lazy(() => import("./components/PlayerStats").then(module => ({ default: module.PlayerStats })));
const HeadToHead = lazy(() => import("./components/HeadToHead").then(module => ({ default: module.HeadToHead })));
const RosterManager = lazy(() => import("./components/RosterManager").then(module => ({ default: module.RosterManager })));
const PlayerInputPanel = lazy(() => import("./components/PlayerInputPanel").then(module => ({ default: module.PlayerInputPanel })));
const TournamentStandings = lazy(() => import("./components/TournamentStandings").then(module => ({ default: module.TournamentStandings })));
const PmgcRace = lazy(() => import("./components/PmgcRace").then(module => ({ default: module.PmgcRace })));
const DropZoneSimulator = lazy(() => import("./components/DropZoneSimulator").then(module => ({ default: module.DropZoneSimulator })));

const PAGES: Record<string, { title: string; description: string }> = {
  matches: { title: "Matches", description: "Browse upcoming matches and recorded results." },
  tournamentStandings: { title: "Standings", description: "View team rankings by placement and elimination points for each tournament." },
  pmgcRace: { title: "PMGC Race", description: "Track each team's progress toward PMGC based on points from eligible tournaments." },
  playerStats: { title: "Player Stats", description: "Explore kills, damage, assists, and WWCDs from match results and player stat records." },
  rosterManager: { title: "Roster", description: "Browse team lineups by league." },
  headTohead: { title: "Head to Head", description: "Compare two players or teams across the same stats." },
  dropZones: { title: "Drop Zone", description: "Drag teams onto the map to plan drop zones. Pins reset when you leave this page." }
};
const ADMIN_PAGE = { title: "Admin", description: "Manage match schedules, results, and player stats." };

export default function App() {
  // Access credentials intentionally live only in memory. A refresh locks the app again.
  const [token, setToken] = useState<string | null>(null);
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem("pubgm_db_theme");
    return saved ? saved === "dark" : true;
  });
  const [activeTab, setActiveTab] = useState<string>("matches");
  
  // Data states
  const [matches, setMatches] = useState<Match[]>([]);
  const [roster, setRoster] = useState<RosterPlayer[]>([]);
  const [schedules, setSchedules] = useState<ScheduleEntry[]>([]);
  const [dailyStats, setDailyStats] = useState<DailyStatsEntry[]>([]);
  const [isLoadingMatches, setIsLoadingMatches] = useState(false);
  const [isLoadingRoster, setIsLoadingRoster] = useState(false);
  const [isLoadingSchedules, setIsLoadingSchedules] = useState(false);
  const [supabaseSetupNeeded, setSupabaseSetupNeeded] = useState(false);

  // Tournaments state synced across all tabs
  const [tournaments, setTournaments] = useState<any[]>([]);
  // Debounce ref for tournament autosave: group edits (e.g. typing team names)
  // fire onUpdateTournaments on every keystroke, so writes to the shared
  // database are batched instead of firing one request per keystroke.
  const tournamentSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tournamentWrites = useRef<Promise<void>>(Promise.resolve());

  const persistTournaments = async (updatedTournaments: any[], strict = false) => {
    try {
      await apiRequest("/tournaments", { method: "PUT", token: actionPassword, body: { tournaments: updatedTournaments } });
    } catch (error: any) {
      if (strict) throw error;
      showToast(error.message, "error");
    }
  };
  const queueTournamentWrite = (write: () => Promise<void>) => {
    const next = tournamentWrites.current.then(write);
    tournamentWrites.current = next.catch(() => {});
    return next;
  };

  // Update the form immediately and batch rapid edits before saving them to the API.
  const handleUpdateTournaments = (updatedTournaments: any[]) => {
    setTournaments(updatedTournaments);


    if (tournamentSaveTimeoutRef.current) {
      clearTimeout(tournamentSaveTimeoutRef.current);
    }
    tournamentSaveTimeoutRef.current = setTimeout(() => {
      tournamentSaveTimeoutRef.current = null;
      void queueTournamentWrite(() => persistTournaments(updatedTournaments));
    }, 800);
  };

  const handleRenameTournament = async (id: string, previousName: string, nextName: string) => {
    const pendingSave = tournamentSaveTimeoutRef.current;
    if (pendingSave) {
      clearTimeout(pendingSave);
      tournamentSaveTimeoutRef.current = null;
    }
    await queueTournamentWrite(async () => {
      if (pendingSave) await persistTournaments(tournaments, true);
      await apiRequest(`/tournaments/${encodeURIComponent(id)}/rename`, {
        method: "POST", token: actionPassword, body: { previousName, nextName }
      });      const move = <T extends { league?: string }>(entry: T): T =>
        sameLeague(entry.league, previousName) ? { ...entry, league: nextName } : entry;
      setTournaments(current => {
        const updated = current.map(tournament => tournament.id === id ? { ...tournament, name: nextName } : tournament);

        return updated;
      });
      setMatches(current => current.map(move));
      setSchedules(current => current.map(move));
      setDailyStats(current => current.map(move));
      setRoster(current => current.map(move));
      setPlayerInputTarget(current => current && move(current));
      setEditingMatch(current => current && move(current));
      setEditingScheduleEntry(current => current && move(current));
      setMatchPrefill(current => current && move(current));
    });
  };

  // Administrative verification
  const [actionPasswordVerified, setActionPasswordVerified] = useState(false);
  const [actionPassword, setActionPassword] = useState("");
  const [adminSubTab, setAdminSubTab] = useState<"playerInput" | "addMatch">("addMatch");

  // Edit match state
  const [editingMatch, setEditingMatch] = useState<Match | null>(null);

  // Deep-link from a Match Schedule entry's "Enter Match Result" button into Add New Match Data,
  // so the league/map/date/title don't have to be retyped after already being set on the schedule.
  // scheduleToFinishOnSaveId is remembered so that once the resulting match saves successfully,
  // that schedule entry is automatically flipped to Finished - no separate manual step needed.
  const [matchPrefill, setMatchPrefill] = useState<MatchPrefill | null>(null);
  const [scheduleToFinishOnSaveId, setScheduleToFinishOnSaveId] = useState<string | null>(null);

  const handleEnterScheduleResults = (schedule: ScheduleEntry) => {
    const gmt7Parts = isoToGmt7Parts(schedule.scheduledAt);
    setMatchPrefill({
      league: schedule.league,
      map: schedule.map,
      date: gmt7Parts?.date,
      time: gmt7Parts?.time,
      matchCode: schedule.matchCode,
      gameNo: schedule.gameNo,
      stage: schedule.stage,
      teams: schedule.teams,
      isGrandFinal: schedule.isGrandFinal,
      isSurvivalStage: schedule.isSurvivalStage,
      isLastChanceQualifier: schedule.isLastChanceQualifier
    });
    setScheduleToFinishOnSaveId(schedule.id || null);
    setEditingScheduleEntry(null);
    setAdminSubTab("addMatch");
    setActiveTab("admin");
  };

  // Deep-link from a Match Schedule entry's "Edit" (pencil) button into Add New Match Data's own
  // schedule-only mode, instead of Match Schedule having its own separate edit form - one place to
  // create or edit a not-yet-played match, so nothing needs entering twice.
  const [editingScheduleEntry, setEditingScheduleEntry] = useState<ScheduleEntry | null>(null);

  const handleEditScheduleEntry = (schedule: ScheduleEntry) => {
    setEditingScheduleEntry(schedule);
    setMatchPrefill(null);
    setScheduleToFinishOnSaveId(null);
    setAdminSubTab("addMatch");
    setActiveTab("admin");
  };

  // Bumped to force Add New Match Data (the embedded, non-modal instance) to remount with a blank
  // slate on "Back" - simpler and more reliable than resetting each of its many internal fields by
  // hand, and avoids the old behavior of leaving the Admin tab entirely on cancel (landing on
  // Matches, requiring a click back into Admin to get anywhere).
  const [addMatchFormResetKey, setAddMatchFormResetKey] = useState(0);

  // Deep-link from a finished Match Schedule entry down into its posted result in Match Explorer.
  // Matched by league + date, same pairing used everywhere else a schedule is tied to a match.
  const [matchFocusRequest, setMatchFocusRequest] = useState<{ id: string; token: number } | null>(null);

  const handleViewScheduledMatch = (schedule: ScheduleEntry) => {
    const scheduleKey = getMatchScheduleKey(schedule);
    const match = matches.find(record => getMatchScheduleKey(record) === scheduleKey);
    if (match?.id) setMatchFocusRequest({ id: match.id, token: Date.now() });
  };

  // Deep-link target for the Player Input Panel, set when "Edit" is clicked on an already-posted
  // player stats record from the Player Stats tab.
  const [playerInputTarget, setPlayerInputTarget] = useState<(PlayerStatsPeriod & { league: string }) | null>(null);

  const handleEditPlayerRecord = (league: string, period: PlayerStatsPeriod) => {
    setPlayerInputTarget({ league, ...period });
    setAdminSubTab("playerInput");
    setActiveTab("admin");
  };

  // Toast notifications
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);

  const showToast = (message: string, type: "success" | "error" | "info" = "success") => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(null);
    }, 4000);
  };

  // Remove sessions created by older versions so an update also locks open tabs.
  useEffect(() => {
    localStorage.removeItem("pubgm_db_token");
    localStorage.removeItem("pubgm_action_verified");
    localStorage.removeItem("pubgm_action_password");
  }, []);

  // Sync dark mode class
  useEffect(() => {
    const root = window.document.documentElement;
    if (isDarkMode) {
      root.classList.remove("light");
      localStorage.setItem("pubgm_db_theme", "dark");
    } else {
      root.classList.add("light");
      localStorage.setItem("pubgm_db_theme", "light");
    }
  }, [isDarkMode]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [activeTab]);

  const handleLogin = (newToken: string) => {
    setToken(newToken);
    showToast("Logged in successfully.", "success");
  };

  const handleLogout = () => {
    setToken(null);
    setActionPasswordVerified(false);
    setActionPassword("");
    showToast("Logged out.", "info");
  };

  // Before the Player Stats migration, daily/weekly/tournament-wide stats were saved as rows in
  // `matches` itself (matchCode "DAILY_...") rather than in the dedicated `daily_stats` table. That
  // migration copied them into `daily_stats` but the old rows were never deleted from `matches`, so
  // the same stats get double-counted (once as a "match" here, once as Daily Stats) until they are.
  // Filtering them out client-side keeps counts correct regardless of whether that cleanup has run.
  const filterOutLeftoverDailyStatMatches = (data: Match[]): Match[] =>
    data.filter(m => !(m.matchCode || "").startsWith("DAILY_"));

  const loadRecords = async <T,>(
    path: string, setRecords: (records: T[]) => void, setLoading?: (loading: boolean) => void
  ) => {
    if (!token) return;
    setLoading?.(true);
    try {
      setRecords(await apiRequest<T[]>(path, { token }));
    } catch (error: any) {
      if (error instanceof ApiError && error.status === 401) handleLogout();
      else if (error instanceof ApiError && error.code === "DATABASE_SETUP_NEEDED") setSupabaseSetupNeeded(true);
      else showToast(error.message, "error");
    } finally {
      setLoading?.(false);
    }
  };

  const fetchMatches = () => loadRecords<Match>(
    "/matches", data => setMatches(filterOutLeftoverDailyStatMatches(data)), setIsLoadingMatches
  );
  const fetchRoster = () => loadRecords<RosterPlayer>("/roster", setRoster, setIsLoadingRoster);
  const fetchSchedules = () => loadRecords<ScheduleEntry>("/schedules", setSchedules, setIsLoadingSchedules);
  const fetchTournaments = () => loadRecords("/tournaments", setTournaments);
  // The Player Input Panel always looks up and updates the existing row for a league+period (see
  // its foundDailyMatch lookup) rather than inserting a new one, so two rows should never share a
  // league+matchCode through normal use. If the matches->daily_stats migration's INSERT...SELECT
  // step ever ran more than once, though, every pre-migration period would have been copied in
  // twice - silently doubling every number for that period. Keeping only the highest-id (most
  // recently inserted) copy per league+matchCode neutralizes that regardless of cause.
  const dedupeDailyStats = (data: DailyStatsEntry[]): DailyStatsEntry[] => {
    const byKey = new Map<string, DailyStatsEntry>();
    data.forEach(d => {
      const key = `${(d.league || "").trim().toLowerCase()}__${d.matchCode}`;
      const existing = byKey.get(key);
      if (!existing || Number(d.id) > Number(existing.id)) {
        byKey.set(key, d);
      }
    });
    return Array.from(byKey.values());
  };

  const fetchDailyStats = () => loadRecords<DailyStatsEntry>("/daily-stats", data => setDailyStats(dedupeDailyStats(data)));
  useEffect(() => {
    if (token) {
      fetchMatches();
      fetchRoster();
      fetchTournaments();
      fetchSchedules();
      fetchDailyStats();
    }
  }, [token]);

  const verifyActionPassword = async (password: string): Promise<boolean> => {
    try {
      await apiRequest("/verify-action", { method: "POST", token, body: { password } });
      setActionPasswordVerified(true);
      setActionPassword(password);
      showToast("Verification successful! Admin mode active.", "success");
      return true;
    } catch (error: any) {
      if (!(error instanceof ApiError && error.status === 401)) showToast(error.message, "error");
      return false;
    }
  };

  const saveRecord = (path: string, entry: { id?: string }) => apiRequest(
    entry.id ? `${path}/${encodeURIComponent(entry.id)}` : path,
    { token: actionPassword, method: entry.id ? "PUT" : "POST", body: entry }
  );
  // Save/Edit Matches
  const handleSaveMatch = async (matchData: Match) => {
    const isEdit = !!matchData.id;
    const successMessage = isEdit ? "Successfully updated the match record." : "Successfully added a new match to the database.";

    // Runs after every successful save path below. When this was a brand-new (not edited) match
    // result, keeps Match Schedule in sync with it so the admin never has to separately remember
    // to go set one up - whether that's finishing the schedule entry explicitly linked via "Enter
    // Match Result" (scheduleToFinishOnSaveId), finishing any other not-yet-finished schedule entry
    // for the same league and date (the result was entered directly instead, e.g. via the same-
    // form "hasn't happened yet" toggle turned off), or - if genuinely no schedule entry exists yet
    // for it at all, e.g. a result for an already-played match entered straight in without ever
    // being scheduled ahead of time - creating one now (already Finished), the same shape Match
    // Schedule's own "Create Schedules" backfill button produces, instead of leaving it to show up in
    // that backfill's "no schedule yet" list until someone notices and clicks it manually.
    const finalizeSuccess = () => {
      setEditingMatch(null);
      fetchMatches();
      setActiveTab("matches");
      if (!isEdit) {
        // Normalized league comparison (trim + case-insensitive) - an exact `===` here used to mean
        // a match result entered directly (not via the "Enter Match Result" button, so
        // scheduleToFinishOnSaveId is unset) would silently fail to auto-finish its schedule entry
        // whenever the two records' league strings differed by stray whitespace or casing, leaving
        // that entry stuck looking "ongoing" in Match Schedule forever.
        const linkedSchedule = scheduleToFinishOnSaveId
          ? schedules.find(s => s.id === scheduleToFinishOnSaveId)
          : schedules.find(schedule => !schedule.isFinished && getMatchScheduleKey(schedule) === getMatchScheduleKey(matchData));
        if (linkedSchedule) {
          void handleSaveSchedule({ ...linkedSchedule, isFinished: true }).catch(() => {});
        } else {
          // No time was necessarily entered on the result (Time is optional there) - falls back to
          // the same default Match Schedule's own bulk backfill uses for exactly this situation.
          const scheduledAtIso = gmt7ToIso(matchData.date, matchData.time || "18:00");
          if (scheduledAtIso) {
            void handleSaveSchedule({
              league: matchData.league || "",
              matchCode: matchData.matchCode,
              gameNo: matchData.gameNo,
              teams: matchData.teams.map(t => t.name),
              map: matchData.map,
              scheduledAt: scheduledAtIso,
              liveLink: matchData.liveLink || "",
              isFinished: true,
              stage: matchData.stage,
              isGrandFinal: matchData.isGrandFinal,
              isSurvivalStage: matchData.isSurvivalStage,
              isLastChanceQualifier: matchData.isLastChanceQualifier
            }).catch(() => {});
          }
        }
        setScheduleToFinishOnSaveId(null);
      }
    };

    try {
      await saveRecord("/matches", matchData);
      showToast(successMessage, "success");
      finalizeSuccess();
    } catch (error: any) {
      showToast(error.message, "error");
      throw error;
    }
  };
  const deleteRecord = async (path: string, refresh: () => Promise<void>, message: string) => {
    try {
      await apiRequest(path, { method: "DELETE", token: actionPassword });
      showToast(message, "success");
      await refresh();
      return true;
    } catch (error: any) {
      if (error instanceof ApiError && error.status === 401) {
        setActionPasswordVerified(false);
        setActionPassword("");
      }
      showToast(error.message, "error");
      return false;
    }
  };

  const handleDeleteMatch = async (id: string) => {
    const match = matches.find(entry => entry.id === id);
    const schedule = match && schedules.find(entry => getMatchScheduleKey(entry) === getMatchScheduleKey(match));
    if (await deleteRecord(`/matches/${encodeURIComponent(id)}`, fetchMatches, "Match deleted.") && schedule?.id) {
      await handleDeleteSchedule(schedule.id);
    }
  };

  const handleSaveSchedule = async (entry: ScheduleEntry) => {
    try {
      await saveRecord("/schedules", entry);
      showToast(entry.id ? "Schedule updated." : "Schedule added.", "success");
      await fetchSchedules();
    } catch (error: any) {
      showToast(error.message, "error");
      throw error;
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    await deleteRecord(`/schedules/${encodeURIComponent(id)}`, fetchSchedules, "Schedule entry deleted.");
  };

  const handleSaveDailyStats = async (entry: DailyStatsEntry) => {
    try {
      await saveRecord("/daily-stats", entry);
      showToast("Player stats saved.", "success");
      await fetchDailyStats();
    } catch (error: any) {
      showToast(error.message, "error");
      throw error;
    }
  };

  const handleDeleteDailyStats = async (id: string) => {
    if (!await deleteRecord(`/daily-stats/${encodeURIComponent(id)}`, fetchDailyStats, "Player stats record deleted.")) {
      throw new Error("Failed to delete the player stats record.");
    }
  };

  const handleAddRosterPlayers = async (players: RosterPlayer[]) => {
    await apiRequest("/roster", { method: "POST", token: actionPassword, body: { players } });
    await fetchRoster();
  };

  const handleSaveRosterPlayer = async (player: RosterPlayer) => {
    await apiRequest("/roster", { method: "POST", token: actionPassword, body: { player } });
    showToast("Roster updated.", "success");
    await fetchRoster();
  };

  const handleDeleteRosterPlayer = async (id: string) => {
    await deleteRecord(`/roster/${encodeURIComponent(id)}`, fetchRoster, "Player removed from the roster.");
  };
  // Delete Player Stats across both real match results and Daily Stats entries
  const handleDeletePlayerStats = async (playerName: string, teamName?: string, playerId?: string) => {
    try {
      const targetName = playerName.trim().toLowerCase();
      const targetTeam = teamName?.trim().toLowerCase();
      const resolvePlayer = createPlayerIdentityResolver(roster);
      const matchesPlayer = (p: any, t: any, league: string) => {
        const identity = resolvePlayer(p.name, league, t.name || "", p.careerId);
        return identity.careerId ? identity.careerId === playerId :
          !playerId?.startsWith("roster:") && p.name.trim().toLowerCase() === targetName &&
          (!targetTeam || (t.name || "").trim().toLowerCase() === targetTeam);
      };
      const containsPlayer = (m: { league?: string; teams?: any[] }) =>
        (m.teams || []).some(t =>
          (t.players || []).some((p: any) => matchesPlayer(p, t, m.league || ""))
        );
      const stripPlayer = (teams: any[], league: string) => teams.map(t => ({
        ...t,
        players: (t.players || []).filter((p: any) => !matchesPlayer(p, t, league))
      }));

      const matchesToUpdate = matches.filter(containsPlayer);
      const dailyStatsToUpdate = dailyStats.filter(containsPlayer);

      if (matchesToUpdate.length === 0 && dailyStatsToUpdate.length === 0) {
        showToast(`No match records found for player ${playerName}.`, "info");
        return;
      }



      await Promise.all(matchesToUpdate.map(match => saveRecord("/matches", {
        ...match, teams: stripPlayer(match.teams || [], match.league || "")
      })));
      await Promise.all(dailyStatsToUpdate.map(entry => saveRecord("/daily-stats", {
        ...entry, teams: stripPlayer(entry.teams || [], entry.league || "")
      })));
      showToast(`Successfully deleted all stats for player ${playerName} permanently.`, "success");
      fetchMatches();
      fetchDailyStats();
    } catch (err: any) {
      showToast("Failed to delete player stats: " + err.message, "error");
    }
  };

  // Player Stats and Comparisons need real match results and Daily Stats entries aggregated
  // together (one is per-match placement/kills, the other is pre-aggregated per-period player
  // stats) - reconstructed here as a single view so those two components' existing aggregation
  // logic (which branches on `isDailyStats`) doesn't need to know the two now live in separate
  // tables. Real match results (`matches`) are unaffected and never carry this synthetic flag.
  const matchesWithDailyStats: Match[] = useMemo(() => [
    ...matches,
    ...dailyStats.map((d): Match => ({
      ...d,
      stage: d.stage && { ...d.stage, lobbyId: "", lobbyName: "" },
      map: "All Maps",
      isDailyStats: true
    }))
  ], [matches, dailyStats]);

  // Edit action triggers form populator
  const handleTriggerEditMatch = (match: Match) => {
    setEditingMatch(match);
  };

  if (!token) {
    return <AuthScreen onLogin={handleLogin} isDarkMode={isDarkMode} setIsDarkMode={setIsDarkMode} />;
  }

  const page = activeTab === "admin" ? ADMIN_PAGE : PAGES[activeTab];
  const openPage = (id: string) => {
    setActiveTab(id);
    setEditingMatch(null);
  };

  return (
    <div className={`site-frame dashboard ${isDarkMode ? "theme-dark" : "theme-light"}`}>
      <header className="site-topbar">
        <SiteBrand />
        <nav aria-label="Main navigation" className="dashboard-nav">
          {Object.entries(PAGES).map(([id, { title }]) => (
            <button
              key={id}
              type="button"
              onClick={() => openPage(id)}
              aria-current={activeTab === id ? "page" : undefined}
            >
              {title}
            </button>
          ))}
        </nav>
        <div className="site-actions">
          <ThemeButton isDarkMode={isDarkMode} onToggle={() => setIsDarkMode(!isDarkMode)} />
          <button
            type="button"
            className="site-button dashboard-admin"
            onClick={() => openPage("admin")}
            aria-current={activeTab === "admin" ? "page" : undefined}
          >
            Admin
          </button>
          <button type="button" onClick={handleLogout} className="site-button site-button-secondary" aria-label="Log Out">
            <LogOut size={18} aria-hidden="true" />
            <span className="dashboard-logout-label">Log Out</span>
          </button>
        </div>
      </header>

      <main className="dashboard-main">
        <div className={activeTab === "admin" ? "page-heading admin-page-heading" : "page-heading"}>
          <h1>{page.title}</h1>
          <p>{page.description}</p>
        </div>
        <Suspense fallback={<p className="panel-loading" role="status">Loading page…</p>}>
          {supabaseSetupNeeded && (
            <p role="alert" className="entry-message entry-error">
              Supabase setup is required. Run supabase_setup.sql and supabase_tournament_roster.sql in the SQL Editor, then reload.
            </p>
          )}
          {/* Matches lists logs tab */}
          {activeTab === "matches" && (
            <div className="space-y-8">
              <section aria-label="Match Schedule">
                <MatchSchedule
                  schedules={schedules}
                  isLoading={isLoadingSchedules}
                  onSaveSchedule={handleSaveSchedule}
                  onDeleteSchedule={handleDeleteSchedule}
                  onEnterResults={handleEnterScheduleResults}
                  onEditSchedule={handleEditScheduleEntry}
                  onViewMatch={handleViewScheduledMatch}
                  matches={matches}
                  isDarkMode={isDarkMode}
                  actionPasswordVerified={actionPasswordVerified}
                />
              </section>
              <section aria-label="Match Results">
                <MatchExplorer
                  matches={matches}
                  isLoading={isLoadingMatches}
                  onDeleteMatch={handleDeleteMatch}
                  onEditMatch={handleTriggerEditMatch}
                  isDarkMode={isDarkMode}
                  actionPasswordVerified={actionPasswordVerified}
                  focusRequest={matchFocusRequest}
                />
              </section>
            </div>
          )}

          {/* Tournament Standings tab */}
          {activeTab === "tournamentStandings" && (
            <TournamentStandings matches={matches} isDarkMode={isDarkMode} tournaments={tournaments} />
          )}

          {/* PMGC Race tab - cross-tournament points race for a given year */}
          {activeTab === "pmgcRace" && (
            <PmgcRace matches={matches} isDarkMode={isDarkMode} tournaments={tournaments} />
          )}

          {/* Player Stats Dashboard tab */}
          {activeTab === "playerStats" && (
            <PlayerStats
              matches={matchesWithDailyStats}
              isDarkMode={isDarkMode}
              actionPasswordVerified={actionPasswordVerified}
              verifyActionPassword={verifyActionPassword}
              onDeletePlayerStats={handleDeletePlayerStats}
              tournaments={tournaments}
              roster={roster}
              onEditPlayerRecord={handleEditPlayerRecord}
            />
          )}

          {/* Head-to-Head Comparison tab */}
          {activeTab === "headTohead" && (
            <HeadToHead matches={matchesWithDailyStats} isDarkMode={isDarkMode} tournaments={tournaments} roster={roster} />
          )}

          {/* Drop zone simulator tab */}
          {activeTab === "dropZones" && (
            <DropZoneSimulator
              isDarkMode={isDarkMode}
              tournaments={tournaments}
              roster={roster}
            />
          )}

          {/* Roster management database tab */}
          {activeTab === "rosterManager" && (
            <RosterManager
              roster={roster}
              matches={matches}
              isLoading={isLoadingRoster}
              onSavePlayer={handleSaveRosterPlayer}
              onDeletePlayer={handleDeleteRosterPlayer}
              isDarkMode={isDarkMode}
              actionPasswordVerified={actionPasswordVerified}
              tournaments={tournaments}
              onUpdateTournaments={handleUpdateTournaments}
            />
          )}

          {/* Unified Admin Panel */}
          {activeTab === "admin" && (
            !actionPasswordVerified ? (
              <div className="entry-panel admin-access">
                <div className="login-icon"><Lock size={22} aria-hidden="true" /></div>
                <h2 className="dashboard-section-title">Admin Access</h2>
                <p>Enter the admin password to add or edit records.</p>
                <form onSubmit={async (e) => {
                  e.preventDefault();
                  const formEl = e.currentTarget;
                  const inputEl = formEl.elements.namedItem("actionPassword") as HTMLInputElement;
                  const isOk = await verifyActionPassword(inputEl.value);
                  if (!isOk) {
                    showToast("Incorrect admin password.", "error");
                  }
                }} className="space-y-4">
                  <div>
                    <label htmlFor="admin-password">Admin password</label>
                    <input id="admin-password" name="actionPassword" type="password" autoComplete="current-password" required />
                  </div>
                  <button type="submit" className="site-button site-button-primary">
                    Unlock Admin Access
                  </button>
                </form>
              </div>
            ) : (
              <div className="admin-workspace">
                {/* Internal Sub-Tabs for Admin Console */}
                <div className="admin-options" role="group" aria-label="Data entry type">
                  <button
                    type="button"
                    onClick={() => setAdminSubTab("addMatch")}
                    aria-pressed={adminSubTab === "addMatch"}
                  >
                    <PlusCircle size={16} aria-hidden="true" />
                    Match Results
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdminSubTab("playerInput")}
                    aria-pressed={adminSubTab === "playerInput"}
                  >
                    <Users size={16} aria-hidden="true" />
                    Player Stats
                  </button>
                </div>

                {adminSubTab === "playerInput" ? (
                  <PlayerInputPanel
                    matches={matches}
                    dailyStats={dailyStats}
                    roster={roster}
                    onSaveDailyStats={handleSaveDailyStats}
                    onDeleteDailyStats={handleDeleteDailyStats}
                    isDarkMode={isDarkMode}
                    tournaments={tournaments}
                    onUpdateTournaments={handleUpdateTournaments}
                    presetSelection={playerInputTarget}
                    onConsumedPresetSelection={() => setPlayerInputTarget(null)}
                  />
                ) : (
                  <AddMatchForm
                    key={addMatchFormResetKey}
                    onSave={handleSaveMatch}
                    onClose={() => {
                      setEditingMatch(null);
                      setActiveTab("matches");
                      setMatchPrefill(null);
                      setScheduleToFinishOnSaveId(null);
                      setEditingScheduleEntry(null);
                    }}
                    onCancel={() => {
                      setMatchPrefill(null);
                      setScheduleToFinishOnSaveId(null);
                      setEditingScheduleEntry(null);
                      setAddMatchFormResetKey(k => k + 1);
                    }}
                    isDarkMode={isDarkMode}
                    editingMatch={null}
                    matches={matches}
                    dailyStats={dailyStats}
                    tournaments={tournaments}
                    onUpdateTournaments={handleUpdateTournaments}
                    matchPrefill={matchPrefill}
                    roster={roster}
                    onSaveRosterPlayers={handleAddRosterPlayers}
                    onRenameTournament={handleRenameTournament}
                    onConsumedMatchPrefill={() => setMatchPrefill(null)}
                    onSaveSchedule={handleSaveSchedule}
                    editingSchedule={editingScheduleEntry}
                  />
                )}
              </div>
            )
          )}
        </Suspense>
      </main>

      {/* EDIT MATCH POPUP MODAL */}
      {editingMatch && (
        // No backdrop-blur here on purpose: this modal stays open and gets typed into for a while
        // (unlike the app's short delete-confirm popups), and backdrop-filter forces the browser to
        // keep recompositing the whole blurred viewport on every repaint - heavy enough on the GPU
        // to visibly stutter other GPU-accelerated content on screen (e.g. a video playing elsewhere).
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-slate-950/90 overflow-y-auto animate-fadeIn">
          <div className={`w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl shadow-2xl border ${
            isDarkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-200"
          }`}>
            <Suspense fallback={<p className="panel-loading" role="status">Loading form…</p>}>
              <AddMatchForm
                onSave={handleSaveMatch}
                onClose={() => setEditingMatch(null)}
                isDarkMode={isDarkMode}
                editingMatch={editingMatch}
                matches={matches}
                dailyStats={dailyStats}
                tournaments={tournaments}
                onUpdateTournaments={handleUpdateTournaments}
                roster={roster}
                onSaveRosterPlayers={handleAddRosterPlayers}
                onRenameTournament={handleRenameTournament}
              />
            </Suspense>
          </div>
        </div>
      )}

      {/* TOAST ALERT NOTIFICATION COMPONENT */}
      {toast && (
        <div role={toast.type === "error" ? "alert" : "status"} className="fixed bottom-5 right-5 z-[200] max-w-sm animate-fadeIn">
          <div className={`border rounded-xl px-4 py-3.5 shadow-xl font-mono text-xs flex items-center gap-3 ${
            toast.type === "success" 
              ? "bg-emerald-950/95 border-emerald-500 text-emerald-400" 
              : toast.type === "error" 
                ? "bg-red-950/95 border-red-500 text-red-400" 
                : "bg-slate-900/95 border-amber-500 text-amber-500"
          }`}>
            <div className="shrink-0 p-1 bg-white/10 rounded-lg">
              <Activity className="w-4 h-4" />
            </div>
            <p className="font-semibold leading-normal">{toast.message}</p>
          </div>
        </div>
      )}
    </div>
  );
}
