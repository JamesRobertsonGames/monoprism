"""Public wire format and the consumer used in the inactive CI example."""

import gzip
import json
import subprocess
import sys
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from monoprism.models import Report

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "frontend/public/data"
SCHEMA = json.loads((ROOT / "docs/report-v1.schema.json").read_bytes())


def recording(name):
    return gzip.decompress((DATA / (name + ".json.gz")).read_bytes())


def test_schema_is_current():
    Draft202012Validator.check_schema(SCHEMA)
    schema = {key: value for key, value in SCHEMA.items() if key != "$schema"}
    assert schema == Report.model_json_schema(mode="serialization")


@pytest.mark.parametrize("id", ["baseline", "numpy", "legacy", "python", "ffmpeg"])
def test_schema_validates_recordings(id):
    data = recording(id)
    payload = json.loads(data)
    Draft202012Validator(SCHEMA).validate(payload)
    assert json.loads(Report.model_validate_json(data).model_dump_json()) == payload


def job_summary(data):
    return subprocess.run(
        [sys.executable, "-I", str(ROOT / "scripts/summary.py")],
        input=data,
        capture_output=True,
        timeout=10,
    )


def test_job_summary_includes_observations_and_rejects_markup():
    data = recording("numpy")
    result = job_summary(data)
    assert result.returncode == 0 and not result.stderr
    assert b"| Resolved record changes | 8 |" in result.stdout
    assert b"| Transitive record changes | 2 |" in result.stdout
    assert b"`audio-processing`, `evaluation`" in result.stdout
    payload = json.loads(data)
    payload["snapshot"]["name"] = "[link](https://example.org)"
    error = job_summary(json.dumps(payload).encode())
    assert error.returncode != 0 and not error.stdout and b"example.org" not in error.stderr
    assert job_summary(recording("legacy")).returncode != 0
