"""Platform API for Strategy 27 (safer fast mean reversion).

backtest: hourly simulation on the window where hourly bars and WRDS settlements overlap.
          Hourly source: Yahoo 60-minute continuous bars by default (about 2 years), or any
          plug-in CSV given as {"hourly_csv": {"ES": "/path.csv"}} (see carver.hourly).
signal:   today's orders from the latest price of the contract held, with daily inputs from WRDS
          stitched to Yahoo daily settlements of listed contracts.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import hourly, meanrev, online, yahoo
from .chain import held_contract_today, roll_config, stitched_daily
from .data import load_config, read_table
from .metrics import no_trade_warning, portfolio_stats

PLATFORM_MARKETS = ["ES", "ZN", "GC"]  # hourly bars line up with settlements to within a few bp


def _cfg(params: dict) -> dict:
    cfg = load_config("strategy27")
    cap = float(params["capital"])
    tau = float(params.get("risk_target", cfg["risk_target"]))
    if not (1_000 <= cap <= 1e9):
        raise ValueError("capital must be between 1,000 and 1,000,000,000")
    if not (0.05 <= tau <= 0.5):
        raise ValueError("risk_target must be between 0.05 and 0.50")
    cfg.update(capital_usd=cap, risk_target=tau)
    return cfg


def _tables():
    dsi = read_table("daily_strategy_inputs")
    prices = read_table("contract_prices")
    meta = read_table("contract_metadata")
    clean = prices[prices["settlement"].notna() & ~prices["is_padded"].astype(bool)
                   & ~prices["is_suspect"].astype(bool) & ~prices["is_weekend"].astype(bool)]
    return dsi, clean, meta


def _pivot(clean, meta, code):
    pv = clean[clean["instrument"] == code].pivot_table(index="date", columns="futcode", values="settlement")
    order = meta.set_index("futcode").reindex(pv.columns)["lasttrddate"].sort_values().index
    return pv[order]


def backtest(params: dict) -> dict:
    from .platform import _clean
    cfg = _cfg(params)
    insts = params["instruments"]
    codes = [i["data"] for i in insts]
    if len(set(codes)) != len(codes):
        raise ValueError("each market can only be used once")
    dsi, clean, meta = _tables()
    n = len(insts)
    idm = meanrev.idm_for_count(n, cfg["idm_table"])
    weight = 1 / n
    cap, tau = cfg["capital_usd"], cfg["risk_target"]
    csvs = params.get("hourly_csv") or {}
    sims, per = {}, []
    for i in insts:
        code, mult, tick, fee = i["data"], float(i["multiplier"]), float(i["tick"]), float(i["fee"])
        d = dsi[dsi["instrument"] == code][["date", "futcode", "dsmnem", "price", "adjusted_price", "price_change"]]
        daily = meanrev.daily_inputs(d, cfg)
        pv = _pivot(clean, meta, code)
        if code in csvs:
            hb = hourly.csv_hourly_bars(csvs[code])
            src = pd.Series(dtype=object)
            source = f"CSV {csvs[code]}"
        else:
            ysym = yahoo.YAHOO_ROOTS[code][2]
            hb = hourly.yahoo_hourly_bars(ysym)
            yd = yahoo.daily_settlements(ysym, "5y")
            src = hourly.identify_hourly_contracts(hb, hourly.identify_contracts(yd, pv), pv, hourly.SETTLE_HOUR_NY[code])
            source = f"Yahoo 60-minute {ysym}"
        bars = hourly.align_to_held(hb, daily[["date", "futcode", "price", "adjusted_price"]], pv, src)
        if bars.empty:
            raise ValueError(f"{i['symbol']}: no hourly bars overlap the WRDS settlements")
        A_of = lambda t, inp, b, m=mult: meanrev.average_position(cap, idm, weight, tau, m,
                                                                  inp["adjusted_price"] - b.offset, 1.0, inp["vol"])
        sim = meanrev.simulate(bars, daily, A_of, cfg, mult, tick, fee)
        sim["net_usd"] = sim["pnl_usd"] - sim["commission_usd"] - sim["roll_cost_usd"]
        sims[i["symbol"]] = sim
        day = sim.groupby("trade_date").agg(net=("net_usd", "sum"), gross=("pnl_usd", "sum"),
                                            slip=("slippage_usd", "sum"))
        r = day["net"] / cap
        ppy = 256
        # average position at forecast +10 over the test (book: 'average position')
        A_avg = float(np.nanmean([meanrev.average_position(cap, idm, weight, tau, mult, p, 1.0, v)
                                  for p, v in zip(daily["price"].tail(400), daily["vol"].tail(400))]))
        per.append({
            "instrument": i["symbol"], "source": source,
            "start": str(sim["trade_date"].iloc[0].date()), "end": str(sim["trade_date"].iloc[-1].date()),
            "hours": int(len(sim)), "net_pnl_usd": float(day["net"].sum()),
            "gross_pnl_usd": float((day["gross"] + day["slip"]).sum()),
            "sharpe": float(r.mean() * ppy / (r.std() * np.sqrt(ppy))) if r.std() else None,
            "annual_return_pct": float(100 * r.mean() * ppy),
            "fills": int((sim["fill_qty"] != 0).sum()),
            "limit_fills": int((sim["fill_kind"] == "limit").sum()),
            "market_fills": int((sim["fill_kind"] == "market").sum()),
            "commission_usd": float(sim["commission_usd"].sum()), "slippage_usd": float(sim["slippage_usd"].sum()),
            "avg_abs_position": float(sim["position"].abs().mean()),
            "pct_time_flat": float(100 * (sim["position"] == 0).mean()),
            "pct_time_long": float(100 * (sim["position"] > 0).mean()),
            "pct_time_short": float(100 * (sim["position"] < 0).mean()),
            "avg_position_at_forecast_10": A_avg,
        })
    daily_pnl = pd.DataFrame({s: x.groupby("trade_date")["net_usd"].sum() for s, x in sims.items()}).fillna(0.0)
    gross_pnl = pd.DataFrame({s: (x["pnl_usd"] + x["slippage_usd"]).groupby(x["trade_date"]).sum()
                              for s, x in sims.items()}).fillna(0.0)
    costs = pd.DataFrame({s: (x["commission_usd"] + x["roll_cost_usd"] + x["slippage_usd"]).groupby(x["trade_date"]).sum()
                          for s, x in sims.items()}).fillna(0.0)
    port = pd.DataFrame({"date": daily_pnl.index, "return": daily_pnl.sum(axis=1).values / cap,
                         "gross_return": gross_pnl.sum(axis=1).reindex(daily_pnl.index).values / cap,
                         "trade_cost_usd": costs.sum(axis=1).reindex(daily_pnl.index).values,
                         "idm": idm, "n_active": n})
    port["cum_return"] = port["return"].cumsum()
    port["drawdown"] = port["cum_return"] - port["cum_return"].cummax()
    stats = portfolio_stats(port)
    yearly = port.groupby(port["date"].dt.year).agg(return_pct=("return", lambda x: 100 * x.sum())).reset_index() \
        .rename(columns={"date": "year"})
    weekly = port.set_index("date").resample("W-FRI").last().dropna(subset=["cum_return"])
    curve = [{"date": d, "equity": cap * (1 + r), "drawdown_pct": 100 * dd}
             for d, r, dd in zip(weekly.index, weekly["cum_return"], weekly["drawdown"])]
    idle = [p["instrument"] for p in per if p["fills"] == 0]
    small = [p["instrument"] for p in per if p["avg_position_at_forecast_10"] < 10 and p["instrument"] not in idle]
    return _clean({
        "strategy": "carver_s27",
        "source": "Hourly: " + "; ".join(sorted({p["source"] for p in per})) + ". Daily inputs: WRDS / LSEG Datastream settlements",
        "params": {"capital": cap, "risk_target": tau, "instruments": insts, "idm": idm},
        "portfolio": stats, "portfolio_all_live": None, "instruments": per, "yearly": yearly.to_dict("records"),
        "equity_curve": curve, "data_end": {p["instrument"]: p["end"] for p in per},
        "warnings": no_trade_warning(idle) + ([f"Average position below 10 contracts for {', '.join(small)}: with so few contracts the one-lot "
                      "limit grid is too coarse and this strategy lost money in testing. It needs much more capital "
                      "per market (ES alone: net Sharpe -0.75 at $100k, +0.05 at $300k, +0.36 at $1M)."] if small else [])
                    + ["Only about 20 months of hourly data, from one free source. Carver himself had 8+ years and "
                       "said he does not trust a backtested Sharpe ratio above 2."],
    })


def signal(params: dict) -> dict:
    from .platform import _clean
    cfg = _cfg(params)
    today = pd.Timestamp(params.get("today") or pd.Timestamp.now(tz=yahoo.NY).date())
    online_mode = online.yahoo_mode()
    dsi, clean, meta = (None, None, None) if online_mode else _tables()
    insts = params["instruments"]
    n = len(insts)
    idm = meanrev.idm_for_count(n, cfg["idm_table"])
    weight = 1 / n
    cap, tau = cfg["capital_usd"], cfg["risk_target"]
    out = []
    for i in insts:
        code, mult, tick = i["data"], float(i["multiplier"]), float(i["tick"])
        C = int(i.get("position", 0))
        item = {"symbol": i["symbol"], "current": C, "ready": False}
        try:
            if online_mode:  # Yahoo continuous front month for everything (not roll-adjusted)
                ysym = i.get("trade_yahoo") or yahoo.YAHOO_ROOTS[code][2]
                app = None
                series = online.continuous_daily(code, today)
                info = {"source": "yahoo continuous front month (not roll-adjusted)", "history_from": str(series["date"].iloc[0].date())}
            else:
                held, k, row, app, ysym = held_contract_today(meta, clean, code, today)
                w = dsi[dsi["instrument"] == code][["date", "futcode", "price", "adjusted_price", "price_change"]]
                series, info = stitched_daily(w, code, held, k, today)
            daily = meanrev.daily_inputs(series, cfg)
            inp = daily.iloc[-1]
            px, as_of = yahoo.last_price(ysym)
            tpx, _ = yahoo.last_price(i.get("trade_yahoo") or yahoo.YAHOO_ROOTS[code][2])
            if px is None or tpx is None or not bool(inp["ready"]):
                raise LookupError("no live price or not enough history")
            raw_prev = float(inp["price"])  # yesterday's settlement of the contract in the series' basis
            sigma_p = inp["vol"] * raw_prev / 16
            A = meanrev.average_position(cap, idm, weight, tau, mult, raw_prev, 1.0, inp["vol"])
            o = meanrev.orders_for(C, px, inp["equilibrium"], sigma_p, inp["vol_mult"], A, inp["trend"],
                                   cfg["forecast_scalar"], cfg["forecast_cap"])
            shift = tpx - px  # the paper account trades the continuous contract; move limits to its basis
            lim = meanrev.round_limits({**o, "buy": None if o["buy"] is None else o["buy"] + shift,
                                        "sell": None if o["sell"] is None else o["sell"] + shift}, tick)
            item.update(ready=True, held_contract=app, held_yahoo=ysym, price=px, trade_price=tpx, as_of=as_of,
                        settled=str(inp["date"].date()), equilibrium=inp["equilibrium"] + shift, sigma_p=sigma_p,
                        vol_pct=100 * inp["vol"], vol_mult=inp["vol_mult"], trend=inp["trend"], forecast=o["forecast"],
                        optimal=o["optimal"], target=o["target"], avg_position=A,
                        action="market" if o["market"] is not None else ("limits" if (lim["buy"] or lim["sell"]) else "hold"),
                        market_target=o["market"], buy_limit=lim["buy"], sell_limit=lim["sell"], data=info)
        except Exception as e:
            item.update(reason=f"{type(e).__name__}: {e}", target=C)
        out.append(item)
    return _clean({"strategy": "carver_s27", "idm": idm, "weight": weight, "instruments": out,
                   "params": {"capital": cap, "risk_target": tau}})
