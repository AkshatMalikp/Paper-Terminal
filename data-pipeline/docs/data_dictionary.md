# Data dictionary

Source: WRDS PostgreSQL schema `tr_ds_fut` (LSEG Datastream Futures). Codes verified against the
`dsfutitem`, `dsfutcode` and `dsfutdesc` code tables on 2026-12-06. All dates are calendar dates
(Datastream futures are end-of-day; there are no timestamps). Prices are in the contract's quote
currency and unit (`isocurrcode`, `price_unit_scale`).

## Raw extract (`data/raw/<extract_id>/`)

Exact CSV output of each query, original column names, plus `manifest.json` with the SQL, row
count and SHA-256 per file and the latest contract date on WRDS at extract time.

| file | WRDS table | notes |
|---|---|---|
| `contract_prices__<code>.csv` | `dsfutcontrval` | futcode, date_, open_, high, low, volume, settlement, openinterest, licflag |
| `contract_ext__<code>.csv` | `dsfutcontrextval` | long format: futcode, date_, item, value_ (items 17 WA, 18 YD, 21 PB, 22 PA, 23 P) |
| `contract_info.csv` | `wrds_contract_info` | contract metadata, live and dead contracts |
| `contract_specs.csv` | `dsfutcontrchg` | item 1 LotSize, 2 TickValue, 3 TickSize with start/end dates |
| `products.csv` | `dsfutcontr` + `dsfutclass` | product name, exchange source code, class code |
| `trading_cycle.csv` | `dsfuttrdcycle` | listed trading months per class |
| `series_info.csv`, `series_values.csv`, `series_ext.csv` | `wrds_cseries_info`, `dsfutcalcserval`, `dsfutcalcserextval` | Datastream continuous series |
| `fx_rates.csv` | `tr_ds_equities.ds2fxrate` + `ds2fxcode` | FX series listed in `config/fx_series.csv` |
| `code_*.csv` | `dsfutcode`, `dsfutdesc`, `dsfutitem` | code tables |

The WRDS convenience views `wrds_fut_contract` and `wrds_fut_series` are deliberately **not** used:
`wrds_fut_contract` returns duplicated rows for products with extended values (E-mini S&P: 112,145
rows for 43,080 unique contract-days), and `wrds_fut_series` is a transposed long view.

## `contract_prices`

One row per contract per date with a Datastream record.

| field | Datastream source | description |
|---|---|---|
| instrument | config | pipeline instrument code (e.g. `CL`) |
| futcode | futcode | Datastream contract id (primary key with date) |
| dsmnem | dsmnem | Datastream contract mnemonic, e.g. `NCL0424` |
| date | date_ | market date |
| open, high, low | open_, high, low | session prices |
| settlement | settlement | exchange settlement price. **The P&L price.** |
| close | item 23 `P` | closing price. Often missing (none for NYMEX, COMEX, CBOT corn, ICE Brent). Never used in place of settlement |
| bid, ask | items 21 `PB`, 22 `PA` | closing bid / ask; empty for the starter instruments |
| wap | item 17 `WA` | weighted average price (ICE Brent only, partly) |
| yield | item 18 `YD` | yield, for interest-rate contracts where published |
| volume | volume | contracts traded |
| openinterest | openinterest | open interest |
| lasttrddate | metadata | contract last trading date (copied for convenience) |
| is_padded | derived | no volume and OHLC + settlement identical to the previous row: Datastream holiday padding. Excluded downstream |
| is_suspect | derived | all-zero row, or an isolated spike (>e^1 move that reverses next day, e.g. a decimal shift). Excluded downstream |
| is_weekend | derived | dated Saturday/Sunday |
| before_contract_start | derived | dated before Datastream's contract start date |

Rows dated after the contract's last trading date are removed during processing (counted in
`process_log.json`).

## `contract_metadata`

One row per contract (live and dead, so there is no survivorship bias).

| field | description |
|---|---|
| instrument, futcode, contrcode, clscode, dsmnem | identifiers (Datastream ids preserved) |
| contrname, exchtickersymb | product name and exchange ticker (e.g. `CL`) |
| exchange, srccode | exchange name and Datastream source code (code table type 1) |
| ldb | Datastream database / venue tag |
| contrdate, contrdatefmt | contract month as `MMYY` |
| expiry_year, expiry_month, month_code | contract (delivery) month parsed from `contrdate`; two-digit years pivot at 70 |
| isocurrcode | quote currency |
| currunitcode, price_unit_scale | Datastream unit exponent, e.g. `E-02` = prices in cents (0.01 of the currency) |
| unitcode, unitdesc | underlying unit (e.g. Barrels) |
| lot_size, tick_size, tick_value | Datastream specs (items 1-3) valid at the last trade date |
| point_value_datastream | tick_value / tick_size: currency per 1.0 price point, from Datastream |
| point_value | value used for P&L (see `point_value_source`) |
| point_value_source | `datastream`, `instrument_mode (datastream value inconsistent)`, `exchange_override` or `missing` |
| ticksizeunitcode | Datastream tick size unit code |
| trdstatcode | `A` active, `D` dead |
| trdmonths | listed months per Datastream |
| startdate | first date Datastream lists the contract |
| firstnoticedate, lastnoticedate | delivery notice dates (physically delivered contracts) |
| lasttrddate | last trading date |
| sttlmntdate | final settlement date |
| firstdelvrydate, expirationdate | empty in this source |
| roll_reference_date | min(first notice date, last trade date) |
| flag_ltd_vs_contract_month | last trade date not 0-2 months before the contract month |
| flag_settle_before_ltd, flag_fnd_after_ltd | date-order sanity flags |

