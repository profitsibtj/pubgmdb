import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { newRosterPlayers, rosterImportLeague, rosterLeagueFilter } from "./src/rosterImport";
import dotenv from "dotenv";
import { calculatePlacementPoints } from "./src/utils";
import { getSupabase } from "./src/supabaseClient.ts";

// Helper mappings for Supabase (snake_case columns to camelCase frontend)
const mapMatchFromDb = (row: any) => {
  if (!row) return null;
  return {
    id: String(row.id),
    date: row.date || "",
    time: row.match_time || "",
    matchCode: row.match_code || "",
    league: row.league || "",
    totalGame: row.total_game || "1",
    gameNo: row.game_no || "1",
    map: row.map || "Erangel",
    patch: row.patch || "",
    liveLink: row.live_link || "",
    teams: row.teams || [],
    stage: row.stage_context ?? undefined,
    isGrandFinal: !!row.is_grand_final,
    isSurvivalStage: !!row.is_survival_stage,
    isLastChanceQualifier: !!row.is_last_chance_qualifier,
    customColumns: row.custom_columns || undefined,
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || "",
  };
};

const mapMatchToDb = (data: any) => {
  return {
    date: data.date || null,
    match_time: data.time || null,
    match_code: data.matchCode || null,
    league: data.league || null,
    total_game: data.totalGame ? String(data.totalGame) : null,
    game_no: data.gameNo ? String(data.gameNo) : null,
    map: data.map || null,
    patch: data.patch || null,
    live_link: data.liveLink || null,
    teams: data.teams || null,
    ...(data.stage && { stage_context: data.stage }),
    is_grand_final: !!data.isGrandFinal,
    is_survival_stage: !!data.isSurvivalStage,
    is_last_chance_qualifier: !!data.isLastChanceQualifier,
    custom_columns: data.customColumns || null,
  };
};

// Player Input Panel's daily/weekly/tournament-wide aggregated stats entries - kept in their own
// table, separate from real match results in `matches`.
const mapDailyStatsFromDb = (row: any) => {
  if (!row) return null;
  return {
    id: String(row.id),
    league: row.league || "",
    stage: row.stage_context ?? undefined,
    matchCode: row.match_code || "",
    date: row.date || "",
    teams: row.teams || [],
    customColumns: row.custom_columns || undefined,
    isGrandFinal: !!row.is_grand_final,
    isSurvivalStage: !!row.is_survival_stage,
    isLastChanceQualifier: !!row.is_last_chance_qualifier,
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || "",
  };
};

const mapDailyStatsToDb = (data: any) => {
  return {
    league: data.league || null,
    ...(data.stage && { stage_context: data.stage }),
    match_code: data.matchCode || null,
    date: data.date || null,
    teams: data.teams || null,
    custom_columns: data.customColumns || null,
    is_grand_final: !!data.isGrandFinal,
    is_survival_stage: !!data.isSurvivalStage,
    is_last_chance_qualifier: !!data.isLastChanceQualifier,
  };
};

const mapScheduleFromDb = (row: any) => {
  if (!row) return null;
  return {
    id: String(row.id),
    league: row.league || "",
    matchCode: row.match_code || "",
    gameNo: row.game_no || undefined,
    teams: row.teams || [],
    stage: row.stage_context ?? undefined,
    map: row.map || "",
    scheduledAt: row.scheduled_at || "",
    liveLink: row.live_link || "",
    isFinished: !!row.is_finished,
    isGrandFinal: !!row.is_grand_final,
    isSurvivalStage: !!row.is_survival_stage,
    isLastChanceQualifier: !!row.is_last_chance_qualifier,
    createdAt: row.created_at || "",
  };
};

const mapScheduleToDb = (data: any) => {
  return {
    league: data.league || null,
    match_code: data.matchCode || null,
    game_no: data.gameNo ? String(data.gameNo) : null,
    teams: data.teams || null,
    ...(data.stage && { stage_context: data.stage }),
    map: data.map || null,
    scheduled_at: data.scheduledAt || null,
    live_link: data.liveLink || null,
    is_finished: !!data.isFinished,
    is_grand_final: !!data.isGrandFinal,
    is_survival_stage: !!data.isSurvivalStage,
    is_last_chance_qualifier: !!data.isLastChanceQualifier,
  };
};

const mapRosterFromDb = (row: any) => {
  if (!row) return null;
  return {
    id: String(row.id),
    name: row.name || "",
    role: row.role || "",
    team: row.team || "",
    league: row.league || "",
    previousNames: row.previous_names || [],
    playerIdentity: row.player_identity || undefined,
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || "",
  };
};

