import type { Change, Diff, Package, Scope, Snapshot } from './report'

export type Filter = { environment: string; platform: string }
export const all: Filter = { environment: '', platform: '' }
export type Member = { scope: Scope; id: string; pkg: Package; direct: boolean }
export type Family = {
  key: string
  name: string
  ecosystem: Package['ecosystem']
  records: Set<string>
  members: Member[]
  versions: Map<string, Member[]>
  environments: Map<string, Member[]>
  direct: Set<string>
  platforms: Set<string>
  variants: boolean
  changes: Change[]
  edits: Diff['manifest']
}
export type Target = {
  scope: Scope
  direct: Set<string>
  declared: Set<string>
  parents: Map<string, string[]>
  children: Map<string, string[]>
}
export type Index = ReturnType<typeof buildIndex>
export const familyKey = (pkg: Pick<Package, 'name' | 'ecosystem'>) => pkg.ecosystem + ':' + pkg.name
export const sorted = (values: Iterable<string>) =>
  [...values].sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
export const matches = (scope: { environment: string; platform: string }, f: Filter) =>
  (!f.environment || f.environment === scope.environment) &&
  (!f.platform || f.platform === scope.platform)
export const isDirect = (s: Scope['roots'][number]) =>
  !!s.record && !s.constraint_only && s.status === 'resolved'
export const familyChanged = (family: Family) => family.changes.length + family.edits.length > 0
function declarationKey(decl: NonNullable<Diff['manifest'][number]['before']>) {
  return JSON.stringify([
    decl.ecosystem,
    decl.name,
    decl.feature,
    decl.section,
    decl.selector,
    decl.spec,
  ])
}
export function group<T>(map: Map<string, T[]>, key: string, value: T) {
  const row = map.get(key)
  if (row) row.push(value)
  else map.set(key, [value])
}

export function indexTarget(scope: Scope): Target {
  const direct = new Set(scope.roots.filter(isDirect).map((r) => r.record!))
  const declared = new Set(
    scope.roots
      .filter((r) => r.record && !r.constraint_only && r.status !== 'conditional')
      .map((r) => r.record!),
  )
  const parents = new Map<string, string[]>(),
    children = new Map<string, string[]>()
  for (const { parent, child, status } of scope.edges) {
    if (status !== 'resolved' || !child) continue
    if (!parents.get(child)?.includes(parent)) {
      group(parents, child, parent)
      group(children, parent, child)
    }
  }
  return { scope, direct, declared, parents, children }
}

export function scopedId(environment: string, platform: string, id: string) {
  return JSON.stringify([environment, platform, id])
}
export function buildIndex(
  snapshot: Snapshot,
  filter: Filter,
  diff: Diff | null = null,
  changedOnly = false,
) {
  const families = new Map<string, Family>()
  const targets = new Map<Scope, Target>()
  const envs = new Map<string, Scope[]>()
  const records = new Set<string>()
  const platforms = new Set<string>()
  const changes = (diff?.resolved ?? []).filter((c) => matches(c, filter))
  const changedIds = new Set<string>()
  for (const c of changes) {
    for (const id of [c.before, c.after]) if (id) changedIds.add(scopedId(c.environment, c.platform, id))
  }
  const affected = new Set(changes.map((c) => c.environment))
  const declarations = new Map<string, Diff['manifest'][number]>()
  for (const edit of diff?.manifest ?? []) {
    for (const decl of [edit.before, edit.after]) if (decl) declarations.set(declarationKey(decl), edit)
  }
  const editedRecords = new Map<string, Set<Diff['manifest'][number]>>()

  for (const scope of snapshot.resolutions) {
    if (!matches(scope, filter)) continue
    // A relaxed constraint can leave the artifact untouched. Keep the edited
    // declaration visible without adding a row to the resolved record count.
    if (declarations.size)
      for (const root of scope.roots) {
        const edit = declarations.get(declarationKey(root))
        if (
          !edit ||
          !edit.environments.includes(scope.environment) ||
          !edit.platforms.includes(scope.platform)
        )
          continue
        affected.add(scope.environment)
        if (!root.record) continue
        changedIds.add(scopedId(scope.environment, scope.platform, root.record))
        const key = familyKey(snapshot.packages[root.record]!)
        let edits = editedRecords.get(key)
        if (!edits) {
          edits = new Set()
          editedRecords.set(key, edits)
        }
        edits.add(edit)
      }
    const ids = changedOnly
      ? scope.records.filter((id) => changedIds.has(scopedId(scope.environment, scope.platform, id)))
      : scope.records
    if (changedOnly && !ids.length) continue
    group(envs, scope.environment, scope)
    platforms.add(scope.platform)
    const target = indexTarget(scope)
    targets.set(scope, target)
    for (const id of ids) {
      records.add(id)
      const pkg = snapshot.packages[id]!
      const key = familyKey(pkg)
      let family = families.get(key)
      if (!family) {
        family = {
          key,
          name: pkg.name,
          ecosystem: pkg.ecosystem,
          records: new Set(),
          members: [],
          versions: new Map(),
          environments: new Map(),
          direct: new Set(),
          platforms: new Set(),
          variants: false,
          changes: [],
          edits: [],
        }
        families.set(key, family)
      }
      const member = { id, scope, pkg, direct: target.declared.has(id) }
      family.members.push(member)
      family.records.add(id)
      family.platforms.add(scope.platform)
      if (member.direct) family.direct.add(scope.environment)
      group(family.versions, pkg.version ?? 'unknown', member)
      group(family.environments, scope.environment, member)
    }
  }
  const byId = new Map<string, Family>()
  for (const family of families.values()) {
    for (const id of family.records) byId.set(id, family)
    family.variants = family.records.size > family.platforms.size
    family.edits = [...(editedRecords.get(family.key) ?? [])]
  }
  for (const change of changes) {
    const fam = byId.get(change.after ?? '') ?? byId.get(change.before ?? '')
    if (fam) fam.changes.push(change)
  }
  const ranked = [...families.values()].sort(
    (a, b) =>
      b.direct.size - a.direct.size ||
      b.environments.size - a.environments.size ||
      b.versions.size - a.versions.size ||
      a.name.localeCompare(b.name),
  )
  const divergent = ranked
    .filter((f) => f.versions.size > 1 || f.variants)
    .sort((a, b) => b.versions.size - a.versions.size || b.environments.size - a.environments.size)
  // Ignore identical noarch archives repeated on different targets.
  const platformVariants = ranked.filter(
    (f) =>
      f.versions.size === 1 &&
      !f.variants &&
      f.records.size > 1 &&
      new Set(f.members.map(({ pkg }) => pkg.artifact + '/' + pkg.sha256)).size > 1,
  )
  return {
    snapshot,
    families,
    ranked,
    divergent,
    platformVariants,
    targets,
    envs,
    records,
    platforms,
    changes,
    affected,
    changedIds,
    direct: ranked.filter((f) => f.direct.size).length,
  }
}

