"""Paths and instrument configuration."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
CONFIG_DIR = ROOT / "config"
DATA_DIR = ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
PROCESSED_DIR = DATA_DIR / "processed"
REPORTS_DIR = DATA_DIR / "reports"

# Standard futures month codes.
MONTH_CODES = "FGHJKMNQUVXZ"
MONTH_CODE_TO_NUM = {c: i + 1 for i, c in enumerate(MONTH_CODES)}

# Datastream extended-value item codes (tr_ds_fut.dsfutitem), verified on WRDS 2026-12-06.
CONTRACT_EXT_ITEMS = {17: "wap", 21: "bid", 22: "ask", 23: "close", 18: "yield"}
SERIES_EXT_ITEMS = {23: "close", 25: "underlying_contract_month", 26: "avg_life_days"}
SPEC_ITEMS = {1: "lot_size", 2: "tick_value", 3: "tick_size"}

# Datastream continuous-series roll methods (dsfutcode type 4) and what they mean for adjustment.
# Verified on Eurex Bund series around the March 2024 roll: 0/1/3 jump at the roll (raw splices),
# 2 blends the two contracts, 4 is a ratio-chained index (no roll gap, arbitrary level).
ROLL_METHOD_ADJUSTMENT = {
    0: "unadjusted_splice",
    1: "unadjusted_splice",
    2: "volume_weighted_blend",
    3: "unadjusted_splice",
    4: "ratio_chained_index",
    5: "average_of_contracts",
    6: "reuters_continuation_unverified",
    7: "reuters_continuation_unverified",
    8: "reuters_continuation_unverified",
    9: "reuters_continuation_unverified",
}


@dataclass(frozen=True)
class Instrument:
    code: str
    contrcode: int
    name: str
    hold_cycle: str
    roll_offset_days: int
    spread_depth: int
    notes: str = ""

    @property
    def hold_months(self) -> set[int]:
        return {MONTH_CODE_TO_NUM[c] for c in self.hold_cycle}


def load_instruments(codes: list[str] | None = None) -> list[Instrument]:
    df = pd.read_csv(CONFIG_DIR / "instruments.csv", dtype=str, keep_default_na=False)
    out = []
    for r in df.itertuples(index=False):
        if codes and r.code not in codes:
            continue
        bad = set(r.hold_cycle) - set(MONTH_CODES)
        if bad:
            raise ValueError(f"{r.code}: invalid month codes {bad} in hold_cycle")
        out.append(
            Instrument(
                code=r.code,
                contrcode=int(r.contrcode),
                name=r.name,
                hold_cycle=r.hold_cycle,
                roll_offset_days=int(r.roll_offset_days),
                spread_depth=int(r.spread_depth),
                notes=r.notes,
            )
        )
    if codes:
        missing = set(codes) - {i.code for i in out}
        if missing:
            raise ValueError(f"Unknown instrument codes: {sorted(missing)}")
    return out


def load_fx_series() -> pd.DataFrame:
    """FX series used to convert non-USD contracts to USD (config/fx_series.csv).

    Datastream FX labels are not reliable about direction, so each row states the verified
    convention; only `usd_per_unit` (USD for one unit of the currency) is supported.
    """
    path = CONFIG_DIR / "fx_series.csv"
    if not path.exists():
        return pd.DataFrame(columns=["currency", "exrateintcode", "convention"])
    fx = pd.read_csv(path)
    bad = fx[fx["convention"] != "usd_per_unit"]
    if len(bad):
        raise ValueError(f"Unsupported FX convention in fx_series.csv: {bad.to_dict('records')}")
    return fx
