import pytest
from conftest import MANIFEST, fixture, pkg, wheel
from hypothesis import given
from hypothesis import strategies as st

from monoprism.analysis.compare import compare
from monoprism.analysis.workspace import inspect


def diff(first, second):
    return compare(inspect(first), inspect(second), base="old").diff


def test_intent_distinct_from_resolution():
    first = fixture([pkg("audio", deps=["lib"]), pkg("lib", "2"), pkg("stale")])
    second = fixture(
        [pkg("audio", "2", "h1_0", ["lib"], "other"), pkg("lib", "1"), pkg("new")],
        MANIFEST.replace(">=1", ">=2"),
    )
    change = diff(first, second)
    assert change.summary.direct_changes == 1 and change.summary.resolved_changes == 4
    assert change.manifest[0].before.spec == ">=1"
    assert {x.name: x.kinds for x in change.resolved} == {
        "audio": ("upgrade", "build", "channel"),
        "lib": ("downgrade",),
        "stale": ("removed",),
        "new": ("added",),
    }
    assert [x.name for x in change.resolved if x.direct] == ["audio"]
    assert change.attribution == "observed_only"


def test_platform_solve_group_and_membership():
    added = MANIFEST + '\n[environments]\ndefault={features=[],solve-group="data"}\napi=[]'
    change = diff(
        fixture(),
        fixture(
            manifest=added,
            targets={
                ("default", "linux-64"): [pkg("audio")],
                ("default", "win-64"): [pkg("audio", subdir="win-64")],
                ("api", "linux-64"): [pkg("audio")],
            },
        ),
    )
    assert change.environments[0].kinds == ("added",)
    assert change.environments[1].kinds == ("solve_group", "platforms")
    assert change.summary.affected_platforms == ("linux-64", "win-64")


def test_pypi_source_and_pep440():
    a, b = fixture([wheel("audio", "1.0rc1")]), fixture([wheel("audio", "1.0")])
    assert diff(a, b).resolved[0].kinds == ("upgrade",)
    assert "source" in diff(b, fixture()).resolved[0].kinds
    mixed = inspect(fixture([wheel("audio", "1.0"), pkg("audio")]))
    assert len(mixed.packages) == 2
    assert not mixed.divergence


def test_build_change_keeps_versions():
    change = diff(fixture(), fixture([pkg("audio", build="h5_1")]))
    assert change.resolved[0].kinds == ("build",)


@pytest.mark.parametrize(
    "first,second", [("1.9", "1.10"), ("1.0dev1", "1.0"), ("3.0.0a1", "3.0"), ("1.0", "1.0post1")]
)
def test_conda_ordering(first, second):
    assert diff(fixture([pkg("audio", first)]), fixture([pkg("audio", second)])).resolved[
        0
    ].kinds == ("upgrade",)


@given(st.integers(1, 999), st.integers(1, 999))
def test_reversibility_and_identity(a, b):
    first, second = fixture([pkg("audio", str(a))]), fixture([pkg("audio", str(b))])
    forward, back = diff(first, second), diff(second, first)
    if a == b:
        assert not forward.resolved and not forward.manifest
    else:
        assert forward.resolved[0].after == back.resolved[0].before
        assert {forward.resolved[0].kinds, back.resolved[0].kinds} == {("upgrade",), ("downgrade",)}


def test_shared_declaration_count_independent_of_membership():
    expanded = MANIFEST + "\n[environments]\nmore=[]"
    both = {("default", "linux-64"): [pkg("audio")], ("more", "linux-64"): [pkg("audio")]}
    change = diff(fixture(), fixture(manifest=expanded, targets=both))
    assert change.summary.direct_changes == 0
    assert change.summary.affected_environments == ("more",)
    assert change.environments[0].kinds == ("added",)
    changed = diff(fixture(), fixture(manifest=expanded.replace(">=1", ">=0.5"), targets=both))
    assert changed.summary.direct_changes == 1
    assert changed.manifest[0].environments == ("default", "more")


def test_manifest_platform_change_with_stale_lock():
    more = MANIFEST.replace('["linux-64"]', '["linux-64","win-64"]')
    change = diff(fixture(), fixture(manifest=more))
    assert not change.resolved
    assert change.environments[0].kinds == ("platforms",)
    assert change.summary.affected_platforms == ("win-64",)
    assert not change.manifest


def test_virtual_package_delta_separate_from_locked_record():
    from dataclasses import replace

    old = fixture()
    new = replace(
        old,
        lock=old.lock.replace(
            b'{"name": "linux-64"}', b'{"name": "linux-64","virtual-packages":["__linux=4.18"]}'
        ),
    )
    change = diff(old, new)
    assert not change.manifest and not change.resolved
    assert change.virtual_packages[0].after == ("__linux=4.18",)
    assert change.summary.affected_environments == ("default",)


def test_constraints_do_not_add_edges():
    change = diff(fixture(), fixture(manifest=MANIFEST + '\n[constraints]\nlib=">=2"'))
    assert not change.summary.direct_changes and not change.resolved
    assert change.manifest[0].after.constraint_only
