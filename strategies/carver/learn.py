"""Chart data for the strategy Learn pages (illustrations, not trading signals).

Uses Yahoo's free delayed prices so the pages show today's market. The same formulas as the
strategies are used, but on simpler inputs (continuous front-month prices, a plain EWMA volatility),
so the numbers are close to, not identical with, what the live strategies compute.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import hourly, yahoo
from .signals import ewmac_forecast

MONTHS = "FGHJKMNQUVXZ"


def _pts(s: pd.Series, digits: int = 4) -> list[dict]:
    s = s.dropna()
    return [{"time": str(pd.Timestamp(t).date()) if not isinstance(t, (int, np.integer)) else int(t),
             "value": round(float(v), digits)} for t, v in s.items()]


def _vol_pct(close: pd.Series) -> pd.Series:
    """Annualised percentage volatility from an EWMA (span 32) of daily % returns."""
    r = close.pct_change()
    return (r.pow(2).ewm(span=32, min_periods=20).mean() ** 0.5) * 16


def learn8(params: dict) -> dict:
    sym = params.get("yahoo", "ES=F")
    close = yahoo.daily_settlements(sym, "2y")
    vol = _vol_pct(close)
    f = ewmac_forecast(close, close, vol, 16, 64, 4.1, 20)
    fast, slow = close.ewm(span=16).mean(), close.ewm(span=64).mean()
    tail = close.index[-260:]
    last = close.index[-1]
    # Worked sizing example: micro S&P ($5/point), $100k, 20% risk, one market.
    cap, tau, mult = 100_000, 0.20, 5
    px, v = float(close.iloc[-1]), float(vol.iloc[-1])
    avg = cap * tau / (mult * px * v)
    fc = float(f["forecast"].iloc[-1])
    return {
        "symbol": sym, "as_of": str(last.date()),
        "price": _pts(close[tail], 2), "fast": _pts(fast[tail], 2), "slow": _pts(slow[tail], 2),
        "forecast": _pts(f["forecast"][tail], 2),
        "example": {"capital": cap, "risk": tau, "multiplier": mult, "price": px, "vol_pct": 100 * v,
                    "avg_position": avg, "forecast": fc, "position": fc / 10 * avg},
    }


def learn30(params: dict) -> dict:
    code = params.get("code", "CL")
    today = pd.Timestamp.now(tz=yahoo.NY)
    # WTI's front contract expires around the 20th of the month before delivery.
    front = today.month + (1 if today.day < 15 else 2)
    legs = []
    for k in (1, 7):  # 2nd and 8th monthly expiry, as in the book
        m = front + k
        y, mo = today.year + (m - 1) // 12, (m - 1) % 12 + 1
        app, ysym = yahoo.contract_symbol(code, y, mo)
        legs.append((app, ysym))
    s = {app: yahoo.daily_settlements(ysym, "1y") for app, ysym in legs}
    df = pd.DataFrame(s).dropna()
    near, far = legs[0][0], legs[1][0]
    spread = df[near] - df[far]
    return {"as_of": str(df.index[-1].date()), "near": near, "far": far,
            "near_price": _pts(df[near], 2), "far_price": _pts(df[far], 2), "spread": _pts(spread, 2),
            "last": {"near": float(df[near].iloc[-1]), "far": float(df[far].iloc[-1]), "spread": float(spread.iloc[-1]),
                     "months_apart": 6}}


def learn27(params: dict) -> dict:
    sym = params.get("yahoo", "ES=F")
    daily = yahoo.daily_settlements(sym, "6mo")
    vol = _vol_pct(daily)
    eq = daily.ewm(span=5).mean()
    trend = (daily.ewm(span=16).mean() - daily.ewm(span=64).mean())
    bars = yahoo.chart(sym, "60m", "1mo")
    td = hourly.trade_dates(bars.index)
    rows = []
    for t, c, d in zip(bars.index, bars["close"], td):
        prev = daily.index[daily.index < d]
        if not len(prev):
            continue
        p = prev[-1]
        E, sp = float(eq[p]), float(vol[p]) * float(daily[p]) / 16
        # chart times are New York wall clock
        rows.append({"t": int(t.timestamp() + t.utcoffset().total_seconds()), "price": float(c), "eq": E,
                     "buy10": E - 10 * sp / 20, "sell10": E + 10 * sp / 20,
                     "buy20": E - sp, "sell20": E + sp, "trend": float(trend[p])})
    df = pd.DataFrame(rows)
    df = df[df["t"] >= df["t"].iloc[-1] - 14 * 86400]
    ser = lambda col: [{"time": int(t), "value": round(v, 2)} for t, v in zip(df["t"], df[col])]
    return {"symbol": sym, "as_of": str(daily.index[-1].date()),
            **{k: ser(k) for k in ("price", "eq", "buy10", "sell10", "buy20", "sell20")},
            "trend_now": float(trend.iloc[-1])}
