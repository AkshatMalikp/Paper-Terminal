import { z } from "zod";

const indicatorTypes = ["SMA", "EMA", "EWMAC", "RSI", "MACD", "BOLLINGER", "ATR", "DONCHIAN", "ROC", "MOMENTUM", "ZSCORE", "VOLUME"] as const;
const indicatorComponent = z.enum(["value", "signal", "histogram", "upper", "middle", "lower"]);

const indicatorSchema = z.object({
  type: z.enum(indicatorTypes),
  params: z.object({
    period: z.number().int().min(2).max(500).optional(),
    fast: z.number().int().min(2).max(500).optional(),
    slow: z.number().int().min(2).max(500).optional(),
    signal: z.number().int().min(2).max(500).optional(),
    multiplier: z.number().min(0.1).max(10).optional(),
  }),
  component: indicatorComponent.optional(),
}).superRefine((indicator, ctx) => {
  const component = indicator.component ?? "value";
  const supported = indicator.type === "MACD"
    ? ["value", "signal", "histogram"]
    : indicator.type === "BOLLINGER" || indicator.type === "DONCHIAN"
      ? ["value", "upper", "middle", "lower"]
      : ["value"];
  if (!supported.includes(component)) {
    ctx.addIssue({ code: "custom", path: ["component"], message: "Component is not supported by this indicator." });
  }
  if ((indicator.type === "EWMAC" || indicator.type === "MACD")
    && (indicator.params.fast ?? (indicator.type === "EWMAC" ? 16 : 12)) >= (indicator.params.slow ?? (indicator.type === "EWMAC" ? 64 : 26))) {
    ctx.addIssue({ code: "custom", path: ["params"], message: "Fast period must be shorter than slow period." });
  }
});

export const customOperandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("price"), field: z.enum(["open", "high", "low", "close", "volume"]) }),
  z.object({ type: z.literal("constant"), value: z.number().finite().min(-1e12).max(1e12) }),
  z.object({ type: z.literal("indicator"), indicator: indicatorSchema }),
]);

export const customConditionSchema = z.object({
  left: customOperandSchema,
  operator: z.enum(["CROSSES_ABOVE", "CROSSES_BELOW", "GT", "LT", "GTE", "LTE"]),
  right: customOperandSchema,
});

export const customRuleGroupSchema = z.object({
  join: z.enum(["AND", "OR"]),
  conditions: z.array(customConditionSchema).min(1).max(20),
});

export const customStrategySpecSchema = z.object({
  version: z.literal(1),
  universe: z.object({
    market: z.enum(["stocks", "futures"]),
    symbols: z.array(z.string().regex(/^[A-Z0-9.^=-]{1,20}$/)).min(1).max(10),
    start: z.string().date(),
    end: z.string().date(),
    timeframe: z.literal("daily"),
  }),
  direction: z.enum(["long", "short", "both"]),
  entry: z.object({
    groupJoin: z.enum(["AND", "OR"]),
    long: z.array(customRuleGroupSchema).max(10),
    short: z.array(customRuleGroupSchema).max(10),
  }),
  exit: z.object({
    oppositeSignal: z.boolean(),
    groups: z.array(customRuleGroupSchema).max(10),
    stopLossPct: z.number().min(0.01).max(100).nullable(),
    takeProfitPct: z.number().min(0.01).max(100).nullable(),
    trailingStopPct: z.number().min(0.01).max(100).nullable(),
    atrStop: z.number().min(0.1).max(20).nullable(),
    maxHoldingDays: z.number().int().min(1).max(3650).nullable(),
  }),
  position: z.object({
    mode: z.enum(["fixed_units", "fixed_dollars", "percent_equity", "volatility_targeting"]),
    value: z.number().finite().min(0.01).max(1e9),
    annualVolTargetPct: z.number().min(0.1).max(100),
  }),
  portfolio: z.object({
    startingCapital: z.number().min(100).max(1e9),
    maxPositions: z.number().int().min(1).max(10),
    maxPositionPct: z.number().min(1).max(100),
    rebalance: z.enum(["daily", "weekly"]),
    allowPyramiding: z.boolean(),
  }),
  costs: z.object({
    commissionPerTrade: z.number().min(0).max(10000),
    slippageBps: z.number().min(0).max(1000),
    contractMultiplier: z.number().min(0.0001).max(1e7),
    rollHandling: z.literal("yahoo_continuous"),
  }),
}).superRefine((spec, ctx) => {
  const start = Date.parse(`${spec.universe.start}T00:00:00Z`);
  const end = Date.parse(`${spec.universe.end}T00:00:00Z`);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const maxRangeMs = 3653 * 24 * 60 * 60 * 1000;
  if (end <= start || end > today.getTime() || end - start > maxRangeMs || start < today.getTime() - maxRangeMs) {
    ctx.addIssue({ code: "custom", path: ["universe"], message: "Date range must be in the past and no longer than 10 years." });
  }
  if (spec.universe.symbols.some((symbol, index) => spec.universe.symbols.indexOf(symbol) !== index)) {
    ctx.addIssue({ code: "custom", path: ["universe", "symbols"], message: "Symbols must be unique." });
  }
  if (spec.direction !== "short" && spec.entry.long.length === 0) {
    ctx.addIssue({ code: "custom", path: ["entry", "long"], message: "Add at least one long entry group." });
  }
  if (spec.direction !== "long" && spec.entry.short.length === 0) {
    ctx.addIssue({ code: "custom", path: ["entry", "short"], message: "Add at least one short entry group." });
  }
});

export type CustomStrategySpec = z.infer<typeof customStrategySpecSchema>;
export type CustomOperand = z.infer<typeof customOperandSchema>;
export type CustomCondition = z.infer<typeof customConditionSchema>;
export type CustomRuleGroup = z.infer<typeof customRuleGroupSchema>;

export const INDICATOR_OPTIONS = indicatorTypes;
