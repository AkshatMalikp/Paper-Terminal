"""Strategy 27 (AFTS): safer fast mean reversion.

Book rules (strategies 26 and 27, plus the vol multiplier of strategy 13):
    Equilibrium   E_t  = EWMA(span 5) of DAILY back-adjusted closes up to yesterday.
    Price risk    s_p  = sigma% x (yesterday's close of the traded contract) / 16, where sigma% is the
                         strategy 3 blend (70% EWMA span 32, 30% ten-year average), annualised.
    Vol multiplier     V = sigma% / ten-year average of sigma%; Q = V's quantile in its own history
                         (0 = lowest so far, 1 = highest); M = EWMA(span 10) of (2 - 1.5 Q).
    Forecast      F    = clip(20 x M x (E - P) / s_p, -20, 20), set to 0 when its sign differs from
                         the EWMAC(16,64) trend forecast (scalar 20 because the overlay switches the
                         strategy off about half the time).
    Position      N*   = F / 10 x A, A = capital x IDM x weight x tau / (multiplier x price x FX x sigma%).
                         No buffering: always hold round(N*).
    Execution     If round(N*) is more than one contract from the current position C, trade to it at
                  market. Otherwise rest two one-lot limit orders at the prices that imply C+1 and C-1:
                         P(N) = E - N x 10 x s_p / (20 x M x A)
                  dropping an order that would breach the forecast cap or go against the trend.
                  Interpretation (the book's rule list is a figure we could not read): a position on
                  the wrong side of the trend is closed at market, which is how the book describes the
                  overlay getting us out of losing trades.

Backtest timing (as in the book's footnote 252): orders computed on an hourly close fill on the NEXT
hourly close: a buy limit if that price is below the limit (at the limit), a market order at that
price plus slippage. Daily inputs are fixed for the whole trading day from yesterday's settlement.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

from .signals import blended_vol, daily_pct_returns, ewmac_forecast


def idm_for_count(n: int, table: list[list[float]]) -> float:
    out = 1.0
    for k, v in table:
        if n >= k:
            out = v
    return out


def vol_multiplier(vol: pd.Series, long_days: int, smooth: int) -> pd.Series:
    rel = vol / vol.rolling(long_days, min_periods=1).mean()
    # Expanding quantile of today's value among all values so far (no look-ahead).
    vals, out = rel.values, np.full(len(rel), np.nan)
    seen: list[float] = []
    import bisect
    for i, v in enumerate(vals):
        if not np.isfinite(v):
            continue
        bisect.insort(seen, v)
        n = len(seen)
        out[i] = 0.5 if n == 1 else (bisect.bisect_left(seen, v)) / (n - 1)
    q = pd.Series(out, index=vol.index)
    return (2 - 1.5 * q).ewm(span=smooth).mean()


def daily_inputs(d: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    """d: one row per settlement date with price (contract held that day), adjusted_price,
    price_change, dsmnem. Returns the inputs known at each date's close."""
    d = d.sort_values("date").reset_index(drop=True).copy()
    d["ret"] = daily_pct_returns(d["price_change"], d["price"])
    d["vol"] = blended_vol(d["ret"], cfg["vol_span"], cfg["vol_long_run_weight"], cfg["vol_long_run_days"])
    tr = ewmac_forecast(d["adjusted_price"], d["price"], d["vol"], cfg["ewmac_fast_span"], cfg["ewmac_slow_span"],
                        cfg["ewmac_scalar"], cfg["forecast_cap"])
    d["trend"] = tr["forecast"]
    d["equilibrium"] = d["adjusted_price"].ewm(span=cfg["equilibrium_span"]).mean()
    d["vol_mult"] = vol_multiplier(d["vol"], cfg["vol_long_run_days"], cfg["vol_multiplier_smooth_span"])
    d["offset"] = d["adjusted_price"] - d["price"]  # constant while one contract is held
    d["ready"] = (np.arange(len(d)) >= cfg["warmup_days"]) & d["vol"].gt(0) & d["trend"].notna() & d["vol_mult"].notna()
    return d


def average_position(capital, idm, weight, tau, multiplier, price, fx, vol) -> float:
    return capital * idm * weight * tau / (multiplier * price * fx * vol)


def forecast(E, P, sigma_p, M, trend, scalar, cap) -> float:
    f = max(-cap, min(cap, scalar * M * (E - P) / sigma_p))
    if trend == 0 or math.copysign(1, f) != math.copysign(1, trend):
        return 0.0
    return f


def limit_price(n, E, sigma_p, M, A, scalar) -> float:
    return E - n * 10 * sigma_p / (scalar * M * A)


