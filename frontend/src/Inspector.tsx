import { useMemo, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FlaskConical,
  GitFork,
  Layers3,
  PanelRightClose,
  TriangleAlert,
  X,
} from 'lucide-react'
import { color, EnvIcon, PackageIcon, tint } from './identity'
import {
  type Family,
  type Focus,
  type Index,
  type Member,
  envCount,
  familyKey,
  paths,
  plural,
  relatives,
  selectedMember,
  sorted,
} from './indexer'
import type { Recording, Report } from './report'

export type InspectorProps = {
  edit: (() => void) | undefined
  index: Index
  focus: Focus
  report: Report
  pin: (f: Focus) => void
  close: () => void
  scenarios: Recording[]
  choose: (choice: string) => void
  showDivergence: () => void
  diagnostics: () => void
  details: () => void
  toggle: () => void
  mobile: boolean
  before: boolean
}
const packageName = (request: string | null) => request?.split(/[><=]/)[0] ?? ''
// Only summarize a constraint the resolver explicitly connected to a conflict.
// If its diagnostic wording changes, show the original message.
export function conflictEvidence(lines: string[]) {
  const at = lines.findLastIndex(
    (line, i) =>
      (line.includes('which conflicts with') || line.includes('which cannot be installed')) &&
      /would (constrain|require)/.test(lines[i - 1] ?? ''),
  )
  if (at < 1) return
  const parent = lines[at - 1]?.match(/([a-zA-Z0-9_.-]+) ([^ ]+).*would (?:constrain|require)/)
  const requirement = lines[at]?.match(
    /([a-zA-Z0-9_.-]+) ([^ ]+), which (?:conflicts|cannot be installed)/,
  )
  if (parent?.[1] && requirement?.[1] && requirement[2])
    return { parent: parent[1], child: requirement[1], spec: requirement[2] }
}
export function conflictExcerpt(lines: string[]) {
  const evidence = conflictEvidence(lines)
  return evidence
    ? evidence.parent +
        ' constrains ' +
        evidence.child +
        ' ' +
        evidence.spec +
        '. Pixi could not resolve the full workspace.'
    : (lines.findLast((line) => line.includes('which conflicts with')) ?? lines[0])
}
export function Inspector(props: InspectorProps) {
  const { focus, index, report, close, toggle, mobile, diagnostics } = props
  const family = focus.key ? index.families.get(focus.key) : undefined
  const selected = family || focus.env
  const error = !['solved', 'not_run'].includes(report.solver.status)
  return (
    <>
      <div className="inspector-title">
        <h2>
          {family
            ? 'Package inspector'
            : focus.env
              ? 'Environment'
              : report.diff
                ? 'Comparison'
                : 'Workspace overview'}
        </h2>
        <button
          className="icon-button"
          aria-label={selected || mobile ? 'Close inspector' : 'Collapse inspector'}
          onClick={selected || mobile ? close : toggle}
        >
          {selected || mobile ? <X /> : <PanelRightClose />}
        </button>
      </div>
      <div
        className="inspector-body"
        key={JSON.stringify([focus, report.solver.request, index.snapshot.lock_sha256])}
      >
        {error && (
          <div className="conflict-note">
            <strong>
              <TriangleAlert size={16} />
              {report.solver.status === 'unsatisfiable'
                ? 'Unsatisfiable constraints'
                : 'No replacement lock'}
            </strong>
            <p>
              {report.solver.request} · {report.solver.feature}
            </p>
            <p>{conflictExcerpt(report.solver.diagnostics)}</p>
            {props.edit && (
              <button onClick={props.edit}>
                <FlaskConical size={14} /> Adjust constraints and re-solve
              </button>
            )}
            {!props.edit && props.scenarios.length > 0 && (
              <p>
                To retry with new constraints, run <code>monoprism demo</code> locally.
              </p>
            )}
            <button onClick={diagnostics}>
              Solver diagnostics <ArrowUpRight size={14} />
            </button>
          </div>
        )}
        {family ? (
          <PackagePanel {...props} family={family} />
        ) : focus.env ? (
          <EnvironmentPanel {...props} env={focus.env} />
        ) : (
          <Overview {...props} />
        )}
        {(report.limitations.length > 0 || index.snapshot.limitations.length > 0) && (
          <section className="notes">
            <h3>
              <CircleAlert size={15} />
              Analysis notes
            </h3>
            {[...new Set([...report.limitations, ...index.snapshot.limitations])].map((n) => (
              <p key={n}>{n}</p>
            ))}
          </section>
        )}
      </div>
    </>
  )
}

