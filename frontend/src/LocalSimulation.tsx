import { useMemo, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import type { Focus } from './indexer'
import type { Snapshot } from './report'

type Candidate = { name: string; feature: string; spec: string; environments: Set<string> }

export function candidates(snapshot: Snapshot) {
  const choices = new Map<string, Candidate>()
  if (
    snapshot.manifest !== 'pixi.toml' ||
    Object.values(snapshot.packages).some(
      (p) => p.ecosystem !== 'conda' || p.source !== 'binary' || p.channel !== 'conda-forge',
    )
  )
    return []
  for (const { environment, roots } of snapshot.resolutions) {
    for (const root of roots) {
      if (
        root.ecosystem !== 'conda' ||
        root.section !== 'dependencies' ||
        root.selector !== null ||
        !/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(root.name) ||
        !/^(?:environment:)?[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(root.feature)
      )
        continue
      const key = root.feature + '/' + root.name
      let item = choices.get(key)
      if (!item) {
        item = { name: root.name, feature: root.feature, spec: root.spec, environments: new Set() }
        choices.set(key, item)
      }
      item.environments.add(environment)
    }
  }
  return [...choices.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.feature.localeCompare(b.feature),
  )
}

export function LocalSimulation({
  snapshot,
  focus,
  openFile,
}: {
  snapshot: Snapshot
  focus: Focus
  openFile: () => void
}) {
  const choices = useMemo(() => candidates(snapshot), [snapshot])
  const [selected, setSelected] = useState(() => {
    const matches = (item: Candidate) =>
      'conda:' + item.name === focus.key && (!focus.env || item.environments.has(focus.env))
    const chosen = choices.findIndex(matches)
    return chosen < 0
      ? Math.max(
          0,
          choices.findIndex((item) => item.name === 'python'),
        )
      : chosen
  })
  const item = choices[selected]
  const [version, setVersion] = useState('')
  const valid = /^(?:==|=|>=|<=|>|<|!=|~=)[a-zA-Z0-9*][a-zA-Z0-9.!*+,<>=_~-]*$/.test(version)
  return (
    <>
      <p>
        Run Pixi locally against a temporary copy. The CLI checks the source workspace and resolves every
        solve group. This viewer never executes a command.
      </p>
      {item ? (
        <div className="local-simulation">
          <label>
            Direct dependency and feature
            <select
              aria-label="Direct dependency and feature"
              value={selected}
              onChange={(e) => {
                setSelected(Number(e.target.value))
                setVersion('')
              }}
            >
              {choices.map((choice, i) => (
                <option key={i} value={i}>
                  {choice.name} · {choice.feature}
                </option>
              ))}
            </select>
          </label>
          <p>
            Current constraint · <code>{item.spec}</code>
          </p>
          <p>Declared in {Array.from(item.environments).join(', ')}.</p>
          <label>
            Proposed version constraint
            <input
              placeholder="For example, >=2"
              value={version}
              maxLength={Math.max(0, 200 - item.name.length)}
              onChange={(e) => setVersion(e.target.value.trim())}
              aria-invalid={!!version && !valid}
            />
          </label>
          {valid ? (
            <>
              <p>From the workspace directory, run</p>
              <pre tabIndex={0}>
                monoprism simulate '{item.name}
                {version}' --feature '{item.feature}' --output prism-simulation.json
              </pre>
              <p>Use a new output filename for each report. Open the resulting JSON below.</p>
            </>
          ) : (
            <p role="status">
              {version
                ? 'Enter a Conda version constraint, such as =3.13 or >=2,<3.'
                : 'Enter a constraint to preview the CLI arguments.'}
            </p>
          )}
        </div>
      ) : (
        <p>
          This report has no eligible declarations. Live simulation supports binary conda-forge
          workspaces in <code>pixi.toml</code>. You can still open a recorded comparison.
        </p>
      )}
      <button className="modal-item" onClick={openFile}>
        <FolderOpen size={17} />
        Open a simulation report
      </button>
    </>
  )
}
