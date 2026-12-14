import { useMemo, useState } from 'react'
import { findMatch, versions, upgrade, type Edit } from './suggestions'
import { FlaskConical, Plus, X, Search, CheckCircle2 } from 'lucide-react'
import { Modal } from './Dialogs'
import { candidates } from './LocalSimulation'
import { parseReport, type Report } from './report'
import type { Focus } from './indexer'

export function LiveSolve({
  report,
  focus,
  cited,
  close,
  done,
}: {
  report: Report
  focus: Focus
  cited: string | undefined
  close: () => void
  done: (report: Report) => void
}) {
  const baseline = report.before ?? report.snapshot
  const choices = useMemo(() => candidates(baseline), [baseline])
  const selected = choices.find(
    (c) => 'conda:' + c.name === focus.key && (!focus.env || c.environments.has(focus.env)),
  )
  const [feature, setFeature] = useState(
    report.solver.feature ?? selected?.feature ?? choices[0]?.feature ?? '',
  )
  const available = choices.filter((c) => c.feature === feature)
  const [rows, setRows] = useState(() => {
    const edits = (report.solver.request?.split(' + ') ?? []).flatMap((request) => {
      const name = request.split(/[=><!~]/)[0]!.toLowerCase()
      return available.some((c) => c.name === name)
        ? [{ name, version: request.slice(name.length) }]
        : []
    })
    const extra = [cited, selected?.name, ...(!edits.length ? [available[0]?.name] : [])].find(
      (name) => available.some((c) => c.name === name) && !edits.some((e) => e.name === name),
    )
    if (extra && edits.length < 8) edits.push({ name: extra, version: '' })
    return edits
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const unused = available.filter((c) => !rows.some((r) => r.name === c.name))
  const expression = /^(?:==|=|>=|<=|>|<|!=|~=)[a-zA-Z0-9*][a-zA-Z0-9.!*+,<>=_~-]*$/
  const valid = rows.length > 0 && rows.every((r) => expression.test(r.version))
  const [match, setMatch] = useState<{ result: Report; edits: Edit[] }>()
  const [progress, setProgress] = useState('')
  const automatic = rows.filter((r) => !r.version)
  const canSuggest =
    rows.length > 0 &&
    rows.every((r) => (r.version ? expression.test(r.version) : !!upgrade(baseline, feature, r.name)))
  async function solve(suggest = false) {
    if (busy || !(suggest ? canSuggest : valid)) return
    setBusy(true)
    setError('')
    try {
      async function run(edits: Edit[]) {
        setProgress(edits.map((r) => r.name + r.version).join(' · '))
        const response = await fetch('./solve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Prism': 'solve' },
          body: JSON.stringify({ feature, requests: edits.map((r) => r.name + r.version) }),
        })
        if (response.status === 422) throw Error((await response.json()).error)
        if (!response.ok)
          throw Error(
            response.status === 409
              ? 'Another solve is running. Try again shortly.'
              : 'Could not run Pixi. Check your local viewer and constraints.',
          )
        return parseReport(await response.json())
      }
      if (!suggest) {
        done(await run(rows))
        return
      }
      let tested: Edit[] = []
      const result = await findMatch(
        baseline,
        feature,
        rows,
        available.map((c) => c.name),
        (edits) => {
          tested = edits
          return run(edits)
        },
      )
      if (result.solver.status !== 'solved') {
        done(result)
        return
      }
      setMatch({ result, edits: tested })
      setBusy(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reach the local viewer.')
      setBusy(false)
    }
  }
  if (match) {
    const { result, edits } = match
    const picks = edits.map((edit) => ({
      ...edit,
      found: versions(result.snapshot, feature, edit.name),
      fixed: !!rows.find((r) => r.name === edit.name)?.version,
    }))
    const pinnable = picks.every(
      (p) => p.fixed || (p.found.length === 1 && /^\d+(\.\d+)*$/.test(p.found[0]!)),
    )
    function apply(exact: boolean) {
      setRows(
        picks.map(({ name, version, found, fixed }) => ({
          name,
          version: exact && !fixed ? '==' + found[0] : version,
        })),
      )
      setMatch(undefined)
    }
    return (
      <Modal title="Suggested versions" close={close}>
        <h3 className="mint">
          <CheckCircle2 size={16} /> Pixi solved the full workspace
        </h3>
        <p>
          Feature <code>{feature}</code> · {result.diff?.summary.resolved_changes} changed records.
          Runtime compatibility still needs testing.
        </p>
        {picks.map((p) => (
          <div key={p.name} className="match-row">
            <div>
              <strong>{p.name}</strong>
              <small>
                {p.fixed
                  ? 'Kept your request'
                  : rows.some((r) => r.name === p.name)
                    ? 'Upgrade'
                    : 'Added after conflict'}{' '}
                · {p.version}
              </small>
            </div>
            <code>
              {versions(baseline, feature, p.name).join(', ')} → {p.found.join(', ') || 'unknown'}
            </code>
          </div>
        ))}
        <p>
          Review the solved comparison or edit the constraints. Exact pins keep your original request and
          require a new solve.
        </p>
        <div className="solve-actions">
          <button className="soft" onClick={() => apply(false)}>
            Edit ranges
          </button>
          {pinnable && (
            <button className="soft" onClick={() => apply(true)}>
              Use exact pins
            </button>
          )}
          <button className="primary" onClick={() => done(result)}>
            View changes
          </button>
        </div>
      </Modal>
    )
  }
  return (
    <Modal
      busy={busy}
      title="Re-solve with Pixi"
      close={() => {
        if (!busy) close()
      }}
    >
      <p>
        Change direct dependencies in one feature. Pixi resolves the full workspace in a temporary copy
        using conda-forge metadata. Your files stay unchanged.
      </p>
      <form
        className="local-simulation"
        onSubmit={(e) => {
          e.preventDefault()
          void solve()
        }}
      >
        <fieldset disabled={busy}>
          <label>
            Feature
            <select
              value={feature}
              onChange={(e) => {
                const feature = e.target.value
                setFeature(feature)
                setRows([{ name: choices.find((c) => c.feature === feature)!.name, version: '' }])
              }}
            >
              {[...new Set(choices.map((c) => c.feature))].sort().map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          {rows.map(({ name, version }, i) => (
            <div className="edit-row" key={name}>
              <label>
                Dependency
                <select
                  value={name}
                  onChange={(e) =>
                    setRows(rows.map((r, j) => (j === i ? { name: e.target.value, version: '' } : r)))
                  }
                >
                  {available
                    .filter((c) => c.name === name || unused.includes(c))
                    .map((c) => (
                      <option key={c.name}>{c.name}</option>
                    ))}
                </select>
              </label>
              <label>
                From {available.find((c) => c.name === name)?.spec}
                <input
                  aria-label={name + ' constraint'}
                  maxLength={200 - name.length}
                  placeholder={upgrade(baseline, feature, name) ? 'Auto or type…' : 'New constraint'}
                  value={version}
                  onChange={(e) =>
                    setRows(rows.map((r, j) => (j === i ? { name, version: e.target.value.trim() } : r)))
                  }
                />
              </label>
              <button
                type="button"
                className="icon-button"
                aria-label={'Remove ' + name}
                disabled={rows.length === 1}
                onClick={() => setRows(rows.filter((r) => r.name !== name))}
              >
                <X />
              </button>
            </div>
          ))}
          {canSuggest ? (
            <div className="suggest-box">
              <button type="button" className="soft" onClick={() => void solve(true)}>
                <Search size={15} />
                {busy ? 'Checking versions…' : 'Find matching versions'}
              </button>
              <p>
                {automatic.length > 0 && (
                  <>Try newer versions of {automatic.map((r) => r.name).join(', ')}. </>
                )}
                Keep entered constraints and retry up to three more times if Pixi identifies other direct
                dependencies blocking them.
              </p>
            </div>
          ) : (
            <p>
              Use a version constraint such as <code>&gt;=2</code> or <code>=1.26</code>.
            </p>
          )}
          {busy && (
            <p role="status">
              Testing <code>{progress}</code>
            </p>
          )}
          {error && (
            <p className="coral" role="alert">
              {error}
            </p>
          )}
          <div className="solve-actions">
            <button
              type="button"
              className="soft"
              disabled={!unused.length || rows.length >= 8}
              onClick={() => setRows([...rows, { name: unused[0]!.name, version: '' }])}
            >
              <Plus size={14} />
              Add change
            </button>
            {(!automatic.length || !canSuggest) && (
              <button type="submit" className="primary" disabled={!valid}>
                <FlaskConical size={15} />
                {busy ? 'Solving…' : 'Re-solve'}
              </button>
            )}
          </div>
        </fieldset>
      </form>
    </Modal>
  )
}