function Overview({ index, report, showDivergence, pin, scenarios, choose, details }: InspectorProps) {
  const { families, direct, envs, platforms, divergent } = index
  const differences = divergent
    .filter((f) => f.versions.size > 1)
    .toSorted((a, b) => Number(!!b.direct.size) - Number(!!a.direct.size))
  const count = families.size
  return (
    <>
      <section className="overview-stats">
        <div className="stats">
          <span>
            <b>{envs.size}</b>Environments
          </span>
          <span>
            <b>{count}</b>Packages
          </span>
          <span>
            <b>{platforms.size}</b>Platforms
          </span>
        </div>
        {count > 0 && (
          <>
            <div className="distribution" aria-hidden>
              <span style={{ width: (100 * direct) / count + '%' }} />
            </div>
            <div className="stats-key">
              <span>
                <i />
                {direct} direct
              </span>
              <span>
                <i />
                {count - direct} transitive
              </span>
            </div>
          </>
        )}
      </section>
      {report.diff && (
        <section>
          <h3>
            Resolved changes <span className="badge">{index.changes.length}</span>
          </h3>
          {index.ranked
            .filter((f) => f.changes.length)
            .slice(0, 4)
            .map((f) => (
              <FamilyButton key={f.key} f={f} pin={pin} caption={plural(f.changes.length, 'record')} />
            ))}
          <button className="link-button" onClick={details}>
            Compare records <ArrowRight />
          </button>
        </section>
      )}
      <section className="divergence-section">
        <h3>
          <GitFork className="multi" size={17} />
          Version divergence <span className="badge amber">{differences.length}</span>
        </h3>
        {!differences.length && <p>No package resolves to multiple versions in this selection.</p>}
        {differences.slice(0, 4).map((f) => (
          <FamilyButton key={f.key} f={f} pin={pin} caption={plural(f.versions.size, 'version')} />
        ))}
        <button className="link-button" onClick={showDivergence}>
          View all divergence <ArrowRight />
        </button>
      </section>
      {scenarios.length > 0 ? (
        <section className="sim-section">
          <h3>
            <FlaskConical size={16} />
            Simulations <span className="recorded">Recorded</span>
          </h3>
          {scenarios.map((s) => (
            <ScenarioRow key={s.id} scenario={s} choose={choose} />
          ))}
        </section>
      ) : (
        <section>
          <h3>
            <Layers3 size={16} />
            Lockfile
          </h3>
          <p>
            {plural(index.records.size, 'target record')} · v{index.snapshot.lock_version}
          </p>
          <p className="mono">SHA-256 {index.snapshot.lock_sha256.slice(0, 16)}…</p>
          <p>
            {plural(
              new Set(index.snapshot.environments.map((e) => e.solve_group).filter(Boolean)).size,
              'solve group',
            )}
          </p>
        </section>
      )}
    </>
  )
}
function FamilyButton({ f, pin, caption }: { f: Family; pin: (f: Focus) => void; caption: string }) {
  return (
    <button className="family-row" onClick={() => pin({ key: f.key })}>
      <PackageIcon name={f.name} size={16} />
      <span className="mono truncate">{f.name}</span>
      <span className="muted ml-auto">{caption}</span>
      <ChevronRight size={14} />
    </button>
  )
}
export function ScenarioRow({
  scenario: s,
  choose,
  full = false,
}: {
  scenario: Recording
  choose: (id: string) => void
  full?: boolean
}) {
  const conflict = s.status === 'unsatisfiable'
  return (
    <button className="scenario-row" onClick={() => choose(s.id)}>
      <PackageIcon name={packageName(s.request)} size={18} />
      <span>
        <strong>{s.title}</strong>
        {full && (
          <small>
            Feature <code>{s.feature}</code> · <code>{s.request}</code>
          </small>
        )}
      </span>
      <span className={'scenario-count ml-auto' + (conflict ? ' coral' : '')}>
        {conflict ? (
          <>
            <TriangleAlert size={13} />
            Conflict
          </>
        ) : (
          <>{s.changes} changes</>
        )}
      </span>
      <ChevronRight size={15} />
    </button>
  )
}

