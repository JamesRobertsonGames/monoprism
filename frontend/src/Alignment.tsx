import { useMemo, useState } from 'react'
import { GitMerge, ShieldCheck, ArrowRight, X } from 'lucide-react'
import { z } from 'zod'
import { Modal } from './Dialogs'
import { parseReport, type Report, type Snapshot } from './report'
import './alignment.css'

const strategies = {
  conservative: 'Prefer fewer changed records. Stay within direct major versions.',
  balanced:
    'Remove the most version splits, then minimise record changes. Stay within direct major versions.',
  aggressive:
    'Try the newest versions present in this lock across major boundaries. Prefer fewer splits, then fewer record changes.',
}
const initial = {
  strategy: 'balanced' as keyof typeof strategies,
  python_minor: true,
  cuda: true,
  downgrades: false,
  protected: [] as string[],
  excluded: [] as string[],
}
const schema = z.object({
  report: z.unknown().nullable(),
  winner: z.number().nullable(),
  reasons: z.record(z.string(), z.string()),
  trials: z.array(
    z.object({
      outcome: z.string(),
      detail: z.string(),
      pins: z.array(z.string()),
      changes: z.number().nullable(),
    }),
  ),
})
export type Proposal = Omit<z.infer<typeof schema>, 'report'> & {
  report: Report | null
  policy: typeof initial
}

function versionMap(snapshot: Snapshot) {
  const map = new Map<string, Set<string>>()
  for (const p of Object.values(snapshot.packages)) {
    if (!p.version) continue
    if (!map.has(p.name)) map.set(p.name, new Set())
    map.get(p.name)!.add(p.version)
  }
  return map
}

