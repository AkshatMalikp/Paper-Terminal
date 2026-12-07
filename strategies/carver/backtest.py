"""Portfolio backtest for a single-forecast Carver strategy (used by Strategy 8).

Position sizing (AFTS):
    N* = capped forecast x capital x IDM x weight x tau / (10 x multiplier x price x FX x sigma%)
Buffering (AFTS): buffer B = 0.1 x capital x IDM x weight x tau / (multiplier x price x FX x sigma%);
    with lower = round(N* - B), upper = round(N* + B), trade only when the current position is
    outside [lower, upper], and then only to the nearest edge.

Timing and look-ahead:
    * The decision on date t uses data up to t's settlement (forecast, vol, FX, IDM from the prior year).
    * With execution_lag_days = 1 (default) the trade is done at the next trading day's settlement,
      so a position decided on t earns P&L from t+2's price change onwards. Conservative.
    * P&L on day t = position held x (held contract settlement change on t) x point value x FX(t).
      The back-adjusted change equals the held contract's own change, including on the day after
      a roll (verified by the data pipeline), so this is settlement P&L on the contract held.
    * Rolls: on each roll date the whole position is moved to the next contract at that close and
      charged roll_cost_multiplier x |position| x cost per contract (2 = two trades).

Capital is fixed (no compounding); returns are P&L / capital.
"""
from __future__ import annotations

from collections import deque

import numpy as np
import pandas as pd

from .signals import blended_vol, daily_pct_returns, ewmac_forecast


def buffered_target(forecast: float, price: float, vol: float, multiplier: float, fx: float,
                    capital: float, idm: float, weight: float, tau: float, buffer_fraction: float,
                    current: int) -> tuple[float, int, int, int]:
    """AFTS position sizing with buffering. Returns (optimal, lower, upper, target), where target is
    the current position if it is inside [lower, upper], else the nearest edge."""
    denom = multiplier * price * fx * vol
    n_opt = forecast * capital * idm * weight * tau / (10 * denom)
    buf = buffer_fraction * capital * idm * weight * tau / denom
    lower, upper = round(n_opt - buf), round(n_opt + buf)
    target = lower if current < lower else upper if current > upper else current
    return n_opt, lower, upper, target


def prepare_instrument(d: pd.DataFrame, cfg: dict, costs: pd.Series) -> pd.DataFrame:
    d = d.copy()
    d["ret"] = daily_pct_returns(d["price_change"], d["price"])
    d["vol"] = blended_vol(d["ret"], cfg["vol_span"], cfg["vol_long_run_weight"], cfg["vol_long_run_days"])
    f = ewmac_forecast(d["adjusted_price"], d["price"], d["vol"], cfg["ewmac_fast_span"],
                       cfg["ewmac_slow_span"], cfg["forecast_scalar"], cfg["forecast_cap"])
    d = pd.concat([d, f], axis=1)
    d["ready"] = (np.arange(len(d)) >= cfg["warmup_days"]) & d["forecast"].notna() & (d["vol"] > 0) \
        & d["multiplier"].notna() & d["fx"].notna()
    # Cost of trading one contract, in the contract's currency. Uses the instrument's usual tick
    # size: Datastream lists implausible tick sizes for a few old contracts (corn 1973-76: 25
    # instead of 0.25 cents) while their point value is unchanged.
    tick = d["tick_size"].round(10).mode().iat[0]
    d["cost_per_contract"] = costs["commission_per_contract"] + costs["half_spread_ticks"] * tick * d["multiplier"]
    d["price_change"] = d["price_change"].fillna(0.0)
    return d


def _subsystem_returns(prep: dict[str, pd.DataFrame], cfg: dict) -> pd.DataFrame:
    """% returns of each instrument traded alone (weight 1, IDM 1, unrounded, same lag), weekly."""
    lag = cfg["execution_lag_days"] + 1
    cap, tau = cfg["capital_usd"], cfg["risk_target"]
    weekly = {}
    for code, d in prep.items():
        n = (d["forecast"] * cap * tau / (10 * d["multiplier"] * d["price"] * d["fx"] * d["vol"])).where(d["ready"])
        pnl = n.shift(lag) * d["price_change"] * d["multiplier"] * d["fx"] / cap
        weekly[code] = pd.Series(pnl.values, index=d["date"]).resample("W-FRI").sum(min_count=1)
    return pd.DataFrame(weekly)


def _idm_schedule(prep: dict[str, pd.DataFrame], cfg: dict) -> tuple[dict[int, pd.DataFrame], list[int]]:
    """Correlation matrices estimated on weekly subsystem returns up to the end of each year,
    applied in the following year (no look-ahead). Pairs with fewer than 52 common weeks are
    assumed perfectly correlated (lowest IDM), and negative correlations are floored at zero."""
    w = _subsystem_returns(prep, cfg)
    years = sorted(w.index.year.unique())
    corr_by_year = {}
    for y in years:
        hist = w[w.index.year <= y]
        c = hist.corr(min_periods=52).clip(lower=0).fillna(1.0)
        matrix = c.to_numpy(copy=True)
        np.fill_diagonal(matrix, 1.0)
        c = pd.DataFrame(matrix, index=c.index, columns=c.columns)
        corr_by_year[y + 1] = c
    return corr_by_year, years


