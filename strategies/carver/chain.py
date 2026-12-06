"""Live daily series: WRDS history stitched to Yahoo prices of contracts that are still listed.

WRDS (CME data) ends in April 2026. For live signals we extend each instrument with the daily
settlements of individual expiries Yahoo still lists, back-adjusting (Panama, additive) at a date
both sources share, so the series stays continuous and in the basis of the contract held today.
If no listed contract reaches back to the WRDS end, the gap is bridged with Yahoo's continuous
front month, which is NOT roll-adjusted; the result says so (`unadjusted_gap`).
"""
from __future__ import annotations

from pathlib import Path

import pandas as pd

from . import yahoo
from .calendar import front_index, held_contracts
from .data import REPO

PIPELINE_INSTRUMENTS = REPO / "data-pipeline" / "config" / "instruments.csv"


def roll_config(code: str) -> tuple[str, int]:
    df = pd.read_csv(PIPELINE_INSTRUMENTS).set_index("code")
    return str(df.at[code, "hold_cycle"]), int(df.at[code, "roll_offset_days"])


def held_contract_today(meta: pd.DataFrame, clean: pd.DataFrame, code: str, today: pd.Timestamp):
    """The contract the strategy holds today under the data pipeline's roll rule (same cycle and
    offset as the WRDS back-adjusted series), with its app and Yahoo symbols."""
    cycle, offset = roll_config(code)
    held = held_contracts(meta, clean, code, cycle)
    i = int(front_index(held, [today], offset)[0])
    row = held.iloc[i]
    app, ysym = yahoo.contract_symbol(code, int(row["expiry_year"]), int(row["expiry_month"]))
    return held, i, row, app, ysym


def stitched_daily(wrds_daily: pd.DataFrame, code: str, held: pd.DataFrame, i_held: int, today: pd.Timestamp) -> tuple[pd.DataFrame, dict]:
    """wrds_daily: rows (date, futcode, price, adjusted_price, price_change) for the instrument.
    Returns a frame with the same columns ending yesterday, in the basis of contract held[i_held]."""
    w = wrds_daily.sort_values("date").reset_index(drop=True)
    w_end = w["date"].iloc[-1]
    info = {"wrds_end": str(w_end.date()), "segments": [], "unadjusted_gap": None}
    if w_end >= today - pd.Timedelta(days=1):
        return w, info  # WRDS is current (e.g. ICE Brent)

    # Candidate listed contracts: the held one first, then other listed expiries (nearest first).
    cands = [i_held] + [j for j in range(len(held)) if j != i_held and held.iloc[j]["lasttrddate"] >= today]
    series = {}
    for j in cands[:8]:
        r = held.iloc[j]
        _, ysym = yahoo.contract_symbol(code, int(r["expiry_year"]), int(r["expiry_month"]))
        try:
            s = yahoo.daily_settlements(ysym, "2y", str(today.date()))
        except Exception:
            continue
        if len(s):
            series[j] = (ysym, s)
    if i_held not in series:
        raise LookupError("Yahoo has no daily prices for the contract held today")

    # Build backwards from the held contract until a segment reaches the WRDS end.
    ysym, cur = series[i_held]
    segs = [(ysym, cur)]
    start = cur.index[0]
    used = {i_held}
    while start > w_end:
        best = None
        for j, (ys, s) in series.items():
            if j in used or s.index[0] >= start or start not in s.index:
                continue
            if best is None or s.index[0] < best[2].index[0]:
                best = (j, ys, s)
        if best is None:
            break
        j, ys, s = best
        used.add(j)
        segs.insert(0, (ys, s[s.index <= start]))
        start = s.index[0]

    # Stitch the segments (Panama): each earlier segment is shifted to meet the next at its first date.
    level = None
    pieces = []
    for k in range(len(segs) - 1, -1, -1):
        ys, s = segs[k]
        if level is None:
            adj = s.copy()
        else:
            join = level.index[0]
            adj = s + (level.iloc[0] - s.loc[join])
            adj = adj[adj.index < join]
        pieces.insert(0, pd.DataFrame({"date": adj.index, "price": s.reindex(adj.index).values,
                                       "adjusted_price": adj.values, "futcode": ys}))
        level = adj if level is None else pd.concat([adj, level])
        info["segments"].insert(0, {"contract": ys, "from": str(s.index[0].date())})
    y = pd.concat(pieces, ignore_index=True)

    first = y["date"].iloc[0]
    if first > w_end:
        # Bridge with the continuous front month (not roll-adjusted), flagged.
        cont = yahoo.daily_settlements(yahoo.YAHOO_ROOTS[code][2], "2y", str(today.date()))
        gap = cont[(cont.index >= w_end) & (cont.index <= first)]
        if first not in gap.index or w_end not in gap.index:
            raise LookupError("cannot bridge the gap between WRDS and Yahoo")
        g = gap + (y["adjusted_price"].iloc[0] - gap.loc[first])
        g = g[g.index < first]
        y = pd.concat([pd.DataFrame({"date": g.index, "price": gap.reindex(g.index).values,
                                     "adjusted_price": g.values, "futcode": "continuous"}), y], ignore_index=True)
        info["unadjusted_gap"] = [str(w_end.date()), str(first.date())]

    join = y["date"].iloc[0]
    if join not in set(w["date"]):
        join_w = w[w["date"] <= join]["date"].iloc[-1]
    else:
        join_w = join
    shift = y["adjusted_price"].iloc[0] - w.loc[w["date"] == join_w, "adjusted_price"].iloc[0]
    hist = w[w["date"] < join].copy()
    hist["adjusted_price"] = hist["adjusted_price"] + shift
    y = y[y["date"] >= join]
    out = pd.concat([hist[["date", "futcode", "price", "adjusted_price"]], y], ignore_index=True)
    out["price_change"] = out["adjusted_price"].diff()
    if "price_change" in hist:
        out.loc[: len(hist) - 1, "price_change"] = hist["price_change"].values
    out = out.drop_duplicates("date", keep="last").reset_index(drop=True)
    return out, info
