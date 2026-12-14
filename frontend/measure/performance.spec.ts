import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

// Each trial finishes after two animation frames so a render can reach the screen.
// Deliberate CSS easing is allowed to finish outside the measurement.
const trials = 11
function summarize(data: number[]) {
  const sorted = [...data].sort((a, b) => a - b)
  return { median: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1), samples: data }
}

async function interactions(page: Page, synthetic: boolean) {
  return page.evaluate(
    async ({ synthetic, trials }) => {
      const nextFrame = () => new Promise<void>((done) => requestAnimationFrame(() => done()))
      const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!
      const selected = synthetic ? 'synth-00000' : 'numpy'
      const selection: number[] = [],
        filter: number[] = [],
        scenario: number[] = [],
        reset: number[] = []
      const time = async (action: () => void, ready: () => boolean) => {
        await nextFrame()
        const start = performance.now()
        action()
        do {
          await nextFrame()
          if (performance.now() - start > 2500) throw Error('Interaction exceeded 2500 ms')
        } while (!ready())
        await nextFrame()
        return Math.round((performance.now() - start) * 10) / 10
      }
      const baseline = () =>
        document.querySelectorAll('.env-node').length === 8 &&
        !document.querySelector('.compare-bar,.package-info')
      const clear = async () => reset.push(await time(() => button('.reset').click(), baseline))
      for (let i = 0; i < trials; i++) {
        selection.push(
          await time(
            () => button('.pkg-node[aria-label="' + selected + '"]').click(),
            () => !!document.querySelector('.package-info'),
          ),
        )
        if (!synthetic)
          scenario.push(
            await time(
              () => button('.package-info .link-button').click(),
              () => !!document.querySelector('.compare-bar .summary-link'),
            ),
          )
        await clear()
        filter.push(
          await time(
            () => {
              const menu = document.querySelector<HTMLSelectElement>(
                'select[aria-label="Environment filter"]',
              )!
              menu.value = synthetic ? 'service-1' : 'voice-api'
              menu.dispatchEvent(new Event('change', { bubbles: true }))
            },
            () => document.querySelectorAll('.env-node').length === 1,
          ),
        )
        await clear()
      }
      return { selection, filter, scenario, reset }
    },
    { trials, synthetic },
  )
}
test('repeatable local load and interaction measurements', async ({ browser }, testInfo) => {
  const fixture = testInfo.outputPath('synthetic.json')
  const python =
    process.env.PRISM_PYTHON ??
    (process.platform === 'win32' ? '../.venv/Scripts/python.exe' : '../.venv/bin/python')
  execFileSync(python, ['../scripts/benchmark.py', '--fixture-only', '--output', fixture], {
    timeout: 30000,
  })
  const usable: number[] = [],
    allReports: number[] = []
  const results: Record<string, unknown> = { browser: browser.version(), trials }
  for (let i = 0; i < trials; i++) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const url = new URL('/', testInfo.project.use.baseURL!).href
    await page.addInitScript(() => {
      const measured = new Set<string>()
      const record = (name: string) => {
        if (measured.has(name)) return
        measured.add(name)
        requestAnimationFrame(() => requestAnimationFrame(() => performance.mark(name)))
      }
      const observer = new MutationObserver(() => {
        if (document.querySelector('.pkg-node[aria-label="numpy"]')) record('initial')
        if (document.querySelector('.app-shell[data-ready="true"] .pkg-node')) {
          record('all')
          observer.disconnect()
        }
      })
      observer.observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-ready'],
      })
    })
    await page.goto(url)
    await page.waitForFunction(() => performance.getEntriesByName('all').length > 0)
    const timing = await page.evaluate(() =>
      ['initial', 'all'].map((s) => Math.round(performance.getEntriesByName(s)[0]!.startTime)),
    )
    usable.push(timing[0]!)
    allReports.push(timing[1]!)
    if (i === trials - 1) {
      results.resonance = Object.fromEntries(
        Object.entries(await interactions(page, false)).map(([key, data]) => [key, summarize(data)]),
      )
      await page.evaluate(() =>
        document
          .querySelector('input[type=file]')!
          .addEventListener('change', () => performance.mark('open'), { once: true, capture: true }),
      )
      await page.locator('input[type=file]').setInputFiles(fixture)
      await expect(page.getByRole('button', { name: 'Workspace synthetic-scale-test' })).toBeVisible()
      await expect(page.locator('.pkg-node')).toHaveCount(8)
      results.syntheticOpen = await page.evaluate(() =>
        Math.round(performance.now() - performance.getEntriesByName('open')[0]!.startTime),
      )
      results.synthetic = Object.fromEntries(
        Object.entries(await interactions(page, true))
          .filter(([, data]) => data.length > 0)
          .map(([key, data]) => [key, summarize(data)]),
      )
    }
    await page.close()
  }
  results.usable = summarize(usable)
  results.allReports = summarize(allReports)
  console.log(JSON.stringify(results, null, 2))
  writeFileSync('test-results/performance.json', JSON.stringify(results, null, 2) + '\n')
})
