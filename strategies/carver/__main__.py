"""python -m carver strategy8 [--instruments ES,CL]"""
from __future__ import annotations

import argparse
import sys
import time


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="carver")
    ap.add_argument("strategy", choices=["strategy8", "api"])
    ap.add_argument("command", nargs="?", help="for `api`: backtest|signal|backtest27|signal27|backtest30|signal30 (JSON on stdin)")
    ap.add_argument("--instruments", help="comma-separated subset (default: config list)")
    args = ap.parse_args(argv)
    codes = [c.strip() for c in args.instruments.split(",")] if args.instruments else None
    if args.strategy == "api":
        from .platform import main as api_main
        return api_main(args.command or "backtest")
    t0 = time.time()
    if args.strategy == "strategy8":
        from .strategy8 import run
        res = run("strategy8", codes)
        for label, s in (("full history", res["portfolio"]), ("all live", res["portfolio_all_instruments_live"])):
            if not s:
                continue
            print(f"[{label} {s['start']}..{s['end']}] "f"Sharpe {s['sharpe']:.2f} | return {s['annual_return_pct']:.1f}%/yr | vol {s['annual_vol_pct']:.1f}% "
                  f"| max DD {s['max_drawdown_pct']:.1f}% | costs {s['annual_costs_pct']:.2f}%/yr")
    print(f"Done in {time.time() - t0:.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
