"use client";

import {
  AreaSeries, CandlestickSeries, ColorType, LineSeries, createChart, createSeriesMarkers,
  type Time,
} from "lightweight-charts";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  deleteCustomStrategy, duplicateCustomStrategy, runCustomBacktest, saveCustomStrategy,
  type CustomBacktestResult,
} from "@/app/actions/custom-strategies";
import { usd } from "@/components/market/format";
import {
  type CustomCondition, type CustomOperand, type CustomRuleGroup, type CustomStrategySpec,
  customStrategySpecSchema, INDICATOR_OPTIONS,
} from "@/lib/custom-strategy/spec";

interface SavedStrategy {
  id: string;
  name: string;
  description: string;
  spec: CustomStrategySpec;
  lastBacktestSummary: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

type TemplateId = "sma" | "rsi" | "donchian" | "ewmac";
type RuleSide = "long" | "short";
type IndicatorSpec = Extract<CustomOperand, { type: "indicator" }>["indicator"];

const today = () => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
};

function defaultSpec(market: "stocks" | "futures" = "stocks", symbol?: string): CustomStrategySpec {
  const end = today();
  const startDate = new Date(`${end}T00:00:00Z`);
  startDate.setUTCFullYear(startDate.getUTCFullYear() - 1);
  return {
    version: 1,
    universe: {
      market, symbols: [symbol ?? (market === "stocks" ? "SPY" : "ES=F")],
      start: startDate.toISOString().slice(0, 10), end, timeframe: "daily",
    },
    direction: "both",
    entry: { groupJoin: "OR", long: [], short: [] },
    exit: {
      oppositeSignal: true, groups: [], stopLossPct: null, takeProfitPct: null,
      trailingStopPct: null, atrStop: null, maxHoldingDays: null,
    },
    position: { mode: "percent_equity", value: 10, annualVolTargetPct: 10 },
    portfolio: {
      startingCapital: 100_000, maxPositions: 5, maxPositionPct: 20,
      rebalance: "daily", allowPyramiding: false,
    },
    costs: {
      commissionPerTrade: 0, slippageBps: 5,
      contractMultiplier: market === "futures" ? 50 : 1, rollHandling: "yahoo_continuous",
    },
  };
}

function indicator(type: IndicatorSpec["type"], params: IndicatorSpec["params"], component?: IndicatorSpec["component"]): CustomOperand {
  return {
    type: "indicator",
    indicator: { type, params, ...(component ? { component } : {}) },
  };
}

function condition(left: CustomOperand, operator: CustomCondition["operator"], right: CustomOperand): CustomCondition {
  return { left, operator, right };
}

function group(rule: CustomCondition): CustomRuleGroup {
  return { join: "AND", conditions: [rule] };
}

function applyTemplate(id: TemplateId, market: "stocks" | "futures", symbol: string, start: string, end: string): CustomStrategySpec {
  const spec = defaultSpec(market, symbol);
  spec.universe.start = start;
  spec.universe.end = end;
  const close: CustomOperand = { type: "price", field: "close" };
  const zero = { type: "constant", value: 0 } as const;
  if (id === "sma") {
    const fast = indicator("SMA", { period: 20 });
    const slow = indicator("SMA", { period: 50 });
    spec.entry.long = [group(condition(fast, "CROSSES_ABOVE", slow))];
    spec.entry.short = [group(condition(fast, "CROSSES_BELOW", slow))];
    spec.exit.oppositeSignal = true;
  } else if (id === "rsi") {
    const rsi = indicator("RSI", { period: 14 });
    spec.entry.long = [group(condition(rsi, "LT", { type: "constant", value: 30 }))];
    spec.entry.short = [group(condition(rsi, "GT", { type: "constant", value: 70 }))];
    spec.exit.groups = [
      group(condition(rsi, "CROSSES_ABOVE", { type: "constant", value: 50 })),
      group(condition(rsi, "CROSSES_BELOW", { type: "constant", value: 50 })),
    ];
  } else if (id === "donchian") {
    spec.entry.long = [group(condition(close, "CROSSES_ABOVE", indicator("DONCHIAN", { period: 20 }, "upper")))];
    spec.entry.short = [group(condition(close, "CROSSES_BELOW", indicator("DONCHIAN", { period: 20 }, "lower")))];
    spec.exit.maxHoldingDays = 30;
  } else {
    const ewmac = indicator("EWMAC", { fast: 16, slow: 64 });
    spec.entry.long = [group(condition(ewmac, "GT", zero))];
    spec.entry.short = [group(condition(ewmac, "LT", zero))];
  }
  return spec;
}

function newCondition(): CustomCondition {
  return condition({ type: "price", field: "close" }, "CROSSES_ABOVE", indicator("SMA", { period: 20 }));
}

function newGroup(): CustomRuleGroup {
  return { join: "AND", conditions: [newCondition()] };
}

function defaultIndicator(type: (typeof INDICATOR_OPTIONS)[number]) {
  if (type === "EWMAC") return indicator(type, { fast: 16, slow: 64 });
  if (type === "MACD") return indicator(type, { fast: 12, slow: 26, signal: 9 });
  if (type === "BOLLINGER") return indicator(type, { period: 20, multiplier: 2 });
  if (type === "VOLUME") return indicator(type, {});
  return indicator(type, { period: type === "RSI" ? 14 : 20 });
}

function updateIndicator(operand: Extract<CustomOperand, { type: "indicator" }>, change: Record<string, unknown>): CustomOperand {
  return { ...operand, indicator: { ...operand.indicator, ...change } as IndicatorSpec };
}

