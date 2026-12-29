/**
 * The real program as processes of its own that work with outside systems, and are killed and stopped again and again, also in the moment in which a
 * system has done its work and the answer is still on its way. A test says what they do, and looks at the systems afterwards.
 */
import type { Program } from '../program.ts'
import { cable } from './cable.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const AREA = '/api/v1/areas/finance'

/** The way to the systems. Half of the calls take a while to get there, and half of the answers a while to come back, so that a kill meets both. */
export function slowLine(to: string) {
  const cut = { before: 0, after: 0 }
  let open = 0
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 0,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const [body, isWrite, isFirst] = [await request.arrayBuffer(), request.method !== 'GET', Math.random() < 0.5]
      const wait = Math.random() * 400
      if (isWrite) open++
      try {
        if (isFirst) await Bun.sleep(wait)
        // the program is dead, and what it has not sent yet never arrives
        if (request.signal.aborted) return (isWrite && cut.before++, new Response())
        const answer = await fetch(`${to}${pathname}${search}`, { method: request.method, headers: request.headers, redirect: 'manual', ...(isWrite && { body }) })
        const [text, headers] = [await answer.arrayBuffer(), new Headers(answer.headers)]
        if (!isFirst) await Bun.sleep(wait)
        if (request.signal.aborted && isWrite) cut.after++
        for (const name of ['content-encoding', 'content-length']) headers.delete(name)
        return new Response(answer.status === 204 ? null : text, { status: answer.status, headers })
      } finally {
        if (isWrite) open--
      }
    },
  })
  return { url: server.url.origin, cut, isBusy: () => open > 0, close: () => server.stop(true) }
}
export type SlowLine = ReturnType<typeof slowLine>

export interface FallingSystem {
  /** Without `app` and `made_up`. */
  settings: object
  key: string
  /** The workflows of the package that may use it, when they do not have its name. */
  workflows?: readonly string[]
}

export interface Unknown {
  id: string
  run_id: string
  action: string
  input: Record<string, string>
}

export class FallingPrograms {
  readonly running = new Set<OwnProcess>()
  private readonly ways: Array<Awaited<ReturnType<typeof cable>>> = []
  private constructor(readonly t: TestInstallation, private readonly text: string, private readonly line: SlowLine, private readonly keys: readonly string[]) {}
  private otto!: TestCaller

