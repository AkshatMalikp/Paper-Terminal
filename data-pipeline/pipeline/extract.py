"""Extract raw futures data from WRDS (schema tr_ds_fut) into data/raw/<extract_id>/.

Raw files are exact CSV copies of the query output: no renaming, no filtering beyond the
instrument selection, original Datastream identifiers preserved. A manifest.json records the
SQL, row count and SHA-256 of every file so a processed dataset can be traced to its source.
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone

from .config import CONTRACT_EXT_ITEMS, RAW_DIR, SERIES_EXT_ITEMS, Instrument, load_fx_series
from .wrds_sql import copy_query_to_csv, scalar

S = "tr_ds_fut"


def _ids(values) -> str:
    return ",".join(str(int(v)) for v in values)


def build_queries(instruments: list[Instrument]) -> dict[str, str]:
    cc = _ids(i.contrcode for i in instruments)
    futcodes = f"select futcode from {S}.dsfutcontrinfo where contrcode in ({cc})"
    clscodes = f"select clscode from {S}.dsfutclass where contrcode in ({cc})"
    q: dict[str, str] = {
        # Code tables (small): needed to decode every coded field in the data dictionary.
        "code_dsfutcode": f"select * from {S}.dsfutcode",
        "code_dsfutdesc": f"select * from {S}.dsfutdesc",
        "code_dsfutitem": f"select * from {S}.dsfutitem",
        # Product level.
        "products": (
            f"select c.*, k.clscode, k.dsclsid, k.trdplatformcode, k.trdstatcode as cls_trdstatcode "
            f"from {S}.dsfutcontr c left join {S}.dsfutclass k using (contrcode) "
            f"where c.contrcode in ({cc})"
        ),
        "trading_cycle": f"select * from {S}.dsfuttrdcycle where clscode in ({clscodes})",
        # Contract level: metadata (live and dead contracts, so no survivorship filter).
        "contract_info": f"select * from {S}.wrds_contract_info where contrcode in ({cc})",
        # Time-varying contract specifications (lot size, tick size, tick value).
        "contract_specs": f"select * from {S}.dsfutcontrchg where futcode in ({futcodes})",
        # Vendor continuous series (for reference only; not tradable).
        "series_info": f"select * from {S}.wrds_cseries_info where clscode in ({clscodes})",
        "series_values": (
            f"select * from {S}.dsfutcalcserval where calcseriescode in "
            f"(select calcseriescode from {S}.dsfutcalcserinfo where clscode in ({clscodes}))"
        ),
        "series_ext": (
            f"select * from {S}.dsfutcalcserextval where item in ({_ids(SERIES_EXT_ITEMS)}) "
            f"and calcseriescode in (select calcseriescode from {S}.dsfutcalcserinfo "
            f"where clscode in ({clscodes}))"
        ),
    }
    # FX (Datastream, schema tr_ds_equities) for converting non-USD contract P&L to USD.
    fx = load_fx_series()
    if len(fx):
        q["fx_rates"] = (
            f"select r.exrateintcode, r.exratedate, r.midrate, r.bidrate, r.offerrate, c.exratecode, "
            f"c.fromcurrcode, c.tocurrcode, c.exratedesc from tr_ds_equities.ds2fxrate r "
            f"join tr_ds_equities.ds2fxcode c using (exrateintcode) "
            f"where r.exrateintcode in ({_ids(fx['exrateintcode'])})"
        )
    # Daily prices per instrument (kept as separate files: these are the large tables).
    for inst in instruments:
        fc = f"select futcode from {S}.dsfutcontrinfo where contrcode = {inst.contrcode}"
        q[f"contract_prices__{inst.code}"] = f"select * from {S}.dsfutcontrval where futcode in ({fc})"
        q[f"contract_ext__{inst.code}"] = (
            f"select * from {S}.dsfutcontrextval where item in ({_ids(CONTRACT_EXT_ITEMS)}) "
            f"and futcode in ({fc})"
        )
    return q


def _sha256(path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def run_extract(instruments: list[Instrument], log=print) -> str:
    extract_id = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out_dir = RAW_DIR / extract_id
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest = {
        "extract_id": extract_id,
        "source": f"WRDS PostgreSQL, schema {S} (LSEG Datastream Futures)",
        "instruments": [i.__dict__ for i in instruments],
        "wrds_max_contract_date": scalar(f"select max(date_) from {S}.dsfutcontrval"),
        "files": {},
    }
    for name, sql in build_queries(instruments).items():
        path = out_dir / f"{name}.csv"
        log(f"  extracting {name} ...")
        rows = copy_query_to_csv(sql, path)
        manifest["files"][path.name] = {"sql": " ".join(sql.split()), "rows": rows, "sha256": _sha256(path)}
        log(f"    {rows:,} rows")
    manifest["finished_at"] = datetime.now(timezone.utc).isoformat()
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2))
    (RAW_DIR / "LATEST").write_text(extract_id)
    return extract_id
