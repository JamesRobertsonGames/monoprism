import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronRight } from 'lucide-react'
import { PackageIcon } from './identity'
import {
  type Family,
  type Focus,
  type Index,
  type Member,
  selectedMember,
  familyKey,
  plural,
  sorted,
} from './indexer'
import type { Package, Report } from './report'
import { Empty } from './Flow'

type Props = { list: Family[]; pin: (f: Focus) => void; focus: Focus; clear: () => void }
function More({ shown, total, more }: { shown: number; total: number; more: () => void }) {
  return shown < total ? (
    <button className="soft more" onClick={more}>
      Show {Math.min(100, total - shown)} more · {total - shown} remaining
    </button>
  ) : null
}
function observation(f: Family) {
  if (f.versions.size > 1) return f.variants ? 'Versions' : 'Platform split'
  if (!f.variants) return 'Platform build'
  if (new Set(f.members.map((m) => m.pkg.channel)).size > 1) return 'Channels'
  if (new Set(f.members.map((m) => m.pkg.source)).size > 1) return 'Sources'
  if (new Set(f.members.map((m) => m.pkg.build)).size > 1) return 'Builds'
  return 'Artifacts'
}
export function Packages({
  list,
  pin,
  focus,
  clear,
  divergence,
  platformBuilds,
  variantCount,
  setPlatformBuilds,
}: {
  divergence: boolean
  platformBuilds: boolean
  variantCount: number
  setPlatformBuilds: (flag: boolean) => void
} & Props) {
  const [limit, setLimit] = useState(100)
  const [sort, setSort] = useState({ column: '', order: 1 })
  const [exact, setExact] = useState(false)
  const members = useMemo(() => list.reduce((sum, f) => sum + f.members.length, 0), [list])
  if (!list.length && !(divergence && variantCount)) return <Empty clear={clear} />
  const col = (name: string) => (
    <th aria-sort={sort.column === name ? (sort.order > 0 ? 'ascending' : 'descending') : 'none'}>
      <button onClick={() => setSort({ column: name, order: sort.column === name ? -sort.order : 1 })}>
        {name}
        {sort.column === name ? (
          sort.order === 1 ? (
            <ArrowUp size={13} />
          ) : (
            <ArrowDown size={13} />
          )
        ) : null}
      </button>
    </th>
  )
  const sortedList = sort.column
    ? list.toSorted((a, b) => {
        const order =
          sort.column === 'Package'
            ? a.name.localeCompare(b.name)
            : sort.column === 'Versions'
              ? a.versions.size - b.versions.size
              : sort.column === 'Envs'
                ? a.environments.size - b.environments.size
                : a.records.size - b.records.size
        return order * sort.order
      })
    : list
  return (
    <>
      <div className="table-mode">
        <div className="switch">
          <button aria-pressed={!exact} onClick={() => setExact(false)}>
            Packages
          </button>
          <button aria-pressed={exact} onClick={() => setExact(true)}>
            Target records
          </button>
        </div>
        <span>{exact ? plural(members, 'membership') : plural(list.length, 'package')}</span>
        {divergence && variantCount > 0 && (
          <label className="check">
            <input
              type="checkbox"
              checked={platformBuilds}
              onChange={(event) => setPlatformBuilds(event.target.checked)}
            />
            Include platform builds ({variantCount})
          </label>
        )}
      </div>
      <div className="table-scroll" key={String(exact)}>
        {divergence && (
          <div className="table-intro">
            <h2>Dependency divergence</h2>
            <p>
              {platformBuilds
                ? 'Includes artifacts that vary only by platform.'
                : 'Multiple versions or different records on the same platform.'}{' '}
              Separate solve groups may be intentional. Select a package to compare constraints.
            </p>
          </div>
        )}
        {!list.length ? (
          <Empty clear={clear} />
        ) : exact ? (
          <Records list={sortedList} focus={focus} pin={pin} total={members} />
        ) : (
          <>
            <table className="families-table" aria-label="Package families">
              <thead>
                <tr>
                  {col('Package')}
                  <th>Source</th>
                  {col('Versions')}
                  {col('Envs')}
                  {col('Records')}
                  <th>{divergence ? 'Observed' : 'Relationship'}</th>
                  <th aria-label="Inspect" />
                </tr>
              </thead>
              <tbody>
                {sortedList.slice(0, limit).map((f) => (
                  <tr
                    key={f.key}
                    data-selected={focus.key === f.key}
                    onClick={() => pin({ key: f.key })}
                  >
                    <td>
                      <button type="button">
                        <PackageIcon name={f.name} size={16} />
                        {f.name}
                      </button>
                    </td>
                    <td>{f.ecosystem}</td>
                    <td>
                      <span className={'mono' + (f.versions.size > 1 ? ' amber' : '')}>
                        {sorted(f.versions.keys()).join(' · ')}
                      </span>
                    </td>
                    <td>{f.environments.size}</td>
                    <td>{f.records.size}</td>
                    <td>
                      {divergence
                        ? observation(f)
                        : f.direct.size === 0
                          ? 'Transitive'
                          : f.members.every((m) => m.direct)
                            ? 'Direct'
                            : 'Mixed'}
                    </td>
                    <td>
                      <ChevronRight size={14} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <More shown={limit} total={list.length} more={() => setLimit(limit + 100)} />
          </>
        )}
      </div>
    </>
  )
}

function Records({ list, total, pin, focus }: Omit<Props, 'clear'> & { total: number }) {
  const [limit, setLimit] = useState(100)
  const rows: Member[] = []
  for (const family of list) {
    rows.push(...family.members.slice(0, limit - rows.length))
    if (rows.length >= limit) break
  }
  return (
    <>
      <table className="records-table" aria-label="Target records">
        <thead>
          <tr>
            {['Package', 'Environment', 'Platform', 'Version and build', 'Channel', 'Relationship'].map(
              (h) => (
                <th key={h}>{h}</th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => {
            const {
              id,
              scope: { environment, platform },
              pkg,
            } = m
            const key = familyKey(pkg)
            return (
              <tr
                key={id + environment}
                data-selected={focus.key === key && selectedMember(m, focus)}
                onClick={() => pin({ key, env: environment, platform })}
              >
                <td>
                  <button>
                    <PackageIcon name={pkg.name} size={16} />
                    {pkg.name}
                  </button>
                  <small>
                    {pkg.ecosystem} · {pkg.source}
                  </small>
                </td>
                <td>{environment}</td>
                <td>{platform}</td>
                <td>
                  <strong>{pkg.version ?? 'Unknown'}</strong>
                  <small>{pkg.build ?? 'No build string'}</small>
                </td>
                <td>{pkg.channel ?? 'Unknown'}</td>
                <td>{m.direct ? 'Direct' : 'Transitive'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <More shown={rows.length} total={total} more={() => setLimit(limit + 100)} />
    </>
  )
}

function RecordCell({ pkg }: { pkg?: Package }) {
  return pkg ? (
    <>
      <strong>{pkg.version ?? 'Unknown'}</strong>
      <small>
        {pkg.build ?? pkg.source} · {pkg.channel ?? pkg.ecosystem}
      </small>
    </>
  ) : (
    '—'
  )
}
export function Changes({
  report,
  index,
  query,
  clear,
  open,
  before,
}: {
  report: Report
  before: boolean
  index: Index
  query: string
  clear: () => void
  open: (focus: Focus, before: boolean) => void
}) {
  const [limit, setLimit] = useState(100)
  const diff = report.diff!
  const rows = index.changes.filter((c) =>
    [c.name, c.environment, c.platform, ...c.kinds].some((s) =>
      s.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  )
  return (
    <div className="table-scroll">
      <div className="table-intro">
        <h2>Workspace changes</h2>
        {diff.manifest.map((m, i) => (
          <p key={i}>
            <code>
              {(m.after ?? m.before)?.feature} · {(m.after ?? m.before)?.name} {m.before?.spec ?? '—'} →{' '}
              {m.after?.spec ?? '—'}
            </code>{' '}
            · {m.environments.join(', ')}
          </p>
        ))}
        {diff.environments.map((e) => (
          <p key={e.name}>
            <code>{e.name}</code> · {e.kinds.join(', ').replaceAll('_', ' ')}
            {e.kinds.includes('solve_group') &&
              ' · ' + (e.before?.solve_group ?? 'none') + ' → ' + (e.after?.solve_group ?? 'none')}
            {e.kinds.includes('platforms') &&
              ' · ' + e.before?.platforms.join(', ') + ' → ' + e.after?.platforms.join(', ')}
          </p>
        ))}
        {diff.virtual_packages.map((v) => (
          <p key={v.environment + v.platform}>
            {v.environment} · {v.platform} · Virtual packages{' '}
            <code>
              {v.before.join(', ')} → {v.after.join(', ')}
            </code>
          </p>
        ))}
        {!diff.manifest.length && !diff.environments.length && !diff.virtual_packages.length && (
          <p>No effective declaration or environment changes detected.</p>
        )}
        <h2>{plural(rows.length, 'resolved change')}</h2>
        <p>
          One row per environment and platform. Changes to transitive packages do not establish cause.
        </p>
      </div>
      {rows.length === 0 && diff.resolved.length > 0 ? (
        <Empty clear={clear} />
      ) : (
        <table
          className="changes-table"
          data-phase={before ? 'before' : 'after'}
          aria-label="Resolved changes"
        >
          <thead>
            <tr>
              {['Package', 'Target', 'Before', 'After', 'Observed'].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((c, i) => {
              const a = c.before ? report.before?.packages[c.before] : undefined
              const b = c.after ? report.snapshot.packages[c.after] : undefined
              const original = !b || (before && !!a)
              return (
                <tr
                  key={i}
                  onClick={() =>
                    open(
                      { key: familyKey((original ? a : b)!), env: c.environment, platform: c.platform },
                      original,
                    )
                  }
                >
                  <td>
                    <button>
                      <PackageIcon name={c.name} size={16} />
                      {c.name}
                    </button>
                    <small>{c.direct ? 'Direct' : 'Transitive'}</small>
                  </td>
                  <td>
                    {c.environment}
                    <small>{c.platform}</small>
                  </td>
                  <td>
                    <RecordCell pkg={a} />
                  </td>
                  <td>
                    <RecordCell pkg={b} />
                  </td>
                  <td className={c.kinds.includes('removed') ? 'coral' : 'mint'}>
                    {c.kinds.join(' · ')}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      <More shown={limit} total={rows.length} more={() => setLimit(limit + 100)} />
    </div>
  )
}
