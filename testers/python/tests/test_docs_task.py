"""Process-boundary contract for the docstring coverage task."""

from __future__ import annotations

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


def docs_task_body() -> str:
    """Return the shell body of the copied docstring coverage task."""
    parsed = cast(object, tomllib.loads(TASKS.read_text(encoding="utf-8")))
    assert isinstance(parsed, dict)
    tasks = cast(dict[str, object], parsed).get("tasks")
    assert isinstance(tasks, dict)
    selected = cast(dict[str, object], tasks).get("py:docs")
    assert isinstance(selected, dict)
    run = cast(dict[str, object], selected).get("run")
    assert isinstance(run, str)
    return run


def test_docs_task_prints_the_report_when_interrogate_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    uv = tmp_path / "uv"
    uv.write_text(FAKE_UV, encoding="utf-8")
    uv.chmod(0o700)
    monkeypatch.setenv("PATH", str(tmp_path), prepend=os.pathsep)

    result = subprocess.run(  # noqa: S603 -- the shell body comes from the copied task fragment
        ["/bin/sh", "-c", docs_task_body()],
        cwd=tmp_path,
        check=False,
        capture_output=True,
        text=True,
    )

    assert result.returncode == 1
    assert "RESULT: FAILED" in result.stdout
