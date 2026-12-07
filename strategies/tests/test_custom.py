"""Unit tests for the declarative custom strategy engine; all bars are synthetic."""
from __future__ import annotations

import unittest

import numpy as np
import pandas as pd

from carver.custom import condition_series, groups_series, indicator_series, _make_result
from carver.custom import validate_spec


def bars(close: list[float]) -> pd.DataFrame:
    values = np.asarray(close, dtype=float)
    return pd.DataFrame({
        "open": values, "high": values + 1, "low": values - 1, "close": values,
        "volume": np.arange(len(values), dtype=float) + 100,
    }, index=pd.bdate_range("2024-01-02", periods=len(values)))


def price(field: str = "close") -> dict:
    return {"type": "price", "field": field}


def constant(value: float) -> dict:
    return {"type": "constant", "value": value}


class CustomIndicatorTests(unittest.TestCase):
    def setUp(self):
        self.frame = bars([100 + i + np.sin(i) for i in range(80)])

    def test_whitelisted_indicators_produce_aligned_series(self):
        specs = [
            {"type": "SMA", "params": {"period": 5}},
            {"type": "EMA", "params": {"period": 5}},
            {"type": "EWMAC", "params": {"fast": 4, "slow": 8}},
            {"type": "RSI", "params": {"period": 5}},
            {"type": "MACD", "params": {"fast": 4, "slow": 8, "signal": 3}},
            {"type": "BOLLINGER", "params": {"period": 5, "multiplier": 2}, "component": "upper"},
            {"type": "ATR", "params": {"period": 5}},
            {"type": "DONCHIAN", "params": {"period": 5}, "component": "lower"},
            {"type": "ROC", "params": {"period": 5}},
            {"type": "MOMENTUM", "params": {"period": 5}},
            {"type": "ZSCORE", "params": {"period": 5}},
            {"type": "VOLUME", "params": {}},
        ]
        for spec in specs:
            with self.subTest(indicator=spec["type"]):
                result = indicator_series(self.frame, spec)
                self.assertEqual(len(result), len(self.frame))
                self.assertTrue(result.notna().any())

    def test_crosses_above_requires_prior_bar_below_or_equal(self):
        frame = bars([1, 2, 3, 2, 3])
        signal = condition_series(frame, {
            "left": price(), "right": constant(2), "operator": "CROSSES_ABOVE",
        })
        self.assertEqual(np.flatnonzero(signal.to_numpy()).tolist(), [2, 4])

    def test_groups_combine_conditions_and_groups(self):
        frame = bars([1, 2, 3, 4])
        above_two = {"left": price(), "right": constant(2), "operator": "GT"}
        below_four = {"left": price(), "right": constant(4), "operator": "LT"}
        grouped = groups_series(frame, [
            {"join": "AND", "conditions": [above_two, below_four]},
            {"join": "OR", "conditions": [{"left": price(), "right": constant(1), "operator": "LTE"}]},
        ], "OR")
        self.assertEqual(np.flatnonzero(grouped.to_numpy()).tolist(), [0, 2])

    def test_sma_20_50_template_has_valid_spy_sample_signals(self):
        close = 450 + np.arange(600) * 0.03 + 8 * np.sin(np.arange(600) / 35)
        frame = bars(close.tolist())
        fast = indicator_series(frame, {"type": "SMA", "params": {"period": 20}})
        slow = indicator_series(frame, {"type": "SMA", "params": {"period": 50}})
        crossover = condition_series(frame.assign(fast=fast, slow=slow), {
            "left": {"type": "indicator", "indicator": {"type": "SMA", "params": {"period": 20}}},
            "right": {"type": "indicator", "indicator": {"type": "SMA", "params": {"period": 50}}},
            "operator": "CROSSES_ABOVE",
        })
        self.assertTrue(np.isfinite(fast.dropna()).all())
        self.assertTrue(np.isfinite(slow.dropna()).all())
        self.assertGreater(int(crossover.sum()), 0)


