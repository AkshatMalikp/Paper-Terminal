"""Turn a raw extract into clean, typed tables under data/processed/.

Rules applied (each is counted in data/processed/process_log.json):
  * Original Datastream identifiers (futcode, contrcode, clscode, dsmnem, calcseriescode) are kept.
  * Dates are parsed to tz-naive calendar dates (Datastream futures are end-of-day; no times exist).
  * Exact duplicate (futcode, date) rows are dropped; conflicting duplicates keep the first row and
    are counted, never averaged.
  * Rows dated after a contract's last trading date are removed (a contract cannot trade then).
  * Nothing is forward-filled. Datastream repeats the previous price on some non-trading days; such
    rows are flagged `is_padded` rather than deleted so the raw record is preserved, and every
    derived dataset (rolls, spreads, strategy inputs) ignores them.
  * Settlement and close are separate columns. Close is never substituted for settlement.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from .config import (CONFIG_DIR, CONTRACT_EXT_ITEMS, load_fx_series, MONTH_CODES, PROCESSED_DIR, RAW_DIR, ROLL_METHOD_ADJUSTMENT,
                     SERIES_EXT_ITEMS, SPEC_ITEMS, Instrument)
from .storage import write_table

DATE_COLS_INFO = ["startdate", "lasttrddate", "sttlmntdate", "expirationdate", "firstnoticedate",
                  "lastnoticedate", "firstdelvrydate"]


def raw_dir(extract_id: str | None) -> Path:
    if extract_id is None:
        extract_id = (RAW_DIR / "LATEST").read_text().strip()
    d = RAW_DIR / extract_id
    if not (d / "manifest.json").exists():
        raise FileNotFoundError(f"No complete raw extract at {d}")
    return d


def _read(d: Path, name: str, **kw) -> pd.DataFrame:
    return pd.read_csv(d / f"{name}.csv", low_memory=False, **kw)


def _to_date(s: pd.Series) -> pd.Series:
    return pd.to_datetime(s, errors="coerce").dt.normalize()


def _contract_month(contrdate: pd.Series) -> tuple[pd.Series, pd.Series]:
    """Datastream contrdate is MMYY (e.g. '0324'). Two-digit years pivot at 70 (1970-2069)."""
    s = contrdate.astype(str).str.zfill(4)
    mm = pd.to_numeric(s.str[:2], errors="coerce")
    yy = pd.to_numeric(s.str[2:4], errors="coerce")
    yyyy = np.where(yy >= 70, 1900 + yy, 2000 + yy)
    mm = mm.where(mm.between(1, 12))
    return pd.Series(yyyy, index=s.index).where(mm.notna()).astype("Int64"), mm.astype("Int64")


# --------------------------------------------------------------------------- metadata & specs

def build_specs(d: Path) -> pd.DataFrame:
    raw = _read(d, "contract_specs")
    raw = raw[raw["item"].isin(SPEC_ITEMS)].copy()
    raw["field"] = raw["item"].map(SPEC_ITEMS)
    raw["startdate"] = _to_date(raw["startdate"])
    raw["enddate"] = _to_date(raw["enddate"])
    raw = raw.drop_duplicates(["futcode", "field", "startdate", "enddate", "value_"])
    return raw[["futcode", "field", "startdate", "enddate", "value_"]].rename(columns={"value_": "value"}) \
        .sort_values(["futcode", "field", "startdate"]).reset_index(drop=True)


def _spec_as_of_last_trade(specs: pd.DataFrame, meta: pd.DataFrame) -> pd.DataFrame:
    """One spec value per contract and field: the interval covering the last trade date,
    else the latest interval that starts on or before it."""
    m = specs.merge(meta[["futcode", "lasttrddate"]], on="futcode", how="inner")
    m = m[(m["startdate"].isna()) | (m["startdate"] <= m["lasttrddate"])]
    m = m.sort_values(["futcode", "field", "startdate"]).groupby(["futcode", "field"]).tail(1)
    return m.pivot(index="futcode", columns="field", values="value").reset_index()


def build_metadata(d: Path, instruments: list[Instrument], specs: pd.DataFrame) -> pd.DataFrame:
    info = _read(d, "contract_info", dtype={"contrdate": str, "currunitcode": str})
    products = _read(d, "products")
    codes = _read(d, "code_dsfutcode")
    exch = codes[codes["type_"] == 1].set_index("code")["desc_"]
    by_cc = {i.contrcode: i.code for i in instruments}

    for c in DATE_COLS_INFO:
        info[c] = _to_date(info[c])
    info["instrument"] = info["contrcode"].map(by_cc)
    info["expiry_year"], info["expiry_month"] = _contract_month(info["contrdate"])
    info["month_code"] = info["expiry_month"].map(lambda m: MONTH_CODES[m - 1] if pd.notna(m) else None)
    # Roll reference: first notice day for physically delivered contracts when known, else last trade.
    info["roll_reference_date"] = info[["firstnoticedate", "lasttrddate"]].min(axis=1)
    # Datastream currency unit, e.g. 'E-02' = prices quoted in hundredths (cents) of isocurrcode.
    info["price_unit_scale"] = pd.to_numeric(info["currunitcode"].str.replace("E", "1e", regex=False),
                                             errors="coerce")
    prod = products.drop_duplicates("contrcode")[["contrcode", "srccode", "contrtypecode", "dscontrid"]]
    info = info.merge(prod, on="contrcode", how="left")
    info["exchange"] = info["srccode"].map(exch)
    info = info.merge(_spec_as_of_last_trade(specs, info), on="futcode", how="left")
    for c in ("lot_size", "tick_size", "tick_value"):
        if c not in info:
            info[c] = np.nan
    # Currency per 1.0 price point. LotSize alone is not reliable for this: for bond futures it is
    # the nominal (Bund 100,000 EUR) while prices are quoted in % of par. tick_value / tick_size is.
    info["point_value_datastream"] = info["tick_value"] / info["tick_size"]
    info = _resolve_point_value(info)
    # A contract expiring in delivery month M normally stops trading in month M or up to two months
    # before it (energy). Anything else is flagged for review.
    ltd_period = info["lasttrddate"].dt.year * 12 + info["lasttrddate"].dt.month
    exp_period = info["expiry_year"].astype("float") * 12 + info["expiry_month"].astype("float")
    info["flag_ltd_vs_contract_month"] = ~((exp_period - ltd_period).between(0, 2)) | info["lasttrddate"].isna()
    info["flag_settle_before_ltd"] = info["sttlmntdate"] < info["lasttrddate"]
    info["flag_fnd_after_ltd"] = info["firstnoticedate"] > info["lasttrddate"]
    cols = ["instrument", "futcode", "contrcode", "clscode", "dsmnem", "contrname", "exchtickersymb",
            "exchange", "srccode", "ldb", "contrdate", "contrdatefmt", "expiry_year", "expiry_month",
            "month_code", "isocurrcode", "currunitcode", "price_unit_scale", "unitcode", "unitdesc",
            "lot_size", "tick_size", "tick_value", "point_value_datastream", "point_value",
            "point_value_source", "ticksizeunitcode", "trdstatcode", "trdmonths",
            "startdate", "firstnoticedate", "lastnoticedate", "lasttrddate", "sttlmntdate",
            "firstdelvrydate", "expirationdate", "roll_reference_date",
            "flag_ltd_vs_contract_month", "flag_settle_before_ltd", "flag_fnd_after_ltd"]
    return info[cols].sort_values(["instrument", "lasttrddate", "futcode"]).reset_index(drop=True)


def _resolve_point_value(info: pd.DataFrame) -> pd.DataFrame:
    """Pick the point value used for P&L, recording where it came from.

    1. config/contract_specs_exchange.csv rows with field=point_value (official exchange spec,
       with source_url) override Datastream for the whole instrument.
    2. Otherwise the contract's own Datastream tick_value / tick_size, unless it differs from the
       instrument's most common value (a Datastream spec error seen e.g. on single Euro Stoxx
       contracts); then the instrument's most common value is used and the row is flagged.
    """
    ov = pd.read_csv(CONFIG_DIR / "contract_specs_exchange.csv", dtype=str)
    ov = ov[ov["field"] == "point_value"].dropna(subset=["value"])
    ov_map = {r.code: float(r.value) for r in ov.itertuples()}
    mode = info.groupby("instrument")["point_value_datastream"].agg(
        lambda x: x.round(10).mode().iat[0] if x.notna().any() else np.nan)
    info["point_value"] = info["point_value_datastream"]
    info["point_value_source"] = np.where(info["point_value"].notna(), "datastream", "missing")
    inst_mode = info["instrument"].map(mode)
    outlier = info["point_value"].notna() & ~np.isclose(info["point_value"], inst_mode)
    info.loc[outlier, "point_value"] = inst_mode[outlier]
    info.loc[outlier, "point_value_source"] = "instrument_mode (datastream value inconsistent)"
    for code, v in ov_map.items():
        sel = info["instrument"] == code
        info.loc[sel, "point_value"] = v
        info.loc[sel, "point_value_source"] = "exchange_override"
    return info


# --------------------------------------------------------------------------- prices

def build_prices(d: Path, inst: Instrument, meta: pd.DataFrame, log: dict) -> pd.DataFrame:
    px = _read(d, f"contract_prices__{inst.code}")
    ext = _read(d, f"contract_ext__{inst.code}")
    stats = {"raw_rows": len(px)}

    px["date"] = _to_date(px["date_"])
    ext["date"] = _to_date(ext["date_"])
    ext = ext[ext["item"].isin(CONTRACT_EXT_ITEMS)]
    ext_dupes = ext.duplicated(["futcode", "date", "item"]).sum()
    ext = ext.drop_duplicates(["futcode", "date", "item"])
    wide = ext.pivot(index=["futcode", "date"], columns="item", values="value_") \
        .rename(columns=CONTRACT_EXT_ITEMS).reset_index()
    wide.columns.name = None

    exact = px.duplicated().sum()
    px = px.drop_duplicates()
    conflicting = px.duplicated(["futcode", "date"]).sum()
    px = px.drop_duplicates(["futcode", "date"], keep="first")
    stats.update(exact_duplicates_dropped=int(exact), conflicting_duplicates_dropped=int(conflicting),
                 ext_duplicates_dropped=int(ext_dupes))

    px = px.rename(columns={"open_": "open"}).drop(columns=["date_", "licflag"], errors="ignore")
    px = px.merge(wide, on=["futcode", "date"], how="left")
    for c in CONTRACT_EXT_ITEMS.values():
        if c not in px:
            px[c] = np.nan

    m = meta[meta["instrument"] == inst.code][["futcode", "dsmnem", "startdate", "lasttrddate"]]
    px = px.merge(m, on="futcode", how="left")
    stats["rows_without_metadata"] = int(px["dsmnem"].isna().sum())
    after = px["lasttrddate"].notna() & (px["date"] > px["lasttrddate"])
    stats["rows_after_last_trade_removed"] = int(after.sum())
    px = px[~after & px["dsmnem"].notna()]

    px = px.sort_values(["futcode", "date"]).reset_index(drop=True)
    g = px.groupby("futcode", sort=False)
    same = lambda c: px[c].eq(g[c].shift()) | (px[c].isna() & g[c].shift().isna())  # noqa: E731
    no_trade = px["volume"].isna() | (px["volume"] == 0)
    px["is_padded"] = no_trade & same("settlement") & same("open") & same("high") & same("low") \
        & g.cumcount().gt(0)
    px["is_weekend"] = px["date"].dt.dayofweek >= 5
    # Suspect prints: all-zero placeholder rows, and isolated spikes (price moves by more than a
    # factor of ~2.7 and returns to within 20% of the prior level the next day: typically a
    # decimal-shift error such as 5615 for 56.15). Flagged and excluded downstream, not corrected.
    zero_row = px[["open", "high", "low", "settlement"]].fillna(0).eq(0).all(axis=1)
    live = px[~px["is_padded"] & px["settlement"].notna() & ~zero_row]
    gl = live.groupby("futcode", sort=False)["settlement"]
    prev, nxt = gl.shift(), gl.shift(-1)
    with np.errstate(divide="ignore", invalid="ignore"):
        jump = np.log(live["settlement"] / prev).abs()
        back = np.log(nxt / prev).abs()
    spike = (jump > 1.0) & (back < 0.2) & (live["settlement"] > 0) & (prev > 0) & (nxt > 0)
    px["is_suspect"] = zero_row | px.index.isin(live.index[spike])
    px["before_contract_start"] = px["startdate"].notna() & (px["date"] < px["startdate"])
    px.insert(0, "instrument", inst.code)
    stats.update(rows_out=len(px), padded_rows=int(px["is_padded"].sum()),
                 suspect_rows=int(px["is_suspect"].sum()),
                 weekend_rows=int(px["is_weekend"].sum()))
    log[inst.code] = stats
    cols = ["instrument", "futcode", "dsmnem", "date", "open", "high", "low", "settlement", "close",
            "bid", "ask", "wap", "yield", "volume", "openinterest", "lasttrddate",
            "is_padded", "is_suspect", "is_weekend", "before_contract_start"]
    return px[cols]


# --------------------------------------------------------------------------- vendor series

def build_vendor_series(d: Path, products: pd.DataFrame, instruments: list[Instrument]) -> tuple[pd.DataFrame, pd.DataFrame]:
    info = _read(d, "series_info")
    vals = _read(d, "series_values")
    ext = _read(d, "series_ext")
    cls_to_inst = {}
    by_cc = {i.contrcode: i.code for i in instruments}
    for r in products.itertuples():
        if pd.notna(r.clscode):
            cls_to_inst[int(r.clscode)] = by_cc.get(int(r.contrcode))
    info["instrument"] = info["clscode"].map(cls_to_inst)
    info["adjustment_type"] = info["rollmethodcode"].map(ROLL_METHOD_ADJUSTMENT)
    info["is_dead"] = info["calcseriesname"].str.contains(r"\bDEAD\b", na=False)
    info["tradable"] = False  # a continuous series is never an individual tradable contract

    vals["date"] = _to_date(vals["date_"])
    ext["date"] = _to_date(ext["date_"])
    ext = ext[ext["item"].isin(SERIES_EXT_ITEMS)].drop_duplicates(["calcseriescode", "date", "item"])
    wide = ext.pivot(index=["calcseriescode", "date"], columns="item", values="value_") \
        .rename(columns=SERIES_EXT_ITEMS).reset_index()
    wide.columns.name = None
    vals = vals.drop_duplicates(["calcseriescode", "date"]).rename(columns={"open_": "open"})
    vals = vals.drop(columns=["date_", "licflag"], errors="ignore").merge(wide, on=["calcseriescode", "date"], how="left")
    vals = vals.merge(info[["calcseriescode", "instrument", "dsmnem", "adjustment_type"]], on="calcseriescode", how="left")
    return info, vals.sort_values(["calcseriescode", "date"]).reset_index(drop=True)


def build_fx(d: Path) -> pd.DataFrame:
    """USD per one unit of each configured currency, one row per currency and date.
    Missing mid rates stay missing (no fill); consumers decide how to treat them."""
    cfg = load_fx_series()
    if not len(cfg) or not (d / "fx_rates.csv").exists():
        return pd.DataFrame(columns=["currency", "date", "usd_per_unit", "exrateintcode", "exratecode"])
    fx = _read(d, "fx_rates")
    fx["date"] = _to_date(fx["exratedate"])
    fx = fx.merge(cfg[["currency", "exrateintcode"]], on="exrateintcode", how="inner")
    fx = fx.dropna(subset=["midrate"]).drop_duplicates(["currency", "date"])
    fx = fx.rename(columns={"midrate": "usd_per_unit"})
    return fx[["currency", "date", "usd_per_unit", "exrateintcode", "exratecode"]] \
        .sort_values(["currency", "date"]).reset_index(drop=True)


# --------------------------------------------------------------------------- driver

def run_process(instruments: list[Instrument], extract_id: str | None = None, log_fn=print) -> dict:
    from .rolls import build_roll_outputs
    from .spreads import build_spreads
    from .strategy_inputs import build_daily_inputs

    d = raw_dir(extract_id)
    manifest = json.loads((d / "manifest.json").read_text())
    have = {i["code"] for i in manifest["instruments"]}
    missing = [i.code for i in instruments if i.code not in have]
    if missing:
        raise ValueError(f"Raw extract {d.name} has no data for {missing}; run extract first.")

    log: dict = {"extract_id": d.name, "prices": {}}
    out = PROCESSED_DIR
    log_fn("  specs & metadata")
    specs = build_specs(d)
    meta = build_metadata(d, instruments, specs)
    write_table(specs, out / "contract_specs")
    write_table(meta, out / "contract_metadata")

    log_fn("  contract prices")
    prices = pd.concat([build_prices(d, i, meta, log["prices"]) for i in instruments], ignore_index=True)
    write_table(prices, out / "contract_prices")

    log_fn("  vendor continuous series")
    products = _read(d, "products")
    sinfo, svals = build_vendor_series(d, products, instruments)
    write_table(sinfo, out / "vendor_continuous_info")
    write_table(svals, out / "vendor_continuous_prices")

    log_fn("  fx rates")
    fx = build_fx(d)
    write_table(fx, out / "fx_rates")
    ccys = set(meta["isocurrcode"].dropna()) - {"USD"}
    log["fx_missing_currencies"] = sorted(ccys - set(fx["currency"]))

    log_fn("  roll calendar & back-adjusted prices")
    rolls, adjusted, roll_log = build_roll_outputs(instruments, prices, meta)
    write_table(rolls, out / "roll_calendar")
    write_table(adjusted, out / "adjusted_prices")
    log["rolls"] = roll_log

    log_fn("  calendar spreads")
    spreads = build_spreads(instruments, prices, meta)
    write_table(spreads, out / "calendar_spreads")

    log_fn("  strategy inputs")
    daily = build_daily_inputs(adjusted, meta)
    write_table(daily, out / "daily_strategy_inputs")

    (out / "process_log.json").write_text(json.dumps(log, indent=2, default=str))
    return log
