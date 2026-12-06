"""Performance statistics. Returns are daily P&L / fixed capital."""
from __future__ import annotations

import numpy as np
import pandas as pd


def _periods_per_year(dates: pd.Series) -> float:
    years = (dates.iloc[-1] - dates.iloc[0]).days / 365.25
    return len(dates) / years if years > 0 else 256.0


def portfolio_stats(port: pd.DataFrame) -> dict:
    r, dates = port["return"], port["date"]
    ppy = _periods_per_year(dates)
    monthly = pd.Series(r.values, index=dates).resample("ME").sum()
    ann_ret, ann_vol = r.mean() * ppy, r.std() * np.sqrt(ppy)
    gross = port["gross_return"].mean() * ppy
    return {
        "start": str(dates.iloc[0].date()), "end": str(dates.iloc[-1].date()),
        "years": round((dates.iloc[-1] - dates.iloc[0]).days / 365.25, 1),
        "annual_return_pct": 100 * ann_ret,
        "annual_vol_pct": 100 * ann_vol,
        "sharpe": ann_ret / ann_vol if ann_vol else np.nan,
        "gross_sharpe": gross / ann_vol if ann_vol else np.nan,
        "annual_costs_pct": 100 * (gross - ann_ret),
        "max_drawdown_pct": 100 * port["drawdown"].min(),
        "avg_drawdown_pct": 100 * port["drawdown"].mean(),
        "monthly_skew": float(monthly.skew()),
        "worst_month_pct": 100 * monthly.min(), "best_month_pct": 100 * monthly.max(),
        "pct_months_positive": 100 * float((monthly > 0).mean()),
        "avg_idm": float(port["idm"].mean()),
    }


def instrument_stats(pos: pd.DataFrame, capital: float) -> pd.DataFrame:
    out = []
    for code, g in pos.groupby("instrument", sort=False):
        live = g[g["weight"] > 0]
        if live.empty:
            continue
        ppy = _periods_per_year(live["date"])
        years = len(live) / ppy
        r = live["net_pnl_usd"] / capital
        avg_abs_pos = live["position_end"].abs().mean()
        traded = live["trade"].abs().sum()
        out.append({
            "instrument": code,
            "start": live["date"].iloc[0].date(), "end": live["date"].iloc[-1].date(),
            "net_pnl_usd": live["net_pnl_usd"].sum(),
            "annual_return_pct": 100 * r.mean() * ppy,
            "annual_vol_pct": 100 * r.std() * np.sqrt(ppy),
            "sharpe": (r.mean() * ppy) / (r.std() * np.sqrt(ppy)) if r.std() else np.nan,
            "costs_usd": (live["trade_cost_usd"] + live["roll_cost_usd"]).sum(),
            "trades_per_year": (live["trade"] != 0).sum() / years,
            # Carver-style turnover: round trips per year = contracts traded / (2 x average position)
            "turnover_round_trips_per_year": traded / (2 * avg_abs_pos) / years if avg_abs_pos else np.nan,
            "avg_abs_position": avg_abs_pos,
            "avg_abs_forecast": live["forecast"].abs().mean(),
            "pct_time_long": 100 * (live["position_end"] > 0).mean(),
            "pct_time_short": 100 * (live["position_end"] < 0).mean(),
            "rolls": int(live["is_roll_date"].sum()),
            "open_position_at_end": int(g["position_end"].iloc[-1]),
        })
    return pd.DataFrame(out)


def yearly_returns(port: pd.DataFrame) -> pd.DataFrame:
    y = port.groupby(port["date"].dt.year).agg(return_pct=("return", lambda r: 100 * r.sum()),
                                                costs_pct=("trade_cost_usd", "sum"),
                                                n_active=("n_active", "max"), idm=("idm", "mean"))
    return y.reset_index().rename(columns={"date": "year"})


def no_trade_warning(names: list[str], unit: str = "contract") -> list[str]:
    """Markets that never held a position: with this capital the target always rounds to zero,
    so returns, volatility and Sharpe ratio are zero or undefined for them."""
    if not names:
        return []
    return [f"No trades for {', '.join(names)}: with this capital and risk target the position always rounds to zero "
            f"(a single {unit} is more risk than the target allows). Add capital, pick the micro contract, or raise the risk target."]
