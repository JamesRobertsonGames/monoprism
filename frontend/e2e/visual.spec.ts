import { test, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const dir = 'test-results/screens'
for (const [width, height] of [
  [1440, 900],
  [1280, 720],
  [1920, 1080],
  [768, 1024],
  [390, 844],
] as const) {
  test('recorded flow at ' + width, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (msg) => {
      if (['warning', 'error'].includes(msg.type())) errors.push(msg.text())
    })
    await page.setViewportSize({ width, height })
    await page.goto('/')
    const ready = page.locator('button.text-action')
    await expect(ready).toBeEnabled()
    await page.evaluate(() => document.fonts.ready)
    await page.mouse.move(1, 1)
    mkdirSync(dir, { recursive: true })
    async function snap(name: string) {
      await page.waitForTimeout(520)
      await page.screenshot({ path: dir + '/' + name + '-' + width + '.png', animations: 'disabled' })
      const defects = await page.evaluate(() => {
        const failures: string[] = []
        for (const el of document.querySelectorAll<HTMLElement>(
          '.app-shell, .table-scroll, .toolbar, .app-header, .filters, .inspector-body, .compact-scroll, .node .truncate,.version-node .truncate, .compare-bar, footer',
        )) {
          if (el.scrollWidth > el.clientWidth + 1)
            failures.push(
              el.className +
                ' clips ' +
                el.textContent?.slice(0, 50) +
                ' by ' +
                (el.scrollWidth - el.clientWidth),
            )
        }
        for (const column of ['.env-node', '.pkg-node', '.version-node']) {
          const boxes = [...document.querySelectorAll(column)]
            .map((el) => el.getBoundingClientRect())
            .sort((a, b) => a.y - b.y)
          if (boxes.some((box, i) => i > 0 && box.top < boxes[i - 1]!.bottom - 1))
            failures.push('Overlapping ' + column)
        }
        return failures
      })
      expect.soft(defects, name + ' at ' + width).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    await snap('flow')
    await page.locator('.pkg-node,.compact-row').filter({ hasText: 'numpy' }).first().click()
    await page.mouse.move(1, 1)
    await snap('numpy')
    await page.getByRole('button', { name: 'Simulate NumPy 2.2' }).click()
    await snap('upgrade')
    await page.getByRole('button', { name: 'Simulate', exact: true }).click()
    await page.getByRole('dialog').getByText('NumPy 2 on legacy').click()
    await snap('legacy')
    if (width <= 768) {
      await page.getByRole('button', { name: 'Close inspector' }).click()
      await page.getByRole('button', { name: 'Return to baseline' }).click()
      await page.getByRole('navigation').getByText('Divergence').click()
      await snap('divergence')
      await page.getByRole('button', { name: 'Target records' }).click()
      await snap('records')
      await page.getByRole('button', { name: 'Simulate', exact: true }).click()
      await snap('menu')
      await page.getByRole('dialog').getByText('NumPy 2.2').click()
      await page.getByRole('navigation').getByText('Changes').click()
      await snap('changes')
      await page.locator('tbody tr button').first().click()
      await expect(page.locator('dialog .focus-tag')).toBeVisible()
    }
    expect(errors).toEqual([])
  })
}
