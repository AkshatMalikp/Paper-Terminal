"""JSON interface used by the Paper Terminal web app.

    echo '<json>' | python -m carver api backtest
    echo '<json>' | python -m carver api signal

`backtest` runs Strategy 8 on the WRDS research data with the user's capital, risk target and
contract choices (full-size or micro). `signal` computes today's target positions from recent
daily closes supplied by the app (Yahoo continuous front month), using exactly the same
forecast, volatility, IDM and buffering code as the backtest.
"""
from __future__ import annotations

import json
import math
import sys

import numpy as np
import pandas as pd

from .backtest import _subsystem_returns, buffered_target, idm_from_corr, prepare_instrument, run_backtest
from .data import load_config, load_market_data
from .metrics import instrument_stats, no_trade_warning, portfolio_stats, yearly_returns

SLIPPAGE_TICKS = 1.0  # the paper engine fills market orders one tick through the last price


def _cfg(params: dict) -> dict:
    cfg = load_config("strategy8")
    cap = float(params["capital"])
    tau = float(params.get("risk_target", cfg["risk_target"]))
    if not (1_000 <= cap <= 1e9):
        raise ValueError("capital must be between 1,000 and 1,000,000,000")
    if not (0.05 <= tau <= 0.5):
        raise ValueError("risk_target must be between 0.05 and 0.50")
    cfg.update(capital_usd=cap, risk_target=tau)
    return cfg


def _costs(inst: dict) -> pd.Series:
    return pd.Series({"commission_per_contract": float(inst["fee"]), "half_spread_ticks": SLIPPAGE_TICKS})


def _clean(o):
    """Make numpy / pandas values JSON-safe (NaN -> null)."""
    if isinstance(o, dict):
        return {str(k): _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    if isinstance(o, (pd.Timestamp,)):
        return o.strftime("%Y-%m-%d")
    if hasattr(o, "isoformat") and not isinstance(o, str):
        return o.isoformat()
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating, float)):
        v = float(o)
        return None if math.isnan(v) or math.isinf(v) else v
    if isinstance(o, np.bool_):
        return bool(o)
    return o


def backtest(params: dict) -> dict:
    cfg = _cfg(params)
    insts = params["instruments"]
    data_codes = [i["data"] for i in insts]
    if len(set(data_codes)) != len(data_codes):
        raise ValueError("each market can only be used once (pick either the full-size or the micro contract)")
    md = load_market_data(sorted(set(data_codes)))
    prep = {}
    for i in insts:
        d = md[i["data"]].copy()
        if (d["currency"] != "USD").any():
            raise ValueError(f"{i['symbol']}: only USD contracts are supported on the platform")
        d["multiplier"] = float(i["multiplier"])  # point value of the contract the user will trade
        d["tick_size"] = float(i["tick"])
        prep[i["symbol"]] = prepare_instrument(d, cfg, _costs(i))
    cfg["instruments"] = list(prep)
    pos, port = run_backtest(prep, cfg)

    stats = portfolio_stats(port)
    live = port[port["n_active"] == len(prep)]
    stats_live = None
    if len(live) > 256:
        cum = live["return"].cumsum()
        stats_live = portfolio_stats(live.assign(drawdown=cum - cum.cummax()))
    inst = instrument_stats(pos, cfg["capital_usd"])
    yearly = yearly_returns(port)

    cap = cfg["capital_usd"]
    weekly = port.set_index("date").resample("W-FRI").last().dropna(subset=["cum_return"])
    curve = [{"date": d, "equity": cap * (1 + r), "drawdown_pct": 100 * dd}
             for d, r, dd in zip(weekly.index, weekly["cum_return"], weekly["drawdown"])]
    last = pos.sort_values("date").groupby("instrument").tail(1)
    return _clean({
        "strategy": "carver_s8", "source": "WRDS / LSEG Datastream (research data)",
        "warnings": no_trade_warning([r["instrument"] for r in inst.to_dict("records") if not r["avg_abs_position"]]),
        "params": {"capital": cap, "risk_target": cfg["risk_target"], "instruments": insts},
        "portfolio": stats, "portfolio_all_live": stats_live,
        "instruments": inst.to_dict("records"), "yearly": yearly.to_dict("records"),
        "equity_curve": curve,
        "data_end": {r.instrument: r.date for r in last.itertuples()},
        "positions_at_data_end": {r.instrument: r.position_end for r in last.itertuples()},
    })