function OperandEditor({ value, onChange }: { value: CustomOperand; onChange: (value: CustomOperand) => void }) {
  const fastDefault = value.type === "indicator" && value.indicator.type === "EWMAC" ? 16 : 12;
  const slowDefault = value.type === "indicator" && value.indicator.type === "EWMAC" ? 64 : 26;
  return (
    <div className="min-w-0 space-y-1">
      <select
        value={value.type}
        onChange={(event) => {
          if (event.target.value === "price") onChange({ type: "price", field: "close" });
          else if (event.target.value === "constant") onChange({ type: "constant", value: 0 });
          else onChange(defaultIndicator("SMA") as Extract<CustomOperand, { type: "indicator" }>);
        }}
        className="glass-input w-full rounded-lg px-2 py-1.5 text-xs text-white"
      >
        <option value="price">Price / volume</option>
        <option value="indicator">Indicator</option>
        <option value="constant">Constant</option>
      </select>
      {value.type === "price" && (
        <select value={value.field} onChange={(event) => onChange({ ...value, field: event.target.value as typeof value.field })} className="glass-input w-full rounded-lg px-2 py-1.5 text-xs text-white">
          {(["close", "open", "high", "low", "volume"] as const).map((field) => <option key={field} value={field}>{field}</option>)}
        </select>
      )}
      {value.type === "constant" && (
        <input type="number" step="any" value={value.value} onChange={(event) => onChange({ ...value, value: Number(event.target.value) })} className="glass-input w-full rounded-lg px-2 py-1.5 font-mono text-xs text-white" />
      )}
      {value.type === "indicator" && (
        <div className="grid grid-cols-2 gap-1">
          <select
            value={value.indicator.type}
            onChange={(event) => onChange(defaultIndicator(event.target.value as (typeof INDICATOR_OPTIONS)[number]) as Extract<CustomOperand, { type: "indicator" }>)}
            className="glass-input col-span-2 rounded-lg px-2 py-1.5 text-xs text-white"
          >
            {INDICATOR_OPTIONS.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          {value.indicator.type === "EWMAC" || value.indicator.type === "MACD" ? (
            <>
              <NumberParam label="Fast" value={value.indicator.params.fast ?? fastDefault} onChange={(fast) => onChange(updateIndicator(value, { params: { ...value.indicator.params, fast } }))} />
              <NumberParam label="Slow" value={value.indicator.params.slow ?? slowDefault} onChange={(slow) => onChange(updateIndicator(value, { params: { ...value.indicator.params, slow } }))} />
              {value.indicator.type === "MACD" && <NumberParam label="Signal" value={value.indicator.params.signal ?? 9} onChange={(signal) => onChange(updateIndicator(value, { params: { ...value.indicator.params, signal } }))} />}
            </>
          ) : value.indicator.type !== "VOLUME" ? (
            <NumberParam label="Period" value={value.indicator.params.period ?? 20} onChange={(period) => onChange(updateIndicator(value, { params: { ...value.indicator.params, period } }))} />
          ) : null}
          {value.indicator.type === "BOLLINGER" && <NumberParam label="Multiplier" value={value.indicator.params.multiplier ?? 2} step={0.1} onChange={(multiplier) => onChange(updateIndicator(value, { params: { ...value.indicator.params, multiplier } }))} />}
          {["MACD", "BOLLINGER", "DONCHIAN"].includes(value.indicator.type) && (
            <select value={value.indicator.component ?? "value"} onChange={(event) => onChange(updateIndicator(value, { component: event.target.value }))} className="glass-input rounded-lg px-1 py-1.5 text-[10px] text-white">
              {(value.indicator.type === "MACD" ? ["value", "signal", "histogram"] : ["value", "upper", "middle", "lower"]).map((component) => <option key={component} value={component}>{component}</option>)}
            </select>
          )}
        </div>
      )}
    </div>
  );
}

function NumberParam({ label, value, step = 1, onChange }: { label: string; value: number; step?: number; onChange: (value: number) => void }) {
  return (
    <label className="glass-input flex items-center justify-between gap-1 rounded-lg px-1.5 py-1 text-[10px] text-white/45">
      {label}<input type="number" min={step === 1 ? 2 : 0.1} max={step === 1 ? 500 : 10} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} className="w-12 bg-transparent text-right font-mono text-white outline-none" />
    </label>
  );
}

function RuleGroupEditor({ group: ruleGroup, onChange, onRemove }: { group: CustomRuleGroup; onChange: (group: CustomRuleGroup) => void; onRemove: () => void }) {
  const setCondition = (index: number, next: CustomCondition) => onChange({ ...ruleGroup, conditions: ruleGroup.conditions.map((condition, i) => i === index ? next : condition) });
  return (
    <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.025] p-2.5">
      <div className="flex items-center justify-between">
        <label className="flex items-center gap-2 text-[10px] text-white/45">
          Conditions in group
          <select value={ruleGroup.join} onChange={(event) => onChange({ ...ruleGroup, join: event.target.value as CustomRuleGroup["join"] })} className="glass-input rounded-md px-2 py-1 text-white">
            <option value="AND">ALL (AND)</option><option value="OR">ANY (OR)</option>
          </select>
        </label>
        <button type="button" onClick={onRemove} aria-label="Remove rule group" className="text-xs text-rose-300/70 hover:text-rose-200">Remove group</button>
      </div>
      {ruleGroup.conditions.map((item, index) => (
        <div key={index} className="grid items-start gap-1.5 sm:grid-cols-[1fr_125px_1fr_auto]">
          <OperandEditor value={item.left} onChange={(left) => setCondition(index, { ...item, left })} />
          <select value={item.operator} onChange={(event) => setCondition(index, { ...item, operator: event.target.value as CustomCondition["operator"] })} className="glass-input rounded-lg px-2 py-2 text-xs text-white">
            <option value="CROSSES_ABOVE">crosses above</option><option value="CROSSES_BELOW">crosses below</option>
            <option value="GT">&gt;</option><option value="LT">&lt;</option><option value="GTE">&gt;=</option><option value="LTE">&lt;=</option>
          </select>
          <OperandEditor value={item.right} onChange={(right) => setCondition(index, { ...item, right })} />
          <button type="button" disabled={ruleGroup.conditions.length <= 1} onClick={() => onChange({ ...ruleGroup, conditions: ruleGroup.conditions.filter((_, i) => i !== index) })} aria-label="Remove condition" className="px-2 py-2 text-white/35 hover:text-rose-200 disabled:opacity-20">×</button>
        </div>
      ))}
      <button type="button" onClick={() => onChange({ ...ruleGroup, conditions: [...ruleGroup.conditions, newCondition()] })} className="text-[11px] text-amber-200/75 hover:text-amber-100">+ Add condition</button>
    </div>
  );
}

