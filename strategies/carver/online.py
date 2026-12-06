"""Online mode: live signals from Yahoo only, for the hosted site where licensed WRDS files are absent.

Set CARVER_DATA_MODE=yahoo (the Docker image does). Locally the default is WRDS.

What changes in this mode:
    * Strategy 30: the expiries held are found from an approximate contract calendar (below) instead
      of WRDS contract metadata, and the spread's history is the Yahoo history of today's legs
      (one to five years, depending on how long they have been listed) instead of decades of WRDS data.
    * Strategy 27: daily inputs come from Yahoo's continuous front month (up to 10 years), which is
      not roll-adjusted, exactly like Strategy 8's live signals.
"""
from __future__ import annotations

import calendar
import os

import pandas as pd

MONTHS = "FGHJKMNQUVXZ"


def data_mode() -> str:
    return os.environ.get("CARVER_DATA_MODE", "wrds").strip().lower()


def yahoo_mode() -> bool:
    return data_mode() == "yahoo"


def _month_end(y: int, m: int) -> pd.Timestamp:
    return pd.Timestamp(y, m, calendar.monthrange(y, m)[1])


def roll_reference(code: str, y: int, m: int) -> pd.Timestamp:
    """Approximate roll reference date (last trade or first notice) of the contract for month m of year y.
    Close enough for choosing which expiries to hold; the strategy rolls days before it anyway."""
    py, pm = (y, m - 1) if m > 1 else (y - 1, 12)
    if code == "CL":  # WTI: last trade about three business days before the 25th of the prior month
        return pd.Timestamp(py, pm, 20)
    if code == "BRN":  # Brent: last business day of the second month before delivery
        qy, qm = (py, pm - 1) if pm > 1 else (py - 1, 12)
        return _month_end(qy, qm)
    # CBOT/COMEX physical contracts: first notice day, the last business day of the prior month
    return _month_end(py, pm)


def rule_held(code: str, cycle: str, today: pd.Timestamp, months_ahead: int = 48) -> pd.DataFrame:
    """Contracts in the hold cycle from a few months back, ordered by roll reference date, with the
    columns calendar.front_index and the live frame need."""
    rows = []
    start = today.year * 12 + today.month - 1 - 3
    for k in range(months_ahead + 3):
        mi = start + k
        y, m = mi // 12, mi % 12 + 1
        if MONTHS[m - 1] not in cycle:
            continue
        ref = roll_reference(code, y, m)
        rows.append({"expiry_year": y, "expiry_month": m, "month_index": y * 12 + m, "futcode": f"{code}{MONTHS[m - 1]}{y % 100:02d}",
                     "roll_reference_date": ref, "lasttrddate": ref})
    return pd.DataFrame(rows).sort_values("roll_reference_date").reset_index(drop=True)


def continuous_daily(code: str, today: pd.Timestamp | None = None) -> pd.DataFrame:
    """Yahoo continuous front month, daily, as (date, futcode, price, adjusted_price, price_change).
    Not roll-adjusted: price_change includes the jump on roll days."""
    from . import yahoo
    s = yahoo.daily_settlements(yahoo.YAHOO_ROOTS[code][2], "10y", str(today.date()) if today is not None else None)
    df = pd.DataFrame({"date": s.index, "futcode": yahoo.YAHOO_ROOTS[code][2], "price": s.values, "adjusted_price": s.values})
    df["price_change"] = df["adjusted_price"].diff()
    return df