class CustomBacktestTests(unittest.TestCase):
    def test_signal_at_close_fills_at_following_open(self):
        frame = bars([1, 3, 26, 30])
        frame["open"] = [1, 3, 25, 30]
        frame["high"] = frame["open"] + 1
        frame["low"] = frame["open"] - 1
        spec = {
            "universe": {"symbols": ["SPY"], "start": "2024-01-02", "end": "2024-01-05", "market": "stocks"},
            "entry": {
                "groupJoin": "OR",
                "long": [{"join": "AND", "conditions": [{"left": price(), "right": constant(2), "operator": "GT"}]}],
                "short": [],
            },
            "direction": "long",
            "exit": {"oppositeSignal": False, "groups": []},
            "position": {"mode": "fixed_units", "value": 1},
            "portfolio": {"startingCapital": 10000, "maxPositions": 1, "maxPositionPct": 100, "rebalance": "daily", "allowPyramiding": False},
            "costs": {"commissionPerTrade": 0, "slippageBps": 0, "contractMultiplier": 1},
        }
        result = _make_result(spec, {"SPY": frame.reset_index(names="date")})
        self.assertEqual(result["trades"][0]["entry_date"], "2024-01-04")
        self.assertEqual(result["trades"][0]["entry_price"], 25)
        self.assertEqual(result["trades"][0]["quantity"], 1)
        self.assertEqual(result["metrics"]["numberOfTrades"], 1)
        self.assertAlmostEqual(result["metrics"]["totalReturnPct"], 0.05, places=8)
        self.assertTrue({
            "totalReturnPct", "annualizedReturnPct", "annualizedVolPct", "sharpe", "sortino",
            "maxDrawdownPct", "maxDrawdownDurationDays", "calmar", "winRatePct",
            "profitFactor", "numberOfTrades", "averageTrade", "exposurePct", "skew",
        }.issubset(result["metrics"]))
        self.assertEqual(result["equityCurve"][-1]["equity"], 10005)
        self.assertTrue(result["yearlyReturns"])
        self.assertTrue(result["monthlyReturns"])
        self.assertEqual(len(result["priceChart"]["bars"]), 4)
        self.assertTrue(any("prior-day" in warning for warning in result["warnings"]))

    def test_python_validation_rejects_non_whitelisted_indicator(self):
        from datetime import date, timedelta

        end = date.today() - timedelta(days=1)
        start = end - timedelta(days=30)
        spec = {
            "version": 1,
            "universe": {"market": "stocks", "symbols": ["SPY"], "start": start.isoformat(), "end": end.isoformat(), "timeframe": "daily"},
            "direction": "long",
            "entry": {"groupJoin": "OR", "long": [{"join": "AND", "conditions": [{
                "left": {"type": "indicator", "indicator": {"type": "EXEC", "params": {}}},
                "operator": "GT", "right": constant(0),
            }]}], "short": []},
            "exit": {"oppositeSignal": True, "groups": [], "stopLossPct": None, "takeProfitPct": None, "trailingStopPct": None, "atrStop": None, "maxHoldingDays": None},
            "position": {"mode": "fixed_units", "value": 1, "annualVolTargetPct": 10},
            "portfolio": {"startingCapital": 10000, "maxPositions": 1, "maxPositionPct": 100, "rebalance": "daily", "allowPyramiding": False},
            "costs": {"commissionPerTrade": 0, "slippageBps": 0, "contractMultiplier": 1, "rollHandling": "yahoo_continuous"},
        }
        with self.assertRaisesRegex(ValueError, "unsupported indicator"):
            validate_spec(spec)

    def test_sizing_at_open_does_not_use_same_day_closes(self):
        template = {
            "universe": {"symbols": ["A", "B"], "start": "2024-01-02", "end": "2024-01-05", "market": "stocks"},
            "entry": {"groupJoin": "OR", "long": [{"join": "AND", "conditions": [{
                "left": price(), "right": constant(2), "operator": "GT",
            }]}], "short": []},
            "direction": "long",
            "exit": {"oppositeSignal": False, "groups": []},
            "position": {"mode": "percent_equity", "value": 10, "annualVolTargetPct": 10},
            "portfolio": {"startingCapital": 10000, "maxPositions": 2, "maxPositionPct": 100, "rebalance": "daily", "allowPyramiding": False},
            "costs": {"commissionPerTrade": 0, "slippageBps": 0, "contractMultiplier": 1},
        }
        a = bars([1, 3, 1, 1]).reset_index(names="date")
        a["open"] = [1, 3, 1, 1]
        a["high"] = [2, 4, 102, 2]
        a["low"] = [0, 2, 0, 0]
        changed_a = a.copy()
        changed_a.loc[2, "close"] = 101
        b = bars([1, 3, 100, 100]).reset_index(names="date")
        b["open"] = [1, 3, 100, 100]
        first = _make_result(template, {"A": a, "B": b})
        second = _make_result(template, {"A": changed_a, "B": b})
        first_b = next(trade["quantity"] for trade in first["trades"] if trade["symbol"] == "B")
        second_b = next(trade["quantity"] for trade in second["trades"] if trade["symbol"] == "B")
        self.assertEqual(first_b, second_b)

    def test_volatility_target_sizing_uses_only_prior_closes(self):
        spec = {
            "universe": {"symbols": ["SPY"], "start": "2024-01-02", "end": "2024-01-05", "market": "stocks"},
            "entry": {"groupJoin": "OR", "long": [{"join": "AND", "conditions": [{
                "left": price(), "right": constant(2), "operator": "GT",
            }]}], "short": []},
            "direction": "long",
            "exit": {"oppositeSignal": False, "groups": []},
            "position": {"mode": "volatility_targeting", "value": 1, "annualVolTargetPct": 10},
            "portfolio": {"startingCapital": 10000, "maxPositions": 1, "maxPositionPct": 100, "rebalance": "daily", "allowPyramiding": False},
            "costs": {"commissionPerTrade": 0, "slippageBps": 0, "contractMultiplier": 1},
        }
        first = bars([1, 3, 26, 30]).reset_index(names="date")
        first["open"] = [1, 3, 25, 30]
        changed_fill_day_close = first.copy()
        changed_fill_day_close.loc[2, "close"] = 101

        first_result = _make_result(spec, {"SPY": first})
        changed_result = _make_result(spec, {"SPY": changed_fill_day_close})
        self.assertEqual(first_result["trades"][0]["quantity"], changed_result["trades"][0]["quantity"])


if __name__ == "__main__":
    unittest.main()