def idm_from_corr(corr: pd.DataFrame, codes: list[str], cap: float = 2.5) -> float:
    """1 / sqrt(w' H w) with equal weights; missing correlations count as 1 (lowest IDM)."""
    if len(codes) < 2:
        return 1.0
    h = corr.reindex(index=codes, columns=codes).fillna(1.0).values.copy()
    np.fill_diagonal(h, 1.0)
    w = np.full(len(codes), 1 / len(codes))
    return float(min(cap, 1 / np.sqrt(w @ h @ w)))


def run_backtest(prep: dict[str, pd.DataFrame], cfg: dict) -> tuple[pd.DataFrame, pd.DataFrame]:
    codes = list(prep)
    cap, tau, bf = cfg["capital_usd"], cfg["risk_target"], cfg["buffer_fraction"]
    lag = int(cfg["execution_lag_days"])

    # Active window per instrument: first ready date to last data date.
    window = {}
    for c, d in prep.items():
        r = d.loc[d["ready"], "date"]
        if len(r):
            window[c] = (r.iloc[0], d["date"].iloc[-1])
    calendar = sorted(set().union(*[set(d["date"]) for d in prep.values()]))

    fixed_idm = None if cfg["idm"] == "estimate" else float(cfg["idm"])
    corr_by_year, _ = _idm_schedule(prep, cfg) if fixed_idm is None else ({}, [])
    idm_cache: dict = {}

    def idm_for(date, active):
        if fixed_idm is not None:
            return fixed_idm
        key = (date.year, active)
        if key not in idm_cache:
            c = corr_by_year.get(date.year)
            idm_cache[key] = 1.0 if c is None else idm_from_corr(c, list(active), cfg["idm_cap"])
        return idm_cache[key]

    rows_by_date = {c: dict(zip(d["date"], range(len(d)))) for c, d in prep.items()}
    pos = {c: 0 for c in codes}
    queue = {c: deque() for c in codes}
    records = []

    for t in calendar:
        active = tuple(sorted(c for c, (a, b) in window.items() if a <= t <= b))
        weight = 1 / len(active) if active else 0.0
        idm = idm_for(t, active) if active else 1.0
        for c in codes:
            i = rows_by_date[c].get(t)
            if i is None:
                continue
            row = prep[c].iloc[i]
            fx, mult = row["fx"], row["multiplier"]
            held = pos[c]
            pnl = held * row["price_change"] * mult * fx if held else 0.0

            # Execute the decision made `lag` trading days ago (or today if lag = 0 below).
            trade = 0
            if lag > 0 and len(queue[c]) >= lag:
                target = queue[c].popleft()
                trade = target - pos[c]
                pos[c] = target

            # Decision for today.
            n_opt = lower = upper = np.nan
            ref = queue[c][-1] if queue[c] else pos[c]  # position once pending trades have filled
            target = ref  # no valid signal today (e.g. non-positive price): hold
            in_window = c in active
            if in_window and row["ready"] and row["price"] > 0:
                n_opt, lower, upper, target = buffered_target(row["forecast"], row["price"], row["vol"], mult, fx,
                                                              cap, idm, weight, tau, bf, ref)
            elif c not in window or t < window[c][0]:
                target = 0  # still warming up
            if lag == 0:
                trade = target - pos[c]
                pos[c] = target
            else:
                queue[c].append(target)

            trade_cost = abs(trade) * row["cost_per_contract"] * fx
            roll_cost = abs(pos[c]) * row["cost_per_contract"] * fx * cfg["roll_cost_multiplier"] if row["is_roll_date"] else 0.0
            records.append({
                "date": t, "instrument": c, "contract": row["dsmnem"], "price": row["price"],
                "adjusted_price": row["adjusted_price"], "price_change": row["price_change"],
                "vol": row["vol"], "forecast": row["forecast"], "idm": idm, "weight": weight if in_window else 0.0,
                "optimal_position": n_opt, "buffer_lower": lower, "buffer_upper": upper,
                "position_held": held, "trade": trade, "position_end": pos[c],
                "multiplier": mult, "fx": fx, "pnl_usd": pnl, "trade_cost_usd": trade_cost,
                "roll_cost_usd": roll_cost, "is_roll_date": bool(row["is_roll_date"]),
            })

    pos_df = pd.DataFrame(records)
    pos_df["net_pnl_usd"] = pos_df["pnl_usd"] - pos_df["trade_cost_usd"] - pos_df["roll_cost_usd"]
    port = pos_df.groupby("date").agg(gross_pnl_usd=("pnl_usd", "sum"), trade_cost_usd=("trade_cost_usd", "sum"),
                                       roll_cost_usd=("roll_cost_usd", "sum"), net_pnl_usd=("net_pnl_usd", "sum"),
                                       idm=("idm", "first"),
                                       n_active=("weight", lambda w: int((w > 0).sum())))
    port["return"] = port["net_pnl_usd"] / cap
    port["gross_return"] = port["gross_pnl_usd"] / cap
    port["cum_return"] = port["return"].cumsum()
    port["drawdown"] = port["cum_return"] - port["cum_return"].cummax()
    first_active = min(a for a, _ in window.values())
    port = port[port.index >= first_active]
    return pos_df, port.reset_index()
