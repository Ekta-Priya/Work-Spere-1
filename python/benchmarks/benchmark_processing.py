"""Reproducible wall-time and peak-memory benchmark for CSV streaming."""

from __future__ import annotations

import argparse
import tempfile
import time
import tracemalloc
from datetime import datetime, timezone
from pathlib import Path

from worksphere_analytics.processing import process_export


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--rows", type=int, default=100_000)
    count = parser.parse_args().rows
    if count < 1:
        parser.error("--rows must be positive")

    with tempfile.TemporaryDirectory() as directory:
        output = Path(directory)
        input_path = output / "tasks.csv"
        with input_path.open("w", encoding="utf-8", newline="") as generated:
            generated.write(
                "task_id,organization_id,assignee_id,status,created_at,completed_at,due_at\n"
            )
            for index in range(count):
                generated.write(
                    f"task-{index},org-demo,user-{index % 100},open,"
                    "2026-01-01T00:00:00Z,,2026-01-02T00:00:00Z\n"
                )
        tracemalloc.start()
        started = time.perf_counter()
        with input_path.open(encoding="utf-8", newline="") as source:
            summary = process_export(
                source,
                output / "overdue.csv",
                output / "summary.json",
                as_of=datetime(2026, 1, 3, tzinfo=timezone.utc),
            )
        elapsed = time.perf_counter() - started
        _, peak = tracemalloc.get_traced_memory()
        tracemalloc.stop()
        print(
            f"rows={summary.processed_tasks} elapsed_seconds={elapsed:.3f} "
            f"peak_traced_mib={peak / (1024 * 1024):.2f}"
        )


if __name__ == "__main__":
    main()
