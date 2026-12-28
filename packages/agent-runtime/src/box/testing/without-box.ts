/** Two that stand in for the boxes in the tests of what asks for them. infra/tests/agent-box.test.ts has the real ones. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BoxCall, BoxEnd, BoxLimits, BoxState } from '../../contracts/boxes.ts'
import type { Json, JsonObject } from '../../contracts/json.ts'

const LIMITS: BoxLimits = { seconds: 60, memory: 512 * 1024 * 1024, processes: 64, disk: 100 * 1024 * 1024, output: 1024 * 1024, files: 100 }

const state = async (): Promise<BoxState> => ({ way: 'container', why: null, limits: LIMITS, atWork: 0, most: 1, waiting: 0, trials: [], triedAt: null }) as unknown as BoxState

/** Answers a script without running it. `answer` gets the input and gives the result, or how the box ends. */
export class MadeUpBoxes {
  readonly seen: BoxCall[] = []
  readonly state = state

  constructor(readonly answer: (input: JsonObject, call: BoxCall) => { result: Json } | BoxEnd) {}

  run = async (call: BoxCall): Promise<BoxEnd> => {
    this.seen.push(call)
    const answer = this.answer(JSON.parse(new TextDecoder().decode(call.files[0]!.bytes)), call)
    if ('kind' in answer) return answer
    return { kind: 'ended', code: 0, signal: null, output: '', errors: '', files: [{ name: 'result.json', bytes: new TextEncoder().encode(JSON.stringify(answer)) }], times: { waitedMs: 0, startMs: 0, tookMs: 0 } }
  }
}

/** Runs programs as processes of this machine. Nothing holds them back, so they are only those that stand in a test. */
export class ProcessBoxes {
  /** What each program was asked. */
  readonly seen: BoxCall[] = []
  /** The next calls end like this, and no program runs. */
  readonly ends: BoxEnd[] = []
  readonly state = state

  run = async (call: BoxCall): Promise<BoxEnd> => {
    this.seen.push(call)
    const end = this.ends.shift()
    if (end) return end
    const home = mkdtempSync(join(tmpdir(), 'program-'))
    try {
      const work = join(home, 'work')
      mkdirSync(work)
      for (const { name, bytes } of call.files) writeFileSync(join(work, name), bytes)
      const file = join(home, call.language === 'python' ? 'program.py' : 'program.js')
      writeFileSync(file, call.program)
      const began = performance.now()
      const ran = Bun.spawn(call.language === 'python' ? ['python3', '-P', file] : ['node', file], { cwd: work, stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH, TZ: 'UTC', PYTHONIOENCODING: 'utf-8' } })
      const late = setTimeout(() => ran.kill(9), call.limits.seconds * 1000)
      const [output, errors, code] = await Promise.all([new Response(ran.stdout).text(), new Response(ran.stderr).text(), ran.exited])
      clearTimeout(late)
      const times = { waitedMs: 0, startMs: 0, tookMs: Math.round(performance.now() - began) }
      if (ran.signalCode === 'SIGKILL') return { kind: 'broke_off', limit: 'time', output, errors, times }
      const files = readdirSync(work).filter((name) => !call.files.some((one) => one.name === name)).map((name) => ({ name, bytes: new Uint8Array(readFileSync(join(work, name))) }))
      if (files.length > call.limits.files) return { kind: 'broke_off', limit: 'files', output, errors, times }
      return { kind: 'ended', code, signal: null, output, errors, files, times }
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  }
}