function RuleGroupsEditor({ label, groups, groupJoin, onGroupsChange, onGroupJoinChange }: {
  label: string; groups: CustomRuleGroup[]; groupJoin: "AND" | "OR";
  onGroupsChange: (groups: CustomRuleGroup[]) => void; onGroupJoinChange?: (join: "AND" | "OR") => void;
}) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-white/75">{label}</h4>
        {onGroupJoinChange && (
          <label className="flex items-center gap-1.5 text-[10px] text-white/40">
            Combine groups
            <select value={groupJoin} onChange={(event) => onGroupJoinChange(event.target.value as "AND" | "OR")} className="glass-input rounded-md px-2 py-1 text-white">
              <option value="OR">ANY group (OR)</option><option value="AND">ALL groups (AND)</option>
            </select>
          </label>
        )}
      </div>
      {groups.map((item, index) => (
        <RuleGroupEditor key={index} group={item} onChange={(next) => onGroupsChange(groups.map((g, i) => i === index ? next : g))} onRemove={() => onGroupsChange(groups.filter((_, i) => i !== index))} />
      ))}
      <button type="button" onClick={() => onGroupsChange([...groups, newGroup()])} className="text-[11px] text-amber-200/75 hover:text-amber-100">+ Add rule group</button>
    </section>
  );
}

