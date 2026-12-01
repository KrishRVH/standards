"""Boundary test for the configured Coverage exclusions."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import cast

CONFIG = Path(__file__).parents[1] / "pyproject.toml"


def run_coverage(project: Path, command: str, *arguments: str) -> subprocess.CompletedProcess[str]:
    """Run one Coverage command under the project configuration."""
    return subprocess.run(  # noqa: S603 -- the interpreter and arguments are test-owned
        [
            sys.executable,
            "-m",
            "coverage",
            command,
            f"--rcfile={CONFIG}",
            f"--data-file={project / '.coverage'}",
            *arguments,
        ],
        cwd=project,
        check=False,
        capture_output=True,
        text=True,
    )


def test_exclusions_match_statements_but_not_trailing_text_that_mentions_them(
    tmp_path: Path,
) -> None:
    (tmp_path / "module.py").write_text(
        "\n".join(
            (
                'def mentions_the_guard() -> int:  # runs under if __name__ == "__main__":',
                "    return 1",
                "",
                "",
                "def mentions_the_raise(*, flag: bool) -> int:",
                "    if flag:  # a subclass would raise NotImplementedError",
                "        return 1",
                "    return 0",
                "",
                "",
                "def placeholder() -> None:",
                "    raise NotImplementedError",
                "",
                "",
                'if __name__ == "__main__":',
                "    mentions_the_guard()",
                "",
            )
        ),
        encoding="utf-8",
    )

    run = run_coverage(tmp_path, "run", "--source=.", "module.py")
    report = run_coverage(tmp_path, "json", "--fail-under=0", "-o", "coverage.json")

    assert run.returncode == 0, run.stderr
    assert report.returncode == 0, report.stderr
    files = cast(
        "dict[str, dict[str, dict[str, object]]]",
        json.loads((tmp_path / "coverage.json").read_text(encoding="utf-8")),
    )["files"]
    assert files["module.py"]["excluded_lines"] == [12, 15, 16]
