/**
 * Real programs that work with outside systems, and are killed and stopped again and again, also in the moment in which a system has done its work
 * and the answer is still on its way. A test says what they do, and looks at the systems afterwards.
 */
import type { Program } from '../program.ts'
import { cable } from './cable.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { FallingPrograms } from './falling-programs.ts'
import { activate } from './orders.ts'
import { killAll, type OwnProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const AREA = '/api/v1/areas/finance'

/**
 * The way to the systems. Half of the calls take a while to get there, and half of the answers a while to come back, so that a kill meets both.
 * `isChange`: which calls are worth a kill; all others go through at once then, so that an action of many calls is not killed three times in a row.
 */
export function slowLine(to: string, isChange?: (method: string, path: string) => boolean) {
  const cut = { before: 0, after: 0 }
  let open = 0
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 0,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const [body, isWrite, isFirst] = [await request.arrayBuffer(), isChange?.(request.method, pathname) ?? request.method !== 'GET', Math.random() < 0.5]
      const wait = isChange === undefined || isWrite ? Math.random() * 400 : 0
      if (isWrite) open++
      try {
        if (isFirst) await Bun.sleep(wait)
        // the program is dead, and what it has not sent yet never arrives
        if (request.signal.aborted) return (isWrite && cut.before++, new Response())
        const answer = await fetch(`${to}${pathname}${search}`, { method: request.method, headers: request.headers, redirect: 'manual', ...(request.method !== 'GET' && { body }) })
        const [text, headers] = [await answer.arrayBuffer(), new Headers(answer.headers)]
        if (!isFirst) await Bun.sleep(wait)
        if (request.signal.aborted && isWrite) cut.after++
        for (const name of ['content-encoding', 'content-length']) headers.delete(name)
        // where a file goes on, for example: over this line too
        const next = headers.get('location')
        if (next?.startsWith(to)) headers.set('location', `${server.url.origin}${next.slice(to.length)}`)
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
  /** Left out for a system without accounts. */
  key?: string
  /** The secret that shows that an event comes from this system. */
  events?: string
  /** For a system where somebody has to agree (`sign_in: { area: … }`): with whose account over there an administrator does it. */
  agreesAs?: string
  /** The workflows of the package that may use it, when they do not have its name. */
  workflows?: readonly string[]
}

export interface Unknown {
  id: string
  run_id: string
  action: string
  input: Record<string, string>
}

/** An administrator connects the account of the area: over there they agree, and their browser comes back. */
async function agree(program: Program, admin: TestCaller, name: string, account: string): Promise<void> {
  const begun = await call(program, admin, 'POST', `${AREA}/connections/${name}/connect`)
  const back = (await fetch(`${begun.headers.get('location')}&as=${account}`, { redirect: 'manual' })).headers.get('location')
  if (begun.status !== 303 || back === null) throw new Error(`${name}: ${begun.status} ${JSON.stringify(begun.body)}`)
  const attempt = begun.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  const done = await call(program, { ...admin, headers: { ...admin.headers, cookie: `${admin.headers.cookie}; ${attempt}` } }, 'GET', `/connect/callback${new URL(back).search}`)
  if (done.status !== 200) throw new Error(`${name}: ${done.status} ${String(done.body).slice(0, 500)}`)
}

/**
 * For `fallWhile`: three programs that fall for less than a minute, each as soon as something is on its way, or after four seconds. A call that was killed goes again after 70 seconds,
 * and after its third time a run says that nothing happened, or asks a person to look.
 */
export const LESS_THAN_A_MINUTE = { copies: 3, patienceMs: 4_000, mostMs: 55_000 }

export class ProgramsWithSystems extends FallingPrograms {
  private readonly ways: Array<Awaited<ReturnType<typeof cable>>> = []
  private front: { stop(isNow: boolean): unknown } | null = null
  /** How many have fallen since `fallWhile` began. */
  private falls = 0
  private constructor(readonly t: TestInstallation, settings: string, private readonly line: SlowLine, private readonly keys: readonly string[], private readonly otto: TestCaller, private readonly lea: TestCaller) {
    super(() => t, () => settings)
  }

  /**
   * An area with a connection to each system, and the package `orders` with a workflow for each. `parts`: the parts of the product that are on in the area. `more`: other settings of the
   * area. `isReachable`: a system can fetch what the Runtime gives it an address for, whichever program answers.
   */
  static async open<Name extends string>(line: SlowLine, systems: Readonly<Record<Name, FallingSystem>>, files: Record<string, string>, parts: readonly string[] = ['connections'], { more = '', isReachable = false } = {}): Promise<ProgramsWithSystems> {
    let answers: ProgramsWithSystems | null = null
    const front = isReachable ? Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(request) {
        const { pathname, search } = new URL(request.url)
        const program = [...(answers?.running ?? [])][0]
        return program ? await fetch(`${program.url}${pathname.slice('/agents'.length)}${search}`, { redirect: 'manual' }).catch(() => new Response(null, { status: 502 })) : new Response(null, { status: 503 })
      },
    }) : null
    const address = `http://localhost:${front?.port ?? 4100}/agents`
    const all = Object.entries<FallingSystem>(systems).map(([name, system]) => ({ name, ...system, env: `KEY_OF_${name.toUpperCase()}` }))
    const connections = all.map(({ name, settings, key, env, events }) => `      ${name}: ${JSON.stringify({ kind: 'app', settings: { app: name, ...settings, made_up: line.url }, ...(key !== undefined && { secret: { env } }), ...(events && { events: { secret: { env: `${env}_EVENTS` } } }), test: true })}\n`).join('')
    let text = ''
    // a made-up system sends a browser back to this machine only
    const isAgreed = all.some(({ agreesAs }) => agreesAs !== undefined)
    const t = await createInstallation((sound) => (text = (isAgreed ? sound.replace('https://tools.example.com/agents', address) : sound).replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    features: [${parts.join(', ')}]\n${more}    connections:\n${connections}    roles:\n      administrator: { people: [owner@acme.test] }\n`)))
    for (const { env, key, events } of all) Object.assign(t.env, { ...(key !== undefined && { [env]: key }), ...(events && { [`${env}_EVENTS`]: events }) })
    const program = await t.start({ fetch: undefined, env: t.env })
    await activate(program, files)
    const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
    for (const { name, agreesAs } of all) if (agreesAs !== undefined) await agree(program, ada, name, agreesAs)
    const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    for (const { name, workflows = [name] } of all) for (const workflow of workflows) {
      const { status, body } = await call(program, ada, 'PUT', `${AREA}/identities/workflow/orders/${workflow}`, { sponsor: ada.id, until, connections: { [name]: name } })
      if (status !== 200) throw new Error(`${workflow}: ${status} ${JSON.stringify(body)}`)
    }
    const [otto, lea] = [await addPerson(program, 'Otto', { finance: ['operator'] }), await addPerson(program, 'Lea', { finance: ['shop-lead'] })]
    await program.stop()
    answers = new ProgramsWithSystems(t, text, line, all.flatMap(({ key, events = key }) => [key, events].filter((one) => one !== undefined)), otto, lea)
    answers.front = front
    return answers
  }

  async stopAll(): Promise<void> {
    for (const program of [...this.running]) await this.end(program, 'SIGTERM')
  }
  async drop(): Promise<void> {
    killAll()
    for (const way of this.ways) way.close()
    this.front?.stop(true)
    await this.t.drop()
  }

  /** What an operator does. */
  post = (path: string, input: object): Promise<any> => this.asks(this.otto, path, input)
  /** Somebody else says yes to all that waits for a person. */
  async approve(): Promise<void> {
    for (const { id } of (await this.t.owner`select id from approvals where state = 'open' order by created_at`) as Array<{ id: string }>) await this.asks(this.lea, `/approvals/${id}/decide`, { answer: 'yes' })
  }
  /** An operator gives a file, with which one run can begin. */
  async give(name: string, bytes: Uint8Array): Promise<string> {
    let id = ''
    await this.again(name, async (url) => {
      const answer = await fetch(`${url}${AREA}/files?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { ...this.otto.headers, 'content-type': 'application/octet-stream' }, body: bytes as never })
      const body = (await answer.json()) as { id: string }
      id = body.id
      return { status: answer.status, body }
    })
    return id
  }
  /**
   * What waits for a yes in the runs of a workflow gets one, by somebody else than who started them. `goesAt`: when it goes out. How many have a yes by now, whichever program took it:
   * one that fell before its answer came back has taken it too.
   */
  async sayYes(workflow: string, goesAt: () => string | null = () => null): Promise<number> {
    const all = (await this.t.owner`select a.id, a.state = 'open' and a.goes_at is null as waits from approvals a join runs r on r.area_id = a.area_id and r.id = a.run_id where r.workflow = ${workflow}`) as Array<{ id: string; waits: boolean }>
    for (const { id, waits } of all) if (waits) await this.asks(this.lea, `/approvals/${id}/decide`, { answer: 'yes', goesAt: goesAt() })
    return all.filter(({ waits }) => !waits).length
  }
  private async asks(who: TestCaller, path: string, input: object): Promise<any> {
    const key = crypto.randomUUID()
    let said: unknown
    await this.again(path, async (url) => {
      const answer = await call({ url } as Program, who, 'POST', `${AREA}${path}`, input, { 'idempotency-key': key })
      said = answer.body
      return answer
    })
    return said
  }
  order = (workflow: string, input: { title: string } & Record<string, string>): Promise<unknown> => this.post(`/workflows/${workflow}/runs`, { input })

  /**
   * Programs do the work, and fall at least `kills` times while it goes on. How often they fell. `patienceMs`: so long each waits for something on its way before it falls. `lifeMs`: so long
   * it lives before that, at most. `mostMs`: on a slow machine they stop to fall after this time, once all the work was begun. `copies`: so many programs at once.
   */
  async fallWhile(kills: number, work: () => Promise<unknown>, { patienceMs = 1_500, lifeMs = 300, mostMs = Infinity, copies = 2 } = {}): Promise<number> {
    // the last ones of a round before are still there. They would do the work, while the new ones fall beside it
    await this.stopAll()
    this.falls = 0
    let working = true
    const began = Date.now()
    const loops = Array.from({ length: copies }, async (_, copy) => {
      await Bun.sleep(copy * 400)
      for (let program = await this.start(); ; program = await this.start()) {
        await Bun.sleep(200 + Math.random() * lifeMs)
        // most of them fall while something is on its way
        for (const last = Date.now() + patienceMs; !this.line.isBusy() && Date.now() < last; ) await Bun.sleep(5)
        await Bun.sleep(Math.random() * 100)
        if (!working && (this.falls >= kills || Date.now() - began > mostMs)) return
        await this.end(program, this.falls++ % 4 === 3 ? 'SIGTERM' : 'SIGKILL')
      }
    })
    await work()
    working = false
    await Promise.all(loops)
    return this.falls
  }

  /** For the work of `fallWhile`: some moment between the first fall and the last one, also on a computer that needs ten times as long for each start. */
  async amongTheFalls(kills: number): Promise<void> {
    const at = Math.random() * kills
    await this.untilSoManyFell(Math.floor(at))
    await Bun.sleep((at % 1) * 550)
  }
  /** For the work of `fallWhile` too. */
  async untilSoManyFell(falls: number): Promise<void> {
    while (this.falls < falls) await Bun.sleep(20)
  }

  /** One program does the work, and its database goes away for so long while something is on its way to a system. The program, which goes on with it afterwards. */
  async withoutDatabase(ms: number, work: () => Array<Promise<unknown>>): Promise<OwnProcess> {
    const { DB_URL, DB_OWNER_URL } = this.t.env as Record<string, string>
    await this.stopAll()
    const way = await cable(DB_URL!)
    this.ways.push(way)
    Object.assign(this.t.env, { DB_URL: way.through(DB_URL!), DB_OWNER_URL: way.through(DB_OWNER_URL!) })
    const program = await this.start().finally(() => Object.assign(this.t.env, { DB_URL, DB_OWNER_URL }))
    const asked = work()
    for (const last = Date.now() + 20_000; !this.line.isBusy() && Date.now() < last; ) await Bun.sleep(5)
    way.cut()
    await Bun.sleep(ms)
    way.mend()
    await Promise.all(asked)
    return program
  }

  /** `done`, or what is wrong, of the run with each title: after all of them are over, or so much later. */
  async whenOver(titles: readonly string[], withinMs = 90_000): Promise<Record<string, string>> {
    const isOver = (state: string | undefined) => state !== undefined && !['queued', 'running', 'waiting'].includes(state)
    for (const last = Date.now() + withinMs; ; await Bun.sleep(300)) {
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
