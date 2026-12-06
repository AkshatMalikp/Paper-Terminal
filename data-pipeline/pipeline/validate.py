"""Validation report for the processed datasets: data/reports/validation_report.md.

Each check is PASS, WARN (works, but needs a human look) or FAIL (must be fixed before the data
is used for P&L). Checks recompute results from contract-level prices instead of trusting the
derived tables.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from .config import PROCESSED_DIR, RAW_DIR, REPORTS_DIR, Instrument
from .storage import read_table

D = ["date", "lasttrddate", "startdate", "firstnoticedate", "sttlmntdate", "roll_reference_date",
     "roll_date", "target_date", "near_lasttrddate", "far_lasttrddate", "contract_lasttrddate",
     "carry_lasttrddate", "enddate"]


def _load(name: str) -> pd.DataFrame:
    df = read_table(PROCESSED_DIR / name)
    for c in D:
        if c in df.columns:
            df[c] = pd.to_datetime(df[c], errors="coerce")
    return df


class Report:
    def __init__(self):
        self.rows, self.sections = [], []

    def check(self, inst: str, name: str, status: str, detail: str):
        self.rows.append((inst, name, status, detail))

    def section(self, title: str, body: str):
        self.sections.append(f"## {title}\n\n{body}\n")


def _md(df: pd.DataFrame, floatfmt: str = "{:.4g}") -> str:
    if df.empty:
        return "_none_"
    cols = list(df.columns)
    lines = ["| " + " | ".join(map(str, cols)) + " |", "|" + "---|" * len(cols)]
    for r in df.itertuples(index=False):
        cells = []
        for v in r:
            if isinstance(v, float):
                cells.append("" if np.isnan(v) else floatfmt.format(v))
            elif isinstance(v, pd.Timestamp):
                cells.append(str(v.date()))
            else:
                cells.append(str(v))
        lines.append("| " + " | ".join(cells) + " |")
    return "\n".join(lines)


def run_validate(instruments: list[Instrument]) -> tuple[str, int]:
    prices = _load("contract_prices")
    meta = _load("contract_metadata")
    adj = _load("adjusted_prices")
    rolls = _load("roll_calendar")
    spreads = _load("calendar_spreads")
    vinfo = _load("vendor_continuous_info")
    vpx = _load("vendor_continuous_prices")
    plog = json.loads((PROCESSED_DIR / "process_log.json").read_text())
    manifest = json.loads((RAW_DIR / plog["extract_id"] / "manifest.json").read_text())
    wrds_max = pd.Timestamp(manifest["wrds_max_contract_date"])
    R = Report()
    coverage_rows, missing_rows, jump_rows, pnl_rows = [], [], [], []

    for inst in instruments:
        c = inst.code
        p = prices[prices["instrument"] == c]
        m = meta[meta["instrument"] == c]
        a = adj[adj["instrument"] == c].sort_values("date")
        r = rolls[rolls["instrument"] == c]
        s = spreads[spreads["instrument"] == c]
        if p.empty or a.empty:
            R.check(c, "data present", "FAIL", "no processed prices")
            continue

        # 1. Coverage
        gaps = a["date"].diff().dt.days
        big = gaps[gaps > 7]
        lag = (wrds_max - a["date"].max()).days
        coverage_rows.append({"instrument": c, "contracts": m["futcode"].nunique(),
                              "contracts_with_prices": p["futcode"].nunique(),
                              "first_date": a["date"].min(), "last_date": a["date"].max(),
                              "trading_days": len(a), "gaps_over_7d": len(big),
                              "largest_gap_days": int(gaps.max()) if len(a) > 1 else 0,
                              "days_behind_wrds_max": lag})
        R.check(c, "date coverage", "WARN" if lag > 10 else "PASS",
                f"{a['date'].min().date()} to {a['date'].max().date()}; "
                + (f"stops {lag} days before the latest WRDS date ({wrds_max.date()})" if lag > 10 else "current"))
        R.check(c, "gaps in held-contract series", "WARN" if len(big) else "PASS",
                f"{len(big)} gaps over 7 calendar days (largest {int(gaps.max())} days)")

        # 2. Missing values (contract level)
        fields = ["open", "high", "low", "settlement", "close", "bid", "ask", "wap", "volume", "openinterest"]
        miss = {f: round(100 * p[f].isna().mean(), 1) for f in fields}
        missing_rows.append({"instrument": c, **{f"{k}_%null": v for k, v in miss.items()}})
        R.check(c, "settlement populated", "PASS" if miss["settlement"] < 1 else "WARN",
                f"settlement null in {miss['settlement']}% of contract-days; close null in {miss['close']}%")

        # 3. Duplicates
        dup = int(p.duplicated(["futcode", "date"]).sum())
        st = plog["prices"].get(c, {})
        R.check(c, "duplicate observations", "PASS" if dup == 0 else "FAIL",
                f"{dup} duplicate (futcode, date) after processing; raw: {st.get('exact_duplicates_dropped', 0)} exact, "
                f"{st.get('conflicting_duplicates_dropped', 0)} conflicting dropped; "
                f"{st.get('padded_rows', 0)} padded (repeated, no-volume) rows and "
                f"{st.get('suspect_rows', 0)} suspect prints (zero rows / reversing spikes) flagged and excluded")

        # 4. Contract-level price continuity
        ok = p[p["settlement"].notna() & ~p["is_padded"] & ~p["is_suspect"]].sort_values(["futcode", "date"])
        prev = ok.groupby("futcode")["settlement"].shift()
        both_pos = (ok["settlement"] > 0) & (prev > 0)
        lr = np.log(ok["settlement"].where(both_pos) / prev.where(both_pos))
        held_set = set(a["futcode"])
        ok = ok.assign(log_ret=lr, held=ok["futcode"].isin(held_set))
        jumps = ok[ok["held"] & (ok["log_ret"].abs() > 0.15)]
        nonpos = int((ok["settlement"] <= 0).sum())
        R.check(c, "price continuity (held contracts)", "WARN" if len(jumps) or nonpos else "PASS",
                f"{len(jumps)} daily moves over 15% in held contracts; {nonpos} non-positive settlements")
        for jr in jumps.reindex(jumps["log_ret"].abs().sort_values(ascending=False).index).head(5).itertuples():
            jump_rows.append({"instrument": c, "date": jr.date, "contract": jr.dsmnem,
                              "settlement": jr.settlement, "log_return": jr.log_ret})

        # 5. Expiry handling
        bad_ltd = int(m["flag_ltd_vs_contract_month"].sum())
        R.check(c, "expiry dates", "PASS" if bad_ltd == 0 else "WARN",
                f"{bad_ltd} contracts whose last trade date is not 0-2 months before the contract month; "
                f"{int(m['lasttrddate'].isna().sum())} without last trade date; "
                f"{st.get('rows_after_last_trade_removed', 0)} rows after last trade removed")
        after = int((p["date"] > p["lasttrddate"]).sum())
        R.check(c, "no prices after expiry", "PASS" if after == 0 else "FAIL", f"{after} rows dated after last trade")

        # 6. Roll handling
        px = p.set_index(["futcode", "date"])["settlement"]
        bad_sync = 0
        for rr in r.itertuples():
            f_ok = (rr.from_futcode, rr.roll_date) in px.index
            t_ok = (rr.to_futcode, rr.roll_date) in px.index
            bad_sync += int(not (f_ok and t_ok))
        late = int((r["roll_date"] > r["target_date"]).sum())
        R.check(c, "rolls synchronized", "PASS" if bad_sync == 0 and late == 0 else "FAIL",
                f"{len(r)} rolls; {bad_sync} without both legs priced on the roll date; {late} after target")

        # 7. Settlement P&L: adjusted changes must equal the held contract's own settlement changes.
        a2 = a[["date", "futcode", "adjusted_price", "price", "dsmnem"]].copy()
        a2["prev_date"] = a2["date"].shift()
        a2 = a2.iloc[1:]
        keys = list(zip(a2["futcode"], a2["prev_date"]))
        prev_px = px.reindex(keys).to_numpy()
        contract_change = a2["price"].to_numpy() - prev_px
        adj_change = a2["adjusted_price"].diff().to_numpy()
        adj_change = (a["adjusted_price"].diff().iloc[1:]).to_numpy()
        missing_prev = int(np.isnan(prev_px).sum())
        err = np.nanmax(np.abs(adj_change - contract_change)) if len(a2) else 0.0
        mult = m.set_index("futcode")["point_value"]
        mult_held = a2["futcode"].map(mult).to_numpy()
        pnl_adj = float(np.nansum(adj_change * mult_held))
        pnl_contract = float(np.nansum(contract_change * mult_held))
        pnl_rows.append({"instrument": c, "currency": m["isocurrcode"].mode().iat[0] if len(m) else "",
                         "days": len(a2), "max_abs_error_points": err,
                         "missing_prev_day_price": missing_prev,
                         "long_1_contract_pnl_adjusted": pnl_adj, "long_1_contract_pnl_contracts": pnl_contract,
                         "multiplier_missing_days": int(np.isnan(mult_held).sum())})
        R.check(c, "settlement P&L reconciles", "PASS" if err < 1e-6 and missing_prev == 0 else "FAIL",
                f"max |adjusted change - held contract change| = {err:.2e} points; "
                f"{missing_prev} days where the held contract had no prior-day settlement")

        # 8. Calendar spreads
        if s.empty:
            R.check(c, "calendar spreads", "WARN", "no spread rows")
        else:
            near_px = px.reindex(list(zip(s["near_futcode"], s["date"]))).to_numpy()
            far_px = px.reindex(list(zip(s["far_futcode"], s["date"]))).to_numpy()
            mism = int((~np.isclose(near_px, s["near_settlement"]) | ~np.isclose(far_px, s["far_settlement"])).sum())
            order = int((s["far_lasttrddate"] <= s["near_lasttrddate"]).sum())
            difflot = int((~s["same_point_value"]).sum())
            R.check(c, "spreads synchronized", "PASS" if mism == 0 and order == 0 else "FAIL",
                    f"{len(s):,} spread rows; {mism} legs not matching same-date settlements; "
                    f"{order} with far expiry not after near; {difflot} with different point values")

        # 9. Contract specs
        held_m = m[m["futcode"].isin(held_set)]
        no_pv = int(held_m["point_value"].isna().sum())
        fixed = held_m[held_m["point_value_source"].str.startswith("instrument_mode")]
        pv = sorted(held_m["point_value"].dropna().round(6).unique().tolist())
        tick_mode = held_m["tick_size"].round(10).mode()
        odd_tick = held_m[~np.isclose(held_m["tick_size"], tick_mode.iat[0])] if len(tick_mode) else held_m.iloc[:0]
        R.check(c, "tick size consistency", "PASS" if odd_tick.empty else "WARN",
                f"usual tick size {tick_mode.iat[0] if len(tick_mode) else 'n/a'}; {len(odd_tick)} held contracts differ"
                + (f" ({odd_tick['dsmnem'].iloc[0]} to {odd_tick['dsmnem'].iloc[-1]}, tick {sorted(odd_tick['tick_size'].unique().tolist())})"
                   if len(odd_tick) else ""))
        R.check(c, "contract specs", "PASS" if no_pv == 0 and len(pv) == 1 and fixed.empty else "WARN",
                f"{no_pv} held contracts missing tick size/value; point value used (currency per point): {pv}; "
                f"{len(fixed)} contracts with inconsistent Datastream specs replaced by the instrument's usual value "
                f"({', '.join(fixed['dsmnem'].astype(str)) or 'none'}); "
                f"lot sizes: {sorted(held_m['lot_size'].dropna().unique().tolist())}")

    # FX coverage for non-USD instruments
    try:
        fx = _load("fx_rates")
    except FileNotFoundError:
        fx = pd.DataFrame(columns=["currency", "date", "usd_per_unit"])
    for inst in instruments:
        m = meta[meta["instrument"] == inst.code]
        ccy = m["isocurrcode"].mode().iat[0] if len(m) else None
        if not ccy or ccy == "USD":
            continue
        a = adj[adj["instrument"] == inst.code]
        f = fx[fx["currency"] == ccy]
        if f.empty:
            R.check(inst.code, f"FX {ccy}->USD", "FAIL", "no FX series configured (config/fx_series.csv)")
            continue
        miss = ~a["date"].isin(set(f["date"]))
        rng = f"{f['usd_per_unit'].min():.4f}-{f['usd_per_unit'].max():.4f}"
        R.check(inst.code, f"FX {ccy}->USD", "PASS" if miss.mean() < 0.01 else "WARN",
                f"{int(miss.sum())} of {len(a):,} trading days without a same-day FX rate "
                f"(first {f['date'].min().date()}); USD per {ccy} range {rng}")

    # Strategy readiness
    for inst in instruments:
        a = adj[adj["instrument"] == inst.code]
        n = len(a)
        R.check(inst.code, "Strategy 8 daily inputs", "PASS" if n > 3 * 64 else "FAIL",
                f"{n:,} daily observations (EWMAC 16/64 warm-up needs 192 by pipeline convention)")
        R.check(inst.code, "Strategy 27 hourly prices", "FAIL",
                "Datastream futures on WRDS are end-of-day only; hourly prices must come from another source")

    # Vendor continuous series summary
    if not vinfo.empty:
        cov = vpx.groupby("calcseriescode")["date"].agg(["min", "max", "count"]).reset_index()
        vs = vinfo.merge(cov, on="calcseriescode", how="left")[
            ["instrument", "dsmnem", "calcseriesname", "rollmethodcode", "positionfwdcode", "adjustment_type",
             "is_dead", "min", "max", "count"]].sort_values(["instrument", "dsmnem"])
    else:
        vs = pd.DataFrame()

    checks = pd.DataFrame(R.rows, columns=["instrument", "check", "status", "detail"])
    n_fail = int((checks["status"] == "FAIL").sum())
    counts = checks["status"].value_counts().to_dict()
    lines = [
        "# Futures data validation report",
        "",
        f"Generated {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')} from raw extract "
        f"`{plog['extract_id']}`. Latest contract date anywhere on WRDS at extract time: {wrds_max.date()}.",
        "",
        f"**Summary:** {counts.get('PASS', 0)} pass, {counts.get('WARN', 0)} warn, {counts.get('FAIL', 0)} fail.",
        "Strategy 27 fails by design until an hourly data source is added (see docs/missing_data.md).",
        "",
        "## Checks",
        "",
        _md(checks),
        "",
    ]
    R.section("Coverage", _md(pd.DataFrame(coverage_rows)))
    R.section("Missing values in contract prices (% of contract-days)", _md(pd.DataFrame(missing_rows)))
    R.section("Settlement P&L reconciliation (1 contract long, held-contract roll schedule)",
              "Adjusted-series changes vs. each held contract's own settlement changes, multiplied by point value "
              "(tick value / tick size). "
              "The two P&L columns must match.\n\n" + _md(pd.DataFrame(pnl_rows), "{:,.6g}"))
    R.section("Largest daily moves over 15% in held contracts (top 5 per instrument)",
              "Review these: they can be real (e.g. crude oil in April 2020) or data errors.\n\n"
              + _md(pd.DataFrame(jump_rows)))
    R.section("Datastream continuous series (reference only, not tradable)",
              "Roll methods 0/1/3 are raw splices with a jump at each roll; 2 is a volume blend; 4 is a "
              "ratio-chained index. None is used for P&L.\n\n" + _md(vs))
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    path = REPORTS_DIR / "validation_report.md"
    path.write_text("\n".join(lines) + "\n" + "\n".join(R.sections))
    return str(path), n_fail
