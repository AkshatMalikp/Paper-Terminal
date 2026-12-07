# Deploying Paper Terminal for free

One Docker container (Next.js + the Python strategy engine) on **Render's free plan**, a **Neon** free Postgres
database, and a **GitHub Actions** schedule that runs the strategies. Total cost: $0.

> **Licensed data stays home.** `.dockerignore` keeps `data-pipeline/data/` and `strategies/output/` out of the image,
> so WRDS / LSEG files are never uploaded. The hosted site shows backtest *results* computed on your Mac
> (see "Backtests online" below) and runs live signals on Yahoo prices only.

## What you get on the free plans

| Piece | Free plan | Catch |
| --- | --- | --- |
| Render web service | 750 instance hours / month, 512 MB | Sleeps after 15 min without visitors; the next visit takes ~1 min to wake. Disk is wiped on every restart. |
| Neon Postgres | No card needed; small storage and compute quota | Pauses after 5 min idle and wakes in about a second. |
| GitHub Actions | Free for public repositories | Scheduled runs can be a few minutes late; schedules pause after 60 days without commits. |

Plans change: check [render.com/docs/free](https://render.com/docs/free) and [neon.com/pricing](https://neon.com/pricing).

## Steps

1. **Neon**: sign up (GitHub login works), create a project, copy the **pooled** connection string
   (it ends in `?sslmode=require`). That is `DATABASE_URL`.
2. **Push** this repository to GitHub (with `Dockerfile`, `.dockerignore`, `render.yaml`, `.github/workflows/strategy-cron.yml`).
3. **Render**: sign up with GitHub → **New → Blueprint** → pick the repository. Render reads `render.yaml` and asks for:
   - `DATABASE_URL`: the Neon string from step 1
   - `BETTER_AUTH_URL`: the service's address, e.g. `https://paper-terminal.onrender.com` (you can set it after the first deploy shows the address, then redeploy)
   - `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`: optional, only for "Sign in with Google"
   - `ALPACA_API_KEY_ID` / `ALPACA_API_SECRET_KEY`: your Alpaca market-data keys

   `BETTER_AUTH_SECRET` and `CRON_SECRET` are generated for you. Database migrations run automatically every time the container starts.
4. **Google sign-in** (if used): in Google Cloud Console → Credentials → your OAuth client, add
   `https://<your-service>.onrender.com/api/auth/callback/google` as an authorised redirect URI.
5. **Scheduled strategy runs**: in GitHub → repository **Settings → Secrets and variables → Actions**:
   - secret `CRON_SECRET` = the value Render generated (Render → service → Environment)
   - variable `SITE_URL` = `https://<your-service>.onrender.com`

   Then **Actions → Strategy runs → Run workflow** once to check it answers `{"users":…,"runs":[…]}`.
6. **Upload the saved backtests** from your Mac, after the first deploy has created the tables (see below).

## How strategies run online

- Every 15 minutes on weekdays, 8am to 5pm New York, GitHub calls `POST /api/cron/strategies` with the secret.
  That wakes the site and runs whatever is due for every user: Strategies 8 and 30 once per weekday, Strategy 27's orders each time.
- Visiting the Strategies page still runs anything due, as it does locally.
- Each run is claimed in the database first, so overlapping calls never trade twice.

## Backtests online

The image sets `BACKTEST_SOURCE=saved` and `CARVER_DATA_MODE=yahoo`:

- **Backtests** are read from the `saved_backtests` table: results only (statistics, a weekly equity curve,
  yearly returns), never prices. If someone picks settings that were not saved, the site shows the closest saved
  run with the same markets and says which settings it used.
- **Live signals** for Strategies 27 and 30 use Yahoo prices instead of WRDS (Strategy 8 already did).
- **Custom Strategy** runs validated, declarative specs against Yahoo daily bars in Python; saved specs and
  their latest summary are stored per user in Postgres. It does not use or package WRDS data. Runs are limited
  to 30 seconds and three per user per minute.

The custom-strategy tables are created by the normal Drizzle migration at container startup. For a local
database, run `npm run db:migrate` from the repository root before using the page. No additional environment
variables are required; the page uses the existing `STRATEGY_PYTHON` and `STRATEGIES_DIR` runtime settings.

Compute and upload the results on your Mac, where the WRDS files are:

```bash
cd apps/web && npm run saved-backtests -- compute
```

About 2,000 runs (every market combination × 8 capital levels × 3 risk targets; Strategy 30 also both
structures). It resumes where it stopped and writes `strategies/output/saved_backtests.jsonl` (gitignored).

```bash
cd apps/web && DATABASE_URL='<your Neon connection string>' npm run saved-backtests -- upload
```

Re-run both after the WRDS data is refreshed. Running the app locally is unchanged: without those two variables
it backtests live on WRDS as before.

## Local check without Docker

```bash
cd apps/web && npx dotenv -e ../../.env -- npx next build
```