function EnvironmentPanel({ index, env, pin }: InspectorProps & { env: string }) {
  const config = index.snapshot.environments.find((e) => e.name === env)
  const scopes = index.envs.get(env) ?? []
  const families = index.ranked.filter((f) => f.environments.has(env))
  const direct = families.filter((f) => f.direct.has(env))
  return (
    <>
      <section>
        <div className="identity">
          <EnvIcon name={env} size={23} />
          <strong>{env}</strong>
        </div>
        <p>
          {plural(families.length, 'package')} on {plural(scopes.length, 'platform')}
        </p>
        <p className="mono">{scopes.map((s) => s.platform).join(' · ')}</p>
        <p>Features · {config?.features.join(', ') || 'None'}</p>
        <p>Channels · {config?.channels.join(', ') || 'Unknown'}</p>
        {config?.solve_group && (
          <p>
            Solved together as <code>{config.solve_group}</code> with{' '}
            {index.snapshot.environments
              .filter((e) => e.name !== env && e.solve_group === config.solve_group)
              .map((e) => e.name)
              .join(', ') || 'no other visible environment'}
            .
          </p>
        )}
      </section>
      <section>
        <h3>
          Direct dependencies <span className="badge">{direct.length}</span>
        </h3>
        {direct.map((f) => (
          <FamilyButton
            key={f.key}
            f={f}
            caption={[...new Set(f.environments.get(env)!.map((m) => m.pkg.version))].join(', ')}
            pin={(next) => pin({ ...next, env })}
          />
        ))}
        {scopes.flatMap((s) =>
          s.roots
            .filter((r) => !r.record && !r.constraint_only)
            .map((r) => (
              <p key={s.platform + r.name}>
                {r.name} · {s.platform} · {r.status}
              </p>
            )),
        )}
      </section>
      <section>
        <h3>Virtual packages</h3>
        {scopes.map((s) => (
          <details key={s.platform}>
            <summary>{s.platform}</summary>
            <p className="mono">{s.virtual_packages.join(' · ') || 'No virtual packages recorded.'}</p>
          </details>
        ))}
      </section>
    </>
  )
}

