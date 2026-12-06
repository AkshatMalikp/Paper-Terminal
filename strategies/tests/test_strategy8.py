"""Sanity tests on synthetic data (no WRDS data needed).

    cd strategies && python3 -m unittest discover tests
"""
from __future__ import annotations

import unittest

import numpy as np
import pandas as pd

from carver.backtest import prepare_instrument, run_backtest
from carver.data import load_config


def synthetic(code: str, n: int = 1500, seed: int = 0, roll_every: int = 60) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    dates = pd.bdate_range("2000-01-03", periods=n)
    trend = np.sin(np.arange(n) / 120) * 0.002
    rets = trend + rng.normal(0, 0.01, n)
    price = 100 * np.exp(np.cumsum(rets))
    change = np.r_[np.nan, np.diff(price)]
    return pd.DataFrame({
        "date": dates, "instrument": code, "price": price, "adjusted_price": price,
        "price_change": change, "multiplier": 50.0, "tick_size": 0.25, "fx": 1.0,
        "dsmnem": "X", "is_roll_date": (np.arange(n) % roll_every) == roll_every - 1,
    })


COSTS = pd.Series({"commission_per_contract": 2.5, "half_spread_ticks": 0.5})


class Strategy8Tests(unittest.TestCase):
    def setUp(self):
        self.cfg = load_config("strategy8")
        self.cfg["vol_long_run_days"] = 500

    def _run(self, data: dict[str, pd.DataFrame]):
        prep = {c: prepare_instrument(d, self.cfg, COSTS) for c, d in data.items()}
        return run_backtest(prep, self.cfg)

    def test_no_lookahead(self):
        """Changing prices after a cut-off must not change any decision made before it."""
        a, b = synthetic("A", seed=1), synthetic("B", seed=2)
        pos1, _ = self._run({"A": a, "B": b})
        cut = a["date"].iloc[1000]
        a2, b2 = a.copy(), b.copy()
        for d in (a2, b2):
            late = d["date"] > cut
            d.loc[late, ["price", "adjusted_price"]] *= 1.5
            d["price_change"] = d["adjusted_price"].diff()
        pos2, _ = self._run({"A": a2, "B": b2})
        cols = ["forecast", "optimal_position", "position_end", "trade"]
        early1 = pos1[pos1["date"] <= cut].set_index(["date", "instrument"])[cols]
        early2 = pos2[pos2["date"] <= cut].set_index(["date", "instrument"])[cols]
        # IDM for a year uses only data up to the previous year end, so everything up to the
        # cut-off must be identical.
        pd.testing.assert_frame_equal(early1, early2)

    def test_execution_lag_and_buffer(self):
        pos, _ = self._run({"A": synthetic("A", seed=3)})
        g = pos[pos["instrument"] == "A"].reset_index(drop=True)
        # Trades fill at the next row: position_end(t) = decision made at t-1.
        decided = g["position_end"].shift(-1)  # what is filled tomorrow
        prev_end = g["position_end"]
        live = g["optimal_position"].notna() & decided.notna()
        target_ok = (decided[live] >= g.loc[live, "buffer_lower"]) & (decided[live] <= g.loc[live, "buffer_upper"])
        unchanged = decided[live] == prev_end[live]
        self.assertTrue((target_ok | unchanged).all(), "decisions must land in the buffer or not trade")
        # Whole contracts only.
        self.assertTrue((g["position_end"] == g["position_end"].round()).all())

    def test_pnl_uses_position_held(self):
        pos, port = self._run({"A": synthetic("A", seed=4)})
        expected = (pos["position_held"] * pos["price_change"] * pos["multiplier"] * pos["fx"]).sum()
        self.assertAlmostEqual(pos["pnl_usd"].sum(), expected, places=6)
        self.assertAlmostEqual(port["net_pnl_usd"].sum(), pos["net_pnl_usd"].sum(), places=6)

    def test_roll_costs_charged_on_roll_dates_only(self):
        pos, _ = self._run({"A": synthetic("A", seed=5)})
        self.assertTrue((pos.loc[~pos["is_roll_date"], "roll_cost_usd"] == 0).all())
        self.assertTrue((pos.loc[pos["is_roll_date"] & (pos["position_end"] != 0), "roll_cost_usd"] > 0).all())


if __name__ == "__main__":
    unittest.main()
