/** Two that stand in for the boxes in the tests of what asks for them. infra/tests/agent-box.test.ts has the real ones. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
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
      for (const { name, bytes } of call.files) {
        mkdirSync(dirname(join(work, name)), { recursive: true })
        writeFileSync(join(work, name), bytes)
      }
      const file = join(home, call.language === 'python' ? 'program.py' : 'program.js')
      writeFileSync(file, call.program)
      const began = performance.now()
      const ran = Bun.spawn(call.language === 'python' ? ['python3', '-P', file] : ['node', file], { cwd: work, stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH, TZ: 'UTC', PYTHONIOENCODING: 'utf-8' } })
      const late = setTimeout(() => ran.kill(9), call.limits.seconds * 1000)
      // each box has the same folders, and here each program has one of its own: an error would name another one each time
      const asInBox = async (stream: ReadableStream<Uint8Array>): Promise<string> => {
        const text = await new Response(stream).text()
        // on Windows a program ends its lines in another way, and its paths have other signs between their folders
        const plain = sep === '/' ? text : text.replaceAll('\r\n', '\n').replaceAll(`${home}${sep}`, `${home}/`).replaceAll(pathToFileURL(home).href, `file://${home}`)
        return plain.replaceAll(`${home}/work`, '/work').replaceAll(home, '/run/box')
      }
      const [output, errors, code] = await Promise.all([asInBox(ran.stdout), asInBox(ran.stderr), ran.exited])
      clearTimeout(late)
      const times = { waitedMs: 0, startMs: 0, tookMs: Math.round(performance.now() - began) }
      if (ran.signalCode === 'SIGKILL') return { kind: 'broke_off', limit: 'time', output, errors, times }
      const before = new Map(call.files.map(({ name, bytes }) => [name, bytes]))
      const names = readdirSync(work, { recursive: true, encoding: 'utf8' }).map((name) => name.replaceAll(sep, '/')).filter((name) => statSync(join(work, name)).isFile()).sort()
      // as a box does: only what is new, or not as it was
      const files = names.map((name) => ({ name, bytes: new Uint8Array(readFileSync(join(work, name))) })).filter(({ name, bytes }) => !before.has(name) || !Buffer.from(before.get(name)!).equals(bytes))
      if (files.length > call.limits.files) return { kind: 'broke_off', limit: 'files', output, errors, times }
      return { kind: 'ended', code, signal: null, output, errors, files, times }
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  }
}
