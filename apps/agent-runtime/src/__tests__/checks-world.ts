/** An installation whose areas have ready connections to the made-up systems, for "Check everything" (RDY-3): what a page asks, and what stands over there afterwards. */
import type { CheckerParts } from '@nexgile/agent-runtime/connection-checks'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { between } from '../../../../infra/dev/connection-copies/between.ts'
import { COPIES } from '../../../../infra/dev/connection-copies/accounts.ts'
import { marksIn } from '../../../../infra/dev/connection-copies/marks.ts'
import type { Program, ProgramOptions } from '../program.ts'
import { type OwnProcess, startProcess } from './own-process.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

export class ChecksWorld {
  apps!: FakeApps
  /** Between the program and the copies: it counts, and does something at one request. */
  way!: ReturnType<typeof between>
  t!: TestInstallation
  program!: Program
  ada!: TestCaller
  given: Record<string, Record<string, string>> = {}
  private env: Record<string, string> = {}
  private text = ''

  /** In `finance`, which is there for tests, stands each copy under its name. `more`: other lines there, by the name of the connection. The area `sales` has the first copy, for real work. */
  static async open(copies: readonly string[], { more = () => ({}), options = {} }: { more?: (line: (copy: string, settings?: object, about?: object) => string, direct: { made_up: string }) => Record<string, string>; options?: ProgramOptions } = {}): Promise<ChecksWorld> {
    const world = new ChecksWorld()
    world.apps = await startFakeApps({ port: 0 })
    // what a system takes in a minute is tried elsewhere
    world.apps.limits(false)
    world.way = between(world.apps.url)
    for (const copy of copies) await world.prepare(copy)
    const line = (copy: string, settings: object = {}, about: object = { test: true }) => {
      const { system = copy, sign_in = 'key', fields = {} } = COPIES[copy]!
      return JSON.stringify({ kind: 'app', settings: { app: system, sign_in, made_up: world.way.url, per_second: 1_000, ...(Object.keys(fields).length > 0 && { fields }), ...settings }, secret: { env: world.envOf(copy) }, ...about })
    }
    const lines = Object.entries({ ...Object.fromEntries(copies.map((copy) => [copy, line(copy)])), ...more(line, { made_up: world.apps.url }) }).map(([name, text]) => `      ${name}: ${text}\n`).join('')
    world.t = await createInstallation((text) => (world.text = text
      .replace(/^( {2}finance:\n)/m, `$1    forTests: true\n    features: [connections]\n    connections:\n${lines}`)
      .replace(/^( {2}sales:\n)/m, `$1    features: [connections]\n    connections: { ${copies[0]}: ${line(copies[0]!)} }\n`)))
    world.program = await world.start(options)
    world.ada = await addPerson(world.program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
    return world
  }
  private envOf = (copy: string): string => `KEY_${copy.replaceAll('-', '_').toUpperCase()}`
  private async prepare(copy: string): Promise<void> {
    const { before, token, finds, secret, given = {} } = COPIES[copy]!
    await before?.(this.apps)
    this.env[this.envOf(copy)] = (await token?.(this.apps)) ?? secret
    this.given[copy] = { ...given, ...(await finds?.(this.apps)) }
  }
  /** Another program of the same installation. */
  start(options: ProgramOptions = {}): Promise<Program> {
    return this.t.start({ ...options, env: { ...this.t.env, ...this.env } })
  }
  /** The same as a process of its own, which a test can kill. */
  ownProcess(): Promise<OwnProcess> {
    return startProcess({ env: { ...this.t.env, ...this.env }, folder: this.t.folder }, this.text)
  }
  async drop(): Promise<void> {
    await this.t?.drop()
    await this.way?.stop()
    await this.apps?.stop()
  }

  secretOf = (copy: string): string => this.env[this.envOf(copy)]!
  path = (connection: string, area = 'finance') => `/api/v1/areas/${area}/connections/${connection}/check`
  ask = (method: string, connection: string, more = '', body?: unknown, { by = this.ada, area = 'finance', program = this.program }: { by?: TestCaller; area?: string; program?: Program } = {}) => call(program, by, method, `${this.path(connection, area)}${more}`, body)
  async account(connection: string, more = {}): Promise<string> {
    const { status, body } = await this.ask('POST', connection, '/account', undefined, more)
    if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`)
    return body.name
  }
  async begin(connection: string, body: { what?: string; lasts?: boolean; given?: object; account?: string | null; id?: string } = {}, more: Parameters<ChecksWorld['ask']>[4] = {}): Promise<{ id: string; status: number; body: any }> {
    const { what = 'changes', id = crypto.randomUUID(), ...rest } = body
    const { status, body: answer } = await this.ask('POST', connection, '', { id, what, ...(what === 'changes' && { account: await this.account(connection, more) }), ...rest }, more)
    return { id, status, body: answer }
  }
  async look(connection: string, more = {}): Promise<any> {
    return (await this.ask('GET', connection, '', undefined, more)).body
  }
  /** Until nothing is done any more. */
  async over(connection: string, withinMs = 60_000, more = {}): Promise<any> {
    let last: any
    await until(`the check of ${connection} is over`, async () => ((last = (await this.look(connection, more)).last), last !== null && !['open', 'leaving'].includes(last.state)), withinMs)
    return last
  }
  async whole(connection: string, body: Parameters<ChecksWorld['begin']>[1] = {}, more: Parameters<ChecksWorld['ask']>[4] = {}): Promise<any> {
    const { status, body: said } = await this.begin(connection, body, more)
    if (status !== 200) throw new Error(`${status} ${JSON.stringify(said)}`)
    return this.over(connection, 60_000, more)
  }
  marks = (copy: string): string[] => marksIn(this.apps, copy)
  /** All that the program has kept, and all that it has written down. */
  async kept(): Promise<string> {
    const tables = (await this.t.owner`select tablename as name from pg_tables where schemaname = 'public'`) as Array<{ name: string }>
    const rows = await Promise.all(tables.map(({ name }) => this.t.owner.unsafe(`select * from "${name}"`)))
    return JSON.stringify([rows, this.t.lines])
  }
}
export type Times = Pick<CheckerParts, 'heldMs' | 'copyOf'>
