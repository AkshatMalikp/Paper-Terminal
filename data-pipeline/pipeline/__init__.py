"""WRDS / LSEG Datastream futures data pipeline.

Stages:
    extract   -> data/raw/<extract_id>/        (exact copies of WRDS query output, plus a manifest)
    process   -> data/processed/               (cleaned, typed, de-duplicated tables)
    validate  -> data/reports/validation_report.md

All strategy code (Carver strategies 8, 27, 30, ...) is expected to live in Python and read
from data/processed/. Nothing under data/ may be committed: the data is licensed.
"""

__all__ = ["config", "storage", "wrds_sql", "extract", "process", "rolls", "spreads", "validate"]
