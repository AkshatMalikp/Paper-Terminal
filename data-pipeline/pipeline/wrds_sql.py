"""Read-only access to the WRDS PostgreSQL server through `psql`.

Credentials are never stored in code. libpq reads the password from ~/.pgpass, which the
official `wrds` Python package also creates on first login. The WRDS username comes from the
WRDS_USER environment variable, or else from the wrds-pgdata line of ~/.pgpass (username only).

Every session runs with default_transaction_read_only=on.
"""
from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

WRDS_HOST = os.environ.get("WRDS_HOST", "wrds-pgdata.wharton.upenn.edu")
WRDS_PORT = os.environ.get("WRDS_PORT", "9737")
WRDS_DB = os.environ.get("WRDS_DB", "wrds")


def _wrds_user() -> str:
    user = os.environ.get("WRDS_USER")
    if user:
        return user
    pgpass = Path(os.environ.get("PGPASSFILE", Path.home() / ".pgpass"))
    if pgpass.exists():
        for line in pgpass.read_text().splitlines():
            parts = line.split(":")
            if len(parts) >= 5 and parts[0] == WRDS_HOST:
                return parts[3]
    raise RuntimeError(
        "No WRDS username. Set WRDS_USER, or log in once with the `wrds` Python package "
        "so that ~/.pgpass holds your WRDS entry."
    )


def _conninfo() -> str:
    return f"host={WRDS_HOST} port={WRDS_PORT} dbname={WRDS_DB} user={_wrds_user()} sslmode=require"


def _psql() -> str:
    exe = shutil.which("psql")
    if not exe:
        raise RuntimeError("psql not found on PATH (install PostgreSQL client tools).")
    return exe


def copy_query_to_csv(sql: str, out_path: Path, timeout: int = 3600) -> int:
    """Run `sql` on WRDS and stream the result as CSV (with header) to out_path.

    Returns the number of data rows written.
    """
    sql = " ".join(sql.split())  # \copy must be on one line
    if ";" in sql:
        raise ValueError("Query must be a single statement without ';'")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, PGOPTIONS="-c default_transaction_read_only=on", PGCONNECT_TIMEOUT="30")
    cmd = [_psql(), _conninfo(), "-X", "-v", "ON_ERROR_STOP=1", "-c",
           f"\\copy ({sql}) to stdout with (format csv, header true)"]
    with open(out_path, "wb") as fh:
        proc = subprocess.run(cmd, stdout=fh, stderr=subprocess.PIPE, env=env, timeout=timeout)
    if proc.returncode != 0:
        out_path.unlink(missing_ok=True)
        raise RuntimeError(f"psql failed: {proc.stderr.decode(errors='replace').strip()}")
    with open(out_path, "rb") as fh:
        n = sum(1 for _ in fh)
    return max(n - 1, 0)


def scalar(sql: str) -> str:
    env = dict(os.environ, PGOPTIONS="-c default_transaction_read_only=on")
    proc = subprocess.run([_psql(), _conninfo(), "-X", "-At", "-c", sql],
                          capture_output=True, env=env, timeout=600)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.decode(errors="replace").strip())
    return proc.stdout.decode().strip()
