import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync, mkdirSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name })
async function ready(page: Page) {
  await page.goto('/')
  await expect(page.locator('.app-shell')).toHaveAttribute('data-ready', 'true')
}
async function choose(page: Page, name: string) {
  await button(page, 'Simulate').click()
  await page.getByRole('dialog').getByText(name, { exact: true }).click()
}
const screenDir = 'test-results/screens'
async function snap(page: Page, name: string) {
  mkdirSync(screenDir, { recursive: true })
  await page.mouse.move(1, 1)
  await page.screenshot({ path: screenDir + '/' + name + '.png', animations: 'disabled' })
}
test('trace NumPy through an offline upgrade, compare both locks and inspect the failed alignment', async ({
  page,
  context,
}) => {
  const requests: string[] = []
  const failures: string[] = []
  page.on('pageerror', (e) => failures.push(e.message))
  page.on('request', (r) => requests.push(r.url()))
  await ready(page)
  await page.evaluate(() => document.fonts.ready)
  expect(requests.every((url) => url.startsWith('http://127.0.0.1:4173/'))).toBeTruthy()
  requests.length = 0
  await context.setOffline(true)
  await button(page, 'numpy').hover()
  await expect(page.locator('.env-node.bright')).toHaveCount(7)
  await button(page, 'numpy').click()
  await page.mouse.move(1, 1)
  await expect(page.locator('.pkg-node[aria-label="numpy"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.version-group')).toHaveCount(3)
  await page.getByText('Constraints by feature', { exact: false }).click()
  await expect(page.locator('details[open]')).toContainText('legacy · 1.26.*')
  await page.getByText('Constraints by feature', { exact: false }).click()
  await expect(page.locator('.version-group').last()).toContainText('3 environments')
  await button(page, 'Simulate NumPy 2.2').click()
  await expect(page.locator('.summary-link')).toContainText(
    '1 direct change · 8 records · 2 envs · 3 platforms',
  )
  await expect(page.locator('.env-node.affected')).toHaveCount(2)
  await expect(button(page, 'numpy 2.2.6 4 envs')).toHaveClass(/changed-lane/)
  await button(page, 'Before').click()
  await expect(button(page, 'numpy 1.26.4 3 envs')).toHaveClass(/changed-lane/)
  await page.getByLabel('Changed only').check()
  await expect(page.locator('.env-node')).toHaveCount(2)
  await expect(page.locator('.pkg-node')).toHaveCount(3)
  await button(page, 'After').click()
  await expect(button(page, 'numpy 2.2.6 2 envs')).toBeVisible()
  await nav(page, 'Changes').click()
  await expect(page.locator('tbody tr')).toHaveCount(8)
  await expect(page.locator('tbody tr').filter({ hasText: 'numpy' })).toHaveCount(6)
  await snap(page, 'changes-1440')
  await page
    .locator('tbody tr')
    .filter({ hasText: 'numpy' })
    .filter({ hasText: 'win-64' })
    .first()
    .click()
  await expect(page.getByLabel('Path environment and platform').locator('option:checked')).toContainText(
    'win-64',
  )
  await choose(page, 'NumPy 2 on legacy')
  await expect(page.getByText('Unsatisfiable constraints')).toBeVisible()
  await expect(page.locator('.solver-cited')).toHaveText('numba')
  await expect(page.locator('.conflict-note')).toContainText('numba constrains numpy >=1.22.3,<1.27')
  await expect(page.locator('.focus-tag')).toContainText('legacy-pipeline')
  await expect(
    page
      .locator('.spec')
      .filter({ hasText: /numba → numpy/ })
      .first(),
  ).toBeVisible()
  await expect(button(page, 'After')).toHaveCount(0)
  await button(page, 'View diagnostics').click()
  await expect(page.locator('.diagnostics')).toContainText('which conflicts with')
  await snap(page, 'diagnostic-1440')
  await page.keyboard.press('Escape')
  await button(page, 'Return to baseline').click()
  await expect(page.getByText('Workspace overview')).toBeVisible()
  expect(requests).toEqual([])
  expect(failures).toEqual([])
})
test('direct and transitive discovery, native requirements and empty filters', async ({ page }) => {
  await ready(page)
  await page.getByLabel('Environment filter').selectOption('model-training')
  await page.getByLabel('Platform filter').selectOption('win-64')
  await expect(page.getByText('No matching packages')).toBeVisible()
  await button(page, 'Clear filters').click()
  await button(page, 'Next packages').click()
  await expect(page.locator('.pages')).toContainText('2/37')
  await button(page, 'Previous packages').click()
  await button(page, 'Expand graph').click()
  await expect(page.locator('aside')).toHaveCount(0)
  await button(page, 'Exit expanded view').click()
  await page.getByLabel('Package filter').selectOption('transitive')
  await page.getByLabel('Search packages').fill('libgcc')
  await button(page, 'libgcc').click()
  await expect(page.getByText('Transitive dependency.', { exact: false })).toBeVisible()
  await expect(page.locator('.path-row').first()).toBeVisible()
  await expect(page.locator('.links [stroke-dasharray]').first()).toBeAttached()
  const more = page.getByText('Show more paths', { exact: false })
  await more.click()
  expect(await page.locator('.path-row').count()).toBeGreaterThan(4)
  await page.locator('.path-row button').first().click()
  await expect(page.locator('.focus-tag')).toBeVisible()
  await button(page, 'Reset view').click()
  await button(page, 'numpy').click()
  await page.getByText('Versions and builds', { exact: false }).click()
  await expect(page.locator('details[open] .record').first()).toContainText('conda-forge')
  await page.getByText('Native runtime requirements', { exact: false }).click()
  await expect(page.locator('.spec').first()).toBeVisible()
  await page.getByLabel('Search packages').fill('does-not-exist')
  await expect(page.getByText('No matching packages')).toBeVisible()
  await button(page, 'Clear search').click()
  await expect(button(page, 'numpy')).toBeVisible()
})
test('other recordings, exact builds, sorting and divergence', async ({ page }) => {
  await ready(page)
  await button(page, 'Simulate').click()
  await snap(page, 'simulations-1440')
  await page.getByRole('dialog').getByText('Python 3.13').click()
  await expect(page.locator('.summary-link')).toContainText('81 records')
  await expect(page.locator('.env-node.affected')).toHaveCount(2)
  await snap(page, 'python-1440')
  await choose(page, 'FFmpeg 7.1')
  await expect(page.locator('.summary-link')).toContainText('254 records')
  await expect(page.locator('.env-node.affected')).toHaveCount(4)
  await nav(page, 'Changes').click()
  await page.getByLabel('Search packages').fill('ffmpeg')
  await expect(page.locator('tbody tr').first()).toContainText('7.1')
  await button(page, 'Reset view').click()
  await nav(page, 'Divergence').click()
  await expect(page.getByRole('heading', { name: 'Dependency divergence' })).toBeVisible()
  await snap(page, 'divergence-1440')
  await page.getByLabel('Include platform builds').check()
  await expect(page.getByText('Platform build', { exact: true }).first()).toBeVisible()
  await page.getByLabel('Include platform builds').uncheck()
  await page.getByRole('columnheader', { name: 'Package' }).click()
  await expect(page.locator('th').first()).toHaveAttribute('aria-sort', 'ascending')
  await page.getByLabel('Search packages').fill('numpy')
  await button(page, 'Target records').click()
  await expect(page.locator('tbody tr')).toHaveCount(19)
  await snap(page, 'records-1440')
  await page
    .locator('tbody tr')
    .filter({ hasText: 'legacy-pipeline' })
    .filter({ hasText: 'osx-arm64' })
    .click()
  await expect(page.locator('.focus-tag')).toContainText('legacy-pipeline · osx-arm64')
  await expect(page.locator('.version-choice')).toHaveCount(1)
  await expect(page.locator('.version-choice')).toContainText('1.26.4')
})
test('keyboard shortcuts, reduced motion, help and guided tour', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await ready(page)
  await page.keyboard.press('/')
  await expect(page.getByLabel('Search packages')).toBeFocused()
  await page.keyboard.type('numpy')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Package inspector')).toBeVisible()
  expect(
    await page
      .locator('.pkg-node')
      .first()
      .evaluate((el) => getComputedStyle(el).transitionDuration),
  ).toBe('0s')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await button(page, 'Guided tour').focus()
  await page.keyboard.press('Space')
  await expect(page.getByText('Follow NumPy')).toBeVisible()
  await button(page, 'Next').click()
  await expect(page.getByText('Upgrade the quality group')).toBeVisible()
  await button(page, 'Next').click()
  await expect(page.getByText('Check the legacy pipeline')).toBeVisible()
  await button(page, 'Next').click()
  await expect(page.getByText('Trace the native change')).toBeVisible()
  await button(page, 'Finish').click()
  await expect(page.getByText('Workspace overview')).toBeVisible()
  await button(page, 'Explain version counts').click()
  await expect(page.getByRole('dialog')).toContainText('Keyboard shortcuts')
  await page.keyboard.press('Escape')
  await button(page, 'Guided tour').click()
  await button(page, 'Exit tour').click()
  await expect(page.locator('.guide')).toHaveCount(0)
  await expect(page.locator('.pkg-node[aria-label="numpy"]')).toHaveAttribute('aria-pressed', 'true')
})
test('locally opened reports stay in browser, save clean v1 JSON, and recover from bad data', async ({
  page,
}) => {
  await ready(page)
  const requests: string[] = []
  page.on('request', (r) => requests.push(r.url()))
  await button(page, 'Workspace Resonance').click()
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    button(page, 'Open a local JSON report').click(),
  ])
  await picker.setFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"invalid":1}'),
  })
  await expect(page.getByRole('alert')).toContainText('v1 JSON report')
  await button(page, 'Dismiss error').click()
  const buffer = gunzipSync(readFileSync('public/data/python.json.gz'))
  await page
    .getByLabel('Open JSON report')
    .setInputFiles({ name: 'input.json', mimeType: 'application/json', buffer })
  await expect(page.locator('footer')).toContainText('Pixi · solved')
  await expect(page.locator('.pkg-node[aria-label="python"]')).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Simulate').click()
  await expect(page.getByRole('dialog')).toContainText('Run Pixi locally')
  await page.getByLabel('Proposed version constraint').fill('>=3; echo invalid')
  await expect(page.getByRole('dialog').locator('pre')).toHaveCount(0)
  await page.getByLabel('Proposed version constraint').fill('=3.13')
  await expect(page.getByRole('dialog').locator('pre')).toContainText(
    "monoprism simulate 'python=3.13' --feature",
  )
  await snap(page, 'local-plan-1440')
  await button(page, 'Close dialog').click()
  await page.locator('footer button').first().click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Save JSON report').click(),
  ])
  expect(JSON.parse(readFileSync(await download.path(), 'utf8'))).toEqual(
    JSON.parse(buffer.toString('utf8')),
  )
  await button(page, 'Close dialog').click()
  await button(page, 'Workspace Resonance').click()
  await button(page, 'Return to original workspace').click()
  await expect(button(page, 'Guided tour')).toBeVisible()
  expect(requests).toEqual([])
})
test('unsupported catalog displays an actionable error and local recovery', async ({ page }) => {
  await page.route('**/catalog.json', (route) => route.fulfill({ json: { recordings: [] } }))
  await page.goto('/')
  await expect(page.getByText('Could not open workspace')).toBeVisible()
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    button(page, 'Open a local JSON report').click(),
  ])
  await picker.setFiles({
    name: 'input.json',
    mimeType: 'application/json',
    buffer: gunzipSync(readFileSync('public/data/baseline.json.gz')),
  })
  await expect(page.getByText('Workspace overview')).toBeVisible()
})
test('the Python CLI serves a real, filtered local workspace in a browser', async ({ page }) => {
  const binary =
    process.env.PRISM_BIN ??
    (process.platform === 'win32' ? '../.venv/Scripts/monoprism.exe' : '../.venv/bin/monoprism')
  const child = spawn(
    binary,
    [
      'inspect',
      '--serve',
      '--no-browser',
      '-m',
      resolve('../examples/resonance'),
      '-p',
      'linux-64',
      '-e',
      'voice-api',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let output = ''
      child.on('error', reject)
      child.stdout.on('data', (chunk) => {
        output += String(chunk)
        const address = output.match(/Open (http:\/\/127\.0\.0\.1:\d+\/[^\s]+\/)/)
        if (address) resolve(address[1]!)
      })
      child.on('exit', () => reject(Error('Viewer exited before serving the report')))
    })
    const errors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    await page.goto(url)
    await expect(page.locator('.env-node')).toHaveCount(1)
    await expect(page.locator('.env-node')).toContainText('voice-api')
    await expect(page.locator('footer')).toContainText('Local report')
    await button(page, 'voice-api').click()
    await expect(page.locator('.inspector-body')).toContainText('linux-64')
    expect(errors).toEqual([])
  } finally {
    child.kill('SIGTERM')
  }
})
test('key states meet automated accessibility checks', async ({ page }) => {
  await ready(page)
  const failures: string[] = []
  for (const state of ['flow', 'selected', 'dialog', 'table']) {
    if (state === 'selected') await button(page, 'numpy').click()
    if (state === 'dialog') await button(page, 'Simulate').click()
    if (state === 'table') {
      await page.keyboard.press('Escape')
      await nav(page, 'Packages').click()
    }
    await page.mouse.move(1, 1)
    await page.waitForTimeout(300)
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    for (const issue of results.violations)
      failures.push(
        [
          state,
          issue.id,
          issue.nodes.length,
          issue.nodes[0]?.target[0],
          issue.nodes[0]?.failureSummary,
        ].join(' · '),
      )
  }
  expect(failures).toEqual([])
})
