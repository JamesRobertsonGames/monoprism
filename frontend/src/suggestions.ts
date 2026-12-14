import { conflictEvidence } from './Inspector'
import type { Report, Snapshot } from './report'

export type Edit = { name: string; version: string }

export function versions(snapshot: Snapshot, feature: string, name: string) {
  const values = new Set<string>()
  for (const target of snapshot.resolutions) {
    for (const root of target.roots) {
      if (
        root.feature !== feature ||
        root.name !== name ||
        root.section !== 'dependencies' ||
        root.ecosystem !== 'conda' ||
        root.selector !== null
      )
        continue
      const version = root.record && snapshot.packages[root.record]?.version
      if (!version || root.status !== 'resolved') return []
      values.add(version)
    }
  }
  return [...values]
}

// Let Conda compare versions. Avoid guessing a single floor for divergent targets.
export function upgrade(snapshot: Snapshot, feature: string, name: string) {
  const current = versions(snapshot, feature, name)
  return current.length === 1 && /^\d+(\.\d+)*$/.test(current[0]!) ? '>' + current[0] : undefined
}

export async function findMatch(
  snapshot: Snapshot,
  feature: string,
  rows: Edit[],
  allowed: string[],
  run: (edits: Edit[]) => Promise<Report>,
) {
  const edits = rows.map(({ name, version }) => {
    const constraint = version || upgrade(snapshot, feature, name)
    if (!constraint)
      throw Error(
        'Choose a constraint for ' + name + ' because its locked version varies or is unknown.',
      )
    return { name, version: constraint }
  })
  for (let attempt = 1; ; attempt++) {
    const result = await run([...edits])
    if (result.solver.status !== 'unsatisfiable' || attempt >= 4 || edits.length >= 8) return result
    const evidence = conflictEvidence(result.solver.diagnostics)
    if (
      !evidence ||
      !allowed.includes(evidence.parent) ||
      edits.some((e) => e.name === evidence.parent) ||
      !edits.some((e) => e.name === evidence.child)
    )
      return result
    const version = upgrade(snapshot, feature, evidence.parent)
    if (!version) return result
    edits.push({ name: evidence.parent, version })
  }
}
