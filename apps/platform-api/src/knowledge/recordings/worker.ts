/**
 * Writes one recording down in a process of its own (DRD-14; `transcriber.ts` starts it): `bun worker.ts <folder of the
 * models> <the recording's file> <threads> <the most seconds>`, with where to go on (`WriteDownRequest`) as JSON on stdin.
 *
 * One JSON object a line comes out (`WorkerLine`): each stretch as soon as it is written down, then whose voices they are,
 * or why the recording cannot be written down. It opens no connection, and its environment holds nothing of platform-api's.
 */
import { openSound, SoundProblem } from './audio.ts'
import { loadSpeechEngine } from './engine.ts'
import type { WorkerLine, WriteDownRequest } from './protocol.ts'
import { writeDown } from './write-down.ts'

async function main(): Promise<void> {
  const [dir, file, threads, maxSeconds] = process.argv.slice(2)
  if (!dir || !file) throw new Error('usage: worker.ts <folder of the models> <file> <threads> <the most seconds>')
  const request = (await Bun.stdin.json()) as WriteDownRequest
  const say = (line: WorkerLine) => process.stdout.write(`${JSON.stringify(line)}\n`)
  try {
    const sound = await openSound(file)
    if (sound.seconds > Number(maxSeconds)) return void say({ failed: 'too_long' })
    const run = writeDown(sound, await loadSpeechEngine(dir, Number(threads) || 1), request)
    for (;;) {
      const next = await run.next()
      if (next.done) return void say({ speakers: next.value })
      say({ stretch: next.value })
    }
  } catch (err) {
    if (!(err instanceof SoundProblem)) throw err
    say({ failed: err.reason === 'no_sound' ? 'no_speech' : 'convert_error' })
  }
}

if (import.meta.main) {
  try {
    await main()
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    process.exit(1)
  }
}
