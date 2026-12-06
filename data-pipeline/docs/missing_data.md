# Missing data requirements

What WRDS / Datastream does not provide for the planned strategies, verified 2026-12-06.
Nothing has been purchased; each alternative needs approval first.

## 1. Hourly (intraday) prices: Strategy 27 is blocked

`tr_ds_fut` stores one row per contract per date. No table has a time-of-day column. No futures intraday
bars were found in the other WRDS schemas checked (OptionMetrics futures prices are daily too). Strategy 27 needs hourly prices
for the individual contracts (or at least the held contract) of each instrument.

Options to evaluate:
* Databento: CME Globex, ICE and Eurex historical OHLCV-1h by contract, pay per use.
* Interactive Brokers historical bars: free with an account, but limited lookback for expired contracts.
* Norgate / CSI: daily only, so they do not solve this.

## 2. CME Group data after 3 April 2026

CME, CBOT, NYMEX and COMEX contracts stop around 2026-04-03 (COMEX to 2026-06) while Eurex, ICE,
LIFFE, SGX and TAIFEX are current to 2026-12-01. ES, ZN, CL, GC and corn are affected. This may
be a licensing cutoff or a delivery lag: ask WRDS support. History before April is complete.

## 3. Contract specifications not in Datastream

| item | status | source |
|---|---|---|
| multiplier / point value | available: tick value / tick size (`dsfutcontrchg`) | Datastream |
| tick size, tick value | available, time-varying | Datastream |
| lot size | available (nominal for bond futures) | Datastream |
| currency, contract unit | available | Datastream |
| exchange | available (source code) | Datastream |
| last trading, settlement dates | available | Datastream |
| first notice day | available for most physical US contracts; empty for Eurex | Datastream, else exchange calendar |
| initial / maintenance margin | **missing** (codes exist, no values) | exchange margin pages (CME SPAN, Eurex, ICE) |
| expiration date field | **missing** (always empty); use last trading / settlement date | Datastream |

Add exchange values to `config/contract_specs_exchange.csv` with a `source_url`.

## 4. Other gaps

* Closing price (`P`) is missing for NYMEX, COMEX, CBOT corn and ICE Brent; settlement is used.
* Bid / ask are empty for the starter instruments, so bid-ask costs need an assumption or another source.
* FX rates are not in `tr_ds_fut`; EUR/USD comes from Datastream `tr_ds_equities.ds2fxrate`
  (`config/fx_series.csv`). Add a row there before adding instruments in other currencies.
* Datastream's own continuous series are unadjusted splices or a ratio index; back-adjusted
  series are built by this pipeline from individual contracts.
