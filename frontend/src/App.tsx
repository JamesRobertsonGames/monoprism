import { Alignment, type Proposal } from './Alignment'
import { LiveSolve } from './LiveSolve'
import { candidates } from './LocalSimulation'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  AudioLines,
  Box,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  CirclePlay,
  FileCode2,
  FlaskConical,
  GitCompareArrows,
  GitFork,
  GitMerge,
  Info,
  Layers3,
  Monitor,
  PanelRightOpen,
  RotateCcw,
  Search,
  Table2,
  TriangleAlert,
  Waypoints,
  X,
} from 'lucide-react'
import { type Library, fromFile, loadLibrary, parseReport } from './report'
import {
  buildIndex,
  all,
  type Focus,
  type Collection,
  collections,
  filterFamilies,
  plural,
} from './indexer'
import { Flow, CompactFlow } from './Flow'
import { Packages, Changes } from './Tables'
import { Inspector, conflictEvidence } from './Inspector'
import { Dialogs, Guide, Modal, tour, type DialogName } from './Dialogs'

type View = 'flow' | 'packages' | 'divergence' | 'changes'
function useCompact(query: string) {
  const [value, set] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = matchMedia(query)
    const listen = () => set(media.matches)
    media.addEventListener('change', listen)
    return () => media.removeEventListener('change', listen)
  }, [query])
  return value
}
export default function App() {
  const [loaded, setLoaded] = useState<Library>()
  const [user, setUser] = useState<Library>()
  const [fileIndex, setFileIndex] = useState(0)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let active = true
    loadLibrary((lib) => {
      if (active) setLoaded(lib)
    }).catch((e: unknown) => {
      if (active) setError(e instanceof Error ? e.message : 'Failed to load the workspace.')
    })
    return () => {
      active = false
    }
  }, [])
  async function open(file?: File) {
    if (!file) return
    try {
      if (file.size > 64 * 1024 * 1024)
        throw Error(
          'Reports must be under 64 MiB. Filter the CLI output to one environment or platform.',
        )
      const data = parseReport(JSON.parse(await file.text()))
      setUser(fromFile(data))
      setFileIndex((n) => n + 1)
      setError('')
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof SyntaxError)
          ? e.message
          : 'Invalid JSON. Select a Monoprism report.',
      )
    }
  }
  const library = user ?? loaded
  const openFile = () => input.current?.click()
  return (
    <>
      <input
        hidden
        type="file"
        accept=".json,application/json"
        ref={input}
        aria-label="Open JSON report"
        onChange={(e) => {
          void open(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {library ? (
        <Viewer
          key={user ? fileIndex : loaded?.catalog.mode}
          library={library}
          restore={user && loaded ? () => setUser(undefined) : undefined}
          openFile={openFile}
          loadError={error}
        />
      ) : (
        <main className="empty" aria-live="polite">
          <img src="./prism.svg" width="42" alt="" />
          <strong>{error ? 'Could not open workspace' : 'Opening workspace…'}</strong>
          {error && (
            <>
              <p>{error}</p>
              <button className="soft" onClick={openFile}>
                Open a local JSON report
              </button>
            </>
          )}
        </main>
      )}
      {library && error && (
        <div className="toast" role="alert">
          {error}
          <button className="icon-button" onClick={() => setError('')} aria-label="Dismiss error">
            <X />
          </button>
        </div>
      )}
    </>
  )
}

function Viewer({
  library,
  restore,
  openFile,
  loadError,
}: {
  library: Library
  restore?: () => void
  openFile: () => void
  loadError: string
}) {
  const { catalog, reports } = library
  const demo = catalog.mode === 'demo',
    first = catalog.recordings[0]!.id
  const [id, setId] = useState(first)
  const [view, setView] = useState<View>('flow')
  const [filter, setFilter] = useState(all)
  const [collection, setCollection] = useState<Collection>('key')
  const [query, setQuery] = useState('')
  const [focus, setFocus] = useState<Focus>(() => {
    const request = catalog.recordings[0]?.request
    return request ? { key: 'conda:' + request.split(/[=><!~]/)[0]?.toLowerCase() } : {}
  })
  const [before, setBefore] = useState(false)
  const [changed, setChanged] = useState(false)
  const [platformBuilds, setPlatformBuilds] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [dialog, setDialog] = useState<DialogName | null>(null)
  const [step, setStep] = useState(-1)
  const search = useRef<HTMLInputElement>(null)
  const isTablet = useCompact('(max-width: 1100px)'),
    mobile = useCompact('(max-width: 720px)')
  const [live, setLive] = useState<ReturnType<typeof parseReport>>()
  const [proposal, setProposal] = useState<Proposal>()
  const [aligning, setAligning] = useState(false)
  const [editing, setEditing] = useState(false)
  const report = live ?? reports.get(id) ?? reports.get(first)!
  const canSolve = useMemo(
    () => catalog.live && candidates(report.before ?? report.snapshot).length > 0,
    [report, catalog.live],
  )
  const edit = canSolve
    ? () => {
        setDialog(null)
        setStep(-1)
        setEditing(true)
      }
    : undefined
  const scenario = catalog.recordings.find((r) => r.id === id)!
  const { diff, solver } = report
  const snapshot = before && report.before ? report.before : report.snapshot
  const scope = [snapshot.selection.environment, snapshot.selection.platform].filter(Boolean).join(' · ')
  const index = useMemo(
    () => buildIndex(snapshot, filter, diff, changed),
    [snapshot, filter, diff, changed],
  )
  const category = view === 'divergence' ? 'divergent' : collection
  const list = useMemo(
    () => filterFamilies(index, query, category, changed, view === 'divergence' && platformBuilds),
    [index, query, category, changed, view, platformBuilds],
  )
  const scenarios = demo ? catalog.recordings.slice(1).filter((s) => reports.has(s.id)) : []
  const failed = !['not_run', 'solved'].includes(solver.status)
  const evidence = solver.status === 'unsatisfiable' ? conflictEvidence(solver.diagnostics) : undefined
  const cited = evidence
    ? index.families
        .get('conda:' + evidence.parent)
        ?.members.find((m) =>
          m.scope.roots.some((r) => r.feature === solver.feature && r.name === evidence.child),
        )?.pkg.name
    : undefined
  const active = !!focus.env || !!focus.key
  const envs = [
    ...new Set(
      [...report.snapshot.environments, ...(report.before?.environments ?? [])].map((e) => e.name),
    ),
  ]
  const platforms = [...new Set([...report.snapshot.platforms, ...(report.before?.platforms ?? [])])]
  function unpin() {
    setFocus({})
    setDrawer(false)
  }
  function pin(next: Focus) {
    if (!next.key && !next.env) {
      unpin()
      return
    }
    if (
      next.env &&
      focus.key &&
      !next.key &&
      index.families.get(focus.key)?.environments.has(next.env)
    ) {
      next = focus.env === next.env ? { key: focus.key } : { key: focus.key, env: next.env }
    }
    if (
      focus.key === next.key &&
      focus.env === next.env &&
      focus.version === next.version &&
      focus.platform === next.platform &&
      (!isTablet || drawer)
    ) {
      unpin()
      return
    }
    if (next.key && !list.some((f) => f.key === next.key)) {
      setQuery('')
      setCollection('key')
      setChanged(false)
      setView('flow')
    }
    setFocus(next)
    setDrawer(true)
    setExpanded(false)
  }
  function clear() {
    setPlatformBuilds(false)
    setFilter(all)
    setCollection('key')
    setChanged(false)
    setQuery('')
    unpin()
  }
  function changeView(next: View) {
    setPlatformBuilds(false)
    setView(next)
    setCollection('key')
    setQuery('')
    if (next === 'changes') setChanged(false)
    unpin()
  }
  function reset() {
    clear()
    setStep(-1)
    setLive(undefined)
    setProposal(undefined)
    setId(first)
    setView('flow')
    setBefore(false)
    setExpanded(false)
    setDialog(null)
  }
  function choose(choice: string, tourStep = -1) {
    const rec = catalog.recordings.find((r) => r.id === choice)
    if (!rec || !reports.has(choice)) return
    reset()
    setStep(tourStep)
    setId(choice)
    const name = rec.request?.split(/[=><]/)[0] ?? (tourStep === 0 ? 'numpy' : null)
    if (name)
      setFocus({ key: 'conda:' + name, ...(choice === 'legacy' ? { env: 'legacy-pipeline' } : {}) })
    if (choice === 'legacy' && tourStep < 0) setDrawer(true)
  }
  function toggleBefore(value: boolean) {
    setBefore(value)
    const target = value ? report.before : report.snapshot
    if (
      !target ||
      (focus.key &&
        !Object.values(target.packages).some((p) => p.ecosystem + ':' + p.name === focus.key)) ||
      (focus.env && !target.environments.some((e) => e.name === focus.env))
    )
      unpin()
    else if (focus.key) setFocus({ key: focus.key })
  }
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (dialog || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '/' && e.target !== search.current && !(e.target instanceof HTMLSelectElement)) {
        e.preventDefault()
        search.current?.focus()
        search.current?.select()
      }
      if (e.key === 'Escape') {
        if (document.activeElement === search.current || query) {
          setQuery('')
          search.current?.blur()
        } else if (step >= 0) setStep(-1)
        else if (active) unpin()
        else if (expanded) setExpanded(false)
        else clear()
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  })
  const views = [
    { name: 'flow', label: 'Flow', icon: Waypoints },
    { name: 'packages', label: 'Packages', icon: Table2 },
    { name: 'divergence', label: 'Divergence', icon: GitFork },
    ...(diff ? [{ name: 'changes', label: 'Changes', icon: GitCompareArrows }] : []),
  ] as const
  const tourReady = reports.size === catalog.recordings.length
  const inspector = (
    <Inspector
      index={index}
      focus={focus}
      report={report}
      edit={edit}
      scenarios={scenarios}
      pin={pin}
      close={unpin}
      choose={choose}
      showDivergence={() => changeView('divergence')}
      diagnostics={() => setDialog('diagnostics')}
      details={() => changeView('changes')}
      toggle={() => setExpanded(!expanded)}
      mobile={isTablet}
      before={before}
    />
  )
  return (
    <div className="app-shell" data-ready={tourReady}>
      <header className="app-header">
        <button className="brand" onClick={reset} aria-label="Monoprism home">
          <img src="./prism.svg" alt="" /> <span>Monoprism</span>
        </button>
        <span className="slash">/</span>
        <button
          className="workspace"
          onClick={() => setDialog('workspace')}
          aria-label={'Workspace ' + snapshot.name}
        >
          <AudioLines size={17} />
          <span className="truncate">{snapshot.name}</span>
          <ChevronDown size={14} />
        </button>
        {demo && <span className="demo-tag">Demo</span>}
        {scope && (
          <button
            className="report-scope"
            onClick={() => setDialog('provenance')}
            title={'Report limited to ' + scope}
          >
            <Layers3 size={14} />
            <span className="truncate">{scope}</span>
          </button>
        )}
        <div className="header-actions">
          {demo && (
            <button className="text-action" disabled={!tourReady} onClick={() => choose('baseline', 0)}>
              <CirclePlay size={16} />
              Guided tour
            </button>
          )}
          <button
            className="icon-button help"
            aria-label="Help and shortcuts"
            title="Help and shortcuts"
            onClick={() => setDialog('help')}
          >
            <CircleHelp />
          </button>
          {canSolve && !scope && (
            <button
              className="soft align-trigger"
              title="Align dependencies"
              aria-label="Align dependencies"
              onClick={() => {
                setStep(-1)
                setAligning(true)
              }}
            >
              <GitMerge size={15} />
              <span>{proposal ? 'Review alignment' : 'Align dependencies'}</span>
            </button>
          )}
          <span className="separator" />
          <button
            className="primary simulate"
            onClick={!demo && edit ? edit : () => setDialog('simulations')}
          >
            <FlaskConical size={16} />
            Simulate
            <ChevronDown size={14} />
          </button>
        </div>
      </header>
      <div className="toolbar">
        <nav aria-label="Workspace views">
          {views.map((v) => (
            <button
              key={v.name}
              aria-pressed={view === v.name}
              onClick={() => changeView(v.name as View)}
            >
              <v.icon size={16} />
              {v.label}
              {v.name === 'divergence' && index.divergent.length > 0 && (
                <span className="tab-count">
                  {index.divergent.length + (platformBuilds ? index.platformVariants.length : 0)}
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="filters">
          <div className="search">
            <Search size={15} />
            <input
              ref={search}
              placeholder={view === 'changes' ? 'Search changes…' : 'Search packages…'}
              value={query}
              aria-label="Search packages"
              onChange={(e) => {
                setQuery(e.target.value)
                unpin()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && list.length && view !== 'changes') {
                  pin({ key: list[0]!.key })
                  search.current?.blur()
                }
              }}
            />
            {query ? (
              <button onClick={() => setQuery('')} aria-label="Clear search">
                <X size={14} />
              </button>
            ) : (
              <kbd>/</kbd>
            )}
          </div>
          <label className={'select-button' + (filter.environment ? ' applied' : '')}>
            <Layers3 size={15} />
            <span>{filter.environment || 'All environments'}</span>
            <ChevronDown size={14} />
            <select
              aria-label="Environment filter"
              value={filter.environment}
              onChange={(e) => {
                setFilter({ ...filter, environment: e.target.value })
                unpin()
              }}
            >
              <option value="">All environments</option>
              {envs.map((e) => (
                <option key={e}>{e}</option>
              ))}
            </select>
          </label>
          <label className={'select-button' + (filter.platform ? ' applied' : '')}>
            <Monitor size={15} />
            <span>{filter.platform || 'All platforms'}</span>
            <ChevronDown size={14} />
            <select
              aria-label="Platform filter"
              value={filter.platform}
              onChange={(e) => {
                setFilter({ ...filter, platform: e.target.value })
                unpin()
              }}
            >
              <option value="">All platforms</option>
              {platforms.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <button
            className="icon-button reset"
            title="Reset view"
            aria-label="Reset view"
            onClick={reset}
          >
            <RotateCcw />
          </button>
          {(expanded || isTablet) && (
            <button
              className="icon-button"
              title="Open inspector"
              aria-label="Open inspector"
              onClick={() => {
                setDrawer(true)
                setExpanded(false)
              }}
            >
              <PanelRightOpen />
            </button>
          )}
        </div>
      </div>
      {(diff || failed) && (
        <div className={'compare-bar' + (failed ? ' failed' : '')} aria-live="polite">
          {failed ? (
            <TriangleAlert className="coral" size={17} />
          ) : (
            <CheckCircle2 className="mint" size={17} />
          )}
          <strong title={solver.request ?? undefined}>
            {live
              ? 'Live · ' + solver.request
              : demo
                ? scenario.title
                : solver.request || 'Git · ' + diff?.base.slice(0, 8)}
          </strong>
          {diff ? (
            <>
              <div className="switch">
                <button onClick={() => toggleBefore(true)} aria-pressed={before}>
                  Before
                </button>
                <button onClick={() => toggleBefore(false)} aria-pressed={!before}>
                  After
                </button>
              </div>
              <button className="summary-link" onClick={() => changeView('changes')}>
                <ArrowLeftRight size={14} />
                {plural(diff.summary.direct_changes, 'direct change')} · {diff.summary.resolved_changes}{' '}
                records · {diff.summary.affected_environments.length} envs ·{' '}
                {diff.summary.affected_platforms.length} platforms
              </button>
              {view !== 'changes' && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={changed}
                    onChange={(e) => {
                      setChanged(e.target.checked)
                      unpin()
                    }}
                  />
                  Changed only
                </label>
              )}
            </>
          ) : (
            <>
              <span>{solver.status.replaceAll('_', ' ')} · Original lock</span>
              <button className="link-button" onClick={() => setDialog('diagnostics')}>
                View diagnostics
              </button>
            </>
          )}
          {(demo || live) && (
            <button className="icon-button ml-auto" aria-label="Return to baseline" onClick={reset}>
              <X />
            </button>
          )}
        </div>
      )}
      {step >= 0 && (
        <Guide
          step={step}
          stop={() => setStep(-1)}
          next={() => {
            const next = tour[step + 1]
            if (next) choose(next[0], step + 1)
            else reset()
          }}
        />
      )}
      <main className="workspace-content">
        <div className="visual">
          {view === 'flow' &&
            (mobile ? (
              <CompactFlow cited={cited} list={list} pin={pin} clear={clear} />
            ) : (
              <Flow
                index={index}
                list={list}
                focus={focus}
                pin={pin}
                demo={demo}
                curated={!query && category === 'key'}
                expanded={expanded}
                expand={() => setExpanded(!expanded)}
                comparison={!!diff}
                cited={cited}
                changed={changed}
                clear={clear}
                help={() => setDialog('help')}
              />
            ))}
          {(view === 'packages' || view === 'divergence') && (
            <Packages
              key={view}
              list={list}
              divergence={view === 'divergence'}
              pin={pin}
              focus={focus}
              clear={clear}
              platformBuilds={platformBuilds}
              variantCount={index.platformVariants.length}
              setPlatformBuilds={(flag) => {
                unpin()
                setPlatformBuilds(flag)
              }}
            />
          )}
          {view === 'changes' && diff && (
            <Changes
              index={index}
              report={report}
              before={before}
              clear={clear}
              query={query}
              open={(focus, b) => {
                setBefore(b)
                setFocus(focus)
                setDrawer(true)
                setExpanded(false)
              }}
            />
          )}
        </div>
        {!isTablet && !expanded && (
          <aside className="inspector" aria-label="Inspector">
            {inspector}
          </aside>
        )}
        {isTablet && drawer && (
          <Modal title="Inspector" close={unpin} drawer>
            <aside className="inspector">{inspector}</aside>
          </Modal>
        )}
      </main>
      <footer>
        <button onClick={() => setDialog('provenance')}>
          <FileCode2 size={14} />
          pixi.lock <span>v{snapshot.lock_version}</span>
        </button>
        <i />
        <span>{index.records.size.toLocaleString('en')} records</span>
        <i />
        <label className="collection">
          <Box size={13} />
          {collections[category]}
          <ChevronDown size={12} />
          <select
            aria-label="Package filter"
            value={category}
            onChange={(e) => {
              if (view === 'changes' || view === 'divergence') changeView('flow')
              setCollection(e.target.value as Collection)
              unpin()
            }}
          >
            {Object.entries(collections).map(([k, label]) => (
              <option value={k} key={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button className="provenance ml-auto" onClick={() => setDialog('provenance')}>
          <span className="status-dot" />
          {live
            ? 'Live · ' + solver.status.replaceAll('_', ' ')
            : demo
              ? 'Recorded · Pixi ' + catalog.solver_version
              : solver.status === 'not_run'
                ? 'Local report'
                : 'Pixi · ' + solver.status.replaceAll('_', ' ')}
          <Info size={13} />
        </button>
      </footer>
      {aligning && (
        <Alignment
          baseline={report.before ?? report.snapshot}
          previous={proposal}
          close={() => setAligning(false)}
          view={(p) => {
            if (!p.report) return
            reset()
            setLive(p.report)
            setProposal(p)
            setAligning(false)
          }}
        />
      )}
      {editing && (
        <LiveSolve
          report={proposal ? reports.get(first)! : report}
          focus={focus}
          cited={evidence?.parent}
          close={() => setEditing(false)}
          done={(result) => {
            reset()
            setEditing(false)
            setLive(result)
            setFocus({ key: 'conda:' + result.solver.request?.split(/[=><!~]/)[0] })
            setDrawer(!result.diff)
          }}
        />
      )}
      {dialog && (
        <Dialogs
          edit={edit}
          live={!!live}
          dialog={dialog}
          close={() => setDialog(null)}
          library={library}
          report={report}
          choose={choose}
          reset={reset}
          restore={restore}
          focus={focus}
          guide={() => choose('baseline', 0)}
          loadError={loadError}
          openFile={() => {
            setDialog(null)
            openFile()
          }}
        />
      )}
    </div>
  )
}
