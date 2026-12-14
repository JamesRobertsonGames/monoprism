import { it, expect, vi } from 'vitest'
import { base, conflict, upgrade } from './fixtures'
import { findMatch, versions, type Edit } from './suggestions'
const numpy = { name: 'numpy', version: '>=2' }
const allowed = ['numpy', 'scipy', 'numba']

it('uses only the selected feature and preserves the requested constraint across retries', async () => {
  const run = vi.fn(async (_edits: Edit[]) => conflict)
  await findMatch(base.snapshot, 'legacy', [numpy], allowed, run)
  expect(run.mock.calls.map(([rows]) => rows)).toEqual([
    [numpy],
    [numpy, { name: 'numba', version: '>0.59.1' }],
  ])
  expect(versions(base.snapshot, 'legacy', 'scipy')).toEqual(['1.11.4'])
})
it('stops on network errors even if diagnostics mention a conflict', async () => {
  const run = vi.fn(async () => ({
    ...conflict,
    solver: { ...conflict.solver, status: 'network_error' as const },
  }))
  await findMatch(base.snapshot, 'legacy', [numpy], allowed, run)
  expect(run).toHaveBeenCalledTimes(1)
})
it('does not change an explicit pin or an out-of-scope blocker', async () => {
  for (const rows of [[numpy], [numpy, { name: 'numba', version: '=0.59' }]]) {
    const run = vi.fn(async () => conflict)
    await findMatch(base.snapshot, 'legacy', rows, rows.length === 1 ? ['numpy'] : allowed, run)
    expect(run).toHaveBeenCalledTimes(1)
  }
})
it('refuses to guess a missing version', async () => {
  const run = vi.fn(async () => upgrade)
  await expect(
    findMatch(base.snapshot, 'legacy', [{ name: 'missing', version: '' }], allowed, run),
  ).rejects.toThrow('unknown')
  expect(run).not.toHaveBeenCalled()
})
