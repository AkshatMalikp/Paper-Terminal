"""Validated, declarative custom-strategy backtests using Yahoo daily bars only."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from concurrent.futures import ThreadPoolExecutor
import math
import re
from itertools import groupby
from typing import Any

import numpy as np
import pandas as pd

from . import yahoo

INDICATORS = {
    "SMA", "EMA", "EWMAC", "RSI", "MACD", "BOLLINGER", "ATR",
    "DONCHIAN", "ROC", "MOMENTUM", "ZSCORE", "VOLUME",
}
OPERATORS = {"CROSSES_ABOVE", "CROSSES_BELOW", "GT", "LT", "GTE", "LTE"}
PRICE_FIELDS = {"open", "high", "low", "close", "volume"}
MAX_SYMBOLS = 10
MAX_RANGE_DAYS = 3653


def _number(value: Any, label: str, minimum: float, maximum: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{label} must be a finite number")
    if not minimum <= value <= maximum:
        raise ValueError(f"{label} must be between {minimum:g} and {maximum:g}")
    return float(value)


def _group_valid(group: Any, label: str) -> None:
    if not isinstance(group, dict) or group.get("join") not in {"AND", "OR"}:
        raise ValueError(f"{label} must have an AND/OR join")
    conditions = group.get("conditions")
    if not isinstance(conditions, list) or not conditions:
        raise ValueError(f"{label} needs at least one condition")
    if len(conditions) > 20:
        raise ValueError(f"{label} supports at most 20 conditions")
    for condition in conditions:
        if not isinstance(condition, dict) or condition.get("operator") not in OPERATORS:
            raise ValueError(f"{label} contains an unsupported operator")
        for side in ("left", "right"):
            operand = condition.get(side)
            if not isinstance(operand, dict):
                raise ValueError(f"{label} contains an invalid operand")
            kind = operand.get("type")
            if kind == "price":
                if operand.get("field") not in PRICE_FIELDS:
                    raise ValueError(f"{label} contains an unsupported price field")
            elif kind == "constant":
                _number(operand.get("value"), "condition constant", -1e12, 1e12)
            elif kind == "indicator":
                spec = operand.get("indicator")
                if not isinstance(spec, dict) or spec.get("type") not in INDICATORS:
                    raise ValueError(f"{label} contains an unsupported indicator")
                params = spec.get("params", {})
                if not isinstance(params, dict):
                    raise ValueError(f"{label} indicator parameters must be an object")
                for key in ("period", "fast", "slow", "signal"):
                    if key in params and (isinstance(params[key], bool) or not isinstance(params[key], int) or not 2 <= params[key] <= 500):
                        raise ValueError(f"{label} {key} must be an integer from 2 to 500")
                if "multiplier" in params:
                    _number(params["multiplier"], f"{label} multiplier", 0.1, 10)
                component = spec.get("component", "value")
                supported_components = {
                    "MACD": {"value", "signal", "histogram"},
                    "BOLLINGER": {"value", "upper", "middle", "lower"},
                    "DONCHIAN": {"value", "upper", "middle", "lower"},
                }.get(spec["type"], {"value"})
                if component not in supported_components:
                    raise ValueError(f"{label} contains an unsupported indicator component")
                if spec["type"] in {"EWMAC", "MACD"} and params.get("fast", 16 if spec["type"] == "EWMAC" else 12) >= params.get("slow", 64 if spec["type"] == "EWMAC" else 26):
                    raise ValueError(f"{label} fast period must be shorter than slow period")
            else:
                raise ValueError(f"{label} contains an unsupported operand type")


def validate_spec(spec: Any) -> dict:
    if not isinstance(spec, dict) or spec.get("version") != 1:
        raise ValueError("Unsupported custom strategy spec")
    universe = spec.get("universe")
    if not isinstance(universe, dict) or universe.get("market") not in {"stocks", "futures"}:
        raise ValueError("Choose US stocks or Yahoo continuous futures")
    if universe.get("timeframe") != "daily":
        raise ValueError("Only daily Yahoo bars are supported")
    symbols = universe.get("symbols")
    if not isinstance(symbols, list) or not 1 <= len(symbols) <= MAX_SYMBOLS:
        raise ValueError("Choose between 1 and 10 symbols")
    if any(not isinstance(s, str) or not re.fullmatch(r"[A-Z0-9.^=-]{1,20}", s) for s in symbols):
        raise ValueError("Symbols must be valid Yahoo ticker symbols")
    if len(set(symbols)) != len(symbols):
        raise ValueError("Symbols must be unique")
    try:
        start, end = date.fromisoformat(universe["start"]), date.fromisoformat(universe["end"])
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError("Choose valid start and end dates") from exc
    today = datetime.now().date()
    if end <= start or end > today or (end - start).days > MAX_RANGE_DAYS:
        raise ValueError("Date range must be in the past and no longer than 10 years")
    if start < today - timedelta(days=MAX_RANGE_DAYS):
        raise ValueError("Start date must be within the last 10 years")
    if spec.get("direction") not in {"long", "short", "both"}:
        raise ValueError("Choose long, short, or both directions")
    entry = spec.get("entry")
    if not isinstance(entry, dict) or entry.get("groupJoin") not in {"AND", "OR"}:
        raise ValueError("Entry rules need an AND/OR group join")
    for side in ("long", "short"):
        groups = entry.get(side)
        if not isinstance(groups, list) or len(groups) > 10:
            raise ValueError(f"Entry {side} groups must be a list of at most 10 groups")
        for group in groups:
            _group_valid(group, f"{side} entry group")
    if spec["direction"] in {"long", "both"} and not entry.get("long"):
        raise ValueError("Add at least one long entry group")
    if spec["direction"] in {"short", "both"} and not entry.get("short"):
        raise ValueError("Add at least one short entry group")
    exit_rules = spec.get("exit")
    if not isinstance(exit_rules, dict):
        raise ValueError("Exit rules are required")
    if not isinstance(exit_rules.get("oppositeSignal"), bool):
        raise ValueError("oppositeSignal must be a boolean")
    groups = exit_rules.get("groups", [])
    if not isinstance(groups, list) or len(groups) > 10:
        raise ValueError("Exit groups must be a list of at most 10 groups")
    for group in groups:
        _group_valid(group, "exit group")
    for key in ("stopLossPct", "takeProfitPct", "trailingStopPct"):
        value = exit_rules.get(key)
        if value is not None:
            _number(value, key, 0.01, 100)
    if exit_rules.get("atrStop") is not None:
        _number(exit_rules["atrStop"], "ATR stop", 0.1, 20)
    if exit_rules.get("maxHoldingDays") is not None:
        value = exit_rules["maxHoldingDays"]
        if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 3650:
            raise ValueError("Maximum holding days must be from 1 to 3650")
    position = spec.get("position")
    if not isinstance(position, dict) or position.get("mode") not in {"fixed_units", "fixed_dollars", "percent_equity", "volatility_targeting"}:
        raise ValueError("Choose a supported position sizing method")
    _number(position.get("value"), "position size", 0.01, 1e9)
    _number(position.get("annualVolTargetPct", 10), "annual volatility target", 0.1, 100)
    portfolio = spec.get("portfolio")
    if not isinstance(portfolio, dict):
        raise ValueError("Portfolio settings are required")
    _number(portfolio.get("startingCapital"), "starting capital", 100, 1e9)
    if isinstance(portfolio.get("maxPositions"), bool) or not isinstance(portfolio.get("maxPositions"), int) or not 1 <= portfolio["maxPositions"] <= MAX_SYMBOLS:
        raise ValueError("Maximum positions must be from 1 to 10")
    _number(portfolio.get("maxPositionPct"), "maximum position percent", 1, 100)
    if portfolio.get("rebalance") not in {"daily", "weekly"} or not isinstance(portfolio.get("allowPyramiding"), bool):
        raise ValueError("Invalid portfolio settings")
    costs = spec.get("costs")
    if not isinstance(costs, dict):
        raise ValueError("Cost settings are required")
    _number(costs.get("commissionPerTrade"), "commission per trade", 0, 10000)
    _number(costs.get("slippageBps"), "slippage bps", 0, 1000)
    _number(costs.get("contractMultiplier"), "contract multiplier", 0.0001, 1e7)
    if costs.get("rollHandling") != "yahoo_continuous":
        raise ValueError("Futures must use Yahoo continuous-symbol roll handling")
    return spec


def indicator_series(frame: pd.DataFrame, spec: dict) -> pd.Series:
    """Evaluate one whitelisted indicator; no expression or code evaluation is used."""
    kind, p = spec["type"], spec.get("params", {})
    period = int(p.get("period", 20))
    close, high, low = frame["close"], frame["high"], frame["low"]
    if kind == "SMA":
        return close.rolling(period, min_periods=period).mean()
    if kind == "EMA":
        return close.ewm(span=period, adjust=False, min_periods=period).mean()
    if kind == "EWMAC":
        fast, slow = int(p.get("fast", 16)), int(p.get("slow", 64))
        return close.ewm(span=fast, adjust=False, min_periods=fast).mean() - close.ewm(span=slow, adjust=False, min_periods=slow).mean()
    if kind == "RSI":
        delta = close.diff()
        gain = delta.clip(lower=0).ewm(alpha=1 / period, adjust=False, min_periods=period).mean()
        loss = (-delta.clip(upper=0)).ewm(alpha=1 / period, adjust=False, min_periods=period).mean()
        value = 100 - 100 / (1 + gain / loss.replace(0, np.nan))
        value = value.mask((loss == 0) & (gain > 0), 100).mask((gain == 0) & (loss > 0), 0)
        return value
    if kind == "MACD":
        fast, slow = int(p.get("fast", 12)), int(p.get("slow", 26))
        line = close.ewm(span=fast, adjust=False, min_periods=fast).mean() - close.ewm(span=slow, adjust=False, min_periods=slow).mean()
        signal = line.ewm(span=int(p.get("signal", 9)), adjust=False, min_periods=int(p.get("signal", 9))).mean()
        component = spec.get("component", "value")
        return signal if component == "signal" else line - signal if component == "histogram" else line
    if kind == "BOLLINGER":
        middle = close.rolling(period, min_periods=period).mean()
        width = close.rolling(period, min_periods=period).std(ddof=0) * float(p.get("multiplier", 2))
        component = spec.get("component", "value")
        return middle + width if component == "upper" else middle - width if component == "lower" else middle
    if kind == "ATR":
        previous = close.shift(1)
        true_range = pd.concat([high - low, (high - previous).abs(), (low - previous).abs()], axis=1).max(axis=1)
        return true_range.ewm(alpha=1 / period, adjust=False, min_periods=period).mean()
    if kind == "DONCHIAN":
        upper = high.rolling(period, min_periods=period).max().shift(1)
        lower = low.rolling(period, min_periods=period).min().shift(1)
        component = spec.get("component", "value")
        return upper if component == "upper" else lower if component == "lower" else (upper + lower) / 2
    if kind == "ROC":
        return close.pct_change(period) * 100
    if kind == "MOMENTUM":
        return close - close.shift(period)
    if kind == "ZSCORE":
        mean = close.rolling(period, min_periods=period).mean()
        std = close.rolling(period, min_periods=period).std(ddof=0)
        return (close - mean) / std.replace(0, np.nan)
    if kind == "VOLUME":
        return frame["volume"]
    raise ValueError(f"Unsupported indicator: {kind}")


def operand_series(frame: pd.DataFrame, operand: dict) -> pd.Series:
    if operand["type"] == "price":
        return frame[operand["field"]]
    if operand["type"] == "constant":
        return pd.Series(float(operand["value"]), index=frame.index)
    return indicator_series(frame, operand["indicator"])


def condition_series(frame: pd.DataFrame, condition: dict) -> pd.Series:
    left, right = operand_series(frame, condition["left"]), operand_series(frame, condition["right"])
    operator = condition["operator"]
    if operator == "CROSSES_ABOVE":
        return (left > right) & (left.shift(1) <= right.shift(1))
    if operator == "CROSSES_BELOW":
        return (left < right) & (left.shift(1) >= right.shift(1))
    if operator == "GT":
        return left > right
    if operator == "LT":
        return left < right
    if operator == "GTE":
        return left >= right
    return left <= right


def groups_series(frame: pd.DataFrame, groups: list[dict], join: str) -> pd.Series:
    if not groups:
        return pd.Series(False, index=frame.index)
    hits = []
    for group in groups:
        conditions = [condition_series(frame, c).fillna(False) for c in group["conditions"]]
        matrix = pd.concat(conditions, axis=1)
        hits.append(matrix.all(axis=1) if group["join"] == "AND" else matrix.any(axis=1))
    return pd.concat(hits, axis=1).all(axis=1) if join == "AND" else pd.concat(hits, axis=1).any(axis=1)


def _json_safe(value: Any) -> Any:
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    if isinstance(value, (pd.Timestamp,)):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating, float)):
        number = float(value)
        return number if math.isfinite(number) else None
    if isinstance(value, np.bool_):
        return bool(value)
    return value


def _load_daily(symbol: str) -> pd.DataFrame:
    bars = yahoo.chart(symbol, "1d", "10y", timeout=10)
    frame = bars.rename_axis("date").reset_index()
    frame["date"] = pd.to_datetime(frame["date"]).dt.tz_localize(None).dt.normalize()
    frame = frame.dropna(subset=["open", "high", "low", "close"]).drop_duplicates("date").sort_values("date")
    return frame.reset_index(drop=True)


@dataclass
class Position:
    symbol: str
    qty: float
    average_entry: float
    entry_date: pd.Timestamp
    days_held: int
    high_water: float
    low_water: float
    fees_paid: float


def _exit_fill(frame: pd.DataFrame, i: int, pos: Position, spec: dict, atr: float | None) -> float | None:
    row = frame.iloc[i]
    direction = 1 if pos.qty > 0 else -1
    exit_rules = spec["exit"]
    levels: list[float] = []
    if exit_rules.get("stopLossPct") is not None:
        pct = exit_rules["stopLossPct"] / 100
        levels.append(pos.average_entry - abs(pos.average_entry) * pct if direction > 0 else pos.average_entry + abs(pos.average_entry) * pct)
    if exit_rules.get("trailingStopPct") is not None:
        pct = exit_rules["trailingStopPct"] / 100
        levels.append(pos.high_water - abs(pos.high_water) * pct if direction > 0 else pos.low_water + abs(pos.low_water) * pct)
    if exit_rules.get("atrStop") is not None and atr is not None and math.isfinite(atr):
        amount = atr * exit_rules["atrStop"]
        levels.append(pos.average_entry - amount if direction > 0 else pos.average_entry + amount)
    if pos.days_held >= (exit_rules.get("maxHoldingDays") or 10**9):
        return float(row["open"])
    stop = (max(levels) if direction > 0 else min(levels)) if levels else None
    take = None
    if exit_rules.get("takeProfitPct") is not None:
        pct = exit_rules["takeProfitPct"] / 100
        take = pos.average_entry + abs(pos.average_entry) * pct if direction > 0 else pos.average_entry - abs(pos.average_entry) * pct
    if direction > 0:
        if stop is not None and row["open"] <= stop:
            return float(row["open"])
        if take is not None and row["open"] >= take:
            return float(row["open"])
        if stop is not None and row["low"] <= stop:
            return stop
        if take is not None and row["high"] >= take:
            return take
    else:
        if stop is not None and row["open"] >= stop:
            return float(row["open"])
        if take is not None and row["open"] <= take:
            return float(row["open"])
        if stop is not None and row["high"] >= stop:
            return stop
        if take is not None and row["low"] <= take:
            return take
    return None


def _make_result(spec: dict, frames: dict[str, pd.DataFrame]) -> dict:
    capital = float(spec["portfolio"]["startingCapital"])
    multiplier = float(spec["costs"]["contractMultiplier"])
    commission = float(spec["costs"]["commissionPerTrade"])
    slippage = float(spec["costs"]["slippageBps"]) / 10000
    start, end = spec["universe"]["start"], spec["universe"]["end"]
    dates = sorted(set().union(*(set(f["date"]) for f in frames.values())))
    dates = [d for d in dates if start <= d.strftime("%Y-%m-%d") <= end and d.date() < datetime.now().date()]
    if len(dates) < 3:
        raise ValueError("Yahoo returned fewer than three completed daily bars in the selected date range")
    indexed = {s: f.set_index("date") for s, f in frames.items()}
    signals: dict[str, dict[str, pd.Series]] = {}
    for symbol, frame in indexed.items():
        frame["atr_for_stop"] = indicator_series(frame, {"type": "ATR", "params": {"period": 14}})
        entry = spec["entry"]
        signals[symbol] = {
            "long": groups_series(frame, entry["long"], entry["groupJoin"]) if spec["direction"] in {"long", "both"} else pd.Series(False, index=frame.index),
            "short": groups_series(frame, entry["short"], entry["groupJoin"]) if spec["direction"] in {"short", "both"} else pd.Series(False, index=frame.index),
            "exit": groups_series(frame, spec["exit"]["groups"], "OR") if spec["exit"]["groups"] else pd.Series(False, index=frame.index),
        }

    positions: dict[str, Position] = {}
    cash, records, trade_rows, exposure_days = capital, [], [], 0

    def transaction(row: pd.Series, order_side: int) -> float:
        fill = float(row["open"]) * (1 + order_side * slippage)
        return fill

    def close_position(symbol: str, fill: float, when: pd.Timestamp, reason: str) -> None:
        nonlocal cash
        pos = positions.pop(symbol)
        order_side = -1 if pos.qty > 0 else 1
        actual = fill * (1 + order_side * slippage)
        pnl = (actual - pos.average_entry) * pos.qty * multiplier - commission
        cash += pnl
        trade_rows.append({
            "symbol": symbol, "side": "long" if pos.qty > 0 else "short",
            "quantity": abs(pos.qty),
            "entry_date": pos.entry_date.strftime("%Y-%m-%d"), "exit_date": when.strftime("%Y-%m-%d"),
            "entry_price": round(pos.average_entry, 6), "exit_price": round(actual, 6),
            "pnl": round(pnl - pos.fees_paid, 2), "holding_days": pos.days_held, "exit_reason": reason,
        })

    for day_index, day in enumerate(dates):
        iso_week = day.isocalendar()[:2]
        rebalance_now = spec["portfolio"]["rebalance"] == "daily" or day_index == 0 or dates[day_index - 1].isocalendar()[:2] != iso_week
        for symbol, frame in indexed.items():
            if day not in frame.index:
                continue
            row = frame.loc[day]
            i = frame.index.get_loc(day)
            if isinstance(i, slice):
                i = i.stop - 1
            signal_index = i - 1
            pos = positions.get(symbol)
            long_signal = signal_index >= 0 and bool(signals[symbol]["long"].iloc[signal_index])
            short_signal = signal_index >= 0 and bool(signals[symbol]["short"].iloc[signal_index])
            exit_signal = signal_index >= 0 and bool(signals[symbol]["exit"].iloc[signal_index])
            atr = float(frame["atr_for_stop"].iloc[signal_index]) if signal_index >= 0 and pd.notna(frame["atr_for_stop"].iloc[signal_index]) else None
            if pos is not None:
                pos.days_held += 1
                stop_fill = _exit_fill(frame, i, pos, spec, atr)
                opposite = spec["exit"]["oppositeSignal"] and ((pos.qty > 0 and short_signal) or (pos.qty < 0 and long_signal))
                custom_exit = exit_signal
                if stop_fill is not None:
                    close_position(symbol, stop_fill, day, "stop")
                    pos = None
                elif rebalance_now and (opposite or custom_exit):
                    close_position(symbol, float(row["open"]), day, "opposite signal" if opposite else "exit rule")
                    pos = None
                else:
                    pos.high_water = max(pos.high_water, float(row["high"]))
                    pos.low_water = min(pos.low_water, float(row["low"]))

            existing = positions.get(symbol)
            signal_direction = 1 if long_signal else -1 if short_signal else 0
            same_direction_pyramid = (
                existing is not None and spec["portfolio"]["allowPyramiding"]
                and signal_direction != 0 and math.copysign(1, existing.qty) == signal_direction
            )
            can_open = existing is None and len(positions) < spec["portfolio"]["maxPositions"]
            if rebalance_now and long_signal != short_signal and (can_open or same_direction_pyramid):
                direction = signal_direction
                open_price = float(row["open"])
                unit_notional = max(abs(open_price * multiplier), 1.0)
                current_equity = cash
                for held_symbol, held_position in positions.items():
                    held_frame = indexed[held_symbol]
                    available = held_frame.loc[:day]
                    if not available.empty:
                        mark = float(available.iloc[-1]["open"] if available.index[-1] == day else available.iloc[-1]["close"])
                        current_equity += (mark - held_position.average_entry) * held_position.qty * multiplier
                current_equity = max(0.0, current_equity)
                sizing = spec["position"]
                if sizing["mode"] == "fixed_units":
                    quantity = float(sizing["value"])
                elif sizing["mode"] == "fixed_dollars":
                    quantity = float(sizing["value"]) / unit_notional
                elif sizing["mode"] == "percent_equity":
                    quantity = current_equity * float(sizing["value"]) / 100 / unit_notional
                else:
                    recent = frame["close"].pct_change().iloc[:i].tail(21).dropna()
                    annual_vol = float(recent.std(ddof=1) * math.sqrt(252)) if len(recent) > 1 else 0
                    target_vol = float(sizing.get("annualVolTargetPct", 10)) / 100
                    quantity = current_equity * target_vol / (max(annual_vol, 0.01) * unit_notional)
                max_notional = current_equity * float(spec["portfolio"]["maxPositionPct"]) / 100
                existing_notional = abs(existing.qty) * unit_notional if existing else 0
                available_notional = max(0, max_notional - existing_notional)
                quantity = min(quantity, available_notional / unit_notional)
                if spec["universe"]["market"] == "futures":
                    quantity = float(math.floor(quantity))
                if quantity > 0:
                    signed_qty = direction * quantity
                    fill = transaction(row, direction)
                    cash -= commission
                    if existing:
                        total = abs(existing.qty) + quantity
                        existing.average_entry = (existing.average_entry * abs(existing.qty) + fill * quantity) / total
                        existing.qty += signed_qty
                        existing.high_water = max(existing.high_water, fill)
                        existing.low_water = min(existing.low_water, fill)
                        existing.fees_paid += commission
                    else:
                        positions[symbol] = Position(symbol, signed_qty, fill, day, 0, fill, fill, commission)

            if symbol in positions:
                exposure_days += 1
        marked = cash + sum(
            (float(indexed[s].loc[day, "close"]) - p.average_entry) * p.qty * multiplier
            for s, p in positions.items() if day in indexed[s].index
        )
        if day_index == len(dates) - 1:
            for symbol in list(positions):
                if day in indexed[symbol].index:
                    close_position(symbol, float(indexed[symbol].loc[day, "close"]), day, "end of test")
            marked = cash
        records.append({"date": day.strftime("%Y-%m-%d"), "equity": marked})

    result_frame = pd.DataFrame(records)
    result_frame["return"] = result_frame["equity"].pct_change().fillna(result_frame["equity"].iloc[0] / capital - 1)
    peaks = result_frame["equity"].cummax()
    result_frame["drawdown"] = result_frame["equity"] / peaks - 1
    drawdown_runs = result_frame["drawdown"] < 0
    max_duration = max((sum(1 for _ in group) for value, group in groupby(drawdown_runs.tolist()) if value), default=0)
    returns = result_frame["return"]
    daily_vol = float(returns.std(ddof=1)) if len(returns) > 1 else 0.0
    elapsed_years = (pd.Timestamp(result_frame["date"].iloc[-1]) - pd.Timestamp(result_frame["date"].iloc[0])).days / 365.25
    years = max(elapsed_years, 1 / 252)
    final_equity = float(result_frame["equity"].iloc[-1])
    total_return = final_equity / capital - 1
    annual_return = (final_equity / capital) ** (1 / years) - 1 if final_equity > 0 else -1.0
    annual_vol = daily_vol * math.sqrt(252)
    downside_deviation = float(np.sqrt(np.mean(np.minimum(returns.to_numpy(), 0.0) ** 2)))
    max_dd = float(result_frame["drawdown"].min())
    wins = [t["pnl"] for t in trade_rows if t["pnl"] > 0]
    losses = [t["pnl"] for t in trade_rows if t["pnl"] < 0]
    periods = pd.to_datetime(result_frame["date"])
    monthly_returns = (1 + returns).groupby(periods.dt.strftime("%Y-%m")).prod() - 1
    yearly_returns = (1 + returns).groupby(periods.dt.year).prod() - 1
    first_symbol = spec["universe"]["symbols"][0]
    price_frame = indexed[first_symbol]
    selected_price = price_frame.loc[
        (price_frame.index >= pd.Timestamp(start))
        & (price_frame.index <= pd.Timestamp(end))
        & (price_frame.index.date < datetime.now().date())
    ]
    if selected_price.empty:
        raise ValueError(f"Yahoo has no {first_symbol} bars in the selected date range")
    benchmark_start = float(selected_price["close"].iloc[0])
    benchmark = {d.strftime("%Y-%m-%d"): capital * float(price_frame.loc[d, "close"]) / benchmark_start for d in selected_price.index}
    markers = []
    for trade in trade_rows:
        if trade["symbol"] == first_symbol:
            markers.extend([
                {"time": trade["entry_date"], "position": "belowBar" if trade["side"] == "long" else "aboveBar", "color": "#34d399" if trade["side"] == "long" else "#fb7185", "shape": "arrowUp" if trade["side"] == "long" else "arrowDown", "text": "Entry"},
                {"time": trade["exit_date"], "position": "aboveBar" if trade["side"] == "long" else "belowBar", "color": "#f0b90b", "shape": "circle", "text": "Exit"},
            ])
    markers.sort(key=lambda marker: marker["time"])
    price_chart = [
        {"date": d.strftime("%Y-%m-%d"), "open": float(r["open"]), "high": float(r["high"]), "low": float(r["low"]), "close": float(r["close"])}
        for d, r in selected_price.iterrows()
    ]
    return _json_safe({
        "metrics": {
            "totalReturnPct": total_return * 100, "annualizedReturnPct": annual_return * 100,
            "annualizedVolPct": annual_vol * 100,
            "sharpe": float(returns.mean() * math.sqrt(252) / daily_vol) if daily_vol else None,
            "sortino": float(returns.mean() * math.sqrt(252) / downside_deviation) if downside_deviation else None,
            "maxDrawdownPct": max_dd * 100, "maxDrawdownDurationDays": max_duration,
            "calmar": annual_return / abs(max_dd) if max_dd else None,
            "winRatePct": len(wins) / len(trade_rows) * 100 if trade_rows else 0,
            "profitFactor": sum(wins) / abs(sum(losses)) if losses else None,
            "numberOfTrades": len(trade_rows), "averageTrade": float(np.mean([t["pnl"] for t in trade_rows])) if trade_rows else 0,
            "exposurePct": exposure_days / max(1, len(dates) * len(frames)) * 100,
            "skew": float(returns.skew()) if len(returns) > 2 else None,
        },
        "equityCurve": [
            {"date": r.date, "equity": r.equity, "benchmark": benchmark.get(r.date), "drawdownPct": r.drawdown * 100}
            for r in result_frame.itertuples()
        ],
        "priceChart": {"symbol": first_symbol, "bars": price_chart, "markers": markers},
        "trades": trade_rows,
        "yearlyReturns": [{"period": int(i), "returnPct": float(r) * 100} for i, r in yearly_returns.items()],
        "monthlyReturns": [{"period": str(i), "returnPct": float(r) * 100} for i, r in monthly_returns.items()],
        "warnings": [
            "Signals use completed prior-day data and orders execute at the next daily open; no same-bar look-ahead.",
            "Yahoo Finance daily data is unofficial, delayed, may be adjusted or incomplete, and futures continuous-contract roll methodology is not controlled by Paper Terminal.",
            "Past results do not guarantee future returns.",
        ],
        "data": {"source": "Yahoo Finance daily bars", "start": start, "end": end},
    })


def backtest(params: dict) -> dict:
    spec = validate_spec(params.get("spec"))
    symbols = spec["universe"]["symbols"]
    with ThreadPoolExecutor(max_workers=min(5, len(symbols))) as pool:
        frames = dict(zip(symbols, pool.map(_load_daily, symbols)))
    return _make_result(spec, frames)

