import { describe, expect, it, vi } from 'vitest'
import { base, catalog, conflict, library, upgrade } from './fixtures'
import { fromFile, loadLibrary, parseReport } from './report'
import { conflictExcerpt } from './Inspector'

describe('report integrity', () => {
  it('represents successful and failed solves without inventing a second graph', () => {
    expect(upgrade.before).toEqual(base.snapshot)
    expect(upgrade.diff?.summary.resolved_changes).toBe(8)
    expect(conflict.diff).toBeNull()
    expect(conflict.snapshot).toEqual(base.snapshot)
    expect(conflictExcerpt(conflict.solver.diagnostics)).toContain(
      'numba constrains numpy >=1.22.3,<1.27',
    )
    expect(conflictExcerpt(['connection timeout'])).toBe('connection timeout')
    expect(fromFile(upgrade).catalog.recordings[0]?.changes).toBe(8)
  })
  it.each([{}, undefined, null, { schema_version: 2 }, []])('rejects invalid schemas', (raw) => {
    expect(() => parseReport(raw)).toThrow('v1 JSON')
  })
  it('rejects cross-target references, duplicate scopes and incoherent solver states', () => {
    const report = structuredClone(base)
    const target = report.snapshot.resolutions[0]!
    target.edges[0]!.child = 'missing-child'
    expect(() => parseReport(report)).toThrow('broken reference')
    expect(() =>
      parseReport({
        ...base,
        snapshot: {
          ...base.snapshot,
          resolutions: [...base.snapshot.resolutions, base.snapshot.resolutions[0]],
        },
      }),
    ).toThrow('broken reference')
    expect(() => parseReport({ ...upgrade, solver: conflict.solver })).toThrow('disagree')
    const missing = structuredClone(upgrade)
    missing.diff!.resolved[0]!.platform = 'win-arm64'
    expect(() => parseReport(missing)).toThrow('invalid records')
  })
  it('delivers the baseline before all other reports and requests only relative paths', async () => {
    const counts: number[] = []
    const fetcher = vi.fn(async (path: string) => {
      if (path === './data/catalog.json') return Response.json(catalog)
      const item = catalog.recordings.find((item) => './data/' + item.file === path)
      return item ? Response.json(library.reports.get(item.id)) : new Response(null, { status: 404 })
    })
    vi.stubGlobal('fetch', fetcher)
    await loadLibrary((lib) => counts.push(lib.reports.size))
    expect(counts).toEqual([1, 2, 3, 4, 5])
    expect(fetcher).toHaveBeenCalledTimes(6)
  })
  it('does not follow paths outside the catalog directory', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ ...catalog, recordings: [{ ...catalog.recordings[0], file: '../private.json' }] }),
    )
    vi.stubGlobal('fetch', fetcher)
    await expect(loadLibrary(() => {})).rejects.toThrow('Invalid report catalog')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('reports fetch errors without pretending to run Pixi', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }))
    await expect(loadLibrary(() => {})).rejects.toThrow('Could not read catalog.json')
  })
})
