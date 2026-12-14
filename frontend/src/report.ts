import { z } from 'zod'

const text = z.string()
const nullable = text.nullable()
const strings = z.array(text)
const ecosystem = z.enum(['conda', 'pypi'])
const pkg = z.object({
  name: text.min(1),
  ecosystem,
  version: nullable,
  build: nullable,
  platform: text,
  subdir: nullable,
  channel: nullable,
  source: text,
  artifact: text,
  sha256: nullable,
  platform_specific: z.boolean().nullable(),
  constrains: strings,
  native_requirements: strings,
  requires_python: nullable,
})
const declaration = z.object({
  name: text,
  ecosystem,
  feature: text,
  section: text,
  selector: nullable,
  spec: text,
  constraint_only: z.boolean(),
})
const env = z.object({
  name: text,
  features: strings,
  solve_group: nullable,
  platforms: strings,
  channels: strings,
  declared_platforms: strings,
  locked_platforms: strings,
  declared: z.boolean(),
})
const resolution = z.object({
  environment: text,
  platform: text,
  subdir: text,
  virtual_packages: strings,
  locked: z.boolean(),
  records: strings,
  roots: z.array(
    declaration.extend({
      record: nullable,
      status: z.enum(['resolved', 'unresolved', 'conditional', 'mismatch']),
    }),
  ),
  edges: z.array(
    z.object({
      parent: text,
      child: nullable,
      requirement: text,
      status: z.enum(['resolved', 'unresolved', 'conditional', 'mismatch', 'virtual']),
    }),
  ),
})
const snapshot = z.object({
  name: text,
  selection: z.object({ environment: nullable, platform: nullable }),
  manifest: text,
  manifest_sha256: text,
  lock_sha256: text,
  lock_version: z.number(),
  environments: z.array(env),
  platforms: strings,
  packages: z.record(text, pkg),
  resolutions: z.array(resolution),
  limitations: strings,
  divergence: z.array(
    z.object({
      name: text,
      ecosystem,
      dimensions: strings,
      versions: strings,
      records: strings,
      environments: strings,
      platforms: strings,
      within_platform: z.boolean(),
      compatibility: text,
    }),
  ),
})
const diff = z.object({
  base: text,
  manifest: z.array(
    z.object({
      before: declaration.nullable(),
      after: declaration.nullable(),
      environments: strings,
      platforms: strings,
    }),
  ),
  resolved: z.array(
    z.object({
      name: text,
      environment: text,
      platform: text,
      before: nullable,
      after: nullable,
      direct: z.boolean(),
      kinds: strings,
    }),
  ),
  environments: z.array(
    z.object({ name: text, before: env.nullable(), after: env.nullable(), kinds: strings }),
  ),
  summary: z.object({
    direct_changes: z.number(),
    resolved_changes: z.number(),
    affected_environments: strings,
    affected_platforms: strings,
  }),
  virtual_packages: z.array(
    z.object({ environment: text, platform: text, before: strings, after: strings }),
  ),
  attribution: z.literal('observed_only'),
})
const status = z.enum([
  'solved',
  'not_run',
  'unsatisfiable',
  'unavailable',
  'network_error',
  'timeout',
  'unsupported',
  'missing_pixi',
  'error',
])
const report = z.object({
  schema_version: z.literal(1),
  tool_version: text,
  kind: z.enum(['inspect', 'diff', 'simulate']),
  snapshot,
  before: snapshot.nullable(),
  diff: diff.nullable(),
  solver: z.object({
    status,
    version: nullable,
    request: nullable,
    feature: nullable,
    attempted_manifest_sha256: nullable,
    diagnostics: strings,
    runtime_verified: z.literal(false),
  }),
  limitations: strings,
})
const recording = z.object({
  id: text,
  title: text,
  file: text.regex(/^[a-zA-Z0-9_-]+\.json(?:\.gz)?$/),
  sha256: text.optional(),
  feature: nullable,
  request: nullable,
  status,
  changes: z.number(),
})
const catalogSchema = z.object({
  live: z.boolean().optional(),
  mode: z.enum(['demo', 'local']),
  solver_version: nullable,
  generated_at: nullable,
  recordings: z.array(recording).min(1),
})
export type Report = z.infer<typeof report>
export type Snapshot = z.infer<typeof snapshot>
export type Scope = z.infer<typeof resolution>
export type Package = z.infer<typeof pkg>
export type Diff = z.infer<typeof diff>
export type Change = Diff['resolved'][number]
export type Recording = z.infer<typeof recording>
export type Catalog = z.infer<typeof catalogSchema>
export type Library = { catalog: Catalog; reports: Map<string, Report> }

