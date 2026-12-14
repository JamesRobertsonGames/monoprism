# A one-minute technical walkthrough

Launch `uv run monoprism demo` after building the viewer. The upper-right **Guided tour** is optional. Exit at any time to take control.

| Time | Action and narration |
| --- | --- |
| 0–10 s | Start on Resonance. “Eight environments share this lock. Each band is a package membership. The version counts can overlap when platforms differ.” |
| 10–20 s | Pin **numpy**. “Seven services use three versions. Three environments are still on 1.26.4.” Open **Constraints by feature** to show where those declarations live. |
| 20–35 s | Select **Simulate NumPy 2.2**. “This is a recorded full Pixi solve. Audio processing and evaluation share the quality group.” Toggle **Before** and **After**. “One edit, eight changed target records across three platforms.” |
| 35–50 s | Select **legacy-pipeline**, then **Check NumPy 2 on legacy**. “A separate attempt to align the archival pipeline failed. Numba 0.59 requires NumPy below 1.27 here.” Open **View diagnostics**. “The graph still shows the original lock.” |
| 50–60 s | Close the dialog and choose **Simulate → FFmpeg 7.1**. “Two services actually use FFmpeg. Four have changed records across two solve groups.” Open **Changes** to inspect builds and point out that the service owners still need runtime tests. |

[Open the short screen recording](images/walkthrough.webp) · [See the comparison](images/changes.png)

## Reproduce the demo

Resonance uses conda-forge with a publication cutoff of 2026-11-30. The training and inference environments use CPU PyTorch on Linux x86-64 and Apple Silicon. The other six also target Windows x86-64.

| Request | Feature | Recorded result |
| --- | --- | --- |
| `numpy=2.2` | analysis | 8 changes, including 6 NumPy upgrades |
| `numpy>=2` | legacy | Unsatisfiable with the existing Numba constraint |
| `python=3.13` | serving | 81 changes in 2 environments |
| `ffmpeg=7.1` | media | 254 changes across 2 solve groups |

Audit the recordings offline with `uv run python scripts/record_demo.py --check`. Omit `--check` to regenerate them with Pixi 0.86.0 and conda-forge access. Rebuild the frontend after regeneration. Channel metadata and diagnostic ordering can change.

To capture the two README animations from the built viewer, install FFmpeg with libwebp_anim and run the following on a system with Chrome, Pixi and the project virtual environment. The recorder shortens long waits during solves.

```sh
RECORD_ALIGNMENT=1 npm --prefix frontend run e2e -- --config playwright.measure.ts record.spec.ts align.spec.ts
cp frontend/test-results/walkthrough.webp frontend/test-results/alignment.webp docs/images/
```
