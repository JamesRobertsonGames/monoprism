import { scalePoint } from 'd3-scale'
import { linkHorizontal } from 'd3-shape'
import { type Family, type Member, sorted, envCount } from './indexer'

// A stable ordering lets the same keys keep their position through a recorded change.
const envOrder = [
  'voice-api',
  'default',
  'transcription',
  'speech-inference',
  'model-training',
  'evaluation',
  'audio-processing',
  'legacy-pipeline',
]
const packageOrder = [
  'python',
  'pydantic',
  'numpy',
  'onnxruntime',
  'pytorch',
  'scipy',
  'ffmpeg',
  'numba',
]
const rank = (order: string[], name: string) =>
  order.includes(name) ? order.indexOf(name) : order.length
export function orderEnvs(names: string[], demo: boolean) {
  return demo ? names.toSorted((a, b) => rank(envOrder, a) - rank(envOrder, b)) : names
}
export function overview(list: Family[], demo: boolean) {
  return demo ? list.toSorted((a, b) => rank(packageOrder, a.name) - rank(packageOrder, b.name)) : list
}
const line = linkHorizontal<unknown, [number, number]>()
  .x((d) => d[0])
  .y((d) => d[1])
const curve = (x: number, y: number, u: number, v: number) => line({ source: [x, y], target: [u, v] })!
function ribbon(x: number, y: number, u: number, v: number, from: number, to: number) {
  const path =
    curve(x, y - from / 2, u, v - to / 2) + curve(u, v + to / 2, x, y + from / 2).replace('M', 'L') + 'Z'
  return { path, center: curve(x, y, u, v) }
}
function spacing(count: number, height: number) {
  const usable = Math.min(height, Math.max(160, count * 118))
  const start = (height - usable) / 2
  return scalePoint<number>()
    .domain(Array.from({ length: count }, (_, i) => i))
    .range([start, start + usable])
    .padding(0.5)
}
export function layout(width: number, height: number, envs: string[], packages: Family[]) {
  const small = width < 860
  const left = Math.min(small ? 164 : 208, Math.max(157, width * 0.188))
  const right = Math.min(158, Math.max(small ? 98 : 118, width * 0.14))
  const middle = Math.min(190, Math.max(small ? 138 : 154, width * 0.17))
  const mid = (left + width - right - middle) / 2 + width * 0.042
  const last = width - right
  const envY = spacing(envs.length, height)
  const packageY = spacing(packages.length, height)
  const envH = Math.round(Math.min(59, envY.step() * 0.75, Math.max(38, height * 0.084)))
  const pkgH = Math.round(Math.min(60, packageY.step() * 0.79, Math.max(38, height * 0.085)))
  let maxLanes = 6
  const laneCount = () => packages.reduce((n, f) => n + Math.min(maxLanes, f.versions.size), 0)
  while (maxLanes > 1 && laneCount() * 21 + packages.length * 7 > height) maxLanes--
  const lanes = packages.map((f) => {
    const labels = sorted(f.versions.keys())
    const lanes = labels.length > maxLanes ? labels.slice(0, maxLanes - 1) : labels
    const groups: { version: string; members: Member[]; other: boolean }[] = lanes.map((version) => ({
      version,
      members: f.versions.get(version)!,
      other: false,
    }))
    if (labels.length > maxLanes) {
      const extra = labels.slice(maxLanes - 1)
      groups.push({
        version: '+' + extra.length + ' more',
        members: extra.flatMap((v) => f.versions.get(v)!),
        other: true,
      })
    }
    return groups
  })
  const count = lanes.reduce((n, list) => n + list.length, 0)
  const gap = Math.min(18, (height / (count + packages.length)) * 0.54)
  const row = Math.min(43, (height - Math.max(0, packages.length - 1) * gap) / Math.max(1, count))
  let pos = (height - count * row - (packages.length - 1) * gap) / 2
  const versions = packages.flatMap((f, i) => {
    const group = lanes[i]!
    let start = packageY(i)! - (pkgH - 6) / 2
    const total = group.reduce((n, lane) => n + envCount(lane.members), 0)
    const unit = (pkgH - 6 - (group.length - 1) * 1.5) / total
    const records = group.map((lane) => {
      const y = pos + row / 2
      pos += row
      const size = unit * envCount(lane.members)
      const thickness = Math.min(row * 0.73, Math.max(12, envCount(lane.members) * 5 + 9))
      const band = ribbon(mid + middle - 1, start + size / 2, last + 1, y, size, thickness)
      start += size + 1.5
      return { ...lane, ...band, f, y, thickness }
    })
    pos += gap
    return records
  })
  const links = envs.flatMap((env, i) => {
    const outgoing = packages.filter((f) => f.environments.has(env))
    const sourceH = Math.min((envH - 7) / outgoing.length, 17)
    return outgoing.map((f, j) => {
      const members = f.environments.get(env)!
      const incoming = envs.filter((name) => f.environments.has(name))
      const targetH = Math.min((pkgH - 6) / incoming.length, 20)
      const from = envY(i)! + (j - (outgoing.length - 1) / 2) * sourceH
      const to =
        packageY(packages.indexOf(f))! + (incoming.indexOf(env) - (incoming.length - 1) / 2) * targetH
      const direct = members.some((m) => m.direct)
      return {
        ...ribbon(left - 1, from, mid + 1, to, sourceH - 1, targetH - 0.75),
        f,
        env,
        members,
        direct,
      }
    })
  })
  return { left, middle, right, mid, last, envY, packageY, envH, pkgH, links, versions, row }
}
