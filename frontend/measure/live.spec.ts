import { test, expect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'

test('real Pixi retry from the recorded legacy conflict', async ({ page }) => {
  const child = spawn(resolve('../.venv/bin/monoprism'), ['demo', '--no-browser'], {
    env: { ...process.env, PATH: resolve('../.tools') + ':' + process.env.PATH },
  })
  try {
    const output = createInterface({ input: child.stdout })
    const url = await new Promise<string>((accept, reject) => {
      output.on('line', (line) => {
        if (line.startsWith('Open ')) accept(line.slice(5))
      })
      child.on('error', reject)
      child.on('exit', () => reject(Error('Viewer stopped')))
    })
    await page.goto(url)
    await expect(page.locator('.app-shell')).toHaveAttribute('data-ready', 'true')
    await page.getByRole('button', { name: 'Simulate', exact: true }).click()
    await page.getByRole('dialog').getByText('NumPy 2 on legacy', { exact: true }).click()
    await page.locator('.solver-cited').click()
    const adjust = page.getByRole('button', { name: 'Adjust constraints and re-solve' })
    const solve = page.getByRole('button', { name: 'Re-solve', exact: true })
    await adjust.click()
    await expect(page.getByLabel('numpy constraint')).toHaveValue('>=2')
    await page.getByRole('button', { name: 'Find matching versions' }).click()
    await expect(page.locator('.match-row')).toHaveCount(3, { timeout: 60000 })
    await expect(page.locator('.match-row').last()).toContainText('scipy')
    await page.locator('dialog').screenshot({ path: 'test-results/match.png' })
    await page.getByRole('button', { name: 'Use exact pins' }).click()
    await expect(page.getByLabel('numpy constraint')).toHaveValue('>=2')
    await expect(page.getByLabel('numba constraint')).toHaveValue(/^==/)
    await solve.click()
    await expect(page.locator('footer')).toContainText('Live · solved', { timeout: 45000 })
    await page.getByRole('button', { name: 'Return to baseline' }).click()
    await page.getByRole('button', { name: 'Simulate', exact: true }).click()
    await page.getByRole('dialog').getByText('NumPy 2 on legacy', { exact: true }).click()
    await adjust.click()
    await page.getByLabel('numba constraint').fill('>=0.61')
    await solve.click()
    await expect(page.locator('.conflict-note')).toContainText('scipy', { timeout: 45000 })
    await adjust.click()
    await expect(page.getByLabel('numba constraint')).toHaveValue('>=0.61')
    await page.getByLabel('scipy constraint').fill('>=1.14')
    await page.locator('dialog').screenshot({ path: 'test-results/retry.png' })
    await solve.click()
    await expect(page.locator('footer')).toContainText('Live · solved', { timeout: 45000 })
    await expect(page.locator('.compare-bar')).toContainText('3 direct changes')
    await page.getByRole('button', { name: 'Before', exact: true }).click()
    await page.getByRole('button', { name: 'After', exact: true }).click()
    await page.getByRole('button', { name: 'Return to baseline' }).click()
    await expect(page.locator('footer')).toContainText('Recorded')
  } finally {
    child.kill('SIGTERM')
  }
})
