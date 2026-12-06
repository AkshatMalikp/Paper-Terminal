"""Calendar spreads (Carver Strategy 30) built directly from individual contracts.

For each instrument and date, the held-cycle contracts that have not yet passed their last
trading date are ranked by expiry from metadata (1 = front). Ranking uses contract dates only,
never data availability, so a leg never silently changes because a price is missing.
Pairs are (rank n, rank n+1) for n = 1..spread_depth.

A spread row exists only when BOTH legs have a real (non-padded) settlement on that same date:
observations are synchronized by construction. Spread = far settlement - near settlement, in
price points; spread P&L per spread = change in spread x point value (tick value / tick size),
valid when both legs share the same point value (`same_point_value`).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .config import Instrument
from .rolls import _clean, _held_contracts


def build_spreads(instruments: list[Instrument], prices: pd.DataFrame, meta: pd.DataFrame) -> pd.DataFrame:
    out = []
    for inst in instruments:
        clean = _clean(prices, inst.code)
        held = _held_contracts(meta, inst, clean)
        if len(held) < 2:
            continue
        legs = prices[(prices["instrument"] == inst.code) & prices["settlement"].notna()
                      & ~prices["is_padded"] & ~prices["is_suspect"] & ~prices["is_weekend"]][
            ["futcode", "date", "settlement", "volume", "openinterest"]]
        ltds = held["lasttrddate"].values.astype("datetime64[ns]")
        dates = np.sort(clean["date"].unique())
        front = np.searchsorted(ltds, dates, side="left")  # first contract with ltd >= date
        for n in range(1, inst.spread_depth + 1):
            near_i, far_i = front + n - 1, front + n
            ok = far_i < len(held)
            f = pd.DataFrame({"date": dates[ok], "near_rank": n,
                              "near_futcode": held["futcode"].values[near_i[ok]],
                              "far_futcode": held["futcode"].values[far_i[ok]]})
            for side in ("near", "far"):
                f = f.merge(legs.rename(columns={"futcode": f"{side}_futcode",
                                                 "settlement": f"{side}_settlement",
                                                 "volume": f"{side}_volume",
                                                 "openinterest": f"{side}_openinterest"}),
                            on=["date", f"{side}_futcode"], how="inner")
                m = held[["futcode", "dsmnem", "lasttrddate", "point_value"]].rename(columns={
                    "futcode": f"{side}_futcode", "dsmnem": f"{side}_dsmnem",
                    "lasttrddate": f"{side}_lasttrddate", "point_value": f"{side}_point_value"})
                f = f.merge(m, on=f"{side}_futcode", how="left")
            f["spread"] = f["far_settlement"] - f["near_settlement"]
            f["days_to_near_expiry"] = (f["near_lasttrddate"] - f["date"]).dt.days
            f["same_point_value"] = f["near_point_value"] == f["far_point_value"]
            f.insert(0, "instrument", inst.code)
            out.append(f)
    cols = ["instrument", "date", "near_rank", "near_futcode", "near_dsmnem", "near_lasttrddate",
            "far_futcode", "far_dsmnem", "far_lasttrddate", "near_settlement", "far_settlement", "spread",
            "near_volume", "far_volume", "near_openinterest", "far_openinterest",
            "near_point_value", "far_point_value", "same_point_value", "days_to_near_expiry"]
    df = pd.concat(out, ignore_index=True)[cols]
    return df.sort_values(["instrument", "near_rank", "date"]).reset_index(drop=True)
