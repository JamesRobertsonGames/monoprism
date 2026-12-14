"""Summarise a v1 comparison on stdin. No network access or exit policy on drift."""

import sys

from pydantic import ValidationError

from monoprism.models import Report
from monoprism.safety import PrismError, label


def names(items: tuple[str, ...]) -> str:
    # Only simple identifiers may enter Markdown. Cap long lists for CI output.
    suffix = f" and {len(items) - 12} more" if len(items) > 12 else ""
    return ", ".join(f"`{label(name)}`" for name in items[:12]) + suffix or "None"


def summary(report: Report) -> str:
    if not report.diff:
        raise ValueError("Expected a comparison report.")
    diff = report.diff
    change = diff.summary
    return "\n".join(
        [
            f"## Monoprism · {label(report.snapshot.name)}",
            "",
            "| Measure | Count |",
            "| --- | ---: |",
            f"| Direct declaration changes | {change.direct_changes} |",
            f"| Resolved record changes | {change.resolved_changes} |",
            f"| Transitive record changes | {sum(not item.direct for item in diff.resolved)} |",
            f"| Solve group changes | {sum('solve_group' in item.kinds for item in diff.environments)} |",
            "",
            f"**Environments**  {names(change.affected_environments)}",
            "",
            f"**Platforms**  {names(change.affected_platforms)}",
            "",
            "Changes count each environment and platform separately. Review the JSON for builds and constraints. Runtime compatibility is unverified.",
        ]
    )


if __name__ == "__main__":
    try:
        print(summary(Report.model_validate_json(sys.stdin.buffer.read())))
    except (PrismError, ValidationError, ValueError):
        sys.exit("Supply a valid v1 diff or successful simulation on stdin.")
