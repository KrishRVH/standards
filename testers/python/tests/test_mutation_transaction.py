"""Process-boundary tests for the mutually exclusive mutation transaction."""

from __future__ import annotations

import fcntl
import os
import shutil
import signal
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path
from time import monotonic, sleep
from typing import Literal

import pytest

PROJECT_ROOT = Path(__file__).parents[1]
RUNNER = PROJECT_ROOT / "scripts" / "run-mutation-transaction.py"
FAKE_MUTMUT = Path(__file__).parent / "fixtures" / "fake_mutmut.py"


@pytest.fixture(autouse=True)
def install_fake_mutmut(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Put the controllable mutmut executable on the runner's normal search path."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    (bin_dir / "mutmut").symlink_to(FAKE_MUTMUT)
    monkeypatch.setenv("PATH", str(bin_dir), prepend=os.pathsep)


def run_transaction(project: Path, mode: str) -> subprocess.CompletedProcess[str]:
    """Run one transaction synchronously at its public process seam."""
    return subprocess.run(  # noqa: S603 -- the executable and arguments are test-owned constants
        [sys.executable, "-I", str(RUNNER), mode],
        cwd=project,
        check=False,
        capture_output=True,
        text=True,
    )


def start_transaction(
    project: Path,
    mode: Literal["full", "incremental"],
) -> subprocess.Popen[str]:
    """Start one transaction whose overlap window the test controls."""
    return subprocess.Popen(  # noqa: S603 -- the executable and arguments are test-owned constants
        [sys.executable, "-I", str(RUNNER), mode],
        cwd=project,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )


def wait_until(condition: Callable[[], bool], description: str) -> None:
    """Wait briefly for a child-process effect or fail deterministically."""
    deadline = monotonic() + 10
    while not condition():
        if monotonic() >= deadline:
            raise AssertionError(f"Timed out waiting for {description}")
        sleep(0.01)


def lock_is_free(project: Path) -> bool:
    """Return whether no process holds the project's mutation lock."""
    with (project / ".mutmut-run.lock").open("a", encoding="utf-8") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return False
    return True


def complete_process(process: subprocess.Popen[str], release: Path) -> tuple[int, str, str]:
    """Release and collect a test-owned process, killing it only on timeout."""
    release.touch()
    try:
        stdout, stderr = process.communicate(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        stdout, stderr = process.communicate(timeout=10)
    return process.wait(), stdout, stderr


def test_full_and_incremental_overlap_fail_before_touching_shared_state(tmp_path: Path) -> None:
    """One project lock covers both transaction modes and all shared state."""
    (tmp_path / ".mutmut-floor").write_text("100\n", encoding="utf-8")
    old_state = tmp_path / "mutants" / "old-state"
    old_state.parent.mkdir()
    old_state.write_text("stale\n", encoding="utf-8")
    (tmp_path / "block-run").touch()
    first = start_transaction(tmp_path, "full")
    first_status = -1
    stdout = stderr = ""
    try:
        wait_until((tmp_path / "started").exists, "the first run to start mutmut")
        old_state_removed = not old_state.exists()

        shared_state = tmp_path / "mutants" / "shared-state"
        prior_report = tmp_path / "mutants" / "mutmut-cicd-stats.json"
        shared_state.parent.mkdir()
        shared_state.write_text("owned by first run\n", encoding="utf-8")
        prior_report.write_text("owned by first run\n", encoding="utf-8")

        second_full = run_transaction(tmp_path, "full")
        full_state = (shared_state.is_file(), prior_report.is_file())
        second_incremental = run_transaction(tmp_path, "incremental")
        incremental_state = (shared_state.is_file(), prior_report.is_file())
        command_log_while_locked = (tmp_path / "command.log").read_text(encoding="utf-8")
    finally:
        first_status, stdout, stderr = complete_process(first, tmp_path / "release")

    assert {
        "command_log_after_release": (tmp_path / "command.log").read_text(encoding="utf-8"),
        "command_log_while_locked": command_log_while_locked,
        "first_status": first_status,
        "full_diagnostic": ".mutmut-run.lock" in second_full.stderr,
        "full_state": full_state,
        "full_status": second_full.returncode,
        "incremental_state": incremental_state,
        "incremental_status": second_incremental.returncode,
        "old_state_removed": old_state_removed,
    } == {
        "command_log_after_release": "run\nexport-cicd-stats\n",
        "command_log_while_locked": "run\n",
        "first_status": 0,
        "full_diagnostic": True,
        "full_state": (True, True),
        "full_status": 2,
        "incremental_state": (True, True),
        "incremental_status": 2,
        "old_state_removed": True,
    }, f"{stdout}\n{stderr}"


def test_a_killed_runner_leaves_the_lock_held_until_mutmut_exits(tmp_path: Path) -> None:
    """The kernel holds the lock for the surviving mutmut and frees it without cleanup."""
    (tmp_path / ".mutmut-floor").write_text("100\n", encoding="utf-8")
    (tmp_path / "block-run").touch()
    runner = start_transaction(tmp_path, "full")
    try:
        wait_until((tmp_path / "started").exists, "the run to start mutmut")
        runner.kill()
        runner_status = runner.wait(timeout=10)

        (tmp_path / "block-run").unlink()
        refused = run_transaction(tmp_path, "incremental")
        (tmp_path / "release").touch()
        wait_until(lambda: lock_is_free(tmp_path), "the surviving mutmut to exit")
        rerun = run_transaction(tmp_path, "incremental")
    finally:
        (tmp_path / "release").touch()
        _ = runner.communicate(timeout=10)

    assert runner_status == -signal.SIGKILL
    assert refused.returncode == 2, refused.stderr
    assert rerun.returncode == 0, rerun.stderr
    assert (tmp_path / "command.log").read_text(encoding="utf-8") == (
        "run\nrun\nexport-cicd-stats\n"
    )


def test_a_descendant_that_outlives_a_failed_mutmut_keeps_the_lock(tmp_path: Path) -> None:
    """The runner's own exit never frees the lock for a process still running."""
    (tmp_path / "leave-descendant").touch()
    (tmp_path / "failure-command").write_text("run", encoding="utf-8")
    (tmp_path / "failure-code").write_text("7", encoding="utf-8")
    try:
        result = run_transaction(tmp_path, "full")
        held_after_exit = not lock_is_free(tmp_path)
    finally:
        (tmp_path / "release").touch()
    wait_until(lambda: lock_is_free(tmp_path), "the descendant to exit")

    assert result.returncode == 7, result.stderr
    assert held_after_exit


def test_the_lock_is_held_through_export(tmp_path: Path) -> None:
    """A run that has finished mutating still owns the shared report."""
    (tmp_path / ".mutmut-floor").write_text("100\n", encoding="utf-8")
    (tmp_path / "block-export-cicd-stats").touch()
    first = start_transaction(tmp_path, "incremental")
    first_status = -1
    stdout = stderr = ""
    try:
        wait_until((tmp_path / "started").exists, "the run to start exporting")
        refused = run_transaction(tmp_path, "incremental")
    finally:
        first_status, stdout, stderr = complete_process(first, tmp_path / "release")

    assert refused.returncode == 2, refused.stderr
    assert first_status == 0, f"{stdout}\n{stderr}"


def test_an_unknown_mode_is_refused_before_touching_shared_state(tmp_path: Path) -> None:
    """An unknown mode cannot fall through to either transaction."""
    cache = tmp_path / "mutants" / "cached-result"
    cache.parent.mkdir()
    cache.write_text("preserved\n", encoding="utf-8")

    result = run_transaction(tmp_path, "both")

    assert result.returncode == 2
    assert "Usage" in result.stderr
    assert cache.is_file()
    assert not (tmp_path / "command.log").exists()


def test_mutmut_command_failures_propagate_unchanged(tmp_path: Path) -> None:
    """Each mutmut subprocess status stops the transaction unchanged."""
    for index, (failure_command, failure_code, expected_log) in enumerate(
        (
            ("run", 7, "run\n"),
            ("export-cicd-stats", 9, "run\nexport-cicd-stats\n"),
        )
    ):
        project = tmp_path / str(index)
        project.mkdir()
        (project / ".mutmut-floor").write_text("0\n", encoding="utf-8")
        (project / "failure-command").write_text(failure_command, encoding="utf-8")
        (project / "failure-code").write_text(str(failure_code), encoding="utf-8")
        cache = project / "mutants" / "cached-result"
        cache.parent.mkdir()
        cache.write_text("preserved\n", encoding="utf-8")
        (project / "mutants" / "mutmut-cicd-stats.json").write_text(
            "stale export\n", encoding="utf-8"
        )

        result = run_transaction(project, "incremental")

        assert result.returncode == failure_code
        assert cache.is_file()
        assert not (project / "mutants" / "mutmut-cicd-stats.json").exists()
        assert (project / "command.log").read_text(encoding="utf-8") == expected_log


def test_checker_failure_propagates_after_export(tmp_path: Path) -> None:
    """The final isolated checker remains inside the locked transaction."""
    result = run_transaction(tmp_path, "incremental")

    assert result.returncode == 1
    assert "No mutation floor" in result.stderr
    assert (tmp_path / "command.log").read_text(encoding="utf-8") == "run\nexport-cicd-stats\n"


def test_score_checker_runs_isolated_from_a_sibling_module_shadow(tmp_path: Path) -> None:
    """The runner starts the checker with -I, so a module beside it cannot shadow json."""
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    for script in (RUNNER, RUNNER.with_name("check-mutation-score.py")):
        shutil.copyfile(script, scripts / script.name)
    (scripts / "json.py").write_text("raise RuntimeError('shadowed')\n", encoding="utf-8")
    (tmp_path / ".mutmut-floor").write_text("100\n", encoding="utf-8")

    result = subprocess.run(  # noqa: S603 -- the executable and arguments are test-owned constants
        [sys.executable, "-I", str(scripts / RUNNER.name), "full"],
        cwd=tmp_path,
        check=False,
        capture_output=True,
        text=True,
    )

    assert result.returncode == 0, result.stderr
