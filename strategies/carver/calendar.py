"""Strategy 30 (AFTS): calendar spreads and triplets built from individual expiries.

Book rules used here (Part Five, strategies 28-30):
    * A synthetic instrument is made from expiries of ONE instrument, referenced by rank from the
      front contract (WTI: a = 2nd monthly, b = 8th, c = 14th). Legs always roll together.
    * Spread price  = p_a - p_b          (R = 1, market convention). Long 1 unit = long a, short b.
    * Triplet price = p_a - 2 p_b + p_c  (X = Y = 0.5; one unit here = long 1 a, short 2 b, long 1 c,
      i.e. the book's minimum of two triplet units, so units stay whole numbers).
    * Forecasts follow strategy 28's trading plan (= strategies 9 and 10): EWMAC 8/16/32/64 and
      carry 5/20/60/120, 60% trend / 40% carry, FDM from the book's table 52 (8 rules -> 1.32).
    * Position in units: N = F x capital x IDM x weight x tau / (10 x multiplier x FX x sigma_p x 16)
      where sigma_p is the daily standard deviation of the synthetic PRICE change (it can be negative,
      so percentage returns are not used). tau defaults to 10%, the book's suggestion for RV trading.
      Buffering as in strategy 8.

Data rules: only individual contract settlements are used (never a continuous series). A day is
used only when every leg has a real settlement on that same day (synchronized; no forward fill).
The daily change is always measured on the contracts held the day before, so rolls create no jumps.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .signals import blended_vol

MONTHS = "FGHJKMNQUVXZ"


def structure_weights(structure: str) -> list[float]:
    if structure == "spread":
        return [1.0, -1.0]
    if structure == "triplet":
        return [1.0, -2.0, 1.0]
    raise ValueError("structure must be 'spread' or 'triplet'")


def held_contracts(meta: pd.DataFrame, prices: pd.DataFrame, code: str, cycle: str) -> pd.DataFrame:
    """Contracts of the instrument in its trading cycle, one per delivery month, ordered by their
    roll reference date (first notice or last trade). Contracts without any clean settlement are
    kept: the roll calendar comes from contract dates, never from data availability."""
    m = meta[(meta["instrument"] == code) & meta["roll_reference_date"].notna()
             & meta["month_code"].isin(list(cycle))].copy()
    counts = prices[prices["instrument"] == code].groupby("futcode").size().rename("n_obs")
    m = m.merge(counts, left_on="futcode", right_index=True, how="left").fillna({"n_obs": 0})
    m = m.sort_values(["expiry_year", "expiry_month", "n_obs"], ascending=[True, True, False])
    m = m.drop_duplicates(["expiry_year", "expiry_month"]).sort_values("roll_reference_date")
    m["month_index"] = m["expiry_year"].astype(int) * 12 + m["expiry_month"].astype(int)
    return m.reset_index(drop=True)


def front_index(held: pd.DataFrame, dates, offset_days: int) -> np.ndarray:
    """Index (into `held`) of the front contract on each date: the first contract whose roll point
    (roll reference date minus offset) is still ahead."""
    switch = (held["roll_reference_date"] - pd.Timedelta(days=offset_days)).values.astype("datetime64[ns]")
    return np.searchsorted(switch, np.asarray(dates, dtype="datetime64[ns]"), side="right")


def build_synthetic(pivot: pd.DataFrame, held: pd.DataFrame, ranks: list[int], weights: list[float],
                    offset_days: int) -> pd.DataFrame:
    """Daily synthetic price changes from individual contracts.

    pivot: settlement by date (rows) x futcode (columns), clean prices only.
    Returns one row per synchronized date with the change on the contracts held the day before,
    the legs held after that day's close, roll flags and the synthetic carry (price units / year).
    """
    dates = pivot.index.values
    fronts = front_index(held, dates, offset_days)
    codes = held["futcode"].tolist()
    mnem = held["dsmnem"].tolist()
    midx = held["month_index"].tolist()
    ltd = held["lasttrddate"].values.astype("datetime64[ns]")
    col = {c: i for i, c in enumerate(pivot.columns)}
    vals = pivot.values
    w = np.array(weights)

    def price(r, futcode):
        j = col.get(futcode)
        return np.nan if j is None else vals[r, j]

    out, legs, last_r = [], None, None
    for r, t in enumerate(dates):
        f = fronts[r]
        want = [f + k - 1 for k in ranks]
        if want[-1] >= len(codes):
            break
        target = [codes[i] for i in want]
        tp = np.array([price(r, c) for c in target])
        if legs is None:
            if np.isfinite(tp).all():
                legs, last_r = (want, target), r
                out.append(_row(t, 0.0, False, legs, tp, w, r, price, codes, midx, mnem))
            continue
        cur_idx, cur = legs
        cp = np.array([price(r, c) for c in cur])
        if not np.isfinite(cp).all():
            # A held leg has no settlement today. If it can never trade again (past its last
            # trading day) the chain is broken: restart from the target legs without P&L.
            if (ltd[cur_idx] < np.datetime64(t)).any() and np.isfinite(tp).all():
                legs, last_r = (want, target), r
                out.append(_row(t, np.nan, True, legs, tp, w, r, price, codes, midx, mnem, broken=True))
            continue
        prev = np.array([price(last_r, c) for c in cur])
        change = float(w @ (cp - prev))
        rolled = False
        if target != cur and np.isfinite(tp).all():
            legs, rolled = (want, target), True  # roll at today's settlement, all legs together
        out.append(_row(t, change, rolled, legs, tp if rolled else cp, w, r, price, codes, midx, mnem))
        last_r = r
    df = pd.DataFrame(out)
    if df.empty:
        return df
    df["price_change"] = df["price_change"].fillna(0.0)
    df["adjusted_price"] = df["synthetic_price"].iloc[0] + df["price_change"].cumsum()
    return df


def _row(t, change, rolled, legs, leg_prices, w, r, price, codes, midx, mnem, broken=False):
    idx, cur = legs
    carry = 0.0
    for k, i in enumerate(idx):
        if i == 0:
            carry = np.nan  # nothing nearer to compare with
            break
        near_p, far_p = price(r, codes[i - 1]), leg_prices[k]
        dist = (midx[i] - midx[i - 1]) / 12
        carry += w[k] * (near_p - far_p) / dist if dist > 0 else np.nan
    return {"date": pd.Timestamp(t), "price_change": change, "is_roll_date": rolled, "chain_break": broken,
            "synthetic_price": float(w @ leg_prices), "carry_annual": carry,
            "legs": [codes[i] for i in idx], "dsmnem": "/".join(mnem[i] for i in idx),
            **{f"leg{k + 1}_price": float(p) for k, p in enumerate(leg_prices)}}


def add_forecasts(d: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    """Vol (price units), EWMAC and carry forecasts, combined forecast. Backward-looking only."""
    d = d.copy()
    d["vol"] = blended_vol(d["price_change"].where(~d["chain_break"]), cfg["vol_span"],
                           cfg["vol_long_run_weight"], cfg["vol_long_run_days"])  # annual, price units
    sigma_d = d["vol"] / 16
    trend = []
    for fast, slow, scalar in cfg["trend_variations"]:
        x = d["adjusted_price"].ewm(span=fast).mean() - d["adjusted_price"].ewm(span=slow).mean()
        d[f"ewmac{fast}"] = (x / sigma_d * scalar).clip(-cfg["forecast_cap"], cfg["forecast_cap"])
        trend.append(d[f"ewmac{fast}"])
    carry = []
    risk_carry = d["carry_annual"] / d["vol"]
    for span in cfg["carry_spans"]:
        d[f"carry{span}"] = (risk_carry.ewm(span=span).mean() * cfg["carry_scalar"]).clip(-cfg["forecast_cap"], cfg["forecast_cap"])
        carry.append(d[f"carry{span}"])
    combo = cfg["trend_weight"] * pd.concat(trend, axis=1).mean(axis=1, skipna=False) \
        + cfg["carry_weight"] * pd.concat(carry, axis=1).mean(axis=1, skipna=False)
    d["forecast"] = (cfg["fdm"] * combo).clip(-cfg["forecast_cap"], cfg["forecast_cap"])
    d["ready"] = (np.arange(len(d)) >= cfg["warmup_days"]) & d["forecast"].notna() & (d["vol"] > 0)
    return d


def prepare_calendar(pivot: pd.DataFrame, held: pd.DataFrame, ranks: list[int], structure: str, cfg: dict,
                     multiplier: float, tick: float, fee: float, combo_half_spread_ticks: float = 0.5) -> pd.DataFrame:
    """Frame in the shape the shared portfolio engine expects. The engine sizes positions with
    multiplier x price x FX x vol; with price = 1 and vol = annual price-unit vol of the synthetic,
    that is exactly the book's calendar sizing formula."""
    w = structure_weights(structure)
    d = build_synthetic(pivot, held, ranks, w, cfg["roll_offset_days"])
    if d.empty:
        raise ValueError("no synchronized settlements for all legs")
    d = add_forecasts(d, cfg)
    contracts_per_unit = float(np.abs(w).sum())
    d["price"] = 1.0
    d["multiplier"] = multiplier
    d["fx"] = 1.0
    d["tick_size"] = tick
    d["contracts_per_unit"] = contracts_per_unit
    # Cost per synthetic unit (the engine calls it cost_per_contract). As in the book, a calendar
    # trade is done as one combination order: commission on every leg plus half the combo's
    # bid-ask spread (one tick wide) per unit.
    d["cost_per_contract"] = contracts_per_unit * fee + combo_half_spread_ticks * tick * multiplier
    return d


def load_contract_tables(processed_reader) -> tuple[pd.DataFrame, pd.DataFrame]:
    prices = processed_reader("contract_prices")
    meta = processed_reader("contract_metadata")
    clean = prices[prices["settlement"].notna() & ~prices["is_padded"].astype(bool)
                   & ~prices["is_suspect"].astype(bool) & ~prices["is_weekend"].astype(bool)]
    return clean, meta


def pivot_for(clean: pd.DataFrame, code: str) -> pd.DataFrame:
    p = clean[clean["instrument"] == code]
    return p.pivot_table(index="date", columns="futcode", values="settlement", aggfunc="last").sort_index()
