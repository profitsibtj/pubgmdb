# PUBG Mobile Database

Match schedules, standings, and player statistics for PUBG Mobile Esports.

## Local development

Use Node.js 22 or newer. Copy `.env.example` to `.env`, configure the API server, then run `npm ci` and `npm run dev`. Open the URL printed by the server.

## Customize dark mode colors

Edit the palette in [`src/index.css`](src/index.css).

- `.site-frame` sets the base palette for the login screen and dashboard. Use `--canvas` for the page background, `--surface` for panels, and `--raised` for elevated surfaces. Set `--accent` for primary buttons and active tabs, `--accent-ink` for text on accent buttons, and `--accent-wash` for subtle highlights.
- `.dashboard.theme-dark` sets the dashboard colors used by tables and cards. Update the `--color-slate-*` variables for surfaces, borders, and text. Update `--color-amber-400`, `--color-amber-500`, and `--color-amber-600` to match the new accent in Standings and other dashboard views.
- `.theme-light` defines the light mode palette.

For a navy theme with a blue accent, replace the corresponding values in `.site-frame` with:

```css
--canvas: #0b1220;
--surface: #121c2e;
--accent: #60a5fa;
--accent-ink: #0b1220;
--accent-wash: #1e3a5f;
```

## Database and publishing

1. Configure the API backend with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ACCESS_PASSWORD`, and `ACTION_PASSWORD`. Set `PUBGMDB_APP_ORIGIN` to your GitHub Pages origin, such as `https://account.github.io`.
2. Run `supabase_setup.sql` and then `supabase_tournament_roster.sql` in Supabase SQL Editor. Setup removes direct browser access to the application's tables, so configure the backend with the service-role key first.
3. Build and start the backend with `npm run build` and `npm start`. Serve the backend over HTTPS.
4. In the GitHub repository, set the Actions variable `VITE_API_URL` to the backend's HTTPS origin and select **GitHub Actions** as the Pages source. The Pages workflow builds the frontend separately.

Keep the service-role key and both passwords on the backend. If a previous Pages build included these passwords, rotate them before publishing the updated app.

## Copyright

All data provided by Level Up Indonesia.
