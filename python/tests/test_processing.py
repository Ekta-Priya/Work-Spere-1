from __future__ import annotations

import csv
import io
import json
from datetime import datetime, timezone

import pytest

from worksphere_analytics.processing import ExportError, process_export


CSV_HEADER = (
    "task_id,organization_id,assignee_id,status,created_at,completed_at,due_at\n"
)


def test_streams_tasks_and_writes_overdue_and_summary(tmp_path):
    source = io.StringIO(
        CSV_HEADER
        + "t1,o1,u1,completed,2026-01-01T00:00:00Z,2026-01-01T12:00:00Z,\n"
        + "t2,o1,u2,in_progress,2026-01-01T00:00:00Z,,2026-01-02T00:00:00Z\n"
        + "t3,o1,u2,cancelled,2026-01-01T00:00:00Z,,2026-01-02T00:00:00Z\n"
    )
    summary = process_export(
        source,
        tmp_path / "reports" / "overdue.csv",
        tmp_path / "reports" / "summary.json",
        as_of=datetime(2026, 1, 3, tzinfo=timezone.utc),
    )

    assert summary.processed_tasks == 3
    assert summary.completed_tasks == 1
    assert summary.overdue_tasks == 1
    assert summary.average_cycle_time_hours == 12.0
    assert summary.assignees["u2"] == {"tasks": 2, "completed": 0, "overdue": 1}
    with (tmp_path / "reports" / "overdue.csv").open(newline="", encoding="utf-8") as report:
        overdue_rows = list(csv.DictReader(report))
    assert [row["task_id"] for row in overdue_rows] == ["t2"]
    assert json.loads((tmp_path / "reports" / "summary.json").read_text())[
        "processed_tasks"
    ] == 3


@pytest.mark.parametrize(
    "row, message",
    [
        ("t1,o1,u1,completed,2026-01-02T00:00:00Z,2026-01-01T00:00:00Z,\n", "cannot precede"),
        ("t1,o1,u1,completed,2026-01-01T00:00:00Z,,\n", "need completed_at"),
        ("t1,o1,u1,unknown,2026-01-01T00:00:00Z,,\n", "unsupported status"),
        ("t1,o1,u1,open,2026-01-01T00:00:00,,\n", "include a timezone"),
    ],
)
def test_rejects_invalid_records(tmp_path, row, message):
    source = io.StringIO(CSV_HEADER + row)
    with pytest.raises(ExportError, match=message):
        process_export(source, tmp_path / "overdue.csv", tmp_path / "summary.json")


def test_rejects_missing_header(tmp_path):
    with pytest.raises(ExportError, match="missing required columns"):
        process_export(
            io.StringIO("task_id,status\nt1,open\n"),
            tmp_path / "overdue.csv",
            tmp_path / "summary.json",
        )
