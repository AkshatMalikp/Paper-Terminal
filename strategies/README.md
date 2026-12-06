# Strategies (Python)

All trading strategies for Paper Terminal live here, in Python. They read the processed WRDS
futures data from `../data-pipeline/data/processed/` and write results to `output/`. Both
folders hold licensed data and are gitignored. The Next.js app is only the UI: it can load the
JSON and CSV outputs later.

## Strategy 8: fast trend following (Carver, *Advanced Futures Trading Strategies*)

```bash
cd data-pipeline && python3.12 -m pipeline all      # once, or to refresh the data
cd ../strategies && python3.12 -m carver strategy8  # ~6 seconds
python3.12 -m unittest discover tests               # synthetic sanity tests
```

Only `pandas` and `numpy` are needed (`requirements.txt`).

### What it does

| step | rule |
|---|---|
| Forecast | EWMAC(16,64) on the back-adjusted settlement price ÷ daily price vol (price × vol% ÷ 16), × 4.1, capped at ±20 |
| Volatility | 70% EWMA(span 32) of daily % returns + 30% of its 10-year average, × 16 |
| Position | forecast × capital × IDM × weight × 20% ÷ (10 × point value × price × FX × vol%) |
| Buffering | ±10% of the average position; trade only when outside it, to the nearest edge; whole contracts |
| Weights / IDM | equal over instruments live that day; IDM from weekly subsystem-return correlations up to the previous year end (negatives floored at 0, cap 2.5) |
| Execution | decided on day t's settlement, filled at the next trading day's settlement |
| P&L | contracts held × held contract's settlement change × point value × FX (EUR/USD from Datastream) |
| Costs | half a tick + commission per contract traded; rolls cost twice that per contract held (`config/costs.csv`, assumptions) |

Settings are in `config/strategy8.json` (capital, risk target, spans, scalar, cap, buffer, lag, IDM).

### Outputs (`output/strategy8_fast_trend/`)

| file | contents |
|---|---|
| `summary.json` | config, portfolio stats (full history and the all-instruments-live period), per-instrument stats, yearly returns. Easiest file for the web app |
| `report.md` | readable report |
| `portfolio_daily.csv.gz` | daily gross/net P&L, costs, return, cumulative return, drawdown, IDM, instruments live |
| `positions.csv.gz` | per instrument per day: contract, price, vol, forecast, optimal position, buffer, position, trade, P&L, costs |
| `instrument_stats.csv`, `yearly_returns.csv` | tables from the report |

### Limits

* 8 instruments only; Carver's results use a much larger universe, so expect a lower Sharpe and deeper drawdowns.
* CME Group data on WRDS ends around 3 April 2026 (ES, ZN, CL, GC, corn).
* Costs are assumptions: WRDS has no bid/ask for these contracts.
* Fixed capital, no margin or interest modelled.