def orders_for(C: int, P: float, E: float, sigma_p: float, M: float, A: float, trend: float,
               scalar: float, cap: float) -> dict:
    """Orders to work after seeing price P with position C (all prices in the same basis as E)."""
    F = forecast(E, P, sigma_p, M, trend, scalar, cap)
    n_opt = F / 10 * A
    target = int(round(n_opt))
    s = 0 if trend == 0 else (1 if trend > 0 else -1)
    out = {"forecast": F, "optimal": n_opt, "target": target, "market": None, "buy": None, "sell": None}
    if abs(target - C) > 1 or (C != 0 and (s == 0 or (C > 0) != (s > 0))):
        out["market"] = target
        return out
    nmax = int(math.floor(cap / 10 * A + 1e-9))
    lo, hi = (0, nmax) if s > 0 else (-nmax, 0) if s < 0 else (0, 0)
    if C + 1 <= hi:
        out["buy"] = limit_price(C + 1, E, sigma_p, M, A, scalar)
    if C - 1 >= lo:
        out["sell"] = limit_price(C - 1, E, sigma_p, M, A, scalar)
    return out


def round_limits(o: dict, tick: float) -> dict:
    """Buy limits rounded down and sell limits up to the tick grid (never more aggressive)."""
    o = dict(o)
    if o["buy"] is not None:
        o["buy"] = math.floor(o["buy"] / tick + 1e-9) * tick
    if o["sell"] is not None:
        o["sell"] = math.ceil(o["sell"] / tick - 1e-9) * tick
    return o


def simulate(bars: pd.DataFrame, daily: pd.DataFrame, A_of, cfg: dict, multiplier: float, tick: float,
             fee: float, fx: float = 1.0) -> pd.DataFrame:
    """Hourly simulation for one instrument.

    bars:  time (bar close, NY), trade_date, price_adj (held contract hourly price in the daily
           back-adjusted basis), contract (held), is_new_contract (first bar after a roll).
    daily: output of daily_inputs indexed by settlement date.
    A_of(trade_date, row) -> average position A for that day.
    Returns one row per bar with position, fills and P&L in USD.
    """
    scalar, cap = cfg["forecast_scalar"], cfg["forecast_cap"]
    slip = cfg["market_slippage_ticks"] * tick
    dates = daily["date"].values.astype("datetime64[ns]")
    C, pending, prev_p = 0, None, None
    cur_day, inputs = None, None
    rec = []
    for b in bars.itertuples(index=False):
        p = b.price_adj
        pnl = C * (p - prev_p) * multiplier * fx if prev_p is not None else 0.0
        fill_qty, fill_px, kind, cost, slip_usd = 0, np.nan, "", 0.0, 0.0
        roll_cost = 0.0
        if b.is_new_contract and C != 0:
            roll_cost = cfg["roll_cost_multiplier"] * abs(C) * (fee + slip * multiplier) * fx
        # 1. Fill what was working since the previous bar.
        if pending is not None:
            if pending["market"] is not None:
                q = pending["market"] - C
                if q:
                    fill_px = p + slip if q > 0 else p - slip
                    fill_qty, kind = q, "market"
                    slip_usd = abs(q) * slip * multiplier * fx
            elif pending["buy"] is not None and p < pending["buy"]:
                fill_qty, fill_px, kind = 1, pending["buy"], "limit"
            elif pending["sell"] is not None and p > pending["sell"]:
                fill_qty, fill_px, kind = -1, pending["sell"], "limit"
            if fill_qty:
                pnl += fill_qty * (p - fill_px) * multiplier * fx
                cost = abs(fill_qty) * fee * fx
                C += fill_qty
        # 2. New orders from this bar's close, with today's inputs (yesterday's settlement).
        if b.trade_date != cur_day:
            cur_day = b.trade_date
            k = np.searchsorted(dates, np.datetime64(cur_day), side="left") - 1
            inputs = daily.iloc[k] if k >= 0 and bool(daily["ready"].iloc[k]) else None
        if inputs is not None:
            sigma_p = inputs["vol"] * (inputs["adjusted_price"] - b.offset) / 16
            A = A_of(cur_day, inputs, b)
            o = orders_for(C, p, inputs["equilibrium"], sigma_p, inputs["vol_mult"], A, inputs["trend"], scalar, cap)
            pending = round_limits(o, tick)
            F, n_opt = o["forecast"], o["optimal"]
        else:
            pending = {"market": 0, "buy": None, "sell": None} if C else None
            F = n_opt = np.nan
        rec.append({"time": b.time, "trade_date": b.trade_date, "contract": b.contract, "price_adj": p,
                    "forecast": F, "optimal": n_opt, "position": C, "fill_qty": fill_qty, "fill_price": fill_px,
                    "fill_kind": kind, "pnl_usd": pnl, "slippage_usd": slip_usd, "commission_usd": cost, "roll_cost_usd": roll_cost,
                    "buy_limit": pending["buy"] if pending else np.nan,
                    "sell_limit": pending["sell"] if pending else np.nan})
        prev_p = p
    return pd.DataFrame(rec)
