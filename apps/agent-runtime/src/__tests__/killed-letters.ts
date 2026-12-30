/**
 * 50 letters while the program is killed again and again, as a process of its own, with the small process beside it that looks for names and for
 * harmful content. For the tests of the content checks: each says which rules hold and what stands in the letters.
 */
import { expect } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { type Script, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { LETTER_FILES, writesBack } from './letter-out.ts'
import { activate } from './orders.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
export const LETTERS = 50
const ENDS = ['done', 'failed', 'stopped']

export interface LettersOptions {
  /** What stands in the settings of the area beside the post office, four spaces in. */
  area: string
  /** The models of the area beside `main`, such as `judge: { … }, `. */
  models?: string
  /** At the end of the settings file. */
  more?: string
  /** What is different in the settings file that every test begins with. */
  change?(text: string): string
  /** False: no rule of the test looks for names or for harmful content, so there is no small process beside the program. */
  finds?: boolean
  env?: Record<string, string>
  /** Another package with the workflow `reply` and the agent `writer`, and how its model writes. */
  files?: Record<string, string>
  writes?: Script
  /** What the post office knows beside the letters, by its path. */
  knows?: Readonly<Record<string, unknown>>
  /** What Lea answers to a question. */
  says?: JsonObject
  /** What each letter begins with, beside its number and its text. */
  input?: JsonObject
}

export class KilledLetters {
  /** What the post office was given, each letter in its order. */
  readonly given: Array<{ number: string; body: JsonObject }> = []
  /** Everything that the model was sent. */
  readonly heard: string[] = []
  /** Every program that ran, with the lines of its log. */
  readonly programs: OwnProcess[] = []
  /** The run of each letter, and how those ended that are over. */
  readonly runs = new Map<string, string>()
  readonly ends = new Map<string, string>()
  /** What somebody does beside the letters, once in each round. The program can die in the middle of it. */
  beside: (program: OwnProcess) => Promise<unknown> = async () => {}
  private readonly finders = new Set<number>()
  private finds = true
  private settings = ''
  private says: JsonObject = { goOn: true }
  private input: JsonObject = {}
  t!: TestInstallation
  private model!: ScriptedModelServer
  private office!: Bun.Server<undefined>
  private otto!: TestCaller
  private lea!: TestCaller

  async open({ area, models = '', more = '', change = (text) => text, finds = true, env = {}, files = LETTER_FILES, writes = writesBack, knows = {}, says = this.says, input = {} }: LettersOptions): Promise<void> {
    Object.assign(this, { says, input, finds })
    const { given, heard } = this
    this.model = startScriptedModel()
    this.model.script = (asked) => (heard.push(JSON.stringify([asked.system, asked.asked, asked.answers])), writes(asked))
    this.office = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(request) {
        const number = decodeURIComponent(new URL(request.url).pathname.split('/').at(-1)!)
        const known = knows[new URL(request.url).pathname]
        if (known !== undefined) return Response.json(known)
        if (request.method === 'GET') {
          const letter = given.find((one) => one.number === number)
          return letter ? Response.json({ number, ...letter.body }) : Response.json({ error: 'There is no such letter.' }, { status: 404 })
        }
        given.push({ number, body: (await request.json()) as JsonObject })
        // long enough for a kill between the letter and the answer to it
        await Bun.sleep(40)
        return Response.json({})
      },
    })
    this.t = await createInstallation(
      (text) =>
        (this.settings = `${change(text).replace('    roles:\n', `${area}    connections:\n      post: { kind: http, settings: { url: "${this.office.url.origin}", sign_in: none } }\n    roles:\n`)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${this.model.url}", key: none }
  areas:
    finance: { ${models}main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
network: { noProxy: [127.0.0.1] }
${more}`),
    )
    Object.assign(this.t.env, env)
    // what an administrator does once, in a program that ends before the first letter comes
    const program = await this.t.start({ env: this.t.env })
    await activate(program, files)
    this.otto = await addPerson(program, 'Otto', { finance: ['operator'] })
    this.lea = await addPerson(program, 'Lea', { finance: ['finance-lead', 'operator', 'approver'] })
    const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const)
      await program.runtime.identities.put('finance', { kind, package: 'orders', id, sponsor: this.lea.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })
    await program.stop()
  }

  async close(): Promise<void> {
    killAll()
    await this.t?.drop()
    await this.model?.stop()
    await this.office?.stop(true)
  }

  /** The answer, or null when the program was killed meanwhile. */
  ask({ url }: OwnProcess, path: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}, who = this.otto) {
    return callProgram({ url } as Program, who, method, `${AREA}${path}`, body).catch(() => null)
  }

  /** Lea says yes to all that waits for her. */
  private async yes(program: OwnProcess): Promise<void> {
    const inbox = await this.ask(program, '/inbox', {}, this.lea)
    for (const { kind, id } of (inbox?.body.entries ?? []) as Array<{ kind: string; id: string }>) {
      const [path, body] = kind === 'question' ? [`/questions/${id}/answer`, { answer: this.says }] : [`/approvals/${id}/decide`, { answer: 'yes' }]
      await this.ask(program, path, { method: 'POST', body }, this.lea)
    }
  }

  /** Until this one is done. */
  async yesTo(program: OwnProcess, run: string): Promise<void> {
    await until('the letter is out', async () => (await this.yes(program), (await this.ask(program, `/runs/${run}`))?.body.state === 'done'), 60_000)
  }

  /** Whatever a person and the starts of letters do while the program lives. */
  private async work(program: OwnProcess, letterOf: (i: number) => string, isOver: () => boolean): Promise<void> {
    const { runs, ends } = this
    while (!isOver()) {
      // the same letter comes again until somebody has heard that it is in: its number is the case
      const next = Array.from({ length: LETTERS }, (_, i) => i).filter((i) => !runs.has(`L-${i}`)).slice(0, 6)
      await Promise.all(
        next.map(async (i) => {
          const answer = await callProgram({ url: program.url } as Program, this.otto, 'POST', `${AREA}/workflows/reply/runs`, { input: { ...this.input, number: `L-${i}`, letter: letterOf(i) } }, { 'idempotency-key': `letter ${i}` }).catch(() => null)
          if (answer && answer.status < 300) runs.set(`L-${i}`, answer.body.runId)
          else if (answer) expect([i, answer.status, answer.body.error]).toEqual([i, 503, expect.anything()])
        }),
      )
      await this.beside(program)
      await this.yes(program)
      for (const run of runs.values()) {
        if (ends.has(run)) continue
        const state = (await this.ask(program, `/runs/${run}`))?.body.state
        if (ENDS.includes(state)) ends.set(run, state)
      }
      await Bun.sleep(20)
    }
  }

  /** A program that nobody kills. `env`: what is different for this one. */
  async start(env: Record<string, string> = {}): Promise<OwnProcess> {
    const program = await startProcess({ folder: this.t.folder, env: { ...this.t.env, ...env } }, this.settings)
    this.programs.push(program)
    return program
  }

  /** Every letter comes to its end in this program, whatever `meanwhile` does to it. */
  async through(program: OwnProcess, letterOf: (i: number) => string, meanwhile?: () => Promise<void>): Promise<void> {
    let isOver = false
    const working = this.work(program, letterOf, () => isOver)
    await meanwhile?.()
    await until('all runs are over', () => this.ends.size === LETTERS, 90_000)
    isOver = true
    await working
  }

  /**
   * Kills the program at random moments, and gives the one that stays when every letter has come to its end. First each program gets new letters,
   * and dies soon in the middle of them. Then what stayed behind is taken over, which a program does when it has not heard of the one before for
   * ten seconds, and in the middle of that it dies too.
   */
  async killedAgain(letterOf: (i: number) => string, seed: number, onLife: (n: number) => void = () => {}): Promise<OwnProcess> {
    const { runs, ends, finders } = this
    let state = seed
    const random = () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647
    let findersKilled = 0
    /** How many letters were on their way at each kill. */
    const lost: number[] = []
    const lives = [...Array.from({ length: 7 }, () => 150 + random() * 1_300), 10_200 + random() * 1_500, 10_200 + random() * 1_500]
    for (const [n, life] of lives.entries()) {
      onLife(n)
      const program = await this.start()
      let isOver = false
      const working = this.work(program, letterOf, () => isOver)
      await Bun.sleep(life)
      const pids = finderOf(program)
      for (const pid of pids) finders.add(pid)
      // sometimes the small process alone dies first, and the program goes on for a moment
      if (random() < 0.5) {
        for (const pid of pids) process.kill(pid, 'SIGKILL')
        findersKilled += pids.length
        await Bun.sleep(random() * 600)
      }
      await killProcess(program)
      isOver = true
      await working
      lost.push(runs.size - ends.size)
    }

    // now it stays, and everything comes to its end
    onLife(lives.length)
    const program = await this.start()
    await this.through(program, letterOf)
    for (const pid of finderOf(program)) finders.add(pid)
    console.log(`seed ${seed}: the program was killed ${lives.length} times with ${lost.join(', ')} letters on their way, the process beside it ${findersKilled} times before it; ${this.heard.length} calls of the model for ${LETTERS} letters`)
    expect(Math.max(...lost)).toBeGreaterThan(20)
    if (this.finds) expect(finders.size).toBeGreaterThan(3)
    else expect(finders.size).toBe(0)
    return program
  }

  rows(): AsyncGenerator<{ table: string; text: string }> {
    return everyRow(this.t.owner)
  }

  /** Nothing stays behind of a program that was killed, and of one that ends. */
  async stop(program: OwnProcess): Promise<void> {
    program.child.kill('SIGTERM')
    await program.child.exited
    await until('no process that looks at texts is left', () => ![...this.finders].some(isThere), 10_000)
  }
}

/** Every row of every table as text, also what stands in bytes. */
export async function* everyRow(owner: TestInstallation['owner']): AsyncGenerator<{ table: string; text: string }> {
  const tables = (await owner`
    select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_%'`) as Array<{ schema: string; name: string }>
  for (const { schema, name } of tables) {
    for (const { row } of (await owner.unsafe(`select to_jsonb(x)::text as row from "${schema}"."${name}" x`)) as Array<{ row: string }>) {
      yield { table: name, text: row }
      for (const [bytes] of row.matchAll(/(?<=\\\\x)[0-9a-f]{20,}/g)) yield { table: name, text: Buffer.from(bytes, 'hex').toString('utf8') }
    }
  }
}

/** The process that looks for names and harmful content, when it runs. */
const finderOf = ({ child }: OwnProcess): number[] => {
  const { stdout } = Bun.spawnSync(['pgrep', '-P', String(child.pid), '-f', 'worker.ts'])
  return stdout.toString().split('\n').filter(Boolean).map(Number)
}
const isThere = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
