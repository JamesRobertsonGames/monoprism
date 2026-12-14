> [!IMPORTANT]
> **For demo use only.** Monoprism is a personal demonstration project. Please use the bundled Resonance workspace to explore it. Production use and ongoing support are outside the scope of this project.

# <img src="frontend/public/prism.svg" width="40" alt=""> Monoprism

**See what changes before you ship.** Monoprism maps dependencies across [Pixi](https://pixi.sh/) environments, compares lockfiles against Git, and uses Pixi’s resolver to test upgrades in a temporary workspace.

In the bundled audio monorepo, two services use FFmpeg. Upgrading it changes locked records in **four** services. The graph shows which services depend on FFmpeg. The comparison shows which service owners have changes to review.

![Monoprism tracing NumPy across environments, comparing a recorded upgrade and inspecting a conflict](docs/images/walkthrough.webp)

[Still image](docs/images/flow.png) · [One-minute tour](docs/demo.md) · [CLI reference](docs/cli.md) · [Report schema](docs/report.md) · [Engineering notes](docs/engineering.md)

## Run the demo

Use [uv](https://docs.astral.sh/uv/), Python 3.12+ and a recent Node.js with npm. The demo includes real, recorded solves. You can explore them without installing Pixi or creating a workspace.

```sh
git clone https://github.com/JamesRobertsonGames/monoprism.git
cd monoprism
uv sync --locked
npm --prefix frontend ci --ignore-scripts --no-audit --no-fund
npm --prefix frontend run build
uv run monoprism demo
```

The viewer opens on loopback. Add `--no-browser` to print the local URL instead. Press Ctrl+C to stop the server.

**Try it in 30 seconds.** Select **numpy** to highlight its paths. Choose **Simulate NumPy 2.2**, toggle **Before** and **After**, then open **Changes**. One manifest edit changes eight records in two environments across three platforms. To see a failed solve, select **Simulate → NumPy 2 on legacy**.

<details>
<summary>Install the local wheel or run the static viewer</summary>

Build the frontend first, then run these commands from the repository root.

```sh
uv build
uv tool install ./dist/monoprism-0.1.0-py3-none-any.whl
monoprism demo
```

The wheel includes the UI, fonts, and demo. Installed users need no Node.js. For the offline, read-only version, serve `frontend/dist/` using `npm --prefix frontend run preview`. See [static viewer instructions](docs/static.md).

</details>

## Inspect your workspace

Run these commands from a workspace after installing the wheel. From a source checkout, prefix each command with `uv run` and pass `-m /path/to/workspace`.

```sh
monoprism                         # Open the nearest workspace
monoprism inspect -e api -p linux-64 --no-browser
monoprism diff main               # Compare current files with a Git revision
monoprism diff main --json > changes.json
monoprism simulate 'numpy>=2' --feature analysis
```

- **Flow** connects environments, package families and resolved versions. Solid bands show direct membership in at least one selected target. Dashed bands show transitive paths. Press `/` to search and Escape to clear a selection.
- **Packages** exposes exact builds, channels and platforms. Pin a package to inspect the constraints and paths that bring it into an environment.
- **Divergence** highlights differences across environments. Separate versions can be intentional.
- **Changes** separates manifest edits from observed lockfile changes. The comparison reads Git objects without switching branches or changing your files.

[![Monoprism comparison showing changes by package, environment and platform](docs/images/changes.png)](docs/images/changes.png)

## Test an upgrade

Live solves require [Pixi 0.86.0](https://github.com/prefix-dev/pixi/releases/tag/v0.86.0) on PATH. Monoprism copies the manifest, lockfile and supported configuration into a temporary directory. Pixi resolves the whole workspace with installation disabled, preserving solve groups. It may download channel metadata. **No workspace tasks run and no changes are written back.**

In the legacy NumPy example, select **Adjust constraints and re-solve**. Leave Numba blank and click **Find matching versions**. Monoprism keeps your NumPy request and tries a newer Numba. If Pixi identifies another direct blocker such as SciPy, Monoprism can retry automatically. Review the proposed versions, edit ranges or verify exact pins with another solve.

Matching tries up to four proposals in one feature. A successful solve establishes that Pixi found a resolution. Run your service tests separately to verify runtime compatibility.

## Align dependencies across environments

Choose **Align dependencies** in the local viewer. Protect individual packages, exclude environments, or adjust the Python, CUDA and downgrade policies. **Find alignment** tests up to six combinations of versions already present in the original lock.

![Choosing alignment protections, reviewing a real Pixi proposal, and comparing the before and after graphs](docs/images/alignment.webp)

| Strategy | How Monoprism chooses a proposal |
| --- | --- |
| Conservative | Prefer the fewest changed records among proposals that reduce version splits. |
| Balanced | Maximise the reduction in distinct versions, then minimise changed records. |
| Aggressive | Use the Balanced ranking and allow direct dependencies to cross major versions. |

The search counts distinct versions for each directly declared package name across all targets. Expand a row to investigate remaining splits or inspect rejected candidates under **Candidate results and solver diagnostics**. The search is bounded and may miss better solutions. [How the search works](docs/engineering.md#alignment-search)

## Use reports in CI

Monoprism produces a [versioned JSON report](docs/report-v1.schema.json) for scripts, CI and coding agents. The Python engine generates it independently of the React viewer. Open a saved file through **Workspace → Open a local JSON report**.

```sh
uv run monoprism diff main -m examples/resonance --json > changes.json
uv run python scripts/summary.py < changes.json
```

The recorded NumPy upgrade produces this `diff.summary` object.

```json
{
  "direct_changes": 1,
  "resolved_changes": 8,
  "affected_environments": ["audio-processing", "evaluation"],
  "affected_platforms": ["linux-64", "osx-arm64", "win-64"]
}
```

The [GitHub Actions example](docs/ci-example.yml) checks out full history, creates a Markdown job summary and saves the report as an artifact. Review report access before enabling it. Package names and dependency structure can be sensitive even after credential redaction.

## Support and limits

| Capability | Scope |
| --- | --- |
| Inspection | `pixi.toml`, a subset of `[tool.pixi]` in `pyproject.toml`, Conda and PyPI records. Lock v7 tested with Pixi 0.86.0 and py-rattler 0.30.0. Synthetic coverage for v6. |
| Git diff | Regular manifest and lock files at the same paths in both revisions. Includes local edits. |
| Live solves | Existing direct Conda binary dependencies outside target tables in a conda-forge `pixi.toml` workspace. Private channels, PyPI solves, source dependencies and activation scripts are unsupported. |
| Alignment | One unfiltered workspace. Protected packages keep their exact records. Imported JSON and static builds are read-only. |

Unknown requirements remain visible. Extras, nested dependency groups and advanced selectors can leave paths incomplete. See [analysis semantics and limitations](docs/engineering.md).

## Development

The [Resonance manifest](examples/resonance/pixi.toml) and [lock](examples/resonance/pixi.lock) cover eight environments and three platforms. The [recording catalog](frontend/public/data/catalog.json) includes input hashes, solver version and generation time. Run the quick start first, then verify your checkout.

```sh
uv run python scripts/record_demo.py --check
uv run pytest --cov=monoprism --cov-report=term-missing
uv run ruff check src tests scripts
uv run ruff format --check src tests scripts
uv run mypy
npm --prefix frontend test
npm --prefix frontend run e2e
```

Browser tests use Chrome on Linux when available. Otherwise install Chromium with `cd frontend && npx playwright install chromium`. To run the additional real-solver tests, put Pixi 0.86.0 on PATH and allow access to conda-forge.

```sh
uv run pytest -m network
npm --prefix frontend run e2e -- --config playwright.measure.ts align live
```

[Demo data and recordings](docs/demo.md) · [Measured performance](docs/performance.md) · [MIT license](LICENSE)
