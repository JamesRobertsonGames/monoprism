import { capture } from './capture'
import { test, expect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'

test('real workspace alignment and review', async ({ page }, testInfo) => {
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
    const record = process.env.RECORD_ALIGNMENT === '1'
    const finish = record ? await capture(page, testInfo, 'alignment') : undefined
    const hold = async (ms: number) => {
      if (record) await page.waitForTimeout(ms)
    }
    await hold(900)
    const align = page.getByRole('button', { name: 'Align dependencies' })
    await align.click()
    const dialog = page.getByRole('dialog')
    await hold(1100)
    await dialog.getByRole('button', { name: 'aggressive' }).click()
    await hold(850)
    await dialog.getByRole('button', { name: 'balanced' }).click()
    await dialog.getByLabel('Protect a package').selectOption('ruff')
    await dialog.getByLabel('Exclude an environment').selectOption('default')
    await hold(1800)
    await dialog.screenshot({ path: 'test-results/settings.png' })
    await dialog.getByRole('button', { name: 'Find alignment' }).click()
    await expect(dialog).toContainText('Best alignment found', { timeout: 80000 })
    await hold(1800)
    await dialog.screenshot({ path: 'test-results/alignment.png' })
    await dialog.getByText('Compare alignment').click()
    await expect(page.locator('.compare-bar')).toContainText('Alignment')
    await hold(1200)
    await page.getByRole('button', { name: 'Before', exact: true }).click()
    await hold(1200)
    await page.getByRole('button', { name: 'After', exact: true }).click()
    await page.waitForTimeout(550)
    await page.screenshot({ path: 'test-results/aligned.png' })
    await hold(1200)
    await finish?.()
    await align.click()
    await dialog.getByText('Candidate results and solver diagnostics').click()
    await expect(dialog).toContainText('Selected')
    await dialog.getByText('Adjust strategy').click()
    await expect(dialog.getByText('ruff', { exact: true })).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    await hold(1800)
    await dialog.screenshot({ path: 'test-results/small.png' })
    await page.keyboard.press('Escape')
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390)
  } finally {
    child.kill('SIGTERM')
  }
})
