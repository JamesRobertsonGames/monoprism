import { useMemo, useRef, useState, useLayoutEffect } from 'react'
import {
  ArrowRight,
  Info,
  ChevronLeft,
  ChevronRight,
  GitFork,
  Maximize,
  Minimize,
  SearchX,
  TriangleAlert,
} from 'lucide-react'
import { layout, orderEnvs, overview } from './layout'
import { color, envColor, EnvIcon, PackageIcon, tint } from './identity'
import {
  type Index,
  type Family,
  type Focus,
  type Member,
  envCount,
  buildCount,
  familyChanged,
  plural,
  relatives,
  scopedId,
  selectedMember,
  sorted,
} from './indexer'

export type FlowProps = {
  index: Index
  list: Family[]
  focus: Focus
  pin: (next: Focus) => void
  demo: boolean
  expanded: boolean
  expand: () => void
  comparison: boolean
  cited?: string
  curated: boolean
  help: () => void
  changed: boolean
  clear: () => void
}
function useBounds(visible: boolean) {
  const node = useRef<HTMLDivElement>(null)
  const [size, set] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = node.current
    if (!el || !visible) return
    const watch = new ResizeObserver(([entry]) => {
      if (entry)
        set({ width: Math.round(entry.contentRect.width), height: Math.round(entry.contentRect.height) })
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [visible])
  return { node, ...size }
}
function Pages({
  page,
  total,
  set,
  label,
}: {
  page: number
  total: number
  set: (page: number) => void
  label: string
}) {
  if (total <= 1) return null
  return (
    <span className="pages">
      <button aria-label={'Previous ' + label} disabled={page === 0} onClick={() => set(page - 1)}>
        <ChevronLeft size={15} />
      </button>
      {page + 1}/{total}
      <button aria-label={'Next ' + label} disabled={page + 1 >= total} onClick={() => set(page + 1)}>
        <ChevronRight size={15} />
      </button>
    </span>
  )
}
const LIMIT = 8
export function Flow({
  index,
  list,
  focus,
  pin,
  demo,
  expanded,
  expand,
  comparison,
  cited,
  changed,
  clear,
  curated,
  help,
}: FlowProps) {
  const { node, width, height } = useBounds(list.length > 0 && index.envs.size > 0)
  const [hover, setHover] = useState<Focus | null>(null)
  const [envPage, setEnvPage] = useState(0)
  const [pkgPage, setPkgPage] = useState(0)
  const [lastList, setLastList] = useState(list)
  if (lastList !== list) {
    setLastList(list)
    setEnvPage(0)
    setPkgPage(0)
    setHover(null)
  }
  const envs = useMemo(
    () => orderEnvs([...index.envs.keys()], demo).filter((name) => !changed || index.affected.has(name)),
    [index, demo, changed],
  )
  const names = useMemo(() => envs.slice(envPage * LIMIT, envPage * LIMIT + LIMIT), [envPage, envs])
  const packages = useMemo(() => {
    const sorted = overview(list, demo && curated)
    const visible = sorted.slice(pkgPage * LIMIT, pkgPage * LIMIT + LIMIT)
    const chosen = list.find((f) => f.key === focus.key)
    if (chosen && !visible.includes(chosen)) visible.splice(LIMIT - 1, 1, chosen)
    return visible
  }, [list, pkgPage, demo, focus.key, curated])
  const duplicate = useMemo(
    () =>
      new Set(
        packages
          .filter((f, i) => packages.some((other, j) => i !== j && f.name === other.name))
          .map((f) => f.name),
      ),
    [packages],
  )
  const g = useMemo(() => layout(width, height, names, packages), [width, height, names, packages])
  const sel = focus.key || focus.env ? focus : (hover ?? focus)
  const selected = sel.key ? index.families.get(sel.key) : undefined
  const pinned = focus.key ? index.families.get(focus.key) : undefined
  const relativesOfPinned = useMemo(
    () =>
      pinned
        ? relatives(
            index,
            pinned.members.filter((m) => selectedMember(m, focus)),
          )
        : null,
    [index, pinned, focus.env, focus.platform, focus.version],
  )
  const related = (key: string) =>
    relativesOfPinned?.upstream.has(key) || relativesOfPinned?.downstream.has(key)
  const different = (members: Member[]) =>
    members.some((m) => index.changedIds.has(scopedId(m.scope.environment, m.scope.platform, m.id)))
  function opacity(f: Family, members: Member[]) {
    const fits = members.some((m) => selectedMember(m, sel))
    if (sel.key || sel.env) {
      if (!fits || (sel.key && sel.key !== f.key)) return related(f.key) ? 0.26 : 0.08
      if (comparison && familyChanged(f) && !different(members) && !sel.env && !sel.version) return 0.34
      return 1
    }
    if (comparison && !familyChanged(f)) return 0.18
    return 0.96
  }
  const hot = (f: Family) => sel.key === f.key || (!sel.key && sel.env && f.environments.has(sel.env))
  const bind = (next: Focus) => ({
    onPointerEnter: (event: React.PointerEvent) => {
      if (!focus.key && !focus.env && event.pointerType !== 'touch') setHover(next)
    },
    onPointerLeave: () => setHover(null),
    onFocus: (event: React.FocusEvent) => {
      if (!focus.key && !focus.env && event.target.matches(':focus-visible')) setHover(next)
    },
    onBlur: () => setHover(null),
    onClick: () => {
      setHover(null)
      pin(next)
    },
  })
  if (!list.length || !envs.length) return <Empty clear={clear} />
  return (
    <div className="flow" role="region" aria-label="Dependency flow">
      <div
        className="flow-head"
        style={{ gridTemplateColumns: g.mid + 'px ' + (g.last - g.mid) + 'px auto' }}
      >
        <div>
          Environments <b>{envs.length}</b>
          <Pages
            page={envPage}
            total={Math.ceil(envs.length / LIMIT)}
            set={setEnvPage}
            label="environments"
          />
          <ArrowRight />
        </div>
        <div>
          Packages <b>{list.length}</b>
          <Pages
            page={pkgPage}
            total={Math.ceil(list.length / LIMIT)}
            set={(n) => {
              setPkgPage(n)
              pin({})
            }}
            label="packages"
          />
          <ArrowRight />
        </div>
        <div>
          Versions{' '}
          <button
            className="explain"
            aria-label="Explain version counts"
            title="Each environment is counted once per version. Platforms can differ."
            onClick={help}
          >
            <Info size={13} />
          </button>
        </div>
      </div>
      <div
        ref={node}
        className="plot"
        onPointerLeave={() => setHover(null)}
        onClick={(e) => {
          if (e.target === e.currentTarget) pin({})
        }}
      >
        {width > 0 && height > 0 && (
          <>
            <svg className="links" width={width} height={height} aria-hidden="true">
              <defs>
                {packages.map((f, i) => (
                  <linearGradient key={f.key} id={'out' + i}>
                    <stop stopColor={color(f.name)} stopOpacity=".57" />
                    <stop offset="1" stopColor={color(f.name)} stopOpacity=".24" />
                  </linearGradient>
                ))}
                {g.links.map((l, i) => (
                  <linearGradient key={l.env + l.f.key} id={'in' + i}>
                    <stop stopColor={envColor(l.env)} stopOpacity=".59" />
                    <stop offset=".68" stopColor={color(l.f.name)} stopOpacity=".39" />
                    <stop offset="1" stopColor={color(l.f.name)} stopOpacity=".67" />
                  </linearGradient>
                ))}
              </defs>
              {g.links.map((l, i) => (
                <g
                  key={l.env + l.f.key}
                  opacity={opacity(l.f, l.members)}
                  {...bind({ key: l.f.key, env: l.env })}
                  className={hot(l.f) ? 'lit' : ''}
                  style={tint(color(l.f.name))}
                >
                  <title>
                    {l.env + ' → ' + l.f.name + ' · ' + (l.direct ? 'Direct' : 'Transitive')}
                  </title>
                  <path
                    className="ribbon"
                    d={l.path}
                    fill={'url(#in' + i + ')'}
                    stroke={'url(#in' + i + ')'}
                    strokeWidth={l.direct ? 1.35 : 0}
                    strokeOpacity={0.7}
                    fillOpacity={l.direct ? 1 : 0.45}
                  />
                  <path
                    className="filament"
                    d={l.center}
                    strokeDasharray={l.direct ? undefined : '4 4'}
                    stroke={color(l.f.name)}
                    strokeOpacity={l.direct ? 0.22 : 0.86}
                    fill="none"
                  />
                </g>
              ))}
              {g.versions.map((l) => (
                <g
                  key={l.f.key + l.version}
                  opacity={opacity(l.f, l.members)}
                  {...bind({ key: l.f.key, version: l.other ? undefined : l.version })}
                  className={hot(l.f) ? 'lit' : ''}
                  style={tint(color(l.f.name))}
                >
                  <path d={l.path} className="ribbon" fill={'url(#out' + packages.indexOf(l.f) + ')'} />
                  <path
                    className="filament"
                    d={l.center}
                    stroke={color(l.f.name)}
                    strokeOpacity=".24"
                    fill="none"
                  />
                </g>
              ))}
            </svg>
            {names.map((env, i) => {
              const dim =
                (sel.env && sel.env !== env) ||
                (selected && !selected.environments.get(env)?.some((m) => selectedMember(m, sel)))
              const changed = index.affected.has(env)
              const faded = comparison && !changed && !sel.env && !sel.version
              return (
                <button
                  key={env}
                  aria-label={env}
                  aria-description={changed ? 'Affected by this change' : undefined}
                  className={
                    'node env-node' +
                    (changed ? ' affected' : '') +
                    (dim
                      ? changed && !sel.env && !sel.version
                        ? ' companion'
                        : ' dim'
                      : faded
                        ? ' faded'
                        : '') +
                    (sel.env === env || (!dim && selected && !faded) ? ' bright' : '')
                  }
                  style={{ ...tint(envColor(env)), top: g.envY(i), width: g.left, height: g.envH }}
                  aria-pressed={focus.env === env}
                  title={env}
                  {...bind({ env })}
                >
                  <span className="env-glyph">
                    <EnvIcon name={env} size={17} />
                  </span>
                  <span className="truncate">{env}</span>
                  {changed && <span className="change-dot" role="img" aria-label="Affected" />}
                </button>
              )
            })}
            {packages.map((f, i) => {
              const active = hot(f)
              const linked = related(f.key)
              const flagged = cited === f.name && f.ecosystem === 'conda'
              return (
                <button
                  key={f.key}
                  aria-label={f.name + (duplicate.has(f.name) ? ' · ' + f.ecosystem : '')}
                  aria-description={
                    f.ecosystem +
                    ', ' +
                    plural(f.versions.size, 'version') +
                    ', ' +
                    plural(f.environments.size, 'environment') +
                    (flagged ? ', cited in Pixi conflict' : familyChanged(f) ? ', changed' : '')
                  }
                  aria-pressed={focus.key === f.key}
                  title={
                    f.ecosystem + ' · ' + f.name + ' · ' + plural(f.environments.size, 'environment')
                  }
                  className={
                    'node pkg-node' +
                    (flagged ? ' solver-cited' : '') +
                    (active
                      ? ' bright'
                      : linked
                        ? ' related'
                        : selected || sel.env || (comparison && !familyChanged(f))
                          ? ' dim'
                          : '')
                  }
                  style={{
                    ...tint(color(f.name)),
                    top: g.packageY(i),
                    left: g.mid,
                    width: g.middle,
                    height: g.pkgH,
                  }}
                  {...bind({ key: f.key })}
                >
                  <PackageIcon name={f.name} size={19} />
                  <span className="truncate">
                    {f.name}
                    {duplicate.has(f.name) && <small> · {f.ecosystem}</small>}
                  </span>
                  {flagged ? (
                    <TriangleAlert size={15} className="coral" aria-label="Cited in Pixi conflict" />
                  ) : familyChanged(f) ? (
                    <span className="change-dot" role="img" aria-label="Changed" />
                  ) : f.versions.size > 1 ? (
                    <GitFork className="multi" aria-label="Multiple versions" size={14} />
                  ) : null}
                </button>
              )
            })}
            {g.versions.map((l) => {
              const count = envCount(l.members)
              return (
                <button
                  key={l.f.key + l.version}
                  className={
                    'version-node' +
                    (different(l.members) ? ' changed-lane' : '') +
                    (opacity(l.f, l.members) < 0.3 ? ' dim' : '') +
                    (sel.version === l.version && sel.key === l.f.key ? ' bright' : '')
                  }
                  style={{
                    ...tint(color(l.f.name)),
                    top: l.y,
                    left: g.last,
                    width: g.right,
                    height: Math.min(36, g.row),
                  }}
                  aria-label={l.f.name + ' ' + l.version + ' ' + plural(count, 'env')}
                  aria-description={
                    plural(buildCount(l.members), 'record') + ' in ' + plural(count, 'environment')
                  }
                  title={
                    l.f.name +
                    ' · ' +
                    l.version +
                    ' · ' +
                    plural(buildCount(l.members), 'record') +
                    '\n' +
                    [...new Set(l.members.map((m) => m.scope.environment))].join(', ')
                  }
                  {...bind({ key: l.f.key, version: l.other ? undefined : l.version })}
                >
                  <span className="version-port" style={{ height: l.thickness }} />
                  <span className="truncate">{l.version}</span>{' '}
                  <span className="version-count">
                    {different(l.members) && <i className="change-dot" />}
                    {count}
                    <span> {count === 1 ? 'env' : 'envs'}</span>
                  </span>
                </button>
              )
            })}
          </>
        )}
      </div>
      <div className="flow-legend">
        <span>
          <i className="direct-key" />
          Direct
        </span>
        <span>
          <i className="transitive-key" />
          Transitive
        </span>
        <span>
          <GitFork className="multi" size={14} />
          Multiple versions
        </span>
        {cited && packages.some((f) => f.name === cited && f.ecosystem === 'conda') && (
          <span>
            <TriangleAlert size={14} className="coral" />
            Cited by Pixi
          </span>
        )}
        {comparison && (
          <span>
            <i className="change-dot" />
            Changed
          </span>
        )}
        <button
          className="icon-button ml-auto"
          aria-label={expanded ? 'Exit expanded view' : 'Expand graph'}
          title={expanded ? 'Exit expanded view' : 'Expand graph'}
          onClick={expand}
        >
          {expanded ? <Minimize /> : <Maximize />}
        </button>
      </div>
    </div>
  )
}
export function Empty({ clear }: { clear: () => void }) {
  return (
    <div className="empty">
      <SearchX size={30} />
      <strong>No matching packages</strong>
      <p>Try another package, environment or platform.</p>
      <button className="soft" onClick={clear}>
        Clear filters
      </button>
    </div>
  )
}
export function CompactFlow({
  list,
  pin,
  clear,
  cited,
}: Pick<FlowProps, 'list' | 'pin' | 'clear' | 'cited'>) {
  const [limit, set] = useState(25)
  if (!list.length) return <Empty clear={clear} />
  return (
    <div className="compact-scroll">
      {list.slice(0, limit).map((f) => (
        <button
          key={f.key}
          className={'compact-row' + (familyChanged(f) ? ' modified' : '')}
          onClick={() => pin({ key: f.key })}
          style={tint(color(f.name))}
        >
          <span className="row">
            <PackageIcon name={f.name} />
            <strong className="mono">{f.name}</strong>
            {f.ecosystem === 'conda' && f.name === cited && <span className="coral">Cited by Pixi</span>}
            {familyChanged(f) && (
              <span className="mint">
                {f.changes.length ? plural(f.changes.length, 'change') : 'Manifest edit'}
              </span>
            )}
            {f.versions.size > 1 && <GitFork className="multi" size={14} />}
            <span className="muted ml-auto">{plural(f.environments.size, 'env')}</span>
            <ChevronRight size={16} />
          </span>
          <span className="compact-bars">
            {sorted(f.versions.keys()).map((v, i) => (
              <span
                key={v}
                style={{ flex: envCount(f.versions.get(v)!), opacity: Math.max(0.45, 1 - i * 0.2) }}
              />
            ))}
          </span>
          <span className="row compact-versions">
            {sorted(f.versions.keys()).map((v) => (
              <span key={v}>
                {v} × {envCount(f.versions.get(v)!)}
              </span>
            ))}
          </span>
        </button>
      ))}
      {list.length > limit && (
        <button className="soft" onClick={() => set(limit + 25)}>
          Show {Math.min(25, list.length - limit)} more
        </button>
      )}
    </div>
  )
}
