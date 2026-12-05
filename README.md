# Paper Terminal

A terminal-style paper trading platform for US stocks and ETFs. Live-ish market data, candlestick charts, watchlists, simulated market and limit orders, portfolio P&L and a trade journal. No real money is involved.

Status: initial scaffold. See the [product and architecture plan](https://claude.ai/artifact/U5mmcw1KzstshSDJUr963u) for scope and roadmap.

## Stack

| Layer | Choice |
| --- | --- |
| Frontend | Next.js (React), TypeScript, Tailwind CSS |
| Charts | TradingView Lightweight Charts |
| Auth | Better Auth (email/password, optional Google), users stored in our Postgres |
| Database | Postgres with Drizzle ORM |
| Market data / fill engine | Node.js + Fastify (long-lived process with WebSockets) |
| Market data source | Alpaca free Basic plan (IEX feed) |

## Layout

```
apps/
  web/        Next.js app: dashboard UI and Better Auth routes (/api/auth/*)
  server/     Fastify: market data proxy, quote stream, fill engine, later the strategy engine
packages/
  core/       Shared domain types, market data provider interface, strategies (SMA 20/50 crossover)
  db/         Drizzle schema (auth + trading tables), migrations, db client
```

## Getting started

Requires Node.js 20.9+ and Postgres (Homebrew `postgresql@17`, Docker, or a hosted one such as Neon).

```bash
npm install
cp .env.example .env          # then fill in the values
docker compose up -d          # or: brew services start postgresql@17 && createdb paper_terminal
npm run db:migrate            # apply migrations
npm run dev                   # web on :3000, server on :4000
```

With Homebrew Postgres, `DATABASE_URL` is `postgres://<your-mac-username>@localhost:5432/paper_terminal` (no password). Generate `BETTER_AUTH_SECRET` with `openssl rand -base64 32`. Alpaca keys come from a free paper account at https://app.alpaca.markets. Without Alpaca keys the dashboard shows sample chart data.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Run web and server together |
| `npm run build` | Build all workspaces |
| `npm run typecheck` | Type-check all workspaces |
| `npm run lint` | Lint |
| `npm test -w @paper/core` | Strategy unit tests |
| `npm run db:generate` | Create a migration from schema changes |
| `npm run db:migrate` | Apply migrations |
| `npm run db:studio` | Browse the database |

## Roadmap

1. Market data and charts: Alpaca bars and live quotes, watchlists, command bar
2. Paper trading MVP: accounts with $100,000, market and limit orders, fill engine, positions and P&L, journal
3. Strategy engine: SMA 20/50 crossover with alerts, optional auto-trade, backtester, guardrails
4. More strategies (RSI mean reversion, breakout, MACD) and analytics

## Security

Never commit `.env` or API keys. `.env.example` lists every variable with empty values.
