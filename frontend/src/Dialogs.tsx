import { useEffect, useRef, type ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  CirclePlay,
  Download,
  FileJson,
  FolderOpen,
  Keyboard,
  RotateCcw,
  X,
} from 'lucide-react'
import type { Library, Report } from './report'
import { ScenarioRow } from './Inspector'
import type { Focus } from './indexer'
import { LocalSimulation } from './LocalSimulation'

export function Modal({
  title,
  close,
  children,
  drawer = false,
  busy = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  drawer?: boolean
  busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={drawer ? 'drawer' : 'modal'}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.currentTarget === e.target) close()
      }}
    >
      <div className="dialog-inner">
        {!drawer && (
          <div className="modal-title">
            <h2>{title}</h2>
            <button disabled={busy} aria-label="Close dialog" className="icon-button" onClick={close}>
              <X />
            </button>
          </div>
        )}
        {children}
      </div>
    </dialog>
  )
}

export type DialogName = 'workspace' | 'simulations' | 'help' | 'diagnostics' | 'provenance'
export function Dialogs({
  edit,
  live,
  dialog,
  close,
  library,
  report,
  choose,
  openFile,
  reset,
  restore,
  guide,
  loadError,
  focus,
}: {
  edit: (() => void) | undefined
  live: boolean
  dialog: DialogName
  close: () => void
  library: Library
  report: Report
  choose: (id: string) => void
  openFile: () => void
  reset: () => void
  restore: (() => void) | undefined
  guide: () => void
  loadError: string
  focus: Focus
}) {
  const { catalog, reports } = library
  const demo = catalog.mode === 'demo'
  const title = {
    workspace: 'Workspace',
    simulations: 'Simulate a change',
    help: 'Explore dependencies',
    diagnostics: 'Solver diagnostics',
    provenance: 'Report details',
  }[dialog]
  function download() {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(report)], { type: 'application/json' }))
    a.download = 'monoprism-' + report.kind + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  return (
    <Modal title={title} close={close}>
      {dialog === 'workspace' && (
        <>
          <div className="modal-item">
            <FileJson size={18} />
            <div>
              <strong>{report.snapshot.name}</strong>
              <small>
                {report.snapshot.manifest} · pixi.lock v{report.snapshot.lock_version}
              </small>
            </div>
            <Check className="mint ml-auto" size={17} />
          </div>
          <button className="modal-item" onClick={openFile}>
            <FolderOpen size={18} />
            Open a local JSON report
          </button>
          <button className="modal-item" onClick={download}>
            <Download size={18} />
            Save current report
          </button>
          {demo && (
            <button className="modal-item" onClick={guide}>
              <CirclePlay size={18} />
              Start guided tour
            </button>
          )}
          {restore && (
            <button className="modal-item" onClick={restore}>
              <RotateCcw size={18} />
              Return to original workspace
            </button>
          )}
          <p>
            Open the output of <code>monoprism inspect --json</code> or a comparison. Files stay in this
            browser.
          </p>
        </>
      )}
      {dialog === 'simulations' &&
        (demo ? (
          <>
            {edit && (
              <button className="modal-item" onClick={edit}>
                <ArrowRight size={16} />
                Edit constraints and re-solve locally
              </button>
            )}
            <p>
              Recorded whole-workspace solves with Pixi {catalog.solver_version}. Select a change to see
              what happened.
            </p>
            <div className="scenario-menu">
              {catalog.recordings.slice(1).map((s) =>
                reports.has(s.id) ? (
                  <ScenarioRow key={s.id} scenario={s} choose={choose} full />
                ) : (
                  <p key={s.id}>
                    {s.title} · {loadError ? 'Unavailable' : 'Loading recording…'}
                  </p>
                ),
              )}
            </div>
            {report.kind === 'simulate' && (
              <button className="modal-item" onClick={reset}>
                <RotateCcw size={16} />
                Return to baseline
              </button>
            )}
          </>
        ) : (
          <LocalSimulation snapshot={report.snapshot} focus={focus} openFile={openFile} />
        ))}
      {dialog === 'help' && (
        <>
          <p>
            Read the flow from left to right. A band links a service to a package and its locked
            versions. Band widths are normalized at each node. An environment counts once per version. It
            may appear in several lanes if its platforms resolve differently.
          </p>
          <p>
            Pin a package to inspect its builds and constraints. Dashed bands mark indirect dependencies.
            A fork indicates multiple versions, which can be intentional.
          </p>
          <p>
            Use the package arrows to browse more groups. Search includes every package, version and
            build in the selected environments.
          </p>
          <h3>
            <Keyboard size={16} />
            Keyboard shortcuts
          </h3>
          {[
            '/|Focus search',
            'Enter|Inspect the first search result',
            'Esc|Clear selection or close a panel',
            'Tab|Move through controls',
          ].map((s) => {
            const [key, label] = s.split('|')
            return (
              <div className="shortcut" key={key}>
                {label}
                <kbd>{key}</kbd>
              </div>
            )
          })}
          {demo && (
            <button className="modal-item" onClick={guide}>
              <CirclePlay size={18} />
              Guided tour
            </button>
          )}
        </>
      )}
      {dialog === 'diagnostics' && (
        <>
          <p>
            Pixi {report.solver.version} · <code>{report.solver.request}</code> ·{' '}
            {report.solver.status.replaceAll('_', ' ')}
          </p>
          <pre className="diagnostics">{report.solver.diagnostics.join('\n')}</pre>
          <p>The original lock remains visible. A failed solve produces no replacement graph.</p>
        </>
      )}
      {dialog === 'provenance' && (
        <>
          <p>
            {live
              ? 'Live solve · Pixi ' + report.solver.version
              : demo
                ? 'Recorded solver data'
                : 'Local report'}{' '}
            · schema v{report.schema_version} · Monoprism {report.tool_version}
          </p>
          {demo && !live && (
            <p>
              Pixi {catalog.solver_version} · {catalog.generated_at?.slice(0, 10)} UTC
            </p>
          )}
          {report.diff && <p>Base · {report.diff.base}</p>}
          {(report.snapshot.selection.environment || report.snapshot.selection.platform) && (
            <p>
              Filtered at generation · {report.snapshot.selection.environment ?? 'All environments'} ·{' '}
              {report.snapshot.selection.platform ?? 'All platforms'}.{' '}
              {report.kind === 'simulate' &&
                'The filters limit the report. Pixi resolves the whole workspace.'}
            </p>
          )}
          {report.solver.attempted_manifest_sha256 && (
            <>
              <p>Requested manifest SHA-256</p>
              <pre>{report.solver.attempted_manifest_sha256}</pre>
            </>
          )}
          <p>Manifest SHA-256</p>
          <pre>{report.snapshot.manifest_sha256}</pre>
          <p>Lock SHA-256</p>
          <pre>{report.snapshot.lock_sha256}</pre>
          <p>
            Packages are grouped by ecosystem and name. A record identifies a particular artifact for one
            target platform. A successful solve does not verify runtime compatibility.
          </p>
          <button className="modal-item" onClick={download}>
            <Download size={18} />
            Save JSON report
          </button>
        </>
      )}
    </Modal>
  )
}

export const tour = [
  [
    'baseline',
    'Follow NumPy',
    'Seven services use NumPy. Select a version to see its environments and builds.',
  ],
  [
    'numpy',
    'Upgrade the quality group',
    'Audio processing and evaluation move together. Use Before and After to compare their locks.',
  ],
  [
    'legacy',
    'Check the legacy pipeline',
    'The separate legacy solve fails. Inspect the solver diagnostics and the Numba constraint.',
  ],
  [
    'ffmpeg',
    'Trace the native change',
    'The FFmpeg solve changed records in two solve groups. The Changes tab shows each observed delta.',
  ],
] as const
export function Guide({ step, next, stop }: { step: number; next: () => void; stop: () => void }) {
  const item = tour[step]!
  return (
    <div className="guide">
      <div>
        <span>
          {step + 1} / {tour.length}
        </span>{' '}
        <strong>{item[1]}</strong>
        <p>{item[2]}</p>
      </div>
      <button className="primary" onClick={next}>
        {step + 1 === tour.length ? 'Finish' : 'Next'}
        <ArrowRight size={15} />
      </button>
      <button aria-label="Exit tour" className="icon-button" onClick={stop}>
        <X />
      </button>
    </div>
  )
}