export function CustomStrategyBuilder({ initialSaved }: { initialSaved: SavedStrategy[] }) {
  const router = useRouter();
  const [spec, setSpec] = useState<CustomStrategySpec>(() => initialSaved[0]?.spec ?? applyTemplate("sma", "stocks", "SPY", defaultSpec().universe.start, defaultSpec().universe.end));
  const [saved, setSaved] = useState(initialSaved);
  const [savedId, setSavedId] = useState<string | undefined>(initialSaved[0]?.id);
  const [name, setName] = useState(initialSaved[0]?.name ?? "SMA 20/50 Crossover");
  const [description, setDescription] = useState(initialSaved[0]?.description ?? "");
  const [result, setResult] = useState<CustomBacktestResult | null>(null);
  const [resultSpecKey, setResultSpecKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [suggestions, setSuggestions] = useState<{ symbol: string; name: string }[]>([]);
  const [busy, startBusy] = useTransition();
  const [saving, startSaving] = useTransition();
  const [savedSpecKey, setSavedSpecKey] = useState(JSON.stringify(initialSaved[0]?.spec ?? null));
  const isDirty = JSON.stringify(spec) !== savedSpecKey;
  const staleResult = result !== null && resultSpecKey !== JSON.stringify(spec);
  const latestSaved = useMemo(() => saved.find((item) => item.id === savedId), [saved, savedId]);

  useEffect(() => {
    const q = search.trim();
    if (q.length < 1) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/market/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
        const body = await response.json() as { results?: { symbol: string; name: string }[] };
        setSuggestions(body.results ?? []);
      } catch {
        if (!controller.signal.aborted) setSuggestions([]);
      }
    }, 180);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [search]);

  function setTemplate(id: TemplateId) {
    setSpec((current) => applyTemplate(id, current.universe.market, current.universe.symbols[0]!, current.universe.start, current.universe.end));
    setSavedId(undefined);
    setName(({ sma: "SMA 20/50 Crossover", rsi: "RSI Mean Reversion", donchian: "Donchian Breakout", ewmac: "EWMAC 16/64" })[id]);
    setResult(null);
  }

  function setMarket(market: "stocks" | "futures") {
    setSpec((current) => ({
      ...current,
      universe: { ...current.universe, market, symbols: [market === "stocks" ? "SPY" : "ES=F"] },
      costs: { ...current.costs, contractMultiplier: market === "stocks" ? 1 : 50 },
    }));
  }

  function addSymbol(symbol: string) {
    const normalized = symbol.trim().toUpperCase();
    if (!/^[A-Z0-9.^=-]{1,20}$/.test(normalized)) { setError("Enter a valid Yahoo Finance symbol."); return; }
    if (spec.universe.symbols.includes(normalized)) { setSearch(""); return; }
    if (spec.universe.symbols.length >= 10) { setError("A backtest can use at most 10 symbols."); return; }
    setSpec((current) => ({ ...current, universe: { ...current.universe, symbols: [...current.universe.symbols, normalized] } }));
    setSearch("");
    setSuggestions([]);
    setError(null);
  }

  function changeDirection(direction: CustomStrategySpec["direction"]) {
    setSpec((current) => {
      const next = { ...current, direction };
      if (direction === "both" && current.entry.short.length === 0) next.entry = { ...current.entry, short: current.entry.long.length ? current.entry.long : [newGroup()] };
      if (direction === "short" && current.entry.short.length === 0) next.entry = { ...current.entry, short: [newGroup()] };
      if (direction === "long" && current.entry.long.length === 0) next.entry = { ...current.entry, long: [newGroup()] };
      return next;
    });
  }

  function run() {
    setError(null);
    setNotice(null);
    const parsed = customStrategySpecSchema.safeParse(spec);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Review the strategy settings."); return; }
    startBusy(async () => {
      const response = await runCustomBacktest({ spec: parsed.data, savedStrategyId: savedId });
      if (response.ok) {
        setResult(response.result);
        setResultSpecKey(JSON.stringify(parsed.data));
        if (savedId) router.refresh();
      } else setError(response.message);
    });
  }

  function save() {
    setError(null);
    setNotice(null);
    startSaving(async () => {
      const response = await saveCustomStrategy({ id: savedId, name, description, spec });
      if (!response.ok) { setError(response.message); return; }
      const row: SavedStrategy = {
        id: response.id, name: name.trim(), description: description.trim(), spec,
        lastBacktestSummary: latestSaved?.lastBacktestSummary ?? null,
        createdAt: latestSaved?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      setSaved((items) => [row, ...items.filter((item) => item.id !== response.id)]);
      setSavedId(response.id);
      setSavedSpecKey(JSON.stringify(spec));
      setNotice("Strategy saved to your account.");
      router.refresh();
    });
  }

  function selectSaved(item: SavedStrategy) {
    setSavedId(item.id);
    setName(item.name);
    setDescription(item.description);
    setSpec(item.spec);
    setSavedSpecKey(JSON.stringify(item.spec));
    setResult(null);
    setError(null);
  }

  function duplicate() {
    if (!savedId || !latestSaved) return;
    startSaving(async () => {
      const response = await duplicateCustomStrategy(savedId!);
      if (!response.ok) { setError(response.message); return; }
      const copy: SavedStrategy = {
        id: response.id, name: `Copy of ${latestSaved.name}`.slice(0, 80), description: latestSaved.description,
        spec: latestSaved.spec, lastBacktestSummary: null,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      setSaved((items) => [copy, ...items]);
      selectSaved(copy);
      setNotice("Strategy duplicated.");
    });
  }

  function removeSaved() {
    if (!savedId || !window.confirm(`Delete "${name}"? This cannot be undone.`)) return;
    startSaving(async () => {
      const response = await deleteCustomStrategy(savedId!);
      if (!response.ok) { setError(response.message ?? "Could not delete the saved strategy."); return; }
      setSaved((items) => items.filter((item) => item.id !== savedId));
      setSavedId(undefined);
      setName("Custom Strategy");
      setDescription("");
      setSavedSpecKey(JSON.stringify(null));
      setNotice("Saved strategy deleted.");
      router.refresh();
    });
  }

  const setEntryGroups = (side: RuleSide, groups: CustomRuleGroup[]) => setSpec((current) => ({ ...current, entry: { ...current.entry, [side]: groups } }));
  const changeDate = (key: "start" | "end", value: string) => setSpec((current) => ({ ...current, universe: { ...current.universe, [key]: value } }));

  return (
    <div className="space-y-3">
      <section className="glass rounded-2xl p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-[0.2em] text-accent">No-code strategy workbench</div>
            <h1 className="mt-1 text-2xl font-semibold text-white">Custom Strategy</h1>
            <p className="mt-1 max-w-3xl text-sm text-white/55">Compose whitelisted indicator rules, run a Yahoo daily-data backtest in Python, and save strategies to your account.</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {([
              ["sma", "SMA 20/50"], ["rsi", "RSI mean reversion"], ["donchian", "Donchian breakout"], ["ewmac", "EWMAC 16/64"],
            ] as [TemplateId, string][]).map(([id, label]) => (
              <button key={id} onClick={() => setTemplate(id)} className="glass-input rounded-lg px-2.5 py-1.5 text-[11px] text-white/65 hover:text-white">Use {label}</button>
            ))}
          </div>
        </div>
      </section>

      <section className="grid items-start gap-3 xl:grid-cols-[minmax(400px,0.9fr)_minmax(0,1.4fr)]">
        <div className="glass space-y-4 rounded-2xl p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-white">Strategy builder</h2>
            <span className="text-[10px] text-white/35">{isDirty ? "Unsaved changes" : savedId ? "Saved version" : "New strategy"}</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-white/50">Name
              <input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} className="glass-input mt-1 w-full rounded-lg px-3 py-2 text-sm text-white" />
            </label>
            <label className="text-xs text-white/50">Description
              <input value={description} maxLength={500} onChange={(event) => setDescription(event.target.value)} placeholder="Optional" className="glass-input mt-1 w-full rounded-lg px-3 py-2 text-sm text-white" />
            </label>
          </div>
          {saved.length > 0 && (
            <div>
              <label className="text-xs text-white/50">Your saved strategies</label>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {saved.map((item) => (
                  <button key={item.id} onClick={() => selectSaved(item)} className={`rounded-lg px-2.5 py-1.5 text-xs ${savedId === item.id ? "bg-amber-400 text-black" : "glass-input text-white/65 hover:text-white"}`}>{item.name}</button>
                ))}
              </div>
            </div>
          )}
          <section className="space-y-2 border-t border-white/10 pt-3">
            <h3 className="text-sm font-semibold text-white/85">1. Universe</h3>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] text-white/45">Market type
                <select value={spec.universe.market} onChange={(event) => setMarket(event.target.value as "stocks" | "futures")} className="glass-input mt-1 w-full rounded-lg px-2 py-2 text-white">
                  <option value="stocks">US stocks / ETFs</option><option value="futures">Futures (Yahoo continuous)</option>
                </select>
              </label>
              <label className="text-[11px] text-white/45">Timeframe
                <select disabled value="daily" className="glass-input mt-1 w-full rounded-lg px-2 py-2 text-white"><option value="daily">Daily</option></select>
              </label>
              <label className="text-[11px] text-white/45">Start date
                <input type="date" value={spec.universe.start} max={spec.universe.end} onChange={(event) => changeDate("start", event.target.value)} className="glass-input mt-1 w-full rounded-lg px-2 py-2 text-white" />
              </label>
              <label className="text-[11px] text-white/45">End date
                <input type="date" value={spec.universe.end} min={spec.universe.start} max={today()} onChange={(event) => changeDate("end", event.target.value)} className="glass-input mt-1 w-full rounded-lg px-2 py-2 text-white" />
              </label>
            </div>
            <div className="relative">
              <div className="flex gap-2">
                <input value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addSymbol(search); } }} placeholder={spec.universe.market === "futures" ? "Search or type a Yahoo symbol, e.g. ES=F" : "Search or type a Yahoo symbol, e.g. AAPL"} className="glass-input min-w-0 flex-1 rounded-lg px-3 py-2 text-xs text-white" />
                <button onClick={() => addSymbol(search)} className="rounded-lg bg-white/10 px-3 text-xs text-white hover:bg-white/15">Add</button>
              </div>
              {suggestions.length > 0 && search.trim() && (
                <div className="glass absolute inset-x-0 top-full z-10 mt-1 max-h-44 overflow-y-auto rounded-xl p-1">
                  {suggestions.map((item) => <button key={item.symbol} onClick={() => addSymbol(item.symbol)} className="flex w-full gap-3 rounded-lg px-3 py-2 text-left text-xs hover:bg-white/10"><span className="font-mono text-accent">{item.symbol}</span><span className="truncate text-white/60">{item.name}</span></button>)}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {spec.universe.symbols.map((symbol) => <span key={symbol} className="flex items-center gap-1 rounded-lg bg-white/[0.07] px-2 py-1 font-mono text-xs text-white/80">{symbol}<button aria-label={`Remove ${symbol}`} onClick={() => setSpec((current) => ({ ...current, universe: { ...current.universe, symbols: current.universe.symbols.filter((s) => s !== symbol) } }))} className="text-white/35 hover:text-rose-200">×</button></span>)}
              <span className="self-center text-[10px] text-white/35">{spec.universe.symbols.length}/10 · max 10 years · Yahoo daily only</span>
            </div>
          </section>

          <section className="space-y-3 border-t border-white/10 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white/85">2. Indicators and entry rules</h3>
              <select value={spec.direction} onChange={(event) => changeDirection(event.target.value as CustomStrategySpec["direction"])} className="glass-input rounded-lg px-2 py-1.5 text-xs text-white">
                <option value="long">Long only</option><option value="short">Short only</option><option value="both">Long and short</option>
              </select>
            </div>
            {spec.direction !== "short" && <RuleGroupsEditor label="Long entry" groups={spec.entry.long} groupJoin={spec.entry.groupJoin} onGroupsChange={(groups) => setEntryGroups("long", groups)} onGroupJoinChange={(groupJoin) => setSpec((current) => ({ ...current, entry: { ...current.entry, groupJoin } }))} />}
            {spec.direction !== "long" && <RuleGroupsEditor label="Short entry" groups={spec.entry.short} groupJoin={spec.entry.groupJoin} onGroupsChange={(groups) => setEntryGroups("short", groups)} onGroupJoinChange={(groupJoin) => setSpec((current) => ({ ...current, entry: { ...current.entry, groupJoin } }))} />}
            <p className="text-[10px] text-white/35">Indicators: SMA, EMA, EWMAC, RSI, MACD, Bollinger Bands, ATR, Donchian, ROC, momentum, price z-score, volume. Only validated rules execute; user code is never run.</p>
          </section>

          <section className="space-y-3 border-t border-white/10 pt-3">
            <h3 className="text-sm font-semibold text-white/85">3. Exit rules</h3>
            <label className="flex items-center gap-2 text-xs text-white/65"><input type="checkbox" checked={spec.exit.oppositeSignal} onChange={(event) => setSpec((current) => ({ ...current, exit: { ...current.exit, oppositeSignal: event.target.checked } }))} className="accent-amber-400" /> Exit on opposite entry signal</label>
            <RuleGroupsEditor label="Separate exit conditions (optional)" groups={spec.exit.groups} groupJoin="OR" onGroupsChange={(groups) => setSpec((current) => ({ ...current, exit: { ...current.exit, groups } }))} />
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <OptionalNumber label="Stop-loss %" value={spec.exit.stopLossPct} min={0.01} max={100} onChange={(stopLossPct) => setSpec((current) => ({ ...current, exit: { ...current.exit, stopLossPct } }))} />
              <OptionalNumber label="Take-profit %" value={spec.exit.takeProfitPct} min={0.01} max={100} onChange={(takeProfitPct) => setSpec((current) => ({ ...current, exit: { ...current.exit, takeProfitPct } }))} />
              <OptionalNumber label="Trailing stop %" value={spec.exit.trailingStopPct} min={0.01} max={100} onChange={(trailingStopPct) => setSpec((current) => ({ ...current, exit: { ...current.exit, trailingStopPct } }))} />
              <OptionalNumber label="ATR stop multiple" value={spec.exit.atrStop} min={0.1} max={20} step={0.1} onChange={(atrStop) => setSpec((current) => ({ ...current, exit: { ...current.exit, atrStop } }))} />
              <OptionalNumber label="Max holding days" value={spec.exit.maxHoldingDays} min={1} max={3650} onChange={(maxHoldingDays) => setSpec((current) => ({ ...current, exit: { ...current.exit, maxHoldingDays } }))} />
            </div>
          </section>

          <section className="space-y-3 border-t border-white/10 pt-3">
            <h3 className="text-sm font-semibold text-white/85">4. Position sizing, portfolio and costs</h3>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] text-white/45">Position sizing
                <select value={spec.position.mode} onChange={(event) => setSpec((current) => ({ ...current, position: { ...current.position, mode: event.target.value as CustomStrategySpec["position"]["mode"] } }))} className="glass-input mt-1 w-full rounded-lg px-2 py-2 text-white">
                  <option value="fixed_units">Fixed shares / contracts</option><option value="fixed_dollars">Fixed $ amount</option><option value="percent_equity">% of equity</option><option value="volatility_targeting">Volatility targeting</option>
                </select>
              </label>
              <NumberInput label={spec.position.mode === "fixed_units" ? "Shares / contracts" : spec.position.mode === "fixed_dollars" ? "Fixed $ amount" : spec.position.mode === "percent_equity" ? "% equity" : "Sizing value"} value={spec.position.value} min={0.01} onChange={(value) => setSpec((current) => ({ ...current, position: { ...current.position, value } }))} />
              {spec.position.mode === "volatility_targeting" && <NumberInput label="Annual vol target %" value={spec.position.annualVolTargetPct} min={0.1} max={100} step={0.1} onChange={(annualVolTargetPct) => setSpec((current) => ({ ...current, position: { ...current.position, annualVolTargetPct } }))} />}
              <NumberInput label="Starting capital $" value={spec.portfolio.startingCapital} min={100} onChange={(startingCapital) => setSpec((current) => ({ ...current, portfolio: { ...current.portfolio, startingCapital } }))} />
              <NumberInput label="Max positions" value={spec.portfolio.maxPositions} min={1} max={10} onChange={(maxPositions) => setSpec((current) => ({ ...current, portfolio: { ...current.portfolio, maxPositions: Math.round(maxPositions) } }))} />
              <NumberInput label="Max per position %" value={spec.portfolio.maxPositionPct} min={1} max={100} onChange={(maxPositionPct) => setSpec((current) => ({ ...current, portfolio: { ...current.portfolio, maxPositionPct } }))} />
              <label className="text-[11px] text-white/45">Rebalance frequency
                <select value={spec.portfolio.rebalance} onChange={(event) => setSpec((current) => ({ ...current, portfolio: { ...current.portfolio, rebalance: event.target.value as "daily" | "weekly" } }))} className="glass-input mt-1 w-full rounded-lg px-2 py-2 text-white">
                  <option value="daily">Daily</option><option value="weekly">Weekly</option>
                </select>
              </label>
            </div>
            <label className="flex items-center gap-2 text-xs text-white/65"><input type="checkbox" checked={spec.portfolio.allowPyramiding} onChange={(event) => setSpec((current) => ({ ...current, portfolio: { ...current.portfolio, allowPyramiding: event.target.checked } }))} className="accent-amber-400" /> Allow pyramiding</label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <NumberInput label="Commission / trade $" value={spec.costs.commissionPerTrade} min={0} onChange={(commissionPerTrade) => setSpec((current) => ({ ...current, costs: { ...current.costs, commissionPerTrade } }))} />
              <NumberInput label="Slippage (bps)" value={spec.costs.slippageBps} min={0} max={1000} step={0.1} onChange={(slippageBps) => setSpec((current) => ({ ...current, costs: { ...current.costs, slippageBps } }))} />
              <NumberInput label="Contract multiplier" value={spec.costs.contractMultiplier} min={0.0001} onChange={(contractMultiplier) => setSpec((current) => ({ ...current, costs: { ...current.costs, contractMultiplier } }))} />
            </div>
            {spec.universe.market === "futures" && <p className="rounded-lg border border-amber-300/15 bg-amber-300/[0.04] px-3 py-2 text-[11px] text-amber-100/65">Roll handling uses Yahoo continuous symbols (for example ES=F). Yahoo controls the historical roll/back-adjustment; fills are an approximation, not listed-contract execution.</p>}
          </section>

          {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
          {notice && <p role="status" className="text-xs text-emerald-300">{notice}</p>}
          <div className="flex flex-wrap gap-2 border-t border-white/10 pt-3">
            <button onClick={run} disabled={busy || spec.universe.symbols.length === 0} className="flex-1 rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-semibold text-black hover:bg-amber-300 disabled:opacity-50">{busy ? "Running Yahoo daily backtest…" : "Run backtest"}</button>
            <button onClick={save} disabled={saving} className="rounded-xl bg-white/10 px-3 py-2 text-xs text-white hover:bg-white/15 disabled:opacity-50">{saving ? "Saving…" : savedId ? "Save changes" : "Save strategy"}</button>
            {savedId && <button onClick={duplicate} disabled={saving} className="rounded-xl bg-white/10 px-3 py-2 text-xs text-white/70 hover:text-white">Duplicate</button>}
            {savedId && <button onClick={removeSaved} disabled={saving} className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-200/80 hover:text-rose-100">Delete</button>}
          </div>
        </div>

        <ResultsPanel result={result} busy={busy} stale={staleResult} />
      </section>
    </div>
  );
}

function NumberInput({ label, value, min = 0, max = 1e9, step = "any" as number | "any", onChange }: { label: string; value: number; min?: number; max?: number; step?: number | "any"; onChange: (value: number) => void }) {
  return (
    <label className="text-[11px] text-white/45">{label}
      <input type="number" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} className="glass-input mt-1 w-full rounded-lg px-2 py-2 font-mono text-xs text-white" />
    </label>
  );
}