const mapRosterToDb = (player: any) => {
  return {
    name: player.name || "",
    role: player.role || null,
    team: player.team || null,
    league: player.league || null,
    previous_names: player.previousNames || [],
    ...(player.playerIdentity && { player_identity: player.playerIdentity }),
  };
};

// Tournaments are stored as one row per tournament, with the whole preset
// (name, format, group rosters, etc.) kept as a single jsonb blob - the shape
// is defined and versioned entirely on the frontend (see TournamentPreset).
const mapTournamentFromDb = (row: any) => {
  if (!row) return null;
  return { id: row.id, ...(row.data || {}) };
};

dotenv.config({ quiet: true });

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const bindHost = process.env.PUBGMDB_HOST || "0.0.0.0";
const siteOrigin = process.env.PUBGMDB_APP_ORIGIN?.trim().replace(/\/+$/, "");

app.use("/api", (req, res, next) => {
  const origin = req.get("Origin");
  res.vary("Origin");
  res.set("Cache-Control", "no-store");
  if (origin && origin === siteOrigin) {
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  }
  if (req.method === "OPTIONS") {
    res.sendStatus(origin && origin === siteOrigin ? 204 : 403);
    return;
  }
  next();
});
app.use(express.json());

// Credentials loaded dynamically from environment
const ACCESS_PASSWORD = process.env.ACCESS_PASSWORD;
const ACTION_PASSWORD = process.env.ACTION_PASSWORD;

if (!ACCESS_PASSWORD || !ACTION_PASSWORD) {
  console.warn("⚠️ WARNING: ACCESS_PASSWORD and/or ACTION_PASSWORD are not set in environment variables! Configure them on the API server.");
}

// Auth middleware for internal API calls
const checkAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    res.status(401).json({ error: "Unauthorized: Missing Authorization Header" });
    return;
  }
  const token = authHeader.replace("Bearer ", "");
  const isValidAccess = !!ACCESS_PASSWORD && token === ACCESS_PASSWORD;
  if (!isValidAccess) {
    res.status(401).json({ error: "Unauthorized: Invalid Password" });
    return;
  }
  next();
};

// Auth middleware for administrative actions
const checkAdminAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (!ACTION_PASSWORD || req.headers.authorization !== `Bearer ${ACTION_PASSWORD}`) {
    res.status(401).json({ error: "Admin password required." });
    return;
  }
  next();
};
// Auth Endpoint
app.post("/api/auth", (req, res) => {
  const { password } = req.body;
  if (!!ACCESS_PASSWORD && password === ACCESS_PASSWORD) {
    res.json({ success: true, token: password });
  } else {
    res.status(401).json({ success: false, error: "Incorrect password! Please try again." });
  }
});

// Action Verification Endpoint
app.post("/api/verify-action", checkAuth, (req, res) => {
  const { password } = req.body;
  if (ACTION_PASSWORD && password === ACTION_PASSWORD) {
    res.json({ success: true });
  } else {
    res.status(401).json({ success: false, error: "Incorrect password! Only admins with the action password are authorized for this." });
  }
});

// Map standard PUBGM placement points system
const formatMatchData = (match: any) => {
  const teams = match.teams || [];
  const formattedTeams = teams.map((team: any) => {
    const players = team.players || [];
    const teamTotalElims = players.length > 0
      ? players.reduce((sum: number, p: any) => sum + (Number(p.elims) || 0), 0)
      : (Number(team.eliminationPoints) || 0);
    const formattedPlayers = players.map((player: any) => {
      const elims = Number(player.elims) || 0;
      const damage = Number(player.damage) || 0;
      return {
        ...player,
        elims,
        assists: Number(player.assists) || 0,
        damage,
        knocks: Number(player.knocks) || 0,
        heals: Number(player.heals) || 0,
        mvp: !!player.mvp
      };
    });

    const placement = Number(team.placement) || 16;
    return {
      ...team,
      placement,
      placementPoints: calculatePlacementPoints(placement),
      eliminationPoints: teamTotalElims,
      totalPoints: calculatePlacementPoints(placement) + teamTotalElims + (Number(team.bonusPoints) || 0),
      wwcd: placement === 1,
      players: formattedPlayers
    };
  });

  return { ...match, teams: formattedTeams };
};

