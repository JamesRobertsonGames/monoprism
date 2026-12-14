import { expect, type Page, type TestInfo } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

// Record actual Chrome frames. Shorten long idle intervals during network solves.
export async function capture(page: Page, testInfo: TestInfo, name: string) {
  const frames = testInfo.outputPath('frames')
  const output = resolve('test-results/' + name + '.webp')
  mkdirSync(frames, { recursive: true })
  const contents: { file: string; time: number }[] = []
  const session = await page.context().newCDPSession(page)
  session.on('Page.screencastFrame', ({ sessionId, data, metadata }) => {
    void session.send('Page.screencastFrameAck', { sessionId })
    if (!metadata.timestamp) return
    const file = contents.length + '.png'
    contents.push({ file, time: metadata.timestamp })
    writeFileSync(resolve(frames, file), Buffer.from(data, 'base64'))
  })
  await session.send('Page.startScreencast', { format: 'png', everyNthFrame: 2 })
  return async () => {
    await session.send('Page.stopScreencast')
    expect(contents.length).toBeGreaterThan(10)
    const sequence = contents.map(({ file, time }, i) => {
      const next = contents[i + 1]?.time ?? time + 0.7
      return 'file ' + file + '\nduration ' + Math.max(0.02, Math.min(2.4, next - time)).toFixed(4)
    })
    writeFileSync(
      resolve(frames, 'capture.txt'),
      sequence.join('\n') + '\nfile ' + contents.at(-1)!.file + '\n',
    )
    execFileSync(
      'ffmpeg',
      [
        '-nostdin',
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'concat',
        '-i',
        'capture.txt',
        '-vf',
        'fps=12,scale=1104:690:flags=lanczos',
        '-c:v',
        'libwebp_anim',
        '-quality',
        '82',
        '-compression_level',
        '4',
        '-loop',
        '0',
        output,
      ],
      { cwd: frames, timeout: 70000 },
    )
    console.log(
      'Captured',
      contents.length,
      'browser frames in',
      (contents.at(-1)!.time - contents[0]!.time).toFixed(2),
      's',
    )
  }
}
