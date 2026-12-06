# Paper Terminal: one container with the Next.js app and the Python strategy engine.
# WRDS / LSEG data is licensed and is never copied in (see .dockerignore).
#
#   docker build -t paper-terminal .
#   docker run -p 3000:3000 --env-file .env paper-terminal

FROM node:22-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# ---- install JS dependencies (cached while package files don't change) ----
FROM base AS deps
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
RUN npm ci --no-audit --no-fund

# ---- build the web app ----
FROM deps AS build
COPY . .
RUN cd apps/web && npx next build

# ---- runtime: Node + Python with pandas ----
FROM base AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY strategies/requirements.txt /tmp/requirements.txt
RUN python3 -m venv /opt/py && /opt/py/bin/pip install --no-cache-dir -r /tmp/requirements.txt

COPY --from=build /app /app
# No WRDS data in the image: live signals use Yahoo only, backtests are read from saved results.
ENV NODE_ENV=production \
    PORT=3000 \
    STRATEGY_PYTHON=/opt/py/bin/python \
    STRATEGIES_DIR=/app/strategies \
    CARVER_DATA_MODE=yahoo \
    BACKTEST_SOURCE=saved
EXPOSE 3000

# Apply database migrations, then start Next.js. Render (and most hosts) set PORT.
CMD ["sh", "-c", "cd /app/packages/db && npx drizzle-kit migrate && cd /app/apps/web && exec npx next start -H 0.0.0.0 -p ${PORT:-3000}"]
