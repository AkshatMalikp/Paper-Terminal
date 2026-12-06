"""Load the data pipeline's processed tables."""
from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
REPO = ROOT.parent
PROCESSED = REPO / "data-pipeline" / "data" / "processed"
CONFIG = ROOT / "config"
OUTPUT = ROOT / "output"


def read_table(name: str, processed_dir: Path = PROCESSED) -> pd.DataFrame:
    pq = processed_dir / f"{name}.parquet"
    if pq.exists():
        return pd.read_parquet(pq)
    csv = processed_dir / f"{name}.csv.gz"
    if not csv.exists():
        raise FileNotFoundError(
            f"{csv} not found. Run the data pipeline first: cd data-pipeline && python3 -m pipeline all")
    df = pd.read_csv(csv)
    for c in df.columns:
        if (c == "date" or c.endswith("date")) and not c.startswith(("is_", "flag_")):
            df[c] = pd.to_datetime(df[c], errors="coerce")
    return df


def load_config(name: str) -> dict:
    return json.loads((CONFIG / f"{name}.json").read_text())


def load_costs() -> pd.DataFrame:
    return pd.read_csv(CONFIG / "costs.csv").set_index("instrument")


def load_market_data(instruments: list[str], processed_dir: Path = PROCESSED) -> dict[str, pd.DataFrame]:
    """Per instrument: daily rows of the held contract with price, adjusted price, specs and the
    USD value of one unit of the quote currency (`fx`)."""
    daily = read_table("daily_strategy_inputs", processed_dir)
    fx = read_table("fx_rates", processed_dir)
    missing = sorted(set(instruments) - set(daily["instrument"]))
    if missing:
        raise ValueError(f"No processed data for {missing}; add them to the data pipeline first.")
    out = {}
    for code in instruments:
        d = daily[daily["instrument"] == code].sort_values("date").reset_index(drop=True)
        ccy = d["isocurrcode"].dropna().mode().iat[0]
        if ccy == "USD":
            d["fx"] = 1.0
        else:
            f = fx[fx["currency"] == ccy][["date", "usd_per_unit"]].sort_values("date")
            if f.empty:
                raise ValueError(f"{code}: no FX series for {ccy} (data-pipeline/config/fx_series.csv)")
            # Latest rate known on or before each date (never a future rate).
            d = pd.merge_asof(d, f, on="date", direction="backward").rename(columns={"usd_per_unit": "fx"})
        d["currency"] = ccy
        out[code] = d
    return out
