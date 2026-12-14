# Monoprism CLI

Run these commands from the repository root. Replace `examples/resonance` with a real workspace directory or manifest. From an installed CLI inside a Pixi workspace, plain `monoprism` finds the nearest manifest and opens the viewer.

```sh
uv run monoprism inspect -m examples/resonance
uv run monoprism inspect -m examples/resonance -e evaluation -p linux-64 --no-browser
uv run monoprism diff HEAD -m examples/resonance --json > changes.json
uv run monoprism simulate 'python=3.13' -m examples/resonance --feature serving
uv run monoprism simulate 'numpy>=2' -m examples/resonance --feature legacy --json
```

| Command | Result |
| --- | --- |
| `monoprism` or `inspect` | Inspect a manifest and its sibling lock without a network request. |
| `diff main` | Read blobs from the named Git commit and compare them with current files, including uncommitted edits. No checkout or fetch. |
| `simulate 'numpy>=2'` | Edit a direct binary Conda declaration in a temporary copy, run Pixi and compare the resulting lock. |
| `demo` | Serve Resonance on loopback. With `--json` or `--output`, return its baseline. |
| `--help`, `--version` | Show usage or the installed version. |

- `-m, --manifest-path`, `-e, --environment` and `-p, --platform` select inputs and report scope. Scope filters never split solve groups.
- `--json` writes one machine-readable object to stdout. `-o, --output` creates a new `.json` file exclusively. Both avoid launching a browser.
- `--no-browser` prints a terminal summary. Add `--serve` for a local viewer URL. `demo` serves even with `--no-browser`. `-v, --verbose` expands terminal output.
- On `simulate`, use `-f, --feature` to choose one declaration, including `default` or `environment:NAME` for an inline declaration. `--timeout` defaults to 120 seconds. `--offline` depends on the available Pixi cache.

Exit codes are **0** for inspection, comparison or successful resolution, **2** for bad input or unsupported requests, **3** for conflicts or unavailable candidates and **4** for resolver, network or timeout failures. Divergence alone never fails a command.
