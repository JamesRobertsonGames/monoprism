# Monoprism implementation plan

Keep analysis local. Ship the static viewer and recorded demo with the Python wheel.

1. **Verify the interface.** Probe Pixi 0.86.0 with two environments in a solve group. It writes a v7 lock, reports changes as JSON v1, and exposes dependency details via frozen list. Use the lock for offline inspection and comparison. Use Pixi itself for whole-workspace resolution.
2. **Define the report.** A v1 report has an immutable workspace snapshot, optional prior snapshot and diff, and explicit solver status. Keep artifact identities separate from environment/platform membership. Resolve edges only in their own target. Keep requirements, virtual dependencies, unresolved edges and observed divergence distinct.
3. **Build and test the engine.** Parse manifests, join lock records, traverse bounded paths, compare with ecosystem-aware versions, read Git objects without checkout, and simulate in a temporary directory. Test malformed inputs, isolation and secret handling.
4. **Record Resonance.** Lock a cross-platform audio workspace. Generate local, reproducible reports for Python, NumPy, a native library and an incompatible alignment. Preserve solver provenance and diagnostics.
5. **Build the application.** Start on a legible flow. Drill into a package, its constraints and reverse paths. Keep an exact table and before/after switch. Show the same data offline and via a loopback viewer with isolated, user-initiated solves.
6. **Verify and refine.** Run unit, integration, browser and clean-install tests. Inspect at five screen sizes, refine twice, measure real and synthetic workloads, and document commands, trade-offs and limitations.

References: [lock](https://pixi.prefix.dev/latest/reference/cli/pixi/lock/), [lock file](https://pixi.prefix.dev/latest/workspace/lock_file/), [manifests](https://pixi.prefix.dev/latest/reference/pixi_manifest/), [Rattler](https://conda.github.io/rattler/py-rattler/).
