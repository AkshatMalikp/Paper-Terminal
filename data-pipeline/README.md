# Futures data pipeline (WRDS / LSEG Datastream)

Python pipeline that pulls historical futures data from WRDS (schema `tr_ds_fut`, LSEG Datastream
Futures), cleans it and prepares the inputs for Robert Carver's strategies from *Advanced Futures
Trading Strategies*: Strategy 8 (fast trend), Strategy 27 (safer fast mean reversion) and
Strategy 30 (calendar spreads). All strategy code in this project is written in Python and reads
from `data/processed/`; the Next.js app is the UI only.

> **Licensed data.** Everything under `data/` comes from WRDS and is gitignored. Never commit it
> or copy it into the public repo.

## Setup

Requirements: Python 3.10+, `pandas`, `numpy`, and the PostgreSQL `psql` client (Homebrew
`postgresql` provides it). `pyarrow` is optional; with it the processed tables are written as
Parquet instead of `.csv.gz`.

```bash
cd data-pipeline
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
```

WRDS login: the pipeline uses `psql` with your `~/.pgpass` entry for
`wrds-pgdata.wharton.upenn.edu:9737`, which the official `wrds` Python package creates the first
time you log in with it. No credentials are stored in this folder. Set `WRDS_USER` if your
`~/.pgpass` has no WRDS line. Every session is read-only.

## Run

```bash
python -m pipeline all                       # extract + process + validate, all instruments
python -m pipeline extract --instruments ES,FGBL
python -m pipeline process                   # uses the latest raw extract
python -m pipeline validate
```

The full run for the 8 starter instruments takes about a minute and uses ~200 MB of disk.

Instruments and roll rules live in `config/instruments.csv`:

| column | meaning |
|---|---|
| `contrcode` | Datastream product code (`tr_ds_fut.dsfutcontr.contrcode`) |
| `hold_cycle` | delivery months to hold, as month codes (`HMUZ` = Mar/Jun/Sep/Dec) |
| `roll_offset_days` | roll this many calendar days before first notice day (or last trade day if no FND) |
| `spread_depth` | number of adjacent calendar-spread pairs to build (1 = front vs second) |

`config/contract_specs_exchange.csv` holds official exchange specifications that override
Datastream (for example margins, or a point value), each with a `source_url`. It ships empty:
add rows only from the exchange's own spec page.

## Layout

```
data/raw/<extract_id>/      exact CSV output of each WRDS query + manifest.json (SQL, rows, sha256)
data/processed/             cleaned tables (see docs/data_dictionary.md)
data/reports/validation_report.md
pipeline/                   extract.py, process.py, rolls.py, spreads.py, strategy_inputs.py, validate.py
docs/                       data dictionary, WRDS findings, missing data requirements
```

## Processed datasets

| table | what it is | used by |
|---|---|---|
| `contract_prices` | daily OHLC, settlement, close, volume, OI per individual contract | everything |
| `contract_metadata` | one row per contract: identifiers, expiry dates, currency, specs, flags | everything |
| `contract_specs` | time-varying lot size, tick size, tick value from Datastream | sizing, P&L |
| `roll_calendar` | every roll: date, from/to contract, both settlements, gap | Strategy 8, 27 |
| `adjusted_prices` | back-adjusted (Panama) series + held contract + carry contract | Strategy 8, 27 |
| `daily_strategy_inputs` | adjusted prices + price changes, EWMA vol, multiplier, warm-up flags | Strategy 8, 27 |
| `calendar_spreads` | synchronized near/far settlements and spread for adjacent expiries | Strategy 30 |
| `fx_rates` | USD per unit of each non-USD quote currency (Datastream FX) | sizing, P&L |
| `vendor_continuous_*` | Datastream's own continuous series, for reference only (not tradable) | checks |

Key rules: settlement is the P&L price (close is a separate column and is never substituted);
P&L per contract = change in settlement x `point_value` (tick value / tick size); continuous
series are never treated as tradable contracts; nothing is forward-filled; Datastream's padded
holiday rows and suspect prints are flagged and excluded, not edited.
