"""Contracts for the copied Python documentation and mutation tasks."""

import os
import subprocess
import tomllib
from pathlib import Path
from typing import cast

import pytest

TASKS = Path(".config/mise/conf.d/20-python.toml")
FAKE_UV = """#!/bin/sh
while [ "$#" -gt 0 ]; do
  if [ "$1" = --output ]; then
    echo "RESULT: FAILED" > "$2"
    exit 1
  fi
  shift
done
"""


def task(name: str) -> dict[str, object]:
    """Return one typed task table from the copied mise fragment."""
    parsed = cast(object, tomllib.loads(TASKS.read_text(encoding="utf-8")))
    assert isinstance(parsed, dict)
    tasks = cast(dict[str, object], parsed).get("tasks")
    assert isinstance(tasks, dict)
    selected = cast(dict[str, object], tasks).get(name)
    assert isinstance(selected, dict)
    return cast(dict[str, object], selected)


def task_run(name: str) -> str:
    """Return one task's shell body."""
    run = task(name).get("run")
    assert isinstance(run, str)
    return run


def test_mandatory_mutation_gate_uses_the_shared_full_transaction() -> None:
    run = task_run("py:mutants")

    assert run == "uv run python -I scripts/run-mutation-transaction.py full"
    depends = task("py:standards:check").get("depends")
    assert isinstance(depends, list)
    assert "py:mutants" in depends
    assert "py:mutants:incremental" not in depends


def test_incremental_mutation_task_uses_the_same_transaction_boundary() -> None:
    run = task_run("py:mutants:incremental")

    assert run == "uv run python -I scripts/run-mutation-transaction.py incremental"


def test_docs_task_prints_the_report_when_interrogate_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    uv = tmp_path / "uv"
    uv.write_text(FAKE_UV, encoding="utf-8")
    uv.chmod(0o700)
    monkeypatch.setenv("PATH", str(tmp_path), prepend=os.pathsep)

    result = subprocess.run(  # noqa: S603 -- the shell body comes from the copied task fragment
        ["/bin/sh", "-c", task_run("py:docs")],
        cwd=tmp_path,
        check=False,
        capture_output=True,
        text=True,
    )

    assert result.returncode == 1
    assert "RESULT: FAILED" in result.stdout
