# Local measurements

Recorded on 13 December 2026 on Fedora Linux 44 x86-64, AMD Ryzen 5 5600X, Python 3.13.16, Node 26.12.0 and headless Chrome 158.0.8127.36. The browser viewport was 1440 × 900. These results describe one machine, a production build and local assets. They do not predict cold starts on a hosted site or the duration of a network solve.

[Read the raw samples](benchmarks.json).

## Engine

| Workload | Records | Memberships | Requirements | First analysis | Warm median | JSON median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Resonance, real v7 lock | 815 | 1,704 | 5,906 | 155.13 ms | 137.12 ms | 2.85 ms |
| Synthetic scale test | 5,000 | 12,000 | 15,992 | 613.93 ms | 572.56 ms | 10.21 ms |

The timer starts with file bytes already in memory. It covers manifest and lock parsing, record identity, graph construction, divergence and report creation. It excludes importing Python, reading the original files, invoking Pixi and serializing JSON. The MatchSpec cache is cleared before the first run of each fixture. Warm analysis and serialization each use the median of nine runs. Serialized reports occupied 1,220,701 and 3,994,531 bytes, respectively.

The synthetic fixture models eight environments sharing 1,000 records. Each adds 500 more. The graph includes a cycle and cross-branch requirements. The generator uses reserved `.invalid` locators and never asks a solver to resolve the invented packages. This fixture stays outside the demo.

## Browser

| Operation | Median | Maximum |
| --- | ---: | ---: |
| Navigation to populated Resonance graph | 180 ms | 188 ms |
| Navigation to all recorded scenarios ready | 233 ms | 239 ms |
| Pin NumPy | 33.5 ms | 33.9 ms |
| Filter to voice-api | 32.9 ms | 33.1 ms |
| Switch to the NumPy upgrade | 34.7 ms | 35.3 ms |
| Select the shared synthetic root | 33.6 ms | 34.9 ms |
| Filter to a synthetic service | 32.8 ms | 33.0 ms |

Eleven fresh browser contexts each loaded the built app from a loopback Vite preview. The navigation timings use browser performance marks two animation frames after the first package control and the all-reports-ready flag, respectively. The browser process, server and OS caches were warm. The local two-second startup target was met in this sample.

The final context also ran eleven repetitions of each interaction. The timer covers dispatch through the updated DOM plus an animation frame. It includes frame scheduling, which puts a floor near 33 ms on this setup. CSS transitions can continue after the next paint. This is a responsiveness measurement, not a sustained frame-rate test. One file-import trial took 65 ms from the file change event to the synthetic workspace and eight rendered package controls appearing. The import has no repeated-sample estimate.

## Reproduce

Run after the [source setup](../README.md#from-a-source-checkout). Close other busy jobs and use an idle local preview port 4173. The Playwright command starts a preview if needed.

```sh
uv run python scripts/benchmark.py --runs 9
npm --prefix frontend run build
npm --prefix frontend run e2e -- --config playwright.measure.ts performance
```

The browser measurement generates the synthetic report using the project virtual environment and writes measurements to `frontend/test-results/performance.json`. Copy it before the next Playwright invocation. For a standalone synthetic file, choose a new path with `uv run python scripts/benchmark.py --fixture-only --output scale.json`.

To regenerate the optional walkthrough on Chromium with FFmpeg and `libwebp_anim`, use `npm --prefix frontend run e2e -- --config playwright.measure.ts record`. The resulting `frontend/test-results/walkthrough.webp` contains a capture of the interactive application.
