"""Command-line entry point for streaming task activity exports."""

from __future__ import annotations

import argparse
import json
import logging
from datetime import datetime
from pathlib import Path

from .processing import process_export


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate reports from a WorkSphere task CSV.")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--overdue-csv", type=Path, required=True)
    parser.add_argument("--summary-json", type=Path, required=True)
    parser.add_argument("--as-of", help="ISO-8601 timestamp; defaults to the current UTC time.")
    arguments = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    as_of = datetime.fromisoformat(arguments.as_of.replace("Z", "+00:00")) if arguments.as_of else None
    with arguments.input.open(newline="", encoding="utf-8-sig") as source:
        summary = process_export(
            source, arguments.overdue_csv, arguments.summary_json, as_of=as_of
        )
    print(json.dumps(summary.__dict__, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
