import asyncio
from pathlib import Path

import pytest

from monoprism.alignment import Alignment, Policy, align, plans, targets
from monoprism.analysis.workspace import inspect
from monoprism.manifest import read_workspace

DEMO = Path(__file__).parents[1] / "examples/resonance/pixi.toml"


@pytest.mark.network
@pytest.mark.parametrize("strategy", ["balanced", "aggressive", "conservative"])
def test_alignment_live(strategy):
    original = read_workspace(DEMO)
    snapshot = inspect(original)
    proposal = asyncio.run(align(DEMO, snapshot, Policy(strategy=strategy)))
    assert read_workspace(DEMO) == original
    assert proposal.report and proposal.report.diff
    assert proposal.report.solver.status == "solved"
    assert proposal.report.before == snapshot
    assert len(proposal.trials) <= 6


def test_policies_preserve_shared_features():
    snapshot = inspect(read_workspace(DEMO))
    policy = Policy(strategy="balanced", protected=["scipy"], excluded=["voice-api"])
    reasons = Alignment()
    options = targets(snapshot, policy, reasons)
    assert "scipy" not in options and "Protected" in reasons.reasons["scipy"]
    assert all(key[0] != "serving" for plan in plans(options, policy, snapshot) for key in plan)
    assert "numpy" not in options
    aggressive = Policy(strategy="aggressive")
    options = targets(snapshot, aggressive, Alignment())
    assert ("legacy", "numpy") in options["numpy"][0]
    assert all(("legacy", "python") not in pin for pin in options["python"])
    assert len(plans(options, aggressive, snapshot)) <= 6


def test_alignment_rejects_filtered_snapshot():
    from monoprism.safety import PrismError

    with pytest.raises(PrismError, match="unfiltered"):
        asyncio.run(
            align(
                DEMO,
                inspect(read_workspace(DEMO), platform="linux-64"),
                Policy(strategy="balanced"),
            )
        )


def test_network_failure_stops_search(monkeypatch):
    from monoprism.models import Report, Solver

    snapshot = inspect(read_workspace(DEMO))

    async def failed(*args):
        return Report(
            kind="simulate",
            snapshot=snapshot,
            solver=Solver(status="network_error", diagnostics=("Network failure",)),
        )

    monkeypatch.setattr("monoprism.alignment.solve_edits", failed)
    result = asyncio.run(align(DEMO, snapshot, Policy(strategy="balanced")))
    assert not result.report and len(result.trials) == 1
    assert result.trials[0].outcome == "network_error"


def test_protected_transitive_records():
    import gzip

    from monoprism.alignment import violation
    from monoprism.models import Report

    report = Report.model_validate_json(
        gzip.decompress((DEMO.parents[2] / "frontend/public/data/numpy.json.gz").read_bytes())
    )
    name = next(row.name for row in report.diff.resolved if not row.direct)
    assert (
        violation(report, Policy(strategy="aggressive", protected=[name]))
        == "Would change protected record " + name
    )
    assert (
        violation(report, Policy(strategy="aggressive", excluded=["evaluation"]))
        == "Would change excluded environment evaluation"
    )
    assert violation(report, Policy(strategy="balanced")) == "Would change major version of numpy"
