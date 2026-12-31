/**
 * Writes a recording down with the speech models of the product (DRD-14), in the process and with the limits of the product, and says how long
 * it took, how much memory it needed and, where it is known what was said, how much of it is right (SWI-3, #2273). See README.md.
 *
 *   bun apps/platform-api/bench/recordings/measure.ts <recording> [--said <what was said, from speak.ts>] [--show] [--threads 2]
 */
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../../src/knowledge/config.ts'
import { devSpeechModelDir } from '../../src/knowledge/recordings/model.ts'
import { CannotWriteDown, processTranscriber } from '../../src/knowledge/recordings/transcriber.ts'
import type { HeardLine, Speakers } from '../../src/knowledge/recordings/write-down.ts'
import { type Said, rightSpeakers, rightWords } from './compare.ts'

const { values, positionals } = parseArgs({
  options: { said: { type: 'string' }, show: { type: 'boolean', default: false }, threads: { type: 'string' }, models: { type: 'string' } },
  allowPositionals: true,
})
const [recording] = positionals
if (!recording) throw new Error('usage: measure.ts <recording> [--said <file>] [--show] [--threads <n>]')

const c = DEFAULT_KNOWLEDGE_CONFIG
const threads = values.threads ? Number(values.threads) : c.speechThreads
let pid = 0
let peakMb = 0
let nowMb = 0
const transcriber = processTranscriber({
  modelDir: values.models ?? process.env.KNOWLEDGE_SPEECH_MODEL_DIR ?? devSpeechModelDir(),
  threads,
  maxRssMb: c.speechMaxRssMb,
  maxBytes: c.recordingMaxBytes,
  maxSeconds: c.recordingMaxMinutes * 60,
  stretchTimeoutMs: c.speechStretchTimeoutMs,
  onSpawn: (started) => void (pid = started),
})
/** Linux keeps the most that a process ever held. */
const lookAtMemory = async () => {
  const status = pid ? await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '') : ''
  const megabytes = (field: string) => Number(new RegExp(`^${field}:\\s+(\\d+)`, 'm').exec(status)?.[1] ?? 0) / 1024
  peakMb = Math.max(peakMb, megabytes('VmHWM'))
  nowMb = megabytes('VmRSS')
}

const minutes = (seconds: number) => (seconds / 60).toFixed(1)
const share = (x: number) => `${(x * 100).toFixed(1)} %`
const began = performance.now()
const watch = setInterval(() => void lookAtMemory(), 500)
const lines: HeardLine[] = []
let speakers: Speakers = {}
let seconds = 0
try {
  const run = transcriber.writeDown(Bun.file(recording).stream(), { from: 0, earlier: [] })
  for (;;) {
    const next = await run.next()
    if (next.done) {
      speakers = next.value
      break
    }
    lines.push(...next.value.lines)
    seconds = next.value.seconds
    process.stderr.write(`  ${minutes(next.value.to)} of ${minutes(seconds)} minutes after ${minutes((performance.now() - began) / 1000)}, ${Math.round(nowMb)} MB\n`)
  }
} catch (err) {
  if (!(err instanceof CannotWriteDown)) throw err
  console.log(`It cannot be written down: ${err.reason} (after ${((performance.now() - began) / 1000).toFixed(1)} s, ${Math.round(peakMb)} MB)`)
  process.exit(0)
} finally {
  clearInterval(watch)
}
const took = (performance.now() - began) / 1000
if (values.show) for (const line of lines) console.log(`${minutes(line.start)} ${speakers[line.voice]}: ${line.text}`)
console.log(`Length          ${minutes(seconds)} minutes, ${(Bun.file(recording).size / 1e6).toFixed(0)} MB`)
console.log(`Written down in ${minutes(took)} minutes on ${threads} threads: ${(took / (seconds / 60)).toFixed(1)} s for each minute`)
console.log(`Memory          ${Math.round(peakMb)} MB at most`)
console.log(`Lines           ${lines.length}, speakers ${new Set(Object.values(speakers)).size}`)
if (values.said) {
  const said = (await Bun.file(values.said).json()) as Said[]
  const words = rightWords(said.map((s) => s.text).join(' '), lines.map((l) => l.text).join(' '))
  console.log(`Words           ${words.said} said, ${share(words.right)} right (${words.other} other, ${words.missing} missing, ${words.added} added)`)
  console.log(`Who spoke       right for ${share(rightSpeakers(said, lines.map((l) => ({ start: l.start, end: l.end, who: speakers[l.voice] ?? '' }))))} of the time`)
}
