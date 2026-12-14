// Package precisely the JS, CSS, fonts and records exercised by the browser tests.
import { cp, copyFile, mkdir, readFile, readdir, unlink } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const dest = fileURLToPath(new URL('../../src/monoprism/static/', import.meta.url))
await mkdir('dist/licenses', { recursive: true })
for (const face of ['geist', 'geist-mono'])
  await copyFile(
    'node_modules/@fontsource-variable/' + face + '/LICENSE',
    'dist/licenses/' + face + '.txt',
  )
await copyFile('node_modules/simple-icons/LICENSE.md', 'dist/licenses/simple-icons.md')
await readFile('dist/data/catalog.json')
await cp('dist', dest, { recursive: true })
// Only prune Vite's stale generated bundles in this build directory.
const current = new Set(await readdir('dist/assets'))
for (const file of await readdir(dest + 'assets')) {
  if (!current.has(file) && /^index-[a-zA-Z0-9_-]{8}\.(?:js|css)$/.test(file))
    await unlink(dest + 'assets/' + file)
}
// Only the packaged loopback viewer can re-solve the bundled workspace.
await mkdir(dest + 'resonance', { recursive: true })
for (const file of ['pixi.toml', 'pixi.lock'])
  await copyFile('../examples/resonance/' + file, dest + 'resonance/' + file)
