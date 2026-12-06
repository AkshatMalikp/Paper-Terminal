"""Command line entry point.

    python -m pipeline extract  [--instruments ES,CL]
    python -m pipeline process  [--instruments ES,CL] [--extract-id 20261206T010000Z]
    python -m pipeline validate [--instruments ES,CL]
    python -m pipeline all      [--instruments ES,CL]
"""
from __future__ import annotations

import argparse
import sys
import time

from .config import load_instruments


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="pipeline", description="WRDS Datastream futures pipeline")
    ap.add_argument("stage", choices=["extract", "process", "validate", "all"])
    ap.add_argument("--instruments", help="comma-separated codes from config/instruments.csv (default: all)")
    ap.add_argument("--extract-id", help="raw extract to process (default: latest)")
    args = ap.parse_args(argv)
    codes = [c.strip() for c in args.instruments.split(",")] if args.instruments else None
    instruments = load_instruments(codes)
    t0 = time.time()

    if args.stage in ("extract", "all"):
        from .extract import run_extract
        print(f"Extracting {len(instruments)} instruments from WRDS ...")
        print(f"  extract id: {run_extract(instruments)}")
    if args.stage in ("process", "all"):
        from .process import run_process
        print("Processing ...")
        run_process(instruments, args.extract_id)
    if args.stage in ("validate", "all"):
        from .validate import run_validate
        print("Validating ...")
        path, n_fail = run_validate(instruments)
        print(f"  report: {path}  ({n_fail} failed checks)")
    print(f"Done in {time.time() - t0:.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
