"""Hourly price input for Strategy 27, kept separate so any hourly source can be plugged in.

An hourly source only has to give (time, price) bars, optionally with the contract each bar belongs
to. `align_to_held` puts those prices on the basis of the daily back-adjusted series:

    1. Each bar gets a trading date (CME sessions open at 18:00 New York time, so a bar ending at
       or after 18:00 belongs to the next day).
    2. If the source does not say which contract a bar is, it is identified from the source's own
       daily close: Yahoo's continuous daily close equals the settlement of exactly the contract it
       tracks, so the WRDS contract with that settlement is the one.
    3. If that contract is not the one the strategy holds that day (Yahoo rolls on its own dates),
       the bar is shifted by yesterday's settlement difference between the two contracts.
    4. The held contract's offset in the back-adjusted series is added.

Bars are dropped (never filled) when any needed settlement is missing.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import yahoo


def trade_dates(times: pd.DatetimeIndex, session_start_hour: int = 18) -> pd.DatetimeIndex:
    t = times.tz_convert(yahoo.NY) if times.tz is not None else times
    d = pd.to_datetime(t.date)
    return pd.DatetimeIndex(np.where(t.hour >= session_start_hour, d + pd.Timedelta(days=1), d))


def identify_contracts(daily_close: pd.Series, pivot: pd.DataFrame, rel_tol: float = 1e-5) -> pd.Series:
    """Contract (futcode) whose settlement equals the source's daily close, per date. Ties (two
    contracts settling at the same price) keep yesterday's contract, else the nearest expiry
    (pivot columns must be ordered by expiry)."""
    out, prev = {}, None
    for d, v in daily_close.items():
        if d not in pivot.index or not np.isfinite(v):
            continue
        row = pivot.loc[d].dropna()
        hits = row.index[(row - v).abs() <= max(1e-9, abs(v) * rel_tol)].tolist()
        if not hits:
            continue
        pick = prev if prev in hits else hits[0]
        out[d], prev = pick, pick
    return pd.Series(out, dtype=object)


SETTLE_HOUR_NY = {"ES": 16.0, "ZN": 15.0, "CL": 14.5, "GC": 13.5, "ZC": 14.25, "BRN": 14.5}


def identify_hourly_contracts(bars: pd.DataFrame, daily_src: pd.Series, pivot: pd.DataFrame,
                              settle_hour: float, session_start_hour: int = 18, confirm_days: int = 3,
                              max_ahead: int = 2) -> pd.Series:
    """Contract the HOURLY source tracks on each trading date.

    Yahoo's hourly continuous series rolls on its own schedule (for corn it moved to December two
    months before the daily series did), so each day is classified on its own: the bar closest to
    settlement time is compared with the settlements of the current contract and the next
    `max_ahead` expiries. The series only moves forward, and only when a later contract fits better
    on `confirm_days` consecutive days. This labels which contract the bars are; it never feeds a
    price into the signal. pivot columns must be ordered by expiry."""
    b = bars.copy()
    b["trade_date"] = trade_dates(b.index, session_start_hour)
    hours = b.index.hour + b.index.minute / 60
    b["dist"] = np.abs(hours - settle_hour)
    ref = b.sort_values("dist").groupby("trade_date")["close"].first().sort_index()
    ref = ref[ref.index.isin(pivot.index)]
    cols = list(pivot.columns)
    pos = {c: i for i, c in enumerate(cols)}
    start = daily_src.reindex(ref.index).dropna()
    if start.empty:
        return pd.Series(dtype=object)
    cur = pos[start.iloc[0]]

    def best(j_day, from_i):
        row = pivot.loc[j_day]
        cands = [i for i in range(from_i, min(len(cols), from_i + max_ahead + 1)) if np.isfinite(row.iloc[i])]
        if not cands:
            return None
        return min(cands, key=lambda i: abs(ref.loc[j_day] - row.iloc[i]))

    days = list(ref.index)
    prefs = []
    out = {}
    for k, day in enumerate(days):
        if day < start.index[0]:
            continue
        b_i = best(day, cur)
        if b_i is not None and b_i > cur:
            ahead = [best(days[m], cur) for m in range(k, min(len(days), k + confirm_days))]
            if len(ahead) == confirm_days and all(a is not None and a > cur for a in ahead):
                cur = min(ahead)
        # the current contract must still be trading
        if not np.isfinite(pivot.at[day, cols[cur]]):
            nxt = best(day, cur + 1)
            if nxt is None:
                continue
            cur = nxt
        out[day] = cols[cur]
    return pd.Series(out, dtype=object)


def align_to_held(bars: pd.DataFrame, daily: pd.DataFrame, pivot: pd.DataFrame, source_contract: pd.Series,
                  session_start_hour: int = 18) -> pd.DataFrame:
    """bars: index = bar END time (tz-aware), column close (+ optional 'contract').
    daily: rows of the held contract (date, futcode, price, adjusted_price).
    source_contract: futcode the source tracks per trading date (ignored if bars carry 'contract')."""
    b = bars.copy()
    b["trade_date"] = trade_dates(b.index, session_start_hour)
    d = daily.set_index("date")
    dates = d.index.values.astype("datetime64[ns]")
    rows = []
    for t, grp in b.groupby("trade_date", sort=True):
        k = np.searchsorted(dates, np.datetime64(t), side="left")
        if k >= len(dates) or dates[k] != np.datetime64(t) or k == 0:
            continue  # no settlement row for this trading day (holiday) or no previous day
        today, yday = d.iloc[k], d.index[k - 1]
        held = today["futcode"]
        offset = today["adjusted_price"] - today["price"]
        if "contract" in grp:
            src = grp["contract"]
        else:
            c = source_contract.get(t, source_contract.get(yday))
            if c is None:
                continue
            src = pd.Series(c, index=grp.index)
        for (ts, px), sc in zip(grp["close"].items(), src.values):
            if sc == held:
                shift = 0.0
            else:
                a = pivot.at[yday, held] if held in pivot.columns and yday in pivot.index else np.nan
                s_ = pivot.at[yday, sc] if sc in pivot.columns and yday in pivot.index else np.nan
                if not (np.isfinite(a) and np.isfinite(s_)):
                    continue
                shift = a - s_
            rows.append({"time": ts, "trade_date": t, "contract": held, "offset": offset,
                         "price_held": px + shift, "price_adj": px + shift + offset, "source_contract": sc})
    out = pd.DataFrame(rows)
    if len(out):
        out["is_new_contract"] = out["contract"].ne(out["contract"].shift()) & out.index.to_series().gt(0)
    return out


def yahoo_hourly_bars(yahoo_symbol: str) -> pd.DataFrame:
    """Yahoo 60-minute bars, re-indexed to the bar's END time."""
    h = yahoo.hourly(yahoo_symbol)
    h.index = h.index + pd.Timedelta(hours=1)
    return h[["close"]]


def csv_hourly_bars(path: str) -> pd.DataFrame:
    """Plug-in source: CSV with columns time (ISO, bar end, with timezone), price and optionally
    contract (WRDS futcode)."""
    df = pd.read_csv(path)
    idx = pd.to_datetime(df["time"], utc=True).dt.tz_convert(yahoo.NY)
    out = pd.DataFrame({"close": df["price"].values}, index=pd.DatetimeIndex(idx))
    if "contract" in df:
        out["contract"] = df["contract"].values
    return out
