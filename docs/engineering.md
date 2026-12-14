# Engineering notes

## Why divergence matters

A change that works for an API can leave an inference worker on a different Python ABI, or an archival job on a different array format. The useful questions are which artifacts differ, which declarations explain the split and which targets need tests. Comparing names alone loses build and channel changes. Treating every difference as a defect would hide intentional release boundaries.

Monoprism groups observations by ecosystem and normalized name. It records differences in versions, builds, channels, sources and, when those match, artifact fingerprints or hashes. The default view highlights multiple versions and differences within one platform. **Include platform builds** also surfaces different artifacts for one version on separate targets. Identical noarch artifacts are not flagged merely for appearing on several platforms. Neither a feature name nor a separate solve group proves author intent. Compatibility stays unknown until checked for a specific request.

## Solve groups and release ownership

A Pixi solve group couples the selection of shared dependencies. Environments can still have different members. The two consumers of FFmpeg in Resonance are in different groups. In the recorded 7.1 solve, the other members of those groups also have changed artifacts. They have change indicators and no FFmpeg bands. This is especially useful when services have independent release calendars.

A release engineer can take a base-commit diff, group changed records by service and platform, inspect the direct edits, then ask affected owners to validate their targets. Couple test selection to observed changes and release policy. A full solve can expose cross-service constraints before merge, while targeted smoke tests establish whether the resulting artifacts actually work.

## Identity, roots and edges

Each analysis starts with a pair of byte strings. Filesystem discovery and Git object reads feed the same parser. The manifest expands the default feature, named features, inline environment declarations and OS/target selectors. A more specific selector overrides a less specific declaration of the same name within a feature and section. Solve groups, declared targets, locked targets and unresolved requirements remain explicit.

Rattler decodes Pixi’s compact YAML records. A 96-bit SHA-256 prefix over the serialized artifact identity is the lookup key. The fields include ecosystem, normalized name, exact version spelling, target platform, archive subdirectory, build, channel, source kind, sanitized locator fingerprint, platform specificity and available SHA-256. This distinguishes two native builds and gives a noarch archive a separate record per selected platform. A record can have multiple environment memberships. Requirements and derived runtime hints are metadata, excluded from the identity hash. Use the full input and artifact hashes for integrity checks.

Each environment and target pair gets its own adjacency index. Conda MatchSpecs are checked with Rattler. Python requirements use PEP 440, 503 and 508 semantics through `packaging`. A PyPI name may resolve to a Conda record only when a unique explicit PyPI package URL in Conda metadata provides it. Known marker variables come from the target. Unknown markers, extras and direct source references stay conditional. Constraints restrict a package if present, without creating a new root. Virtual packages such as `__glibc` remain requirements outside the artifact table.

A package can be both explicitly declared and required by another package. Only confirmed edges and resolved roots contribute to paths. Breadth-first traversal enumerates short simple paths with a 5,000-parent expansion budget and depth guard. The viewer starts with four results and exposes up to 100 per selected target. Reverse and forward impact sets use visited keys. Native hints are based on recognized runtime requirements such as libgcc, libc++, MSVC runtimes and BLAS. No binary scanning is performed.

## Comparison and causality

Git comparison resolves the requested revision once, checks regular blob modes and reads the two blobs under the same relative path. No checkout, external diff driver or lazy fetch is required. The other side is the current files, including staged and unstaged edits.

A shared declaration counts once even when several targets use it. Membership, virtual package and solve-group changes are distinct. A resolved change counts once per environment, target and package slot, so one shared artifact upgrade can create many rows. A record can have several change kinds. Monoprism compares Conda and Python versions with their respective libraries and avoids ordering versions across ecosystems. A constraint-only edit can be meaningful even if the current lock still satisfies it.

Two snapshots cannot explain every downstream change. Newly available channel metadata, a different solver or a previously stale lock can change the result. Monoprism records observations and explicit requirements. It never labels co-occurrence as a causal edge. A recorded conflict is evidence for the attempted workspace and request only.

## Isolated simulation

The CLI accepts a restricted Conda name and version expression. It selects a declaration or asks for a feature if the choice is ambiguous. It writes an edited manifest, existing lock and supported project configuration into a temporary directory. Tomlkit preserves the surrounding manifest and supported binary selectors. The repository, project tasks and environment prefixes are left alone.

