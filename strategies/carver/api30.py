"""Platform API for Strategy 30 (calendar spreads / triplets).

backtest: WRDS individual contract settlements only (never a continuous series).
signal:   legs are the expiries the book's ranks point to today. History = the WRDS rank-based
          synthetic up to the WRDS end, then the SAME current legs priced from Yahoo's listed
          contracts (each expiry separately, e.g. CLG27.NYM). Returns target contracts per expiry.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import online, yahoo
from .backtest import _subsystem_returns, buffered_target, idm_from_corr, run_backtest
from .calendar import (add_forecasts, build_synthetic, front_index, held_contracts, load_contract_tables,
                       pivot_for, prepare_calendar, structure_weights)
from .data import load_config, read_table
from .metrics import instrument_stats, no_trade_warning, portfolio_stats, yearly_returns

COMBO_HALF_SPREAD_TICKS = 0.5


def _cfg(params: dict) -> dict:
    cfg = load_config("strategy30")
    cap = float(params["capital"])
    tau = float(params.get("risk_target", cfg["risk_target"]))
    structure = params.get("structure", cfg["structure"])
    if not (1_000 <= cap <= 1e9):
        raise ValueError("capital must be between 1,000 and 1,000,000,000")
    if not (0.02 <= tau <= 0.5):
        raise ValueError("risk_target must be between 0.02 and 0.50")
    structure_weights(structure)
    cfg.update(capital_usd=cap, risk_target=tau, structure=structure)
    return cfg


def _prep(cfg, insts, clean, meta):
    prep, helds = {}, {}
    for i in insts:
        code = i["data"]
        if code not in cfg["instruments"]:
            raise ValueError(f"{i['symbol']}: calendar spreads are set up for {', '.join(cfg['instruments'])} only")
        ic = cfg["instruments"][code]
        held = held_contracts(meta, clean, code, ic["cycle"])
        d = prepare_calendar(pivot_for(clean, code), held, ic[cfg["structure"]], cfg["structure"], cfg,
                             float(i["multiplier"]), float(i["tick"]), float(i["fee"]), COMBO_HALF_SPREAD_TICKS)
        prep[i["symbol"]], helds[i["symbol"]] = d, held
    return prep, helds


def backtest(params: dict) -> dict:
    from .platform import _clean
    cfg = _cfg(params)
    insts = params["instruments"]
    clean, meta = load_contract_tables(read_table)
    prep, _ = _prep(cfg, insts, clean, meta)
    pos, port = run_backtest(prep, cfg)
    stats = portfolio_stats(port)
    live = port[port["n_active"] == len(prep)]
    stats_live = None
    if len(live) > 256 and len(prep) > 1:
        cum = live["return"].cumsum()
        stats_live = portfolio_stats(live.assign(drawdown=cum - cum.cummax()))
    inst = instrument_stats(pos, cfg["capital_usd"])
    cap = cfg["capital_usd"]
    weekly = port.set_index("date").resample("W-FRI").last().dropna(subset=["cum_return"])
    curve = [{"date": d, "equity": cap * (1 + r), "drawdown_pct": 100 * dd}
             for d, r, dd in zip(weekly.index, weekly["cum_return"], weekly["drawdown"])]
    last = pos.sort_values("date").groupby("instrument").tail(1)
    legs = {s: d["dsmnem"].iloc[-1] for s, d in prep.items()}
    return _clean({
        "strategy": "carver_s30", "structure": cfg["structure"],
        "source": "WRDS / LSEG Datastream individual contract settlements (research data)",
        "params": {"capital": cap, "risk_target": cfg["risk_target"], "structure": cfg["structure"], "instruments": insts},
        "portfolio": stats, "portfolio_all_live": stats_live,
        "instruments": inst.to_dict("records"), "yearly": yearly_returns(port).to_dict("records"),
        "equity_curve": curve, "data_end": {r.instrument: r.date for r in last.itertuples()},
        "legs_at_data_end": legs,
        "warnings": no_trade_warning([r["instrument"] for r in inst.to_dict("records") if not r["avg_abs_position"]], "spread unit"),
        "costs_note": "Per synthetic unit: commission on every leg plus half a tick (one combo order); rolls move all legs together and cost two such trades.",
    })


def _live_frame(code, ic, cfg, i, clean, meta, today):
    structure = cfg["structure"]
    ranks, w = ic[structure], structure_weights(structure)
    if clean is None:  # online mode: approximate calendar, history = Yahoo prices of today's legs
        held, hist = online.rule_held(code, ic["cycle"], today), None
    else:
        held = held_contracts(meta, clean, code, ic["cycle"])
        hist = build_synthetic(pivot_for(clean, code), held, ranks, w, cfg["roll_offset_days"])
    f = int(front_index(held, [today], cfg["roll_offset_days"])[0])
    idx = [f + k - 1 for k in ranks]
    near = [j - 1 for j in idx]
    legs = []
    prices = {}
    for j in sorted(set(idx + near)):
        r = held.iloc[j]
        app, ysym = yahoo.contract_symbol(code, int(r["expiry_year"]), int(r["expiry_month"]))
        s = yahoo.daily_settlements(ysym, "2y" if hist is not None else "5y", str(today.date()))
        prices[j] = s
        if j in idx:
            legs.append({"symbol": app, "yahoo": ysym, "weight": w[idx.index(j)],
                         "expiry": f"{int(r['expiry_year'])}-{int(r['expiry_month']):02d}",
                         "last_trade": str(r["lasttrddate"].date())})
    yp = pd.DataFrame(prices)
    w_end = hist["date"].iloc[-1] if hist is not None else yp.dropna(subset=idx).index[0]
    seg = yp[yp.index >= w_end].dropna(subset=idx)
    rows = []
    midx = held["month_index"].values
    for t_prev, t in zip(seg.index[:-1], seg.index[1:]):
        p0, p1 = seg.loc[t_prev, idx].values, seg.loc[t, idx].values
        carry = 0.0
        for kk, j in enumerate(idx):
            dist = (midx[j] - midx[j - 1]) / 12
            nv = seg.loc[t, j - 1] if (j - 1) in seg.columns else np.nan
            carry += w[kk] * (nv - p1[kk]) / dist
        rows.append({"date": t, "price_change": float(np.dot(w, p1 - p0)), "is_roll_date": False, "chain_break": False,
                     "synthetic_price": float(np.dot(w, p1)), "carry_annual": carry, "legs": [held.iloc[j]["futcode"] for j in idx],
                     "dsmnem": "/".join(l["symbol"] for l in legs)})
    if hist is None:  # first day of the legs' common history starts the series
        p0 = seg.iloc[0][idx].values
        first = {"date": seg.index[0], "price_change": np.nan, "is_roll_date": False, "chain_break": False,
                 "synthetic_price": float(np.dot(w, p0)), "carry_annual": np.nan, "legs": rows[0]["legs"] if rows else [],
                 "dsmnem": rows[0]["dsmnem"] if rows else ""}
        live = pd.DataFrame([first] + rows)
    else:
        live = pd.concat([hist[hist["date"] <= w_end], pd.DataFrame(rows)], ignore_index=True)
    live["chain_break"] = live["chain_break"].fillna(False).astype(bool)
    live["adjusted_price"] = live["synthetic_price"].iloc[0] + live["price_change"].fillna(0).cumsum()
    d = add_forecasts(live, cfg)
    d["price"], d["multiplier"], d["fx"] = 1.0, float(i["multiplier"]), 1.0
    for l in legs:
        l["price"] = float(prices[idx[[x["symbol"] for x in legs].index(l["symbol"])]].iloc[-1])
    info = {"wrds_end": str(w_end.date()) if hist is not None else None, "source": "wrds+yahoo" if hist is not None else "yahoo",
            "history_from": str(live["date"].iloc[0].date()), "yahoo_days": len(rows),
            "last_settlement": str(seg.index[-1].date()) if len(seg) else None}
    return d, legs, info


def signal(params: dict) -> dict:
    from .platform import _clean
    cfg = _cfg(params)
    today = pd.Timestamp(params.get("today") or pd.Timestamp.now(tz=yahoo.NY).date())
    clean, meta = (None, None) if online.yahoo_mode() else load_contract_tables(read_table)
    frames, out = {}, []
    for i in params["instruments"]:
        code = i["data"]
        try:
            d, legs, info = _live_frame(code, cfg["instruments"][code], cfg, i, clean, meta, today)
            frames[i["symbol"]] = (d, legs, info)
        except Exception as e:
            out.append({"symbol": i["symbol"], "ready": False, "reason": f"{type(e).__name__}: {e}", "targets": {}})
    ready = [s for s, (d, _, _) in frames.items() if bool(d["ready"].iloc[-1])]
    weight = 1 / len(ready) if ready else 0.0
    idm = 1.0
    if len(ready) > 1:
        weekly = _subsystem_returns({s: frames[s][0] for s in ready}, {**cfg, "execution_lag_days": 1})
        idm = idm_from_corr(weekly.corr(min_periods=52).clip(lower=0), ready, cfg["idm_cap"])
    for i in params["instruments"]:
        s = i["symbol"]
        if s not in frames:
            continue
        d, legs, info = frames[s]
        held = {k: int(v) for k, v in (i.get("held") or {}).items()}
        prev = i.get("prev_legs") or []
        unit_w = {l["symbol"]: l["weight"] for l in legs}
        # Current units: read from the first leg held now, else from the previous legs (before a roll).
        cur_units = 0
        if legs[0]["symbol"] in held and held[legs[0]["symbol"]]:
            cur_units = int(round(held[legs[0]["symbol"]] / legs[0]["weight"]))
        elif prev and held.get(prev[0]):
            cur_units = int(round(held[prev[0]]))
        row = d.iloc[-1]
        item = {"symbol": s, "legs": legs, "data": info, "current_units": cur_units, "held": held}
        if s not in ready:
            item.update(ready=False, reason="not enough synchronized history", target_units=cur_units)
        else:
            n_opt, lower, upper, target = buffered_target(row["forecast"], 1.0, row["vol"], row["multiplier"], 1.0,
                                                          cfg["capital_usd"], idm, weight, cfg["risk_target"],
                                                          cfg["buffer_fraction"], cur_units)
            item.update(ready=True, date=row["date"], forecast=row["forecast"],
                        trend=float(np.mean([row[f"ewmac{v[0]}"] for v in cfg["trend_variations"]])),
                        carry=float(np.mean([row[f"carry{sp}"] for sp in cfg["carry_spans"]])),
                        synthetic_price=row["synthetic_price"], vol_price_units=row["vol"],
                        optimal=n_opt, lower=lower, upper=upper, target_units=int(target))
        tu = item["target_units"]
        targets = {sym: int(round(tu * wt)) for sym, wt in unit_w.items()}
        for sym in held:
            targets.setdefault(sym, 0)  # legs from before a roll are closed
        item["targets"] = targets
        item["roll"] = bool(prev) and set(prev) != set(unit_w)
        out.append(item)
    return _clean({"strategy": "carver_s30", "structure": cfg["structure"], "idm": idm, "weight": weight,
                   "instruments": out, "params": {"capital": cfg["capital_usd"], "risk_target": cfg["risk_target"]}})