export function Alignment({
  baseline,
  previous,
  close,
  view,
}: {
  baseline: Snapshot
  previous: Proposal | undefined
  close: () => void
  view: (p: Proposal) => void
}) {
  const [policy, set] = useState(previous?.policy ?? initial)
  const [result, show] = useState(previous)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const original = useMemo(() => versionMap(baseline), [baseline])
  const direct = useMemo(
    () =>
      new Set(
        baseline.resolutions.flatMap((t) =>
          t.roots.filter((r) => !r.constraint_only).map((r) => r.name),
        ),
      ),
    [baseline],
  )
  const after = result?.report ? versionMap(result.report.snapshot) : original
  const names = [...direct]
    .filter((n) => (original.get(n)?.size ?? 0) > 1 || (after.get(n)?.size ?? 0) > 1)
    .sort()
  async function run() {
    if (busy) return
    wait(true)
    fail('')
    try {
      const response = await fetch('./align', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Prism': 'solve' },
        body: JSON.stringify(policy),
      })
      if (response.status === 422) throw Error((await response.json()).error)
      if (!response.ok)
        throw Error(
          response.status === 409
            ? 'A solve is already running. Try again shortly.'
            : 'Alignment request failed. Check the local viewer.',
        )
      const data = schema.parse(await response.json())
      const validated = data.report ? parseReport(data.report) : null
      if (
        validated &&
        (!validated.diff ||
          validated.before?.lock_sha256 !== baseline.lock_sha256 ||
          data.winner === null ||
          !data.trials[data.winner])
      )
        throw Error('The proposal does not match the original lock.')
      show({ ...data, policy, report: validated })
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Could not reach Pixi.')
    } finally {
      wait(false)
    }
  }
  function list(key: 'protected' | 'excluded', options: string[], title: string) {
    return (
      <div className="align-list">
        <select
          aria-label={title}
          value=""
          disabled={policy[key].length >= 100}
          onChange={(e) => set({ ...policy, [key]: [...policy[key], e.target.value] })}
        >
          <option value="" disabled>
            {title}
          </option>
          {options
            .filter((n) => !policy[key].includes(n))
            .map((n) => (
              <option key={n}>{n}</option>
            ))}
        </select>
        {policy[key].map((n) => (
          <button
            className="soft"
            key={n}
            onClick={() => set({ ...policy, [key]: policy[key].filter((v) => v !== n) })}
          >
            {n}
            <X size={12} />
          </button>
        ))}
      </div>
    )
  }
  const report = result?.report
  const last = result?.trials.at(-1)
  const interrupted =
    last && !['protected', 'solved', 'unavailable', 'unsatisfiable'].includes(last.outcome)
  return (
    <Modal
      title="Align dependencies"
      close={() => {
        if (!busy) close()
      }}
      busy={busy}
    >
      <div className="alignment">
        {result ? (
          <>
            <h3 className={report ? 'mint' : 'amber'}>
              {report
                ? 'Best alignment found'
                : interrupted
                  ? 'Search interrupted'
                  : 'No improvement found'}{' '}
              · {policy.strategy}
            </h3>
            <p>
              {result.trials.length} candidates tested from the original lock.{' '}
              {report
                ? report.diff?.summary.resolved_changes +
                  ' changed records. Resolution verified, runtime untested.'
                : 'Try adjusting protections or strategy.'}
            </p>
            {interrupted && (
              <p className="coral" role="alert">
                {last.outcome.replaceAll('_', ' ')} · {last.detail}
              </p>
            )}
            {names.map((n) => {
              const a = original.get(n) ?? new Set<string>(),
                b = after.get(n)
              return (
                <details className="alignment-row" key={n}>
                  <summary>
                    <strong>{n}</strong>
                    <span className={a.size > (b?.size ?? 0) ? 'mint' : 'quiet'}>
                      {a.size} → {b?.size ?? 0} {b?.size === 1 ? 'version' : 'versions'}
                    </span>
                  </summary>
                  <p>
                    {[...a].sort().join(', ')} → {b ? [...b].sort().join(', ') : 'absent'}
                  </p>
                  <small>
                    {b?.size === 1 ? 'One version across resolved records' : result.reasons[n]}
                  </small>
                </details>
              )
            })}
            {report && result.winner !== null && (
              <>
                <h3>Proposed pins by feature</h3>
                {result.trials[result.winner]?.pins.map((pin) => (
                  <code key={pin}>{pin}</code>
                ))}
              </>
            )}
            {result.trials.length > 0 && (
              <details className="attempts">
                <summary>Candidate results and solver diagnostics</summary>
                {result.trials.map((t, i) => (
                  <div key={i}>
                    <strong>
                      {i + 1}. {t.outcome.replaceAll('_', ' ')} {i === result.winner ? '· Selected' : ''}{' '}
                      {t.changes !== null ? '· ' + t.changes + ' records' : ''}
                    </strong>
                    <small>{t.pins.join(' / ')}</small>
                    <pre>{t.detail}</pre>
                  </div>
                ))}
              </details>
            )}
            <div className="solve-actions">
              <button className="soft" onClick={() => show(undefined)}>
                Adjust strategy
              </button>
              {report && (
                <button className="primary" onClick={() => view(result)}>
                  Compare alignment <ArrowRight size={15} />
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <p>
              Explore shared versions across {baseline.environments.length} environments from the
              original lock. Pixi tests up to six proposals in temporary copies. Your files stay
              unchanged.
            </p>
            <fieldset disabled={busy}>
              <h3>Strategy</h3>
              <div className="strategy">
                {(Object.keys(strategies) as (keyof typeof strategies)[]).map((strategy) => (
                  <button
                    key={strategy}
                    aria-pressed={policy.strategy === strategy}
                    onClick={() => set({ ...policy, strategy })}
                  >
                    {strategy}
                  </button>
                ))}
              </div>
              <p>{strategies[policy.strategy]}</p>
              <h3>
                <ShieldCheck size={16} />
                Protections
              </h3>
              {(
                [
                  ['python_minor', 'Preserve Python minor versions'],
                  ['cuda', 'Protect CUDA runtime records'],
                  ['downgrades', 'Allow direct dependency downgrades'],
                ] as const
              ).map(([key, label]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={policy[key]}
                    onChange={() => set({ ...policy, [key]: !policy[key] })}
                  />
                  {label}
                </label>
              ))}
              {list('protected', [...original.keys()].sort(), 'Protect a package')}
              {list(
                'excluded',
                baseline.environments.map((e) => e.name),
                'Exclude an environment',
              )}
              <small>
                Reject solutions that change protected records or excluded environments. Shared features
                remain linked.
              </small>
              {error && (
                <p className="coral" role="alert">
                  {error}
                </p>
              )}
              <div className="solve-actions">
                <span role="status">
                  {busy ? 'Resolving with Pixi…' : names.length + ' split families'}
                </span>
                <button className="primary" disabled={!names.length} onClick={() => void run()}>
                  <GitMerge size={16} />
                  Find alignment
                </button>
              </div>
            </fieldset>
          </>
        )}
      </div>
    </Modal>
  )
}
