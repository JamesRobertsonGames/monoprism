// Read the same recorded solves bundled with a local installation.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { parseReport, type Catalog } from './report'
const directory = 'public/data/'
export const catalog: Catalog = JSON.parse(readFileSync(directory + 'catalog.json', 'utf8'))
export function recording(id: string) {
  return parseReport(JSON.parse(gunzipSync(readFileSync(directory + id + '.json.gz')).toString('utf8')))
}
export const library = {
  catalog,
  reports: new Map(catalog.recordings.map((item) => [item.id, recording(item.id)])),
}
export const base = library.reports.get('baseline')!
export const upgrade = library.reports.get('numpy')!
export const conflict = library.reports.get('legacy')!