  /** An area with a connection to each system, and the package `orders` with a workflow for each. */
  static async open<Name extends string>(line: SlowLine, systems: Readonly<Record<Name, FallingSystem>>, files: Record<string, string>): Promise<FallingPrograms> {
    const all = Object.entries<FallingSystem>(systems).map(([name, system]) => ({ name, ...system, env: `KEY_OF_${name.toUpperCase()}` }))
    const connections = all.map(({ name, settings, env }) => `      ${name}: ${JSON.stringify({ kind: 'app', settings: { app: name, ...settings, made_up: line.url }, secret: { env }, test: true })}\n`).join('')
    let text = ''
    const t = await createInstallation((sound) => (text = sound.replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    features: [connections]\n    connections:\n${connections}    roles:\n      administrator: { people: [owner@acme.test] }\n`)))
    for (const { env, key } of all) t.env[env] = key
    const program = await t.start({ fetch: undefined, env: t.env })
    const programs = new FallingPrograms(t, text, line, all.map(({ key }) => key))
    await activate(program, files)
    const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
    const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    for (const { name, workflows = [name] } of all) for (const workflow of workflows) {
      const { status, body } = await call(program, ada, 'PUT', `${AREA}/identities/workflow/orders/${workflow}`, { sponsor: ada.id, until, connections: { [name]: name } })
      if (status !== 200) throw new Error(`${workflow}: ${status} ${JSON.stringify(body)}`)
    }
    programs.otto = await addPerson(program, 'Otto', { finance: ['operator'] })
    await program.stop()
    return programs
  }

  async start(env: Record<string, string> = {}): Promise<OwnProcess> {
    const program = await startProcess({ ...this.t, env: { ...this.t.env, ...env } }, this.text)
    this.running.add(program)
    return program
  }
  async stopAll(): Promise<void> {
    for (const program of [...this.running]) await this.end(program, 'SIGTERM')
  }
  async end(program: OwnProcess, signal: 'SIGKILL' | 'SIGTERM'): Promise<void> {
    this.running.delete(program)
    await killProcess(program, signal)
  }
  async drop(): Promise<void> {
    killAll()
    for (const way of this.ways) way.close()
    await this.t.drop()
  }

  /** What an operator does, as a careful program: it asks the same again until somebody answers it. */
  async post(path: string, body: object): Promise<any> {
    const key = crypto.randomUUID()
    for (const last = Date.now() + 120_000; Date.now() < last; await Bun.sleep(50)) {
      const program = [...this.running][Math.floor(Math.random() * this.running.size)]
      const answer = program && (await call({ url: program.url } as Program, this.otto, 'POST', `${AREA}${path}`, body, { 'idempotency-key': key }).catch(() => null))
      if (!answer || answer.status >= 500) continue
      if (answer.status >= 400) throw new Error(`${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
      return answer.body
    }
    throw new Error(`Nobody has answered: ${path}`)
  }
  order = (workflow: string, input: { title: string } & Record<string, string>): Promise<unknown> => this.post(`/workflows/${workflow}/runs`, { input })

  /** Two programs do the work, and fall at least `kills` times while it goes on. How often they fell. */
  async fallWhile(kills: number, work: () => Promise<unknown>): Promise<number> {
    let falls = 0
    let working = true
    const loops = [0, 400].map(async (wait) => {
      await Bun.sleep(wait)
      for (let program = await this.start(); ; program = await this.start()) {
        await Bun.sleep(200 + Math.random() * 300)
        // most of them fall while something is on its way
        for (const last = Date.now() + 1_500; !this.line.isBusy() && Date.now() < last; ) await Bun.sleep(5)
        await Bun.sleep(Math.random() * 100)
        if (!working && falls >= kills) return
        await this.end(program, falls++ % 4 === 3 ? 'SIGTERM' : 'SIGKILL')
      }
    })
    await work()
    working = false
    await Promise.all(loops)
    return falls
  }

  /** One program does the work, and its database goes away for so long while something is on its way to a system. The program, which goes on with it afterwards. */
  async withoutDatabase(ms: number, work: () => Array<Promise<unknown>>): Promise<OwnProcess> {
    const { DB_URL, DB_OWNER_URL } = this.t.env as Record<string, string>
    await this.stopAll()
    const way = await cable(DB_URL!)
    this.ways.push(way)
    const program = await this.start({ DB_URL: way.through(DB_URL!), DB_OWNER_URL: way.through(DB_OWNER_URL!) })
    const asked = work()
    for (const last = Date.now() + 20_000; !this.line.isBusy() && Date.now() < last; ) await Bun.sleep(5)
    way.cut()
    await Bun.sleep(ms)
    way.mend()
    await Promise.all(asked)
    return program
  }

  /** `done`, or what is wrong, of the run with each title: after all of them are over, or 90 seconds later. */
  async whenOver(titles: readonly string[]): Promise<Record<string, string>> {
    const isOver = (state: string | undefined) => state !== undefined && !['queued', 'running', 'waiting'].includes(state)
    for (const last = Date.now() + 90_000; ; await Bun.sleep(300)) {
      const rows = (await this.t.owner`select c.key, r.state, r.error ->> 'message' as wrong from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id`) as Array<{ key: string; state: string; wrong: string | null }>
      const states = Object.fromEntries(rows.map(({ key, state, wrong }) => [key, wrong ?? state]))
      if (titles.every((title) => isOver(states[title])) || Date.now() > last) return states
    }
  }
  /** What nobody could say by itself: a person has to look. */
  async unknown(): Promise<Unknown[]> {
    return ((await this.t.owner`select to_jsonb(a) as one from action_attempts a where state = 'unknown'`) as Array<{ one: Unknown }>).map(({ one }) => one)
  }

  /** Where a key of a system stands and should not: in the log of a program, or in a table. */
  async keysSeen(): Promise<string[]> {
    const log = JSON.stringify([...this.running].flatMap(({ lines }) => lines))
    const tables = (await this.t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
    const found: string[] = []
    for (const secret of new Set(this.keys)) {
      if (log.includes(secret)) found.push('the log')
      for (const { s, n } of tables) if (((await this.t.owner.unsafe(`select count(*)::int as n from "${s}"."${n}" x where x::text like $1`, [`%${secret}%`])) as Array<{ n: number }>)[0]!.n > 0) found.push(n)
    }
    return found
  }
}