def signal(params: dict) -> dict:
    cfg = _cfg(params)
    prep, current = {}, {}
    for i in params["instruments"]:
        bars = pd.DataFrame(i["bars"], columns=["date", "close"])
        bars["date"] = pd.to_datetime(bars["date"])
        bars = bars.dropna().drop_duplicates("date").sort_values("date").reset_index(drop=True)
        d = pd.DataFrame({
            "date": bars["date"], "price": bars["close"], "adjusted_price": bars["close"],
            "price_change": bars["close"].diff(), "multiplier": float(i["multiplier"]),
            "tick_size": float(i["tick"]), "fx": 1.0, "dsmnem": i["symbol"], "is_roll_date": False,
        })
        prep[i["symbol"]] = prepare_instrument(d, cfg, _costs(i))
        current[i["symbol"]] = int(i.get("position", 0))

    ready = [s for s, d in prep.items() if len(d) and bool(d["ready"].iloc[-1]) and d["price"].iloc[-1] > 0]
    weight = 1 / len(ready) if ready else 0.0
    idm = 1.0
    if len(ready) > 1:
        weekly = _subsystem_returns({s: prep[s] for s in ready}, cfg)
        corr = weekly.corr(min_periods=52).clip(lower=0)
        idm = idm_from_corr(corr, ready, cfg["idm_cap"])

    out = []
    for s, d in prep.items():
        cur = current[s]
        row = d.iloc[-1] if len(d) else None
        item = {"symbol": s, "current": cur, "bars": len(d)}
        if s not in ready or row is None:
            item.update(ready=False, target=cur, trade=0,
                        reason=f"needs at least {cfg['warmup_days'] + 1} daily closes (has {len(d)})" if len(d) <= cfg["warmup_days"]
                        else "no valid price or volatility today")
            out.append(item)
            continue
        n_opt, lower, upper, target = buffered_target(row["forecast"], row["price"], row["vol"], row["multiplier"],
                                                      1.0, cfg["capital_usd"], idm, weight, cfg["risk_target"],
                                                      cfg["buffer_fraction"], cur)
        item.update(ready=True, date=row["date"], price=row["price"], forecast=row["forecast"],
                    vol_pct=100 * row["vol"], optimal=n_opt, lower=lower, upper=upper,
                    target=int(target), trade=int(target - cur))
        out.append(item)
    return _clean({"strategy": "carver_s8", "idm": idm, "weight": weight, "instruments": out,
                   "params": {"capital": cfg["capital_usd"], "risk_target": cfg["risk_target"]}})


def main(command: str) -> int:
    try:
        params = json.load(sys.stdin)
        from . import api27, api30, custom, learn
        handlers = {"backtest": backtest, "signal": signal,
                    "backtest27": api27.backtest, "signal27": api27.signal,
                    "backtest30": api30.backtest, "signal30": api30.signal,
                    "learn8": learn.learn8, "learn27": learn.learn27, "learn30": learn.learn30,
                    "custom_backtest": custom.backtest}
        if command not in handlers:
            raise ValueError(f"unknown command {command}; use one of {', '.join(handlers)}")
        result = handlers[command](params)
        json.dump(result, sys.stdout)
        return 0
    except Exception as e:  # report errors as JSON for the web app
        json.dump({"error": f"{type(e).__name__}: {e}"}, sys.stdout)
        return 1