function OptionalNumber({ label, value, min, max, step = 1, onChange }: { label: string; value: number | null; min: number; max: number; step?: number; onChange: (value: number | null) => void }) {
  return (
    <label className="text-[11px] text-white/45">{label}
      <div className="glass-input mt-1 flex items-center gap-1 rounded-lg px-2">
        <input type="checkbox" checked={value !== null} onChange={(event) => onChange(event.target.checked ? min : null)} className="accent-amber-400" />
        <input type="number" min={min} max={max} step={step} disabled={value === null} value={value ?? ""} onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))} className="w-full bg-transparent py-2 font-mono text-xs text-white outline-none disabled:opacity-30" />
      </div>
    </label>
  );
}

function ResultsPanel({ result, busy, stale }: { result: CustomBacktestResult | null; busy: boolean; stale: boolean }) {
  if (!result) {
    return (
      <div className="glass flex min-h-[480px] flex-col items-center justify-center rounded-2xl p-8 text-center">
        <div className="font-mono text-accent">{busy ? "computing in Python…" : "no backtest yet"}</div>
        <p className="mt-2 max-w-md text-sm text-white/45">{busy ? "Downloading and caching daily Yahoo bars, evaluating rules, and calculating portfolio metrics." : "Choose a template or compose your rules, then run a backtest. The Python process is limited to 30 seconds."}</p>
      </div>
    );
  }
  const metrics = [
    ["Total return", fmt(result.metrics.totalReturnPct, "%")], ["Annualized return", fmt(result.metrics.annualizedReturnPct, "%")],
    ["Annualized vol", fmt(result.metrics.annualizedVolPct, "%")], ["Sharpe", fmt(result.metrics.sharpe)],
    ["Sortino", fmt(result.metrics.sortino)], ["Max drawdown", fmt(result.metrics.maxDrawdownPct, "%")],
    ["Drawdown duration", `${fmt(result.metrics.maxDrawdownDurationDays, " days")}`], ["Calmar", fmt(result.metrics.calmar)],
    ["Win rate", fmt(result.metrics.winRatePct, "%")], ["Profit factor", fmt(result.metrics.profitFactor)],
    ["Trades", fmt(result.metrics.numberOfTrades)], ["Average trade", usd(Number(result.metrics.averageTrade ?? 0))],
    ["Exposure", fmt(result.metrics.exposurePct, "%")], ["Skew", fmt(result.metrics.skew)],
  ];
  return (
    <section className="glass min-w-0 space-y-3 rounded-2xl p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="font-semibold text-white">Backtest results</h2><p className="text-[11px] text-white/40">{result.data.source} · {result.data.start} to {result.data.end}</p></div>
        <button onClick={() => downloadCsv(result.trades)} className="rounded-lg bg-white/10 px-3 py-1.5 text-xs text-white/80 hover:bg-white/15">Export trades CSV</button>
      </div>
      {stale && <p className="rounded-lg border border-amber-300/15 bg-amber-300/[0.04] px-3 py-2 text-[11px] text-amber-100/70">Builder settings changed since this run. Run the backtest again to refresh these results.</p>}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-white/5 sm:grid-cols-3 lg:grid-cols-4">
        {metrics.map(([label, value]) => <div key={label} className="bg-background/70 px-3 py-2.5"><div className="text-[9px] uppercase tracking-wider text-white/40">{label}</div><div className="mt-0.5 font-mono text-sm text-white">{value}</div></div>)}
      </div>
      <ChartPanels result={result} />
      <div className="grid gap-3 lg:grid-cols-2">
        <ReturnTable title="Yearly returns" rows={result.yearlyReturns.map((row) => ({ label: String(row.period), value: row.returnPct }))} />
        <ReturnTable title="Monthly returns" rows={result.monthlyReturns.map((row) => ({ label: row.period, value: row.returnPct }))} />
      </div>
      <div className="overflow-hidden rounded-xl border border-white/10">
        <div className="border-b border-white/10 px-3 py-2 text-xs font-semibold text-white/75">Trades ({result.trades.length})</div>
        <div className="max-h-80 overflow-auto">
          <table className="w-full min-w-[760px] text-left text-[11px]">
            <thead className="sticky top-0 bg-background text-white/40"><tr>{["Symbol", "Side", "Qty", "Entry date / price", "Exit date / price", "P&L", "Days"].map((label) => <th key={label} className="px-3 py-2 font-medium">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-white/[0.05]">
              {result.trades.map((trade, index) => <tr key={`${trade.symbol}-${trade.entry_date}-${index}`} className="text-white/65">
                <td className="px-3 py-2 font-mono">{trade.symbol}</td><td className="px-3 py-2 capitalize">{trade.side}</td><td className="px-3 py-2 font-mono">{trade.quantity}</td>
                <td className="px-3 py-2 font-mono">{trade.entry_date} · {trade.entry_price}</td><td className="px-3 py-2 font-mono">{trade.exit_date} · {trade.exit_price}</td>
                <td className={`px-3 py-2 font-mono ${trade.pnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{usd(trade.pnl)}</td><td className="px-3 py-2 font-mono">{trade.holding_days}</td>
              </tr>)}
              {!result.trades.length && <tr><td colSpan={7} className="px-3 py-5 text-center text-white/40">No completed trades in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      <div className="space-y-1 rounded-xl border border-amber-300/15 bg-amber-300/[0.04] px-3 py-2.5">
        {result.warnings.map((warning) => <p key={warning} className="text-[11px] text-amber-100/70">⚠ {warning}</p>)}
      </div>
      <button disabled className="cursor-not-allowed rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white/35" title="Paper deployment for custom strategies is not available yet">Deploy to paper account · coming soon</button>
    </section>
  );
}

function fmt(value: number | null | undefined, suffix = "") {
  return value == null || !Number.isFinite(value) ? "—" : `${value.toFixed(2)}${suffix}`;
}

function downloadCsv(trades: CustomBacktestResult["trades"]) {
  const headers = ["symbol", "side", "quantity", "entry_date", "entry_price", "exit_date", "exit_price", "pnl", "holding_days", "exit_reason"];
  const rows = trades.map((trade) => headers.map((header) => {
    let value = String(trade[header as keyof typeof trade] ?? "");
    if (/^[=+\-@]/.test(value)) value = `'${value}`;
    return `"${value.replaceAll('"', '""')}"`;
  }).join(","));
  const blob = new Blob([[headers.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "custom-strategy-trades.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function ReturnTable({ title, rows }: { title: string; rows: { label: string; value: number }[] }) {
  return (
    <div className="overflow-hidden rounded-xl border border-white/10">
      <div className="border-b border-white/10 px-3 py-2 text-xs font-semibold text-white/75">{title}</div>
      <div className="max-h-40 overflow-auto">
        <table className="w-full text-xs"><tbody className="divide-y divide-white/[0.05]">{rows.map((row) => <tr key={row.label}><td className="px-3 py-1.5 font-mono text-white/55">{row.label}</td><td className={`px-3 py-1.5 text-right font-mono ${row.value >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{row.value >= 0 ? "+" : ""}{row.value.toFixed(2)}%</td></tr>)}</tbody></table>
      </div>
    </div>
  );
}

function ChartPanels({ result }: { result: CustomBacktestResult }) {
  const equityRef = useRef<HTMLDivElement>(null);
  const drawdownRef = useRef<HTMLDivElement>(null);
  const priceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const charts: ReturnType<typeof createChart>[] = [];
    const makeChart = (element: HTMLDivElement) => {
      const chart = createChart(element, {
        autoSize: true,
        layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "rgba(255,255,255,0.5)", fontSize: 10 },
        grid: { vertLines: { color: "rgba(255,255,255,0.04)" }, horzLines: { color: "rgba(255,255,255,0.04)" } },
        rightPriceScale: { borderColor: "rgba(255,255,255,0.1)" },
        timeScale: { borderColor: "rgba(255,255,255,0.1)" },
      });
      charts.push(chart);
      return chart;
    };

    if (equityRef.current) {
      const chart = makeChart(equityRef.current);
      const equity = chart.addSeries(AreaSeries, { lineColor: "#f0b90b", topColor: "rgba(240,185,11,0.3)", bottomColor: "rgba(240,185,11,0.02)", lineWidth: 2 });
      equity.setData(result.equityCurve.map((row) => ({ time: row.date as Time, value: row.equity })));
      const benchmark = chart.addSeries(LineSeries, { color: "#60a5fa", lineWidth: 1, lastValueVisible: false });
      benchmark.setData(result.equityCurve.filter((row) => row.benchmark != null).map((row) => ({ time: row.date as Time, value: row.benchmark! })));
      chart.timeScale().fitContent();
    }
    if (drawdownRef.current) {
      const chart = makeChart(drawdownRef.current);
      const drawdown = chart.addSeries(AreaSeries, { lineColor: "#fb7185", topColor: "rgba(251,113,133,0.02)", bottomColor: "rgba(251,113,133,0.3)", lineWidth: 1 });
      drawdown.setData(result.equityCurve.map((row) => ({ time: row.date as Time, value: row.drawdownPct })));
      chart.timeScale().fitContent();
    }
    if (priceRef.current) {
      const chart = makeChart(priceRef.current);
      const candles = chart.addSeries(CandlestickSeries, {
        upColor: "#34d399", downColor: "#fb7185", borderUpColor: "#34d399",
        borderDownColor: "#fb7185", wickUpColor: "#34d399", wickDownColor: "#fb7185",
      });
      candles.setData(result.priceChart.bars.map((bar) => ({
        time: bar.date as Time, open: bar.open, high: bar.high, low: bar.low, close: bar.close,
      })));
      createSeriesMarkers(candles, result.priceChart.markers.map((marker) => ({
        time: marker.time as Time,
        position: marker.position as "aboveBar" | "belowBar" | "inBar",
        color: marker.color,
        shape: marker.shape as "circle" | "square" | "arrowUp" | "arrowDown",
        text: marker.text,
      })));
      chart.timeScale().fitContent();
    }
    return () => charts.forEach((chart) => chart.remove());
  }, [result]);

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-xl border border-white/10">
        <div className="flex gap-3 px-3 pt-2 text-[10px] text-white/45"><span className="text-amber-300">— Strategy equity</span><span className="text-sky-300">— Buy &amp; hold ({result.priceChart.symbol})</span></div>
        <div ref={equityRef} className="h-56 w-full" />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="overflow-hidden rounded-xl border border-white/10"><div className="px-3 pt-2 text-[10px] text-white/45">Drawdown (%)</div><div ref={drawdownRef} className="h-40 w-full" /></div>
        <div className="overflow-hidden rounded-xl border border-white/10"><div className="px-3 pt-2 text-[10px] text-white/45">{result.priceChart.symbol} · entries / exits</div><div ref={priceRef} className="h-40 w-full" /></div>
      </div>
    </div>
  );
}