function PackagePanel({
  family: f,
  index,
  pin,
  focus,
  choose,
  scenarios,
  report,
  before,
}: InspectorProps & { family: Family }) {
  const members = useMemo(
    () => f.members.filter((m) => selectedMember(m, focus)),
    [f, focus.env, focus.version, focus.platform],
  )
  const { upstream, downstream } = useMemo(() => relatives(index, members), [index, members])
  const selectedScenario = scenarios.filter(
    (s) => packageName(s.request) === f.name && s.request !== report.solver.request,
  )
  const versions = sorted(f.versions.keys())
  const channels = [...new Set(f.members.map((m) => m.pkg.channel ?? 'unknown'))]
  const alsoChanged =
    report.solver.status === 'solved' && packageName(report.solver.request) === f.name && !focus.env
      ? [...index.affected].filter((name) => !f.environments.has(name))
      : []
  const scopedChanges = f.changes.filter(
    (c) =>
      (!focus.env || c.environment === focus.env) && (!focus.platform || c.platform === focus.platform),
  )
  const changes = [
    ...new Set(
      scopedChanges.map((c) => {
        const a = c.before && report.before?.packages[c.before],
          b = c.after && report.snapshot.packages[c.after]
        if (a && b && a.version === b.version) return c.kinds.join(' + ') + ' change'
        return (a ? a.version : 'Added') + ' → ' + (b ? b.version : 'Removed')
      }),
    ),
  ]
  return (
    <>
      <section className="package-info">
        <div className="identity">
          <PackageIcon name={f.name} size={24} />
          <strong>{f.name}</strong>
          <span className="badge">{f.ecosystem}</span>
        </div>
        <p>
          {plural(f.environments.size, 'environment')} · {plural(f.platforms.size, 'platform')} ·{' '}
          {channels.join(', ')}
        </p>
        {members.some((m) =>
          m.scope.roots.some((r) => r.record === m.id && r.status === 'mismatch'),
        ) && (
          <p className="amber">
            A manifest requirement does not match the lock. Unconfirmed paths are excluded.
          </p>
        )}
        {focus.env && (
          <p className="observed">
            <strong>{focus.env}</strong> · {members.some((m) => m.direct) ? 'Direct' : 'Transitive'}
            {members[0]?.scope.roots
              .filter((r) => r.record === members[0]?.id)
              .map((r) => (
                <code key={r.feature + r.section + r.spec + (r.selector ?? '')}> {r.spec}</code>
              ))}
          </p>
        )}
        {f.edits
          .filter((edit) => !focus.env || edit.environments.includes(focus.env))
          .map((edit, i) => (
            <p key={i} className="manifest-edit">
              Manifest ·{' '}
              <code>
                {(edit.before ?? edit.after)?.feature} {edit.before?.spec ?? '—'} →{' '}
                {edit.after?.spec ?? '—'}
              </code>
            </p>
          ))}
        {changes.length > 0 && (
          <div className="delta-note">
            <strong>
              {before ? 'Before' : 'After'} · {plural(scopedChanges.length, 'record change')}
            </strong>
            {changes.map((c) => (
              <div key={c} className="mono">
                {c}
              </div>
            ))}
          </div>
        )}
        {alsoChanged.length > 0 && (
          <p>
            Other records changed in {alsoChanged.join(' and ')}. These environments do not contain{' '}
            {f.name}. See Changes for details.
          </p>
        )}
        {selectedScenario.map((s) => (
          <button key={s.id} className="link-button" onClick={() => choose(s.id)}>
            {s.status === 'unsatisfiable' ? 'Check ' : 'Simulate '}
            {s.title}
            <ArrowRight />
          </button>
        ))}
        {!focus.env && (
          <p>
            {f.direct.size ? (
              <>Declared directly in {plural(f.direct.size, 'environment')}.</>
            ) : (
              'Transitive dependency.'
            )}{' '}
            {plural(upstream.size, 'other package')} {upstream.size === 1 ? 'depends' : 'depend'} on it
            in this selection.
          </p>
        )}
      </section>
      <section>
        {focus.env && (
          <button className="focus-tag" onClick={() => pin({ key: f.key })}>
            <EnvIcon name={focus.env} />
            {focus.env}
            {focus.platform && ' · ' + focus.platform}
            <X size={13} />
          </button>
        )}
        <h3>
          Resolved versions{' '}
          <span className="badge">
            {focus.env
              ? new Set(
                  f.members
                    .filter(
                      (m) =>
                        m.scope.environment === focus.env &&
                        (!focus.platform || m.scope.platform === focus.platform),
                    )
                    .map((m) => m.pkg.version),
                ).size
              : versions.length}
          </span>
        </h3>
        {versions.map((version) => {
          const rows = f.versions
            .get(version)!
            .filter((m) => selectedMember(m, { env: focus.env, platform: focus.platform }))
          const active = focus.version === version
          if (!rows.length) return null
          return (
            <div key={version} className="version-group" style={tint(color(f.name))}>
              <button
                className="version-choice"
                aria-pressed={active}
                onClick={() =>
                  pin({
                    key: f.key,
                    version: active ? undefined : version,
                    env: focus.env,
                    platform: focus.platform,
                  })
                }
              >
                <b className="mono">{version}</b>
                <span className="ml-auto">{plural(envCount(rows), 'environment')}</span>
                {active ? <Check size={14} /> : <ChevronRight size={14} />}
              </button>
              {!focus.env && (
                <div className="env-list">
                  {[...new Set(rows.map((m) => m.scope.environment))].map((env) => (
                    <button
                      key={env}
                      className={
                        'chip' + (f.changes.some((c) => c.environment === env) ? ' changed-chip' : '')
                      }
                      aria-pressed={focus.env === env}
                      onClick={() => pin({ key: f.key, env: focus.env === env ? undefined : env })}
                    >
                      {env}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        <FeatureConstraints members={members} />
        <details>
          <summary>Versions and builds · {new Set(members.map((m) => m.id)).size}</summary>
          {[...new Map(members.map((m) => [m.id, m.pkg])).entries()].map(([id, p]) => (
            <div className="record" key={id}>
              <span>
                {p.platform} · {p.channel ?? p.source} · {p.subdir ?? p.source}
              </span>
              <code>
                {p.version} {p.build ?? p.source}
              </code>
              {p.requires_python && <code>Python {p.requires_python}</code>}
              {p.sha256 && <code title={p.sha256}>sha256 · {p.sha256.slice(0, 16)}…</code>}
            </div>
          ))}
        </details>
      </section>
      <Relationships index={index} members={members} pin={pin} />
      <section>
        <h3>Dependency impact</h3>
        <p>
          {plural(upstream.size, 'dependent package')} ·{' '}
          {plural(downstream.size, 'dependency', 'dependencies')} downstream. Runtime compatibility is
          unknown.
        </p>
        {(
          [
            ['Required by', upstream],
            ['Depends on', downstream],
          ] as const
        ).map(
          ([title, keys]) =>
            keys.size > 0 && (
              <details key={title}>
                <summary>
                  {title} · {keys.size}
                </summary>
                <div className="env-list">
                  {[...keys].sort().map((key) => (
                    <button className="chip" key={key} onClick={() => pin({ key })}>
                      {index.families.get(key)?.name ?? key.split(':')[1]}
                    </button>
                  ))}
                </div>
              </details>
            ),
        )}
      </section>
    </>
  )
}

function FeatureConstraints({ members }: { members: Member[] }) {
  const groups = new Map<string, Set<string>>()
  for (const { scope, id } of members)
    for (const root of scope.roots) {
      if (root.record !== id || root.constraint_only) continue
      const key = [root.feature, root.selector, root.spec].filter(Boolean).join(' · ')
      const targets = groups.get(key) ?? new Set()
      targets.add(scope.environment)
      groups.set(key, targets)
    }
  if (groups.size < 2) return null
  return (
    <details>
      <summary>Constraints by feature · {groups.size}</summary>
      {[...groups].map(([title, envs]) => (
        <div className="record" key={title}>
          <code>{title}</code>
          <span>{[...envs].join(', ')}</span>
        </div>
      ))}
    </details>
  )
}

function Relationships({
  index,
  members,
  pin,
}: {
  index: Index
  members: Member[]
  pin: (f: Focus) => void
}) {
  const [target, setTarget] = useState(0)
  const [limit, setLimit] = useState(4)
  const current = members[target] ?? members[0]
  if (!current) return null
  const { scope, id } = current
  const { results, truncated } = paths(index.targets.get(scope)!, id, 100)
  const name = (key: string) => index.snapshot.packages[key]!.name
  const constraints = [
    ...new Set([
      ...scope.roots
        .filter((r) => r.record === id)
        .map((r) => r.feature + ' · ' + r.spec + (r.status === 'resolved' ? '' : ' (' + r.status + ')')),
      ...scope.edges
        .filter((e) => e.child === id && e.status !== 'conditional')
        .map((e) => name(e.parent) + ' → ' + e.requirement),
    ]),
  ]
  const group = index.snapshot.environments.find((e) => e.name === scope.environment)?.solve_group
  return (
    <section>
      <h3>Why it’s here</h3>
      <div className="native-select">
        <select
          aria-label="Path environment and platform"
          value={target}
          onChange={(e) => {
            setTarget(Number(e.target.value))
            setLimit(4)
          }}
        >
          {members.map((m, i) => (
            <option key={i} value={i}>
              {m.scope.environment} · {m.scope.platform}
            </option>
          ))}
        </select>
        <ChevronDown size={15} />
      </div>
      {group && (
        <p>
          Solve group · <code>{group}</code>
        </p>
      )}
      {current.pkg.native_requirements.length > 0 && (
        <details>
          <summary>Native runtime requirements · {current.pkg.native_requirements.length}</summary>
          {current.pkg.native_requirements.map((line) => (
            <code className="spec" key={line}>
              {line}
            </code>
          ))}
        </details>
      )}
      {current.pkg.constrains.length > 0 && (
        <details>
          <summary>Constraints on other packages</summary>
          {current.pkg.constrains.map((line, i) => (
            <code className="spec" key={i}>
              {line}
            </code>
          ))}
        </details>
      )}
      <h4>Constraints</h4>
      {constraints.slice(0, 4).map((s) => (
        <code className="spec" key={s}>
          {s}
        </code>
      ))}
      {constraints.length > 4 && (
        <details>
          <summary>Show {constraints.length - 4} more constraints</summary>
          {constraints.slice(4).map((s) => (
            <code className="spec" key={s}>
              {s}
            </code>
          ))}
        </details>
      )}
      {!constraints.length && <p>No confirmed constraint for this target.</p>}
      {scope.edges.some((e) => e.parent === id && e.status !== 'resolved') && (
        <details>
          <summary>Virtual and unconfirmed requirements</summary>
          {scope.edges
            .filter((e) => e.parent === id && e.status !== 'resolved')
            .map((e, i) => (
              <code className="spec" key={i}>
                {e.status} · {e.requirement}
              </code>
            ))}
        </details>
      )}
      <h4>Dependency paths</h4>
      {results.slice(0, limit).map((path, i) => (
        <div key={i} className="path-row">
          <span>{path.length === 1 ? 'Direct' : scope.environment}</span>
          {path.map((key) => (
            <span key={key}>
              <ChevronRight size={12} />
              <button
                onClick={() =>
                  pin({
                    key: familyKey(index.snapshot.packages[key]!),
                    env: scope.environment,
                    platform: scope.platform,
                  })
                }
              >
                {name(key)}
              </button>
            </span>
          ))}
        </div>
      ))}
      {results.length > limit && (
        <button className="link-button" onClick={() => setLimit(limit + 10)}>
          Show more paths ({results.length - limit})
        </button>
      )}
      {!results.length && <p>No confirmed path in the locked metadata.</p>}
      {truncated && <p>Showing a bounded selection of short paths.</p>}
    </section>
  )
}
