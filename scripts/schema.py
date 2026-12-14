"""Refresh the contract for serialized v1 reports. Run from the repository root."""

import json
from pathlib import Path

from monoprism.models import Report

if __name__ == "__main__":
    schema = {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        **Report.model_json_schema(mode="serialization"),
    }
    path = Path(__file__).resolve().parents[1] / "docs/report-v1.schema.json"
    path.write_text(json.dumps(schema, indent=2, sort_keys=True) + "\n", encoding="utf-8")
