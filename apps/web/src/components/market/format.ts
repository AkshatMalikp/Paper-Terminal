export const usd = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const compact = (n: number) => n.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 });

export const signedPct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;

export const changeColor = (n: number) => (n >= 0 ? "text-emerald-400" : "text-rose-400");
