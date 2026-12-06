"""Volatility estimate and EWMAC forecast (AFTS Strategies 3 and 7-8).

Everything here is backward-looking: the value on date t uses data up to and including t only.
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def daily_pct_returns(price_change: pd.Series, price: pd.Series) -> pd.Series:
    """Held-contract % return: settlement change / previous settlement. Undefined when the
    previous price is not positive (e.g. WTI on 20 April 2020)."""
    prev = price.shift()
    return (price_change / prev).where(prev > 0)


def blended_vol(returns: pd.Series, span: int = 32, long_weight: float = 0.3,
                long_days: int = 2560, min_periods: int = 32) -> pd.Series:
    """Annualised % volatility: 70% EWMA(span 32) of daily returns + 30% of its own average over
    the last ten years (2560 business days), x16 to annualise."""
    ewm = returns.ewm(span=span, min_periods=min_periods).std() * 16
    long_run = ewm.rolling(long_days, min_periods=1).mean()
    return (1 - long_weight) * ewm + long_weight * long_run


def ewmac_forecast(adjusted_price: pd.Series, price: pd.Series, vol_pct: pd.Series,
                   fast: int = 16, slow: int = 64, scalar: float = 4.1, cap: float = 20.0) -> pd.DataFrame:
    """EWMAC(fast, slow) forecast.

    raw    = (EWMA_fast - EWMA_slow) of the back-adjusted price
    risk   = raw / sigma_p, sigma_p = daily price volatility = price x annual vol% / 16
    scaled = risk x forecast scalar (4.1 for EWMAC16,64 targets an average |forecast| of 10)
    capped = scaled clipped to [-cap, cap]
    """
    crossover = adjusted_price.ewm(span=fast, adjust=True).mean() - adjusted_price.ewm(span=slow, adjust=True).mean()
    sigma_p = price * vol_pct / 16
    risk_adj = (crossover / sigma_p).where(price > 0)
    scaled = risk_adj * scalar
    return pd.DataFrame({"ewmac_raw": crossover, "sigma_p_daily": sigma_p,
                         "forecast_scaled": scaled, "forecast": scaled.clip(-cap, cap)})