function check(snapshot: Snapshot) {
  const envs = new Set(snapshot.environments.map((e) => e.name))
  const platforms = new Set(snapshot.platforms)
  const seen = new Map<string, Set<string>>()
  if (envs.size !== snapshot.environments.length || platforms.size !== snapshot.platforms.length)
    throw Error('Duplicate environments or platforms in report.')
  for (const scope of snapshot.resolutions) {
    const records = new Set(scope.records)
    const pair = JSON.stringify([scope.environment, scope.platform])
    if (
      seen.has(pair) ||
      records.size !== scope.records.length ||
      !envs.has(scope.environment) ||
      !platforms.has(scope.platform) ||
      scope.records.some((r) => snapshot.packages[r]?.platform !== scope.platform) ||
      scope.roots.some(
        (r) => (r.status === 'resolved' && !r.record) || (r.record !== null && !records.has(r.record)),
      ) ||
      scope.edges.some(
        (e) =>
          !records.has(e.parent) ||
          (e.status === 'resolved' && !e.child) ||
          (e.child !== null && !records.has(e.child)),
      )
    ) {
      throw Error('The report contains a broken reference. Regenerate the JSON from the workspace.')
    }
    seen.set(pair, records)
  }
  return seen
}
export function parseReport(data: unknown): Report {
  const result = report.safeParse(data)
  if (!result.success)
    throw Error('Expected a Monoprism v1 JSON report. Check the schema or generate a new report.')
  const r = result.data
  const after = check(r.snapshot)
  const before = r.before ? check(r.before) : null
  const isComparison = r.kind === 'diff' || (r.kind === 'simulate' && r.solver.status === 'solved')
  if (
    isComparison !== !!r.diff ||
    !!r.diff !== !!before ||
    (r.kind !== 'simulate' && r.solver.status !== 'not_run') ||
    (r.kind === 'simulate' && r.solver.status === 'not_run')
  )
    throw Error('The report type, resolution status and snapshots disagree.')
  if (
    r.diff &&
    (r.diff.summary.resolved_changes !== r.diff.resolved.length ||
      r.diff.resolved.some((c) => {
        const key = JSON.stringify([c.environment, c.platform])
        return (
          (!c.after && !c.before) ||
          c.before === c.after ||
          (c.after !== null &&
            (!after.get(key)?.has(c.after) || r.snapshot.packages[c.after]?.name !== c.name)) ||
          (c.before !== null &&
            (!before?.get(key)?.has(c.before) || r.before?.packages[c.before]?.name !== c.name))
        )
      }))
  )
    throw Error('The comparison has missing or invalid records.')
  return r
}

async function fetchFile(name: string) {
  const response = await fetch('./data/' + name, { credentials: 'omit', cache: 'no-cache' })
  if (!response.ok)
    throw Error('Could not read ' + name + '. Check the static build and its data directory.')
  return response
}
async function unpack(item: Recording) {
  const res = await fetchFile(item.file)
  let data = await res.arrayBuffer()
  const bytes = new Uint8Array(data)
  if (bytes[0] === 31 && bytes[1] === 139) {
    if (item.sha256 && globalThis.crypto?.subtle) {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
      if (Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('') !== item.sha256)
        throw Error('Recording checksum mismatch. Rebuild the viewer.')
    }
    data = await new Response(
      new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer()
  }
  return parseReport(JSON.parse(new TextDecoder().decode(data)))
}

export async function loadLibrary(onReady: (lib: Library) => void) {
  const result = catalogSchema.safeParse(await (await fetchFile('catalog.json')).json())
  if (!result.success) throw Error('Invalid report catalog. Rebuild the viewer.')
  const catalog = result.data
  const first = catalog.recordings[0]!
  const reports = new Map([[first.id, await unpack(first)]])
  onReady({ catalog, reports: new Map(reports) })
  await Promise.all(
    catalog.recordings.slice(1).map(async (item) => {
      reports.set(item.id, await unpack(item))
      onReady({ catalog, reports: new Map(reports) })
    }),
  )
}

export function fromFile(current: Report): Library {
  return {
    catalog: {
      mode: 'local',
      generated_at: null,
      solver_version: current.solver.version,
      recordings: [
        {
          id: 'file',
          title: current.kind,
          file: 'report.json',
          feature: current.solver.feature,
          request: current.solver.request,
          status: current.solver.status,
          changes: current.diff?.summary.resolved_changes ?? 0,
        },
      ],
    },
    reports: new Map([['file', current]]),
  }
}