// Helper: Sort matches by Date, then actual recorded Time, descending. Time (not the Match #/
// gameNo) is the dominant tiebreaker within a day - an organizer reshuffling the schedule (e.g. a
// tournament's last 2 games of Day 1 pushed into Day 2 as its first 2 games) leaves gameNo/
// matchCode reflecting the OLD slot instead of when the game actually happened, so sorting by
// those first showed games out of real chronological order. Falls back to the old totalGame/
// matchCode/gameNo chain only when Time is missing or tied on both sides (e.g. legacy entries
// saved before Time was required, or a genuine same-minute tie).
const sortMatches = (matchesList: any[]) => {
  const getNumericValue = (val: any): number => {
    if (typeof val === 'number') return val;
    if (!val) return 0;
    const numMatch = String(val).match(/\d+/);
    return numMatch ? parseInt(numMatch[0], 10) : 0;
  };

  const getTimeMinutes = (val: any): number | null => {
    if (typeof val !== "string" || !val.trim()) return null;
    const parts = val.trim().split(":").map((n: string) => parseInt(n, 10));
    if (parts.some((n: number) => Number.isNaN(n))) return null;
    return parts[0] * 60 + (parts[1] || 0);
  };

  return [...matchesList].sort((a, b) => {
    const dateA = a.date || "";
    const dateB = b.date || "";
    if (dateA !== dateB) return dateB.localeCompare(dateA);

    const timeA = getTimeMinutes(a.time);
    const timeB = getTimeMinutes(b.time);
    if (timeA !== null && timeB !== null) {
      if (timeA !== timeB) return timeB - timeA;
    } else if (timeA !== null || timeB !== null) {
      // A known time always outranks an unknown one, rather than sorting arbitrarily against it.
      return timeA !== null ? -1 : 1;
    }

    const totalGameA = getNumericValue(a.totalGame);
    const totalGameB = getNumericValue(b.totalGame);
    if (totalGameA !== totalGameB) return totalGameB - totalGameA;

    const codeA = a.matchCode || "";
    const codeB = b.matchCode || "";
    if (codeA !== codeB) return codeB.localeCompare(codeA, undefined, { numeric: true });

    return getNumericValue(b.gameNo) - getNumericValue(a.gameNo);
  });
};

