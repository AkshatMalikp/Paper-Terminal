"""Table storage: Parquet when pyarrow is installed, otherwise gzipped CSV."""
from __future__ import annotations

from pathlib import Path

import pandas as pd

try:  # pragma: no cover - depends on environment
    import pyarrow  # noqa: F401

    HAS_PARQUET = True
except ImportError:  # pragma: no cover
    HAS_PARQUET = False


def write_table(df: pd.DataFrame, path_no_ext: Path) -> Path:
    path_no_ext.parent.mkdir(parents=True, exist_ok=True)
    for ext in (".parquet", ".csv.gz"):  # never leave a stale copy in the other format
        old = path_no_ext.with_name(path_no_ext.name + ext)
        if old.exists():
            old.unlink()
    if HAS_PARQUET:
        path = path_no_ext.with_name(path_no_ext.name + ".parquet")
        df.to_parquet(path, index=False)
    else:
        path = path_no_ext.with_name(path_no_ext.name + ".csv.gz")
        df.to_csv(path, index=False, date_format="%Y-%m-%d")
    return path


def read_table(path_no_ext: Path, date_cols: list[str] | None = None) -> pd.DataFrame:
    pq = path_no_ext.with_name(path_no_ext.name + ".parquet")
    if pq.exists():
        return pd.read_parquet(pq)
    csv = path_no_ext.with_name(path_no_ext.name + ".csv.gz")
    if csv.exists():
        return pd.read_csv(csv, parse_dates=date_cols or [])
    raise FileNotFoundError(f"No table at {path_no_ext}(.parquet|.csv.gz)")
