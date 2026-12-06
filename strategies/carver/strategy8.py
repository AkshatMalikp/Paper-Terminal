"""Carver AFTS Strategy 8: fast trend following, long and short.

One forecast per instrument, EWMAC(16,64), volatility normalised, scaled by 4.1 and capped at
+/-20; vol-targeted position sizing with buffering; equal instrument weights with an IDM.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from .backtest import prepare_instrument, run_backtest
from .data import OUTPUT, load_config, load_costs, load_market_data
from .metrics import instrument_stats, portfolio_stats, yearly_returns


def run(config_name: str = "strategy8", instruments: list[str] | None = None, log=print) -> dict:
    cfg = load_config(config_name)
    if instruments:
        cfg["instruments"] = instruments
    costs = load_costs()
    missing_costs = sorted(set(cfg["instruments"]) - set(costs.index))
    if missing_costs:
        raise ValueError(f"No cost assumptions for {missing_costs} in config/costs.csv")

    log(f"Loading data for {', '.join(cfg['instruments'])} ...")
    md = load_market_data(cfg["instruments"])
    prep = {c: prepare_instrument(d, cfg, costs.loc[c]) for c, d in md.items()}
    log("Running backtest ...")
    pos, port = run_backtest(prep, cfg)

    stats = portfolio_stats(port)
    # Same statistics over the period when every instrument is live (the diversified portfolio
    # as configured); the early years trade only one or two instruments at full weight.
    full = port[port["n_active"] == len(cfg["instruments"])]
    stats_all_live = portfolio_stats(full.assign(drawdown=full["return"].cumsum() - full["return"].cumsum().cummax())) \
        if len(full) > 256 else None
    inst = instrument_stats(pos, cfg["capital_usd"])
    yearly = yearly_returns(port)
    out_dir = OUTPUT / cfg["name"]
    out_dir.mkdir(parents=True, exist_ok=True)
    pos.to_csv(out_dir / "positions.csv.gz", index=False, date_format="%Y-%m-%d")
    port.to_csv(out_dir / "portfolio_daily.csv.gz", index=False, date_format="%Y-%m-%d")
    inst.to_csv(out_dir / "instrument_stats.csv", index=False)
    yearly.to_csv(out_dir / "yearly_returns.csv", index=False)
    summary = {"generated_at": datetime.now(timezone.utc).isoformat(), "config": cfg,
               "portfolio": stats, "portfolio_all_instruments_live": stats_all_live, "instruments": inst.to_dict("records"),
               "yearly": yearly.to_dict("records")}
    (out_dir / "summary.json").write_text(json.dumps(summary, indent=2, default=str))
    (out_dir / "report.md").write_text(render_report(cfg, stats, stats_all_live, inst, yearly, port, pos))
    log(f"Outputs in {out_dir}")
    return summary


def _md_table(df: pd.DataFrame, fmt: dict | None = None) -> str:
    fmt = fmt or {}
    lines = ["| " + " | ".join(df.columns) + " |", "|" + "---|" * len(df.columns)]
    for r in df.itertuples(index=False):
        cells = []
        for col, v in zip(df.columns, r):
            if isinstance(v, (float, np.floating)):
                cells.append("" if np.isnan(v) else fmt.get(col, "{:,.2f}").format(v))
            else:
                cells.append(str(v))
        lines.append("| " + " | ".join(cells) + " |")
    return "\n".join(lines)


def render_report(cfg, stats, stats_live, inst, yearly, port, pos) -> str:
    s = stats
    sl = stats_live or {}

    def row(label, key, fmt):
        a = fmt.format(s[key])
        b = fmt.format(sl[key]) if sl else "n/a"
        return f"| {label} | {a} | {b} |"
    open_at_end = inst[inst["open_position_at_end"] != 0][["instrument", "end", "open_position_at_end"]]
    lines = [
        "# Strategy 8: fast trend following (EWMAC 16/64)",
        "",
        f"Backtest {s['start']} to {s['end']} ({s['years']} years), {len(cfg['instruments'])} instruments, "
        f"capital ${cfg['capital_usd']:,.0f} (fixed), risk target {cfg['risk_target']:.0%}.",
        "",
        "## Portfolio",
        "",
        f"| metric | full history ({s['start']} to {s['end']}) | all {len(cfg['instruments'])} instruments live"
        + (f" ({sl['start']} to {sl['end']})" if sl else "") + " |",
        "|---|---|---|",
        row("Annual return (net of costs)", "annual_return_pct", "{:.1f}%"),
        row("Annual volatility (target 20%)", "annual_vol_pct", "{:.1f}%"),
        row("Sharpe ratio (net)", "sharpe", "{:.2f}"),
        row("Sharpe ratio (before costs)", "gross_sharpe", "{:.2f}"),
        row("Costs per year (% of capital)", "annual_costs_pct", "{:.2f}%"),
        row("Max drawdown (% of capital)", "max_drawdown_pct", "{:.1f}%"),
        row("Average drawdown", "avg_drawdown_pct", "{:.1f}%"),
        row("Monthly skew", "monthly_skew", "{:.2f}"),
        row("Best month", "best_month_pct", "{:.1f}%"),
        row("Worst month", "worst_month_pct", "{:.1f}%"),
        row("Months positive", "pct_months_positive", "{:.0f}%"),
        row("Average IDM", "avg_idm", "{:.2f}"),
        "",
        "Before 1998 only one to four instruments are live, each at a large weight, so the full-history "
        "drawdown mostly comes from the 1970s when corn traded alone.",
        "",
        "## Per instrument",
        "",
        _md_table(inst.drop(columns=["open_position_at_end"]), {
            "net_pnl_usd": "{:,.0f}", "costs_usd": "{:,.0f}", "annual_return_pct": "{:.2f}",
            "annual_vol_pct": "{:.2f}", "sharpe": "{:.2f}", "trades_per_year": "{:.1f}",
            "turnover_round_trips_per_year": "{:.1f}", "avg_abs_position": "{:.1f}",
            "avg_abs_forecast": "{:.1f}", "pct_time_long": "{:.0f}", "pct_time_short": "{:.0f}"}),
        "",
        "Average |forecast| should be close to 10 if the forecast scalar (4.1) fits these instruments.",
        "Instrument returns are contributions to the portfolio (with its weight and IDM), as % of total capital.",
        "",
        "## Yearly returns",
        "",
        _md_table(yearly.assign(costs_pct=100 * yearly["costs_pct"] / cfg["capital_usd"]),
                  {"return_pct": "{:.1f}", "costs_pct": "{:.2f}", "idm": "{:.2f}"}),
        "",
        "## Method",
        "",
        "* Forecast: EWMAC(16,64) on the back-adjusted settlement price, divided by daily price volatility "
        "(price x annual vol% / 16), x 4.1, capped at +/-20.",
        "* Volatility: 70% EWMA(32) of daily % returns + 30% of its 10-year average, annualised x16.",
        "* Position: forecast x capital x IDM x weight x 20% / (10 x point value x price x FX x vol%); "
        "buffer of 10% of the average position; trade only to the buffer edge; whole contracts.",
        "* Weights: equal across instruments that are live on the day. IDM from correlations of weekly "
        "subsystem returns up to the previous year end (negative floored at 0, capped at 2.5).",
        f"* Execution: decided on day t's settlement, traded at the next trading day's settlement "
        f"(lag {cfg['execution_lag_days']}). P&L = held contracts x settlement change x point value x FX.",
        f"* Costs (assumptions, config/costs.csv): half a tick of spread plus commission per contract; "
        f"rolls cost {cfg['roll_cost_multiplier']:.0f} x that per contract held.",
        "* Non-USD instruments converted with Datastream EUR/USD (latest rate on or before the day).",
        "",
        "## Caveats",
        "",
        "* CME Group data on WRDS ends around 3 April 2026, so ES, ZN, CL, GC and ZC stop there; positions "
        "still open then are listed below and earn nothing afterwards.",
        "* Costs are assumptions, not measured spreads (WRDS has no bid/ask for these contracts).",
        "* No margin or interest on cash is modelled.",
        "",
        _md_table(open_at_end) if len(open_at_end) else "_No positions open at data end._",
        "",
    ]
    return "\n".join(lines)
