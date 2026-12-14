import {
  Archive,
  AudioLines,
  AudioWaveform,
  Box,
  Boxes,
  Braces,
  BrainCircuit,
  Captions,
  ChartNoAxesColumn,
  FileAudio,
  Layers,
  MicVocal,
  ServerCog,
  Wrench,
} from 'lucide-react'
import {
  siFfmpeg,
  siNumpy,
  siPython,
  siScipy,
  siOnnx,
  siPytorch,
  siPydantic,
  siScikitlearn,
  siPytest,
  siNumba,
  siFastapi,
  siRuff,
  siOpenssl,
} from 'simple-icons'
import type { CSSProperties } from 'react'

const symbols: Record<string, { path: string }> = {
  python: siPython,
  numpy: siNumpy,
  pytorch: siPytorch,
  ffmpeg: siFfmpeg,
  scipy: siScipy,
  onnxruntime: siOnnx,
  pydantic: siPydantic,
  'scikit-learn': siScikitlearn,
  pytest: siPytest,
  numba: siNumba,
  fastapi: siFastapi,
  ruff: siRuff,
  openssl: siOpenssl,
}
const colors: Record<string, string> = {
  python: '#8d9eff',
  numpy: '#4bdce8',
  scipy: '#b091ff',
  pytorch: '#ff8568',
  ffmpeg: '#58d9a1',
  onnxruntime: '#68b5fa',
  pydantic: '#f18bb5',
  libsndfile: '#62cdca',
  numba: '#f6be6b',
  librosa: '#ee94ea',
  'scikit-learn': '#fea462',
  fastapi: '#4ad6bf',
  pytest: '#7abfff',
  ruff: '#d6d66a',
}
const palette = ['#76a6ff', '#6ed6bf', '#f5a27c', '#a38af4', '#e486b5', '#53c9e3', '#e8be72', '#8fd283']
function hash(name: string) {
  let n = 0
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) >>> 0
  return n
}
export const color = (name: string) =>
  Object.hasOwn(colors, name) ? colors[name]! : palette[hash(name) % palette.length]!
export const tint = (value: string) => ({ '--tint': value }) as CSSProperties
export function PackageIcon({ name, size = 18 }: { name: string; size?: number }) {
  const icon = symbols[name]
  if (icon?.path)
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill={color(name)} aria-hidden>
        <path d={icon.path} />
      </svg>
    )
  const Icon =
    name === 'libsndfile'
      ? FileAudio
      : name === 'librosa'
        ? AudioWaveform
        : name.startsWith('lib')
          ? Boxes
          : Box
  return <Icon size={size} color={color(name)} aria-hidden />
}
const envIcons: Record<string, typeof Box> = {
  'voice-api': MicVocal,
  'speech-inference': AudioLines,
  'model-training': BrainCircuit,
  transcription: Captions,
  'audio-processing': AudioWaveform,
  evaluation: ChartNoAxesColumn,
  'legacy-pipeline': Archive,
  default: Wrench,
}
const envHues: Record<string, string> = {
  'voice-api': '#87a8ff',
  'speech-inference': '#67d8ec',
  'model-training': '#b49afd',
  transcription: '#6cd4bc',
  'audio-processing': '#ee91c7',
  evaluation: '#94baff',
  'legacy-pipeline': '#eab476',
  default: '#a6b0c9',
}
export const envColor = (name: string) => (Object.hasOwn(envHues, name) ? envHues[name]! : color(name))
export function EnvIcon({ name, size = 16 }: { name: string; size?: number }) {
  const Icon = Object.hasOwn(envIcons, name)
    ? envIcons[name]!
    : /api/.test(name)
      ? Braces
      : /service/.test(name)
        ? ServerCog
        : Layers
  return <Icon color={envColor(name)} size={size} aria-hidden />
}