Lot size is not the P&L multiplier for every product: bond futures report the nominal (Euro-Bund
100,000 EUR) while prices are in % of par. `point_value` (tick value / tick size) is correct for
all of them.

## `contract_specs`

| field | description |
|---|---|
| futcode | contract |
| field | `lot_size`, `tick_size` or `tick_value` |
| startdate, enddate | validity interval |
| value | value in that interval |

Margins (`IM_DS`, `MM_DS`) exist as codes but hold no values on WRDS.

## `roll_calendar`

| field | description |
|---|---|
| instrument | instrument |
| roll_date | last date the old contract is held (position switches at that close) |
| target_date | roll_reference_date of the old contract minus `roll_offset_days` |
| calendar_days_before_target | target_date - roll_date |
| from_futcode, from_dsmnem, to_futcode, to_dsmnem | contracts rolled out of / into |
| from_settlement, to_settlement | both settlements on roll_date (synchronized) |
| gap | to_settlement - from_settlement |
| skipped_contracts | held-cycle contracts skipped because they never had a same-day price with the old contract |

## `adjusted_prices`

One row per instrument per date on which the held contract has a valid settlement.

| field | description |
|---|---|
| price | settlement of the held contract (a real, tradable price) |
| adjusted_price | Panama back-adjusted price: changes equal the held contract's settlement changes; level is not a real price |
| futcode, dsmnem | held contract |
| contract_lasttrddate, roll_reference_date, days_to_roll_reference | held contract's dates |
| is_roll_date | last day in this contract before rolling |
| carry_futcode, carry_dsmnem, carry_price, carry_lasttrddate | next later expiry (any month) with a same-day settlement, for carry |

## `daily_strategy_inputs`

`adjusted_prices` plus:

| field | description |
|---|---|
| price_change | adjusted_price change: settlement P&L per unit of point value |
| return_pct | price_change / previous `price` |
| vol_price_ewm32 | EWMA std dev of price_change, span 32 (price points per day) |
| vol_pct_ewm32 | EWMA std dev of return_pct, span 32 (per day; x16 annualises) |
| obs_count | observations so far |
| vol_ready | obs_count > 32 |
| ewmac_16_64_ready | obs_count > 192 (pipeline convention: 3 x slow span) |
| multiplier | point_value of the held contract (currency per price point) |
| lot_size, tick_size, tick_value, isocurrcode, price_unit_scale | held contract specs |

All rolling statistics look backwards only.

## `calendar_spreads`

| field | description |
|---|---|
| date, instrument | |
| near_rank | 1 = front held-cycle contract vs second, 2 = second vs third, ... (ranked by expiry from metadata) |
| near_/far_futcode, _dsmnem, _lasttrddate | legs |
| near_/far_settlement | same-date settlements (row exists only if both are valid) |
| spread | far_settlement - near_settlement |
| near_/far_volume, near_/far_openinterest | liquidity per leg |
| near_/far_point_value, same_point_value | spread P&L = change in spread x point value when equal |
| days_to_near_expiry | near_lasttrddate - date |

## `vendor_continuous_info` / `vendor_continuous_prices`

Datastream continuous series for the selected instruments. `adjustment_type` is derived from
`rollmethodcode`: 0, 1, 3 = `unadjusted_splice` (jump at each roll), 2 = `volume_weighted_blend`,
4 = `ratio_chained_index`, 5 = `average_of_contracts`, 6-9 = `reuters_continuation_unverified`.
`tradable` is always false. Price fields as in `contract_prices`, plus `underlying_contract_month`
(item 25 CMONTH) and `avg_life_days` (item 26 LIFE).

## `fx_rates`

| field | description |
|---|---|
| currency | ISO currency (e.g. `EUR`) |
| date | rate date |
| usd_per_unit | USD for one unit of `currency` (Datastream mid rate) |
| exrateintcode, exratecode | Datastream FX series ids |

Datastream FX descriptions are not reliable about direction (`Y77076`, labelled "USD TO EUR", is
USD per EUR), so `config/fx_series.csv` states the verified convention per series. Rows without a
mid rate are dropped; nothing is filled.
