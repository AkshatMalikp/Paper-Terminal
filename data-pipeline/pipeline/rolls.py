"""Roll calendar and back-adjusted (Panama) price series built from individual contracts.

Why build our own: the Datastream continuous series are either raw splices (a price jump at
every roll), volume blends, or a ratio-chained index (verified on Eurex Bund, March 2024). None
gives the additive back-adjusted series Carver's trend rules expect, and none says which
contract you would actually hold.

Method (per instrument):
  1. Held contracts: expiries whose month is in the instrument's hold_cycle, ordered by last
     trading date.
  2. Roll target for the held contract = roll_reference_date (first notice day if known, else
     last trading day) minus roll_offset_days calendar days. This uses only contract dates that
     are fixed when the contract is listed, so it creates no look-ahead.
  3. Roll date = the latest date on or before the target where BOTH the current and the next
     held contract have a real (non-padded) settlement. The position is held at the roll-date
     close in the old contract and from then on in the new one.
  4. Gap at each roll = new settlement - old settlement on the same roll date. Every price
     before (and on) the roll date is shifted by the sum of the gaps of all later rolls.
     Daily changes of the adjusted series therefore equal the daily settlement changes of the
     contract actually held: that is the settlement P&L per unit of the multiplier.

The level of the adjusted series is not a real price (it can even go negative). Use `price`
(the held contract's settlement) for anything level-based such as percentage volatility or
position sizing, and the adjusted series only for price changes and trend signals.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .config import Instrument


def _clean(prices: pd.DataFrame, code: str) -> pd.DataFrame:
    p = prices[(prices["instrument"] == code) & prices["settlement"].notna() & ~prices["is_padded"] & ~prices["is_suspect"]
               & ~prices["is_weekend"]]
    return p[["futcode", "date", "settlement"]]


def _held_contracts(meta: pd.DataFrame, inst: Instrument, clean: pd.DataFrame) -> pd.DataFrame:
    m = meta[(meta["instrument"] == inst.code) & meta["lasttrddate"].notna()
             & meta["expiry_month"].isin(list(inst.hold_months))].copy()
    counts = clean.groupby("futcode").size().rename("n_obs")
    m = m.merge(counts, left_on="futcode", right_index=True, how="inner")
    # If Datastream lists more than one futcode for the same delivery month, keep the one with
    # the most observations (others are usually short-lived duplicates).
    m = m.sort_values(["expiry_year", "expiry_month", "n_obs"], ascending=[True, True, False])
    m = m.drop_duplicates(["expiry_year", "expiry_month"]).sort_values("lasttrddate")
    return m.reset_index(drop=True)


def build_roll_outputs(instruments: list[Instrument], prices: pd.DataFrame, meta: pd.DataFrame):
    roll_rows, adj_frames, log = [], [], {}
    for inst in instruments:
        clean = _clean(prices, inst.code)
        held = _held_contracts(meta, inst, clean)
        series = {fc: g.set_index("date")["settlement"] for fc, g in clean.groupby("futcode")}
        info = held.set_index("futcode")
        segments, rolls, skipped_total = [], [], []
        if held.empty:
            log[inst.code] = {"error": "no held contracts with data"}
            continue

        data_end = clean["date"].max()
        i, prev_roll = 0, pd.Timestamp.min
        while True:
            cur = held.loc[i, "futcode"]
            cur_s = series[cur]
            cur_s = cur_s[cur_s.index > prev_roll]
            target = held.loc[i, "roll_reference_date"] - pd.Timedelta(days=inst.roll_offset_days)
            j, roll_date, skipped = i + 1, None, []
            if target > data_end:
                # Roll not due yet within the available data: hold the current contract.
                segments.append((cur, cur_s))
                break
            # Try the next held contract; if it never shares a real settlement date with the
            # current one before the target (data gap), try up to two further contracts.
            while j < len(held) and j <= i + 3:
                nxt_s = series[held.loc[j, "futcode"]]
                common = cur_s.index.intersection(nxt_s.index)
                common = common[common <= target]
                if len(common):
                    roll_date = common.max()
                    break
                skipped.append(held.loc[j, "dsmnem"])
                j += 1
            if roll_date is None:
                # Last contract (or no tradable successor): runs to the end of its data.
                segments.append((cur, cur_s))
                if skipped and j < len(held):
                    log.setdefault("warnings", []).append(f"{inst.code}: series stops at {cur_s.index.max().date()} "
                                                          f"(no synchronized roll into {skipped})")
                break
            seg = cur_s[cur_s.index <= roll_date]
            segments.append((cur, seg))
            nxt = held.loc[j, "futcode"]
            gap = series[nxt].loc[roll_date] - cur_s.loc[roll_date]
            rolls.append({
                "instrument": inst.code, "roll_date": roll_date, "target_date": target,
                "calendar_days_before_target": (target - roll_date).days,
                "from_futcode": cur, "from_dsmnem": info.loc[cur, "dsmnem"],
                "to_futcode": nxt, "to_dsmnem": info.loc[nxt, "dsmnem"],
                "from_settlement": cur_s.loc[roll_date], "to_settlement": series[nxt].loc[roll_date],
                "gap": gap, "skipped_contracts": ";".join(skipped),
            })
            roll_rows.append(rolls[-1])
            skipped_total += skipped
            prev_roll, i = roll_date, j

        # Back-adjust: cumulative gaps from the most recent roll backwards.
        gaps = [r["gap"] for r in rolls] + [0.0]
        offsets = np.cumsum(gaps[::-1])[::-1]  # offsets[k] = sum of gaps of rolls k..end
        roll_dates = {r["roll_date"] for r in rolls}
        frames = []
        for k, (fc, seg) in enumerate(segments):
            if seg.empty:
                continue
            offset_k = offsets[k] if k < len(rolls) else 0.0
            f = pd.DataFrame({"date": seg.index, "price": seg.values})
            f["adjusted_price"] = f["price"] + offset_k
            f["futcode"] = fc
            f["dsmnem"] = info.loc[fc, "dsmnem"]
            f["contract_lasttrddate"] = info.loc[fc, "lasttrddate"]
            f["roll_reference_date"] = info.loc[fc, "roll_reference_date"]
            f["is_roll_date"] = f["date"].isin(roll_dates) & (k < len(rolls))
            frames.append(f)
        adj = pd.concat(frames, ignore_index=True).sort_values("date")
        adj["days_to_roll_reference"] = (adj["roll_reference_date"] - adj["date"]).dt.days
        adj.insert(0, "instrument", inst.code)
        adj = _attach_carry(adj, clean, meta[meta["instrument"] == inst.code])
        adj_frames.append(adj)
        log[inst.code] = {"held_contracts": len(held), "rolls": len(rolls), "skipped_contracts": skipped_total,
                          "first_date": str(adj["date"].min().date()), "last_date": str(adj["date"].max().date())}

    return pd.DataFrame(roll_rows), pd.concat(adj_frames, ignore_index=True), log


def _attach_carry(adj: pd.DataFrame, clean: pd.DataFrame, meta_i: pd.DataFrame) -> pd.DataFrame:
    """Carry leg: the next later expiry (any month) with a real settlement on the same date."""
    c = clean.merge(meta_i[["futcode", "dsmnem", "lasttrddate"]], on="futcode")
    c = c.rename(columns={"futcode": "carry_futcode", "dsmnem": "carry_dsmnem",
                          "lasttrddate": "carry_lasttrddate", "settlement": "carry_price"})
    m = adj[["date", "contract_lasttrddate"]].merge(c, on="date", how="inner")
    m = m[m["carry_lasttrddate"] > m["contract_lasttrddate"]]
    m = m.sort_values(["date", "carry_lasttrddate"]).drop_duplicates("date")
    return adj.merge(m.drop(columns=["contract_lasttrddate"]), on="date", how="left")
