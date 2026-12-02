#!/usr/bin/env python3
"""Controllable mutmut process boundary for transaction tests."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from time import monotonic, sleep


def append_command(command: str) -> None:
    """Record one fake mutmut command durably enough for process tests."""
    with Path("command.log").open("a", encoding="utf-8") as log:
        _ = log.write(f"{command}\n")


def configured_failure(command: str) -> int | None:
    """Return the configured failure code for this command, if any."""
    failure_command = Path("failure-command")
    if not failure_command.is_file():
        return None
    if failure_command.read_text(encoding="utf-8").strip() != command:
        return None
    return int(Path("failure-code").read_text(encoding="utf-8").strip())


def wait_for_release() -> None:
    """Wait for the test's release marker; a test may kill the runner, so the wait is bounded."""
    deadline = monotonic() + 20
    while not Path("release").exists() and monotonic() < deadline:
        sleep(0.01)


def wait_if_blocked(command: str) -> None:
    """Expose a deterministic overlap window inside one command."""
    if not Path(f"block-{command}").is_file():
        return
    Path("started").touch()
    wait_for_release()


def leave_descendant() -> None:
    """Fork a process that outlives this command until the test releases it."""
    if not Path("leave-descendant").is_file() or os.fork() != 0:
        return
    os.closerange(0, 3)
    wait_for_release()
    sys.exit(0)


def export_report() -> None:
    """Write one complete, non-vacuous mutmut report."""
    report = {
        "check_was_interrupted_by_user": 0,
        "killed": 1,
        "no_tests": 0,
        "segfault": 0,
        "skipped": 0,
        "suspicious": 0,
        "survived": 0,
        "timeout": 0,
        "total": 1,
    }
    output = Path("mutants/mutmut-cicd-stats.json")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(f"{json.dumps(report, sort_keys=True)}\n", encoding="utf-8")


def main(arguments: list[str]) -> int:
    """Implement the two mutmut subcommands used by the transaction runner."""
    if len(arguments) != 1 or arguments[0] not in {"run", "export-cicd-stats"}:
        return 2
    command = arguments[0]
    append_command(command)
    if command == "run":
        leave_descendant()
    failure = configured_failure(command)
    if failure is not None:
        return failure
    wait_if_blocked(command)
    if command == "export-cicd-stats":
        export_report()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