export function search(family: Family, query: string) {
  if (!query.trim()) return true
  const q = query.trim().toLowerCase()
  return (
    family.name.toLowerCase().includes(q) ||
    [...family.versions.keys()].some((version) => version.includes(q)) ||
    family.members.some((m) => m.pkg.build?.toLowerCase().includes(q))
  )
}
export type Collection = 'key' | 'direct' | 'transitive' | 'native' | 'platform' | 'divergent'
export const collections: Record<Collection, string> = {
  key: 'Key packages',
  direct: 'Direct',
  transitive: 'Transitive',
  native: 'Native runtimes',
  platform: 'Platform-specific',
  divergent: 'Divergent',
}
export function filterFamilies(
  index: Index,
  query: string,
  collection: Collection,
  changed: boolean,
  platformBuilds = false,
) {
  const list =
    collection === 'divergent'
      ? platformBuilds
        ? [...index.divergent, ...index.platformVariants]
        : index.divergent
      : index.ranked
  const filtered = list.filter(
    (f) =>
      (!changed || familyChanged(f)) &&
      search(f, query) &&
      (collection === 'direct'
        ? f.direct.size > 0
        : collection === 'transitive'
          ? !f.direct.size
          : collection === 'native'
            ? f.members.some((m) => m.pkg.native_requirements.length)
            : collection === 'platform'
              ? f.members.some((m) => m.pkg.platform_specific)
              : true),
  )
  const term = query.trim().toLowerCase()
  if (term)
    filtered.sort(
      (a, b) =>
        Number(b.name === term) - Number(a.name === term) ||
        Number(b.name.startsWith(term)) - Number(a.name.startsWith(term)),
    )
  return filtered
}

export function paths(target: Target, id: string, limit = 25, budget = 5000) {
  const queue = [[id]],
    results: string[][] = []
  let i = 0
  for (; i < queue.length && results.length < limit; i++) {
    const path = queue[i]!
    const head = path[0]!
    if (target.direct.has(head)) results.push(path)
    if (path.length > 256) {
      budget = 0
      break
    }
    for (const parent of target.parents.get(head) ?? []) {
      if (budget-- <= 0) break
      if (!path.includes(parent)) queue.push([parent, ...path])
    }
  }
  return { results, truncated: budget <= 0 || i < queue.length }
}
export function relatives(index: Index, members: Member[]) {
  const upstream = new Set<string>(),
    downstream = new Set<string>()
  function walk(edges: Map<string, string[]>, id: string, into: Set<string>) {
    const seen = new Set([id]),
      queue = [id]
    for (let i = 0; i < queue.length; i++) {
      for (const next of edges.get(queue[i]!) ?? []) {
        if (seen.has(next)) continue
        seen.add(next)
        queue.push(next)
        into.add(familyKey(index.snapshot.packages[next]!))
      }
    }
  }
  for (const m of members) {
    const target = index.targets.get(m.scope)!
    walk(target.parents, m.id, upstream)
    walk(target.children, m.id, downstream)
  }
  return { upstream, downstream }
}

export type Focus = { key?: string; version?: string; env?: string; platform?: string }
export function selectedMember(m: Member, focus: Focus) {
  return (
    (!focus.env || focus.env === m.scope.environment) &&
    (!focus.platform || focus.platform === m.scope.platform) &&
    (!focus.version || focus.version === (m.pkg.version ?? 'unknown'))
  )
}
export const envCount = (values: Member[]) => new Set(values.map((m) => m.scope.environment)).size
export const buildCount = (values: Member[]) => new Set(values.map((m) => m.id)).size
export function plural(count: number, noun: string, multiple = noun + 's') {
  return count + ' ' + (count === 1 ? noun : multiple)
}
