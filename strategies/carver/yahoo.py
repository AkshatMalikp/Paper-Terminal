"""Yahoo Finance chart endpoint (free, delayed, unofficial) for live signals and the short hourly
backtest of Strategy 27. Every series fetched here is labelled with its source by the caller.

What Yahoo provides for futures (checked December 2026):
    * Continuous front month (ES=F): daily for decades, 60-minute bars for about the last 730 days.
      Its daily close is the exchange settlement of whichever contract it tracks that day (it matched
      WRDS settlements on every day tested), and it switches contracts around expiry.
    * Individual expiries that are still listed (ESZ26.CME, CLG27.NYM, ...): daily and 60-minute.
      Expired contracts are removed, so Yahoo cannot rebuild a long contract-by-contract history.
"""
from __future__ import annotations

import hashlib
import json
import os
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

import pandas as pd

NY = "America/New_York"
MONTHS = "FGHJKMNQUVXZ"

# WRDS instrument code -> (Yahoo root, exchange suffix, continuous symbol)
YAHOO_ROOTS = {
    "ES": ("ES", "CME", "ES=F"),
    "ZN": ("ZN", "CBT", "ZN=F"),
    "CL": ("CL", "NYM", "CL=F"),
    "GC": ("GC", "CMX", "GC=F"),
    "ZC": ("ZC", "CBT", "ZC=F"),
    "BRN": ("BZ", "NYM", "BZ=F"),  # NYMEX Brent (BZ) settles on ICE Brent: it matched WRDS ICE settlements
}


def _fetch_json(url: str, timeout: float) -> dict:
    """GET a Yahoo URL. If CARVER_YAHOO_CACHE names a folder, responses are reused for 12 hours
    (used by the batch that precomputes backtests, which asks for the same bars many times)."""
    cache = os.environ.get("CARVER_YAHOO_CACHE") or str(Path(tempfile.gettempdir()) / "paper-terminal-yahoo-cache")
    f = Path(cache) / (hashlib.sha1(url.encode()).hexdigest() + ".json") if cache else None
    if f is not None and f.exists() and time.time() - f.stat().st_mtime < 12 * 3600:
        return json.loads(f.read_text())
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (paper-terminal strategies)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        body = json.load(r)
    if f is not None:
        f.parent.mkdir(parents=True, exist_ok=True)
        tmp = f.with_name(f"{f.name}.{os.getpid()}.tmp")
        tmp.write_text(json.dumps(body))
        os.replace(tmp, f)
    return body


def contract_symbol(code: str, year: int, month: int) -> tuple[str, str]:
    """(app symbol, Yahoo symbol) for one expiry, e.g. ('CLG27', 'CLG27.NYM')."""
    root, suffix, _ = YAHOO_ROOTS[code]
    app = f"{root}{MONTHS[month - 1]}{year % 100:02d}"
    return app, f"{app}.{suffix}"


def chart(symbol: str, interval: str, rng: str, timeout: float = 20) -> pd.DataFrame:
    """Bars as a DataFrame indexed by New York time with close and volume (null closes dropped)."""
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}"
           f"?interval={interval}&range={rng}")
    body = _fetch_json(url, timeout)
    res = (body.get("chart") or {}).get("result")
    if not res:
        raise LookupError(f"Yahoo has no data for {symbol}")
    res = res[0]
    ts = res.get("timestamp") or []
    q = (res.get("indicators") or {}).get("quote", [{}])[0]
    df = pd.DataFrame({
        "open": q.get("open", []), "high": q.get("high", []), "low": q.get("low", []),
        "close": q.get("close", []), "volume": q.get("volume", []),
    },
                      index=pd.to_datetime(ts, unit="s", utc=True).tz_convert(NY))
    meta = res.get("meta", {})
    df.attrs["last_price"] = meta.get("regularMarketPrice")
    df.attrs["last_time"] = meta.get("regularMarketTime")
    return df.dropna(subset=["close"])


def daily_settlements(symbol: str, rng: str = "2y", today: str | None = None) -> pd.Series:
    """Completed daily closes (settlements) by New York date. Today's forming bar is dropped."""
    df = chart(symbol, "1d", rng)
    s = pd.Series(df["close"].values, index=pd.to_datetime(df.index.date))
    s = s[~s.index.duplicated(keep="last")]
    if today is not None:
        s = s[s.index < pd.Timestamp(today)]
    return s


def last_price(symbol: str) -> tuple[float | None, str | None]:
    df = chart(symbol, "1m", "1d")
    p = df.attrs.get("last_price") or (float(df["close"].iloc[-1]) if len(df) else None)
    t = df.attrs.get("last_time")
    return p, (pd.Timestamp(t, unit="s", tz="UTC").tz_convert(NY).isoformat() if t else None)


def hourly(symbol: str, rng: str = "730d") -> pd.DataFrame:
    return chart(symbol, "60m", rng)
