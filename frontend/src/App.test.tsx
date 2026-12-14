import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import App from './App'
import { mockBrowser } from './setup'
import { base, library } from './fixtures'
import * as reports from './report'

beforeEach(() => {
  mockBrowser()
  vi.spyOn(reports, 'loadLibrary').mockImplementation(async (onReady) => onReady(library))
})
async function start() {
  const user = userEvent.setup()
  render(<App />)
  await screen.findByRole('heading', { name: 'Workspace overview' })
  return user
}
const inspector = () => within(screen.getByRole('complementary', { name: 'Inspector' }))
const graph = () => within(screen.getByRole('region', { name: 'Dependency flow' }))
const button = (name: string | RegExp) => screen.getByRole('button', { name })
it('uses keyboard search and can clear a pinned path', async () => {
  const user = await start()
  await user.keyboard('/NumPy{Enter}')
  expect(inspector().getByText('Package inspector')).toBeVisible()
  expect(graph().getByRole('button', { name: /^numpy$/i })).toHaveAttribute('aria-pressed', 'true')
  expect(inspector().getByText('Why it’s here')).toBeVisible()
  await user.keyboard('{Escape}{Escape}')
  expect(screen.getByLabelText('Search packages')).toHaveValue('')
  expect(inspector().getByText('Workspace overview')).toBeVisible()
})
it('applies target filters and recovers the graph from empty results', async () => {
  const user = await start()
  await user.selectOptions(screen.getByLabelText('Environment filter'), 'model-training')
  await user.selectOptions(screen.getByLabelText('Platform filter'), 'win-64')
  expect(screen.getByText('No matching packages')).toBeVisible()
  await user.click(button('Clear filters'))
  expect(graph().getByRole('button', { name: 'transcription' })).toBeVisible()
  await user.selectOptions(screen.getByLabelText('Package filter'), 'transitive')
  expect(graph().queryByRole('button', { name: 'numpy' })).toBeNull()
})
it('switches recorded solves, isolates changed records, and shows honest solver failure', async () => {
  const user = await start()
  await user.click(graph().getByRole('button', { name: 'numpy' }))
  await user.click(button('Simulate NumPy 2.2'))
  expect(button('After')).toHaveAttribute('aria-pressed', 'true')
  await user.click(screen.getByLabelText('Changed only'))
  expect(graph().queryByRole('button', { name: 'voice-api' })).toBeNull()
  expect(graph().getByRole('button', { name: 'numpy 2.2.6 2 envs' })).toBeVisible()
  await user.click(button('Before'))
  expect(graph().getByRole('button', { name: 'numpy 1.26.4 2 envs' })).toBeVisible()
  await user.click(button('Simulate'))
  await user.click(within(screen.getByRole('dialog')).getByText('NumPy 2 on legacy'))
  expect(inspector().getByText('Unsatisfiable constraints')).toBeVisible()
  expect(screen.queryByText('Before')).toBeNull()
  await user.click(button('Return to baseline'))
  expect(inspector().getByText('Workspace overview')).toBeVisible()
})
it('offers a file when loading fails', async () => {
  vi.mocked(reports.loadLibrary).mockRejectedValueOnce(new Error('No report data'))
  render(<App />)
  expect(await screen.findByText('Could not open workspace')).toBeVisible()
  expect(button('Open a local JSON report')).toBeVisible()
})
it('handles a valid empty graph without attempting to observe a missing element', async () => {
  const blank = {
    ...base,
    snapshot: { ...base.snapshot, packages: {}, divergence: [], resolutions: [] },
  }
  vi.mocked(reports.loadLibrary).mockImplementationOnce(async (fn) => fn(reports.fromFile(blank)))
  await start()
  await waitFor(() => expect(screen.getByText('No matching packages')).toBeVisible())
  expect(screen.queryByText('Guided tour')).toBeNull()
})