// Matches Endpoints
app.get("/api/matches", checkAuth, async (_req, res) => {
  try {
    const { data: rawMatches, error } = await getSupabase().from("matches").select("*");
    if (error) {
      if (error.code === "PGRST205" || error.message?.includes("relation \"matches\" does not exist")) {
        return res.status(409).json({
          error: "DATABASE_SETUP_NEEDED",
          message: "The 'matches' table has not been created in your Supabase database yet."
        });
      }
      throw error;
    }
    const formatted = (rawMatches || []).map(m => mapMatchFromDb(m));
    res.json(sortMatches(formatted.map(m => formatMatchData(m))));
  } catch (error: any) {
    console.error("Error in GET /api/matches:", error);
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/matches", checkAdminAuth, async (req, res) => {
  try {
    const dbObj: any = mapMatchToDb(req.body);
    dbObj.created_at = new Date().toISOString();
    const { data, error } = await getSupabase().from("matches").insert([dbObj]).select("id").single();
    if (error) throw error;

    res.json({ success: true, id: String(data.id) });
  } catch (error: any) {
    console.error("Error in POST /api/matches:", error);
    res.status(500).json({ error: error.message });
  }
});

app.delete("/api/matches/:id", checkAdminAuth, async (req, res) => {
  try {
    const { error } = await getSupabase().from("matches").delete().eq("id", req.params.id);
    if (error) throw error;
    // Reclaim the ID if it was the highest one, so the next insert reuses it instead of leaving
    res.json({ success: true });
  } catch (error: any) {
    console.error("Error in DELETE /api/matches:", error);
    res.status(500).json({ error: error.message });
  }
});

app.put("/api/matches/:id", checkAdminAuth, async (req, res) => {
  try {
    const dbObj: any = mapMatchToDb(req.body);
    dbObj.updated_at = new Date().toISOString();
    const { error } = await getSupabase().from("matches").update(dbObj).eq("id", req.params.id);
    if (error) throw error;

    res.json({ success: true, id: req.params.id });
  } catch (error: any) {
    console.error("Error in PUT /api/matches:", error);
    res.status(500).json({ error: error.message });
  }
});

// Daily Stats Endpoints (Player Input Panel entries - separate table from real match results)
app.get("/api/daily-stats", checkAuth, async (_req, res) => {
  try {
    const { data: rawRows, error } = await getSupabase().from("daily_stats").select("*");
    if (error) {
      if (error.code === "PGRST205" || error.message?.includes("relation \"daily_stats\" does not exist")) {
        return res.status(409).json({
          error: "DATABASE_SETUP_NEEDED",
          message: "The 'daily_stats' table has not been created in your Supabase database yet."
        });
      }
      throw error;
    }
    const formatted = (rawRows || []).map(r => mapDailyStatsFromDb(r));
    res.json(sortMatches(formatted));
  } catch (error: any) {
    console.error("Error in GET /api/daily-stats:", error);
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/daily-stats", checkAdminAuth, async (req, res) => {
  try {
    const dbObj: any = mapDailyStatsToDb(req.body);
    dbObj.created_at = new Date().toISOString();
    const { data, error } = await getSupabase().from("daily_stats").insert([dbObj]).select("id").single();
    if (error) throw error;

    res.json({ success: true, id: String(data.id) });
  } catch (error: any) {
    console.error("Error in POST /api/daily-stats:", error);
    res.status(500).json({ error: error.message });
  }
});

app.put("/api/daily-stats/:id", checkAdminAuth, async (req, res) => {
  try {
    const dbObj: any = mapDailyStatsToDb(req.body);
    dbObj.updated_at = new Date().toISOString();
    const { error } = await getSupabase().from("daily_stats").update(dbObj).eq("id", req.params.id);
    if (error) throw error;

    res.json({ success: true, id: req.params.id });
  } catch (error: any) {
    console.error("Error in PUT /api/daily-stats:", error);
    res.status(500).json({ error: error.message });
  }
});

app.delete("/api/daily-stats/:id", checkAdminAuth, async (req, res) => {
  try {
    const { error } = await getSupabase().from("daily_stats").delete().eq("id", req.params.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (error: any) {
    console.error("Error in DELETE /api/daily-stats:", error);
    res.status(500).json({ error: error.message });
  }
});

// Schedule Endpoints
app.get("/api/schedules", checkAuth, async (_req, res) => {
  try {
    const { data: rawSchedules, error } = await getSupabase().from("schedules").select("*");
    if (error) {
      if (error.code === "PGRST205" || error.message?.includes("relation \"schedules\" does not exist")) {
        return res.status(409).json({
          error: "DATABASE_SETUP_NEEDED",
          message: "The 'schedules' table has not been created in your Supabase database yet."
        });
      }
      throw error;
    }
    res.json((rawSchedules || []).map(s => mapScheduleFromDb(s)));
  } catch (error: any) {
    console.error("Error in GET /api/schedules:", error);
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/schedules", checkAdminAuth, async (req, res) => {
  try {
    const dbObj: any = mapScheduleToDb(req.body);
    dbObj.created_at = new Date().toISOString();
    const { data, error } = await getSupabase().from("schedules").insert([dbObj]).select("id").single();
    if (error) throw error;

    res.json({ success: true, id: String(data.id) });
  } catch (error: any) {
    console.error("Error in POST /api/schedules:", error);
    res.status(500).json({ error: error.message });
  }
});

app.put("/api/schedules/:id", checkAdminAuth, async (req, res) => {
  try {
    const dbObj: any = mapScheduleToDb(req.body);
    const { error } = await getSupabase().from("schedules").update(dbObj).eq("id", req.params.id);
    if (error) throw error;

    res.json({ success: true, id: req.params.id });
  } catch (error: any) {
    console.error("Error in PUT /api/schedules:", error);
    res.status(500).json({ error: error.message });
  }
});

app.delete("/api/schedules/:id", checkAdminAuth, async (req, res) => {
  try {
    const { error } = await getSupabase().from("schedules").delete().eq("id", req.params.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (error: any) {
    console.error("Error in DELETE /api/schedules:", error);
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/roster", checkAuth, async (_req, res) => {
  try {
    const { data: rawRoster, error } = await getSupabase().from("roster").select("*");
    if (error) {
      if (error.code === "PGRST205" || error.message?.includes("relation \"roster\" does not exist")) {
        return res.status(409).json({
          error: "DATABASE_SETUP_NEEDED",
          message: "The 'roster' table has not been created in your Supabase database yet."
        });
      }
      throw error;
    }

    res.json((rawRoster || []).map(r => mapRosterFromDb(r)));
  } catch (error: any) {
    console.error("Error in GET /api/roster:", error);
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/roster", checkAdminAuth, async (req, res) => {
  try {
    const { player, players } = req.body;
    if (Array.isArray(players)) {
      const league = rosterImportLeague(players);
      const roster = getSupabase().from("roster");
      const { data, error } = await roster.select("*").ilike("league", rosterLeagueFilter(league));
      if (error) throw error;
      const additions = newRosterPlayers(players, data.map(mapRosterFromDb));
      if (additions.length) {
        const result = await roster.insert(additions.map(mapRosterToDb));
        if (result.error) throw result.error;
      }
      return res.json({ success: true });
    }

    if (player.id) {
      const dbObj: any = mapRosterToDb(player);
      dbObj.updated_at = new Date().toISOString();
      const { error } = await getSupabase().from("roster").update(dbObj).eq("id", player.id);
      if (error) throw error;
      
      res.json({ success: true, id: player.id });
    } else {
      const dbObj: any = mapRosterToDb(player);
      dbObj.created_at = new Date().toISOString();
      const { data: inserted, error } = await getSupabase().from("roster").insert([dbObj]).select("id").single();
      if (error) throw error;
      
      res.json({ success: true, id: String(inserted.id) });
    }
  } catch (error: any) {
    console.error("Error in POST /api/roster:", error);
    res.status(500).json({ error: error.message });
  }
});

app.delete("/api/roster/:id", checkAdminAuth, async (req, res) => {
  try {
    const { error } = await getSupabase().from("roster").delete().eq("id", req.params.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (error: any) {
    console.error("Error in DELETE /api/roster:", error);
    res.status(500).json({ error: error.message });
  }
});

// Tournaments Endpoints
// Reads are gated by the regular access password (every logged-in user needs
// the shared tournament/group config); writes require the admin action
// password, same as matches/roster.
app.get("/api/tournaments", checkAuth, async (_req, res) => {
  try {
    const { data: rawTournaments, error } = await getSupabase().from("tournaments").select("*").order("created_at", { ascending: true });
    if (error) {
      if (error.code === "PGRST205" || error.message?.includes("relation \"tournaments\" does not exist")) {
        return res.status(409).json({
          error: "DATABASE_SETUP_NEEDED",
          message: "The 'tournaments' table has not been created in your Supabase database yet."
        });
      }
      throw error;
    }
    res.json((rawTournaments || []).map(t => mapTournamentFromDb(t)));
  } catch (error: any) {
    console.error("Error in GET /api/tournaments:", error);
    res.status(500).json({ error: error.message });
  }
});

// Full sync: the frontend always keeps the complete tournaments array in
// state and sends it whole (create/edit/delete a preset all funnel through
// here), so this upserts everything provided and drops rows that were removed.
app.put("/api/tournaments", checkAdminAuth, async (req, res) => {
  try {
    const tournaments: any[] = Array.isArray(req.body.tournaments) ? req.body.tournaments : [];
    if (tournaments.length === 0) {
      return res.status(400).json({ error: "At least 1 registered tournament is required." });
    }

    const nowIso = new Date().toISOString();
    const rows = tournaments.map((t: any) => {
      const { id, ...rest } = t;
      return { id: String(id), data: rest, updated_at: nowIso };
    });

    const { error: upsertError } = await getSupabase().from("tournaments").upsert(rows, { onConflict: "id" });
    if (upsertError) throw upsertError;

    const keepIds = rows.map(r => r.id);
    const { error: deleteError } = await getSupabase().from("tournaments").delete().not("id", "in", `(${keepIds.join(",")})`);
    if (deleteError) throw deleteError;

    res.json({ success: true });
  } catch (error: any) {
    console.error("Error in PUT /api/tournaments:", error);
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/tournaments/:id/rename", checkAdminAuth, async (req, res) => {
  const { previousName, nextName } = req.body;
  if (typeof previousName !== "string" || typeof nextName !== "string" || !nextName.trim()) {
    return res.status(400).json({ error: "Enter a tournament name." });
  }
  try {
    const { error } = await getSupabase().rpc("rename_tournament", {
      tournament_id: req.params.id, previous_name: previousName, next_name: nextName
    });
    if (error) throw error;
    return res.json({ success: true });
  } catch (error: any) {
    const missing = error.code === "PGRST202" || error.code === "42883";
    return res.status(missing ? 409 : 400).json({
      error: missing ? "Run supabase_tournament_roster.sql in Supabase to enable tournament renaming." : error.message
    });
  }
});

app.use("/api", (_req, res) => res.status(404).json({ error: "API endpoint not found." }));

// Setup Vite Dev server or Serve Static files
async function startServer() {
  if (process.env.NODE_ENV !== "production" && !process.argv.includes("--production")) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.use("/pubgmdb", express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, bindHost, () => {
    console.log(`Server running on http://${bindHost}:${PORT}`);
  });
}

startServer();

