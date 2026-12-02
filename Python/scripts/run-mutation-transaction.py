"""Run one mutually exclusive mutmut transaction for this project."""

from __future__ import annotations

import fcntl
import shutil
import subprocess
import sys
from pathlib import Path

LOCK = Path(".mutmut-run.lock")
MUTANTS = Path("mutants")
REPORT = MUTANTS / "mutmut-cicd-stats.json"


def main(arguments: list[str]) -> int:
    """Hold the project lock across state preparation, mutation, export, and validation."""
    if len(arguments) != 1 or arguments[0] not in {"full", "incremental"}:
        print("Usage: run-mutation-transaction.py <full|incremental>", file=sys.stderr)
        return 2
    checker = Path(__file__).with_name("check-mutation-score.py")
    commands = (
        ["mutmut", "run"],
        ["mutmut", "export-cicd-stats"],
        [sys.executable, "-I", str(checker)],
    )
    with LOCK.open("a", encoding="utf-8") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print(
                f"Another Python mutation run holds {LOCK}. "
                + "The lock clears when its last process exits.",
                file=sys.stderr,
            )
            return 2
        if arguments[0] == "full":
            if MUTANTS.exists():
                shutil.rmtree(MUTANTS)
        else:
            REPORT.unlink(missing_ok=True)
        for command in commands:
            # Each command and its descendants inherit the lock's descriptor, so the
            # kernel holds the lock until the last of them exits, however the runner ends.
            status = subprocess.run(  # noqa: S603 -- the transaction owns the configured tool command
                command, check=False, pass_fds=[lock.fileno()]
            ).returncode
            if status != 0:
                return status
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