The subprocess receives structured arguments, a limited environment, an empty auth file, isolated Pixi home and time/output bounds. `pixi lock --no-config --no-install --json` retains supported project-local configuration. The complete workspace is resolved together. Report filters apply to inspection of the results. The CLI checks the JSON version, re-reads the lock and checks for missing or mismatched direct requirements. A failed attempt keeps the baseline and provides diagnostics with no replacement graph. Ordinary failures, timeouts, cancellation and interruption unwind the temporary directory. Pixi can reuse and update its normal metadata cache.

The supported configuration keys are `concurrent-solves`, `concurrent-downloads`, `offline`, `pinning-strategy` and `tls-root-certs`. Custom channels, source builds, PyPI solves, activation settings, workspace members, plugins and unsupported configuration are refused. Metadata error classification uses conservative text matching because the verified Pixi invocation returns structured changes but no stable error enum. An unfamiliar failure remains an error. Network and cache failures take precedence over conflict text.

## Static versus live

A report is a portable snapshot. It suits code review, offline exploration and deterministic fixtures. A live solve answers a different question using the available channel metadata and the user’s chosen constraints. The CLI binds a single workspace to its local viewer for demo, inspection and simulation. The viewer accepts one same-origin JSON proposal at a time on its session URL. It requires a custom header, rejects unknown fields and accepts up to eight direct version changes in a single feature. Paths and commands are fixed server-side. Each retry checks both input hashes before editing the temporary copy. The report stores the common feature in `solver.feature` and joins expressions with literal ` + ` in `solver.request`. Expressions cannot contain spaces.

The standard-library viewer serves a fixed map at a random loopback URL. It checks Host, Origin and fetch-site headers, restricts resources with a content security policy and disables response caching. A static build loads only local assets and recorded reports. No analytics, third-party fonts or user data transfers are required. Local files are parsed in memory. The viewer accepts files up to 64 MiB. The engine bounds manifest and lock reads at 2 MiB and 64 MiB respectively.

## Alignment search

The loopback alignment endpoint accepts a strategy, package and environment protections, and policy switches. The server generates pins from the original lock. Each candidate changes at most 32 direct declarations across features. It retains build selectors and solves the whole workspace in one temporary directory. Browser filters never narrow the solve. The viewer requires a complete unfiltered report.

Candidates include joint pins, combinations excluding declarations that differ by platform, smaller changes per dependency and individual families. The search tests up to six distinct combinations within a shared solver time budget. It stops on operational failures. An unsatisfiable joint candidate provides evidence about that combination only.

For each name declared directly anywhere, count distinct versions across all locked targets, including transitive occurrences, beyond the first version. Sum those counts and require a strict reduction. This objective leaves builds, channels and targets distinct in the report. Conservative minimises changed environment-platform records before maximising reduction. Balanced and Aggressive reverse that priority. Stable generation order breaks ties. Aggressive permits crossing major versions. It does not query a registry for the latest release.

Verify protections against the entire resolved diff, including incidental changes. Explicitly protected names must keep their exact records. CUDA protection uses known runtime package names and prefixes, so protect any other vendor-specific packages explicitly. The proposed manifest changes live in `diff.manifest` of the saved comparison. The candidate log and strategy controls stay in the local viewer.

## Aggregation and performance

The default diagram is a projection of actual target membership. It shows up to eight environments and eight package families per page. Resonance uses a fixed initial ordering to keep paths readable through comparisons. Other reports rank families by direct use, environment count and version count. Search and table views cover every record. The right lanes count distinct environments per version across the active filters, including other environment pages. Platform splits can make their sum greater than the family’s environment count. The display is not a conserved flow of bytes or a risk score.

D3 scales place nodes, SVG paths connect them and HTML controls provide focus and keyboard interaction. Layout depends on dimensions and visible groups. Hover only changes emphasis. Additional versions are grouped when lanes run out of room. Phone layouts replace the diagram with a distribution list. Adjacency and layout use in-memory memoization scoped to loaded snapshots and filters. Parsed Conda MatchSpecs have an 8,192-entry process-local LRU keyed by exact text. They have no workspace state. A changed spec is a different cache key. No persistent analysis cache needs invalidation.

## Agent consumption and limits

Consumers should validate the [v1 contract](report.md), branch on resolution status and inspect both edits and observations. Suggest tests for affected services without inferring compatibility or making automatic release decisions. Keep reports private even after locator redaction.

Limitations include partial Python extras and nested groups, advanced target selectors, inherited declarations with overrides, unreferenced features, path changes across revisions and dependency metadata edits that leave artifact identity unchanged. Native runtime indicators are incomplete. Unknown metadata stays visible where it can be represented. The demo exercises three target platforms on a Linux host. It does not execute or validate any target binaries.
