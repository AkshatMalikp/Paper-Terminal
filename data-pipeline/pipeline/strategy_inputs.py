"""Daily inputs shared by Carver Strategy 8 (fast trend, EWMAC 16/64) and the daily part of
Strategy 27 (5-day EWMA equilibrium, daily volatility, trend filter).

This module prepares inputs only: no forecasts, positions or P&L. The strategy layer (Python)
computes those. Every column uses data up to and including its own date (pandas ewm/rolling
are backward-looking), so there is no look-ahead.

Columns:
  price_change      adjusted_price.diff(): the held contract's settlement change, in price points.
                    On the day after a roll this is the new contract's change, not the roll gap.
  return_pct        price_change / previous day's held-contract price (`price`), not the
                    adjusted level, which is not a real price.
  vol_price_ewm32   EWMA standard deviation of price_change, span 32 (price points per day).
  vol_pct_ewm32     EWMA standard deviation of return_pct, span 32 (per day; x16 to annualise).
  multiplier        currency per 1.0 price point of the held contract = tick_value / tick_size
                    (Datastream TV_DS / TS_DS). Not lot size: bond futures quote % of par.
  obs_count         number of daily observations so far; warm-up flags use it.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

VOL_SPAN = 32
WARMUP_EWMAC_16_64 = 3 * 64  # pipeline convention: three spans of the slow EWMA
WARMUP_VOL = VOL_SPAN


def build_daily_inputs(adjusted: pd.DataFrame, meta: pd.DataFrame) -> pd.DataFrame:
    out = []
    for code, g in adjusted.groupby("instrument", sort=False):
        g = g.sort_values("date").copy()
        g["price_change"] = g["adjusted_price"].diff()
        g["return_pct"] = g["price_change"] / g["price"].shift()
        g["vol_price_ewm32"] = g["price_change"].ewm(span=VOL_SPAN, min_periods=WARMUP_VOL).std()
        g["vol_pct_ewm32"] = g["return_pct"].ewm(span=VOL_SPAN, min_periods=WARMUP_VOL).std()
        g["obs_count"] = np.arange(1, len(g) + 1)
        g["vol_ready"] = g["obs_count"] > WARMUP_VOL
        g["ewmac_16_64_ready"] = g["obs_count"] > WARMUP_EWMAC_16_64
        out.append(g)
    df = pd.concat(out, ignore_index=True)
    spec = meta[["futcode", "point_value", "lot_size", "tick_size", "tick_value", "isocurrcode", "price_unit_scale"]]
    df = df.merge(spec.rename(columns={"point_value": "multiplier"}), on="futcode", how="left")
    return df
