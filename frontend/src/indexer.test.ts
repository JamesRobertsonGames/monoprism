import { describe, expect, it } from 'vitest'
import { base, upgrade } from './fixtures'
import { all, buildIndex, filterFamilies, paths, relatives, search, type Target } from './indexer'
import { layout, overview } from './layout'
const index = buildIndex(base.snapshot, all)
const numpy = index.families.get('conda:numpy')!

describe('dependency projection', () => {
  it('separates target records, family names, and version memberships', () => {
    expect(index.records.size).toBe(815)
    expect(index.families.size).toBe(292)
    expect(index.direct).toBe(15)
    expect(numpy.environments.size).toBe(7)
    expect(numpy.versions.size).toBe(3)
    expect(numpy.members.length).toBeGreaterThan(numpy.records.size)
    expect(index.divergent).toContain(numpy)
  })
  it('applies both filters to platform-limited environments', () => {
    const selected = buildIndex(base.snapshot, { environment: 'voice-api', platform: 'win-64' })
    expect([...selected.platforms]).toEqual(['win-64'])
    expect(selected.families.get('conda:numpy')!.versions.has('2.2.6')).toBe(true)
    const absent = buildIndex(base.snapshot, { environment: 'model-training', platform: 'win-64' })
    expect(absent.families.size).toBe(0)
  })
  it('finds names, native requirements, versions, builds and transitive dependencies', () => {
    expect(filterFamilies(index, '  NumPy ', 'key', false)[0]).toBe(numpy)
    expect(search(numpy, '1.26.4')).toBe(true)
    expect(search(numpy, numpy.members[0]!.pkg.build!)).toBe(true)
    expect(filterFamilies(index, '', 'native', false)).toContain(numpy)
    expect(filterFamilies(index, '', 'transitive', false)).not.toContain(numpy)
    expect(filterFamilies(index, 'nothing-here', 'key', false)).toHaveLength(0)
  })
  it('filters changes by occurrence even when other environments use the same record', () => {
    const after = buildIndex(upgrade.snapshot, all, upgrade.diff, true)
    expect([...after.envs.keys()]).toEqual(['audio-processing', 'evaluation'])
    const changed = after.families.get(numpy.key)!
    expect(changed.members).toHaveLength(6)
    expect([...changed.versions.keys()]).toEqual(['2.2.6'])
    expect(after.changes).toHaveLength(8)
    const before = buildIndex(upgrade.before!, all, upgrade.diff, true)
    expect([...before.families.get(numpy.key)!.versions.keys()]).toEqual(['1.26.4'])
    expect(
      buildIndex(upgrade.snapshot, { environment: 'voice-api', platform: '' }, upgrade.diff, true)
        .families.size,
    ).toBe(0)
  })
  it('includes actual root and transitive paths and respects cycles and work limits', () => {
    const item = numpy.environments.get('legacy-pipeline')![0]!
    const target = index.targets.get(item.scope)!
    const result = paths(target, item.id, 100)
    expect(result.results).toContainEqual([item.id])
    expect(
      result.results.some(
        (p) => p.map((key) => index.snapshot.packages[key]?.name).join('>') === 'numba>numpy',
      ),
    ).toBe(true)
    const graph: Target = {
      ...target,
      direct: new Set(['a', 'b']),
      parents: new Map([
        ['c', ['b', 'd']],
        ['b', ['a']],
        ['a', ['b']],
        ['d', ['a']],
      ]),
    }
    expect(paths(graph, 'c').results).toEqual([
      ['b', 'c'],
      ['a', 'b', 'c'],
      ['a', 'd', 'c'],
      ['b', 'a', 'd', 'c'],
    ])
    expect(paths(graph, 'c', 2).truncated).toBe(true)
    expect(paths(graph, 'c', 3, 1).truncated).toBe(true)
    const impact = relatives(index, [item])
    expect(impact.upstream).toContain('conda:numba')
    expect(impact.downstream).toContain('conda:python')
  })
  it('lays out only supported connections and budgets version rows', () => {
    const first = overview(index.ranked, true).slice(0, 8)
    for (const height of [330, 480, 830]) {
      const plot = layout(880, height, [...index.envs.keys()], first)
      expect(plot.links.length).toBe(first.reduce((count, f) => count + f.environments.size, 0))
      expect(plot.versions.every((v) => v.y > 0 && v.y < height && !v.path.includes('NaN'))).toBe(true)
      for (const f of first) {
        expect(plot.versions.filter((v) => v.f === f).flatMap((v) => v.members)).toHaveLength(
          f.members.length,
        )
      }
    }
  })
})

it('keeps a manifest-only edit visible with zero lockfile changes', () => {
  const declaration = upgrade.diff!.manifest[0]!
  const intent = { ...declaration, after: { ...declaration.before!, spec: '>=1' } }
  const changes = { ...upgrade.diff!, manifest: [intent], resolved: [] }
  const filtered = buildIndex(base.snapshot, all, changes, true)
  const family = filtered.ranked[0]!
  expect(filtered.ranked).toHaveLength(1)
  expect(family.key).toBe('conda:numpy')
  expect(family.members).toHaveLength(6)
  expect(family.changes).toHaveLength(0)
  expect(family.edits).toEqual([intent])
  expect(filterFamilies(filtered, '', 'key', true)).toHaveLength(1)
})
