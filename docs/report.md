# Report contract v1

[JSON Schema](report-v1.schema.json) describes the serialized report. Generate it with `uv run python scripts/schema.py`. The Python model is `monoprism.models.Report`. All report kinds use the same shape. Arrays and explicit nulls keep a missing value distinct from an empty finding.

```sh
uv run monoprism inspect -m examples/resonance --json > workspace.json
uv run monoprism diff HEAD -m examples/resonance --json > changes.json
uv run python scripts/summary.py < changes.json
```

## Envelope

| Field | Meaning |
| --- | --- |
| `schema_version`, `tool_version` | Integer format version and producing Monoprism release. Reject unsupported schema versions. |
| `kind` | `inspect`, `diff` or `simulate`. |
| `snapshot` | Current lock for inspection and Git comparison, replacement lock for a solved simulation, original lock for an unsuccessful attempt. |
| `before`, `diff` | Both present for a Git comparison or successful solve, otherwise null. |
| `solver` | Status, exact Pixi version if available, requested expression and feature, attempted manifest SHA-256, sanitized diagnostics and `runtime_verified: false`. |
| `limitations` | Report-wide notes. Also read each snapshot’s limitations. |

Analysis is deterministic for identical inputs. Generation time and host are stored in the separate recording catalog. Identical requests against changing repodata may produce new locks.

## Snapshot

- `name`, `manifest`, `manifest_sha256`, `lock_sha256` and `lock_version` identify the workspace and input bytes. `selection` records CLI environment and platform filters. Null means unrestricted.
- `environments[]` carries features, solve group, sanitized channels, manifest presence and selected, declared and locked platform names. `platforms[]` is the target list across the selection.
- `packages` maps opaque record IDs to artifacts. Use the dictionary in the same snapshot as the reference. Preserve ecosystem, name, target platform, subdirectory, version spelling, build, channel, source kind, artifact fingerprint and available SHA-256. `platform_specific` can be null. `native_requirements` is evidence of known runtime dependencies. `constrains` does not create dependencies. `requires_python` is preserved for PyPI records when available.
- `resolutions[]` stores one environment/platform projection, its underlying subdirectory, lock presence, virtual packages and member IDs. `roots[]` describes declared dependencies and constraint-only entries with `feature`, `section`, optional target `selector`, `spec`, record ID and status. Edges point from `parent` to required `child`. Only `resolved` edges and resolved, non-constraint roots are evidence of a confirmed path.
- `unresolved` means missing or unreadable metadata, `conditional` means activation or matching could not be established, `mismatch` indicates a record outside a checked specification, and `virtual` identifies a system requirement. A null record or child is not an artifact.
- `divergence[]` gives the ecosystem, name, observed dimensions, records, versions, environments, platforms and whether differences exist within one platform. `compatibility` is `unknown`. Version/build differences alone do not indicate failure.

## Comparison

The base is a full Git object ID or the label `Original lock`. `manifest[]` contains effective declaration edits and their environment and platform coverage. `environments[]` records additions, removals, feature, channel, platform or group changes. `virtual_packages[]` records changed system requirements. Coverage lists describe the union of affected names. Consult resolutions for exact environment/platform combinations.

`resolved[]` compares one package slot within a single environment and platform. Read `before` from `report.before.packages` and `after` from `report.snapshot.packages`. Null on one side denotes an addition or removal. The `direct` flag identifies a direct declaration on either side. `kinds` can contain `added`, `removed`, `upgrade`, `downgrade`, `version`, `build`, `channel`, `source`, `subdir`, `artifact` or `hash`. A generic version change avoids assuming an ordering when the ecosystems differ or comparison is inconclusive.

`summary.direct_changes` counts distinct effective declaration edits excluding constraint-only entries. `summary.resolved_changes` counts rows, once each even if several kinds changed. `affected_environments` and `affected_platforms` include manifest and membership edits. `attribution` is always `observed_only`.

## Status and exit behavior

| Exit | Status | Consumer action |
| ---: | --- | --- |
| 0 | `not_run` | Inspection or comparison completed. There is no new solve. |
| 0 | `solved` | Review the resulting diff and plan target tests. |
| 2 | `unsupported` | Read diagnostics for workspace, request, feature or tool-version limitations. |
| 3 | `unsatisfiable` | Inspect the reported incompatibility and requested constraint. |
| 3 | `unavailable` | Inspect platform and package availability. |
| 4 | `network_error`, `timeout`, `missing_pixi`, `error` | Address infrastructure or unknown errors before drawing compatibility conclusions. |

Invalid arguments, unreadable files or invalid workspaces can fail before a snapshot exists. With `--json`, these exit 2 with a separate object such as `{"schema_version":1,"error":"Malformed TOML. Check syntax and UTF-8 encoding."}`. Check for `error` before validating the report. Do not use human help or version output as report input.

## Coding-agent example

An agent evaluating a proposed PR can use the installed library to obtain an impact list without running tasks from the checkout. The base revision, interpreter and tool should come from the trusted caller.

```python
import subprocess
from monoprism.models import Report

result = subprocess.run(
    ["monoprism", "diff", "main", "-m", "examples/resonance", "--json"],
    capture_output=True, timeout=90, check=True,
)
report = Report.model_validate_json(result.stdout)
if report.schema_version != 1 or report.diff is None:
    raise ValueError("Expected a v1 comparison")
for edit in report.diff.manifest:
    print("Declaration", edit.before, edit.after)
targets = sorted({(row.environment, row.platform) for row in report.diff.resolved})
for target in targets:
    print("Review target", *target)
for name in report.diff.summary.affected_environments:
    print("Affected service", name)
```

For the recorded NumPy upgrade, a useful review would identify one declaration in `analysis`, six changed NumPy records and two other removed runtime records. It would suggest smoke tests for `audio-processing` and `evaluation` on all three targets. It should leave the cause of the runtime removals open. A separate failed legacy simulation supplies evidence about that request only.

The [CI example](ci-example.yml) is inert in this checkout. It assumes the trusted base contains Monoprism at its root and inspects the proposed merge result. For another layout, use a reviewed tool source and update the workspace path. Only use external artifacts where policy permits sharing the report. The summary helper validates input and emits plain Markdown. No divergence threshold or rollout policy is built in.
