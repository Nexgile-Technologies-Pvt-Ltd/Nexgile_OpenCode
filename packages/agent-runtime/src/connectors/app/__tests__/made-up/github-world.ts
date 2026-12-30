/** What the tests of the parts of GitHub have in common: its made-up copy, a connector for a person, and short words for a call and what came of it. */
import { afterAll, beforeAll, beforeEach, expect } from 'bun:test'
import { createHash } from 'node:crypto'
import { APPS } from '@nexgile/agent-connectors/all'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { DEV_GITHUB_SERVER, type FakeApps, githubToken, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../../contracts/index.ts'
import type { AskedForStart } from '../../../../contracts/index.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'
import { type Line, lineTo } from './line.ts'

export const SHOP = 'acme/shop'
export const START = new Date('2027-03-31T09:00:00Z')
/**
 * Against which GitHub the tests run. `github-own-server.test.ts` lets them run once more against a server of the company: nobody of them hears another address,
 * because everything that is asked and answered is written here as github.com has it.
 */
export const running: { on: 'github' | 'github_enterprise_server' } = { on: 'github' }
const ADDRESSES = [
  ['github.acme.example/api/graphql', 'api.github.com/graphql'], ['github.acme.example/api/v3', 'api.github.com'], ['github.acme.example/api/uploads', 'uploads.github.com'],
  ['media.github.acme.example', 'release-assets.githubusercontent.com'], ['storage.acme.example:9000', 'productionresultssa0.blob.core.windows.net'], ['github.acme.example', 'github.com'],
] as const
const asCloud = (text: string): string => ADDRESSES.reduce((all, [own, cloud]) => all.replaceAll(own, cloud), text)
const asOwn = (text: string): string => ADDRESSES.reduceRight((all, [own, cloud]) => all.replace(new RegExp(`(?<![\\w.-])${cloud.replaceAll('.', '\\.')}`, 'g'), own), text)
const inAll = <T>(value: T, change: (text: string) => string): T => {
  if (typeof value === 'string') return change(value) as T
  if (Array.isArray(value)) return value.map((one) => inAll(one, change)) as T
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype ? (Object.fromEntries(Object.entries(value).map(([name, one]) => [name, inAll(one, change)])) as T) : value
}
/** The made-up services, with the server of the company in the place of github.com. */
const withServer = (apps: FakeApps): FakeApps => new Proxy(apps, {
  get(all, name) {
    if (name === 'fault') return (order: Parameters<FakeApps['fault']>[0]) => all.fault({ ...order, ...(order.service === 'github' && { service: 'github_enterprise_server' }) })
    if (name === 'calls') return all.log.filter((one) => one.way === 'call').map((one) => one.what)
    if (name === 'log') return all.log.map((one) => ({ ...one, what: asCloud(one.what) }))
    if (name === 'do') return (service: string, command: string, input: JsonObject) => all.do((service === 'github' ? 'github_enterprise_server' : service) as 'github', command, input)
    if (name === 'state') return (service: string) => inAll(all.state((service === 'github' ? 'github_enterprise_server' : service) as 'github'), asCloud)
    const one = Reflect.get(all, name, all) as unknown
    return typeof one === 'function' ? one.bind(all) : one
  },
})

/** A connector that hears and says the addresses of github.com, and works at the server of the company. */
const atServer = (connector: AppConnector): AppConnector => new Proxy(connector, {
  get(all, name) {
    const one = Reflect.get(all, name, all) as unknown
    if (typeof one !== 'function') return one
    return (asked: JsonObject, ...more: unknown[]) => {
      const own = typeof asked === 'object' && asked !== null ? Object.assign({}, asked, asked.input !== undefined && { input: inAll(asked.input, asOwn) }) : asked
      const answer = (one as (...all: unknown[]) => unknown).call(all, own, ...more)
      return answer instanceof Promise ? answer.then((found) => inAll(found, asCloud)) : inAll(answer, asCloud)
    }
  },
})
/** What is another one at a server of the company. Everything else of the tests is the same. */
export const place = () => {
  const isOwn = running.on === 'github_enterprise_server'
  return {
    isOwn, service: running.on, token: (person: string) => githubToken(person, isOwn), fields: (isOwn ? DEV_GITHUB_SERVER : {}) as Record<string, string>,
    apps: async (now: () => Date): Promise<FakeApps> => {
      const apps = await startFakeApps({ port: 0, now })
      return isOwn ? withServer(apps) : apps
    },
    connector: (parts: Parameters<typeof createAppConnector>[0]): AppConnector => (isOwn ? atServer(createAppConnector(parts)) : createAppConnector(parts)),
    address: (path: string): string => (isOwn ? asOwn(path) : path),
  }
}

type More = Partial<ToolCall> & { version?: string; limit?: number }

export class AtGithub {
  apps!: FakeApps
  connector!: AppConnector
  /** What the settings of the connection say: in which branches an agent writes. */
  fields: Record<string, string> = {}
  time = START
  private count = 0
  private readonly kept = new Map<string, JsonObject>()
  private readonly place = place()

  constructor() {
    beforeAll(async () => { this.apps = await this.place.apps(() => this.time) })
    afterAll(() => this.apps.stop())
    beforeEach(() => {
      this.time = START
      this.fields = {}
      this.apps.reset()
      this.seen = 0
      this.be('eddie')
    })
  }
  /** Whose account the connection has from now on, and where it finds GitHub. A server of the company needs a storage beside it, or its settings say none. */
  be(person: string, url = this.apps.url, { storage = this.place.fields.storage }: { storage?: string | null } = {}): void {
    const { storage: _, ...server } = this.place.fields
    const secret = this.place.token(person)
    this.connector = this.place.connector({ now: () => this.time, connectionOf: async () => ({ settings: { app: 'github', sign_in: 'key', made_up: url, fields: { ...this.fields, ...server, ...(storage && { storage }) }, per_second: 1_000 }, secret }) })
  }
  later(ms: number): void { this.time = new Date(this.time.getTime() + ms) }
  do(command: string, input: JsonObject): Promise<any> { return this.apps.do('github', command, input) }
  /** What GitHub says to somebody who asks it without a connector. */
  direct(path: string, how: { method?: string; body?: JsonObject; person?: string } = {}): Promise<Response> {
    return fetch(`${this.apps.url}/${this.place.address(`api.github.com${path}`)}`, { method: how.method ?? 'GET', headers: { authorization: `Bearer ${this.place.token(how.person ?? 'eddie')}`, 'user-agent': 'test' }, ...(how.body && { body: JSON.stringify(how.body) }) })
  }
  state(): any { return this.apps.state('github') }
  /** Everything that somebody could have changed over there. */
  everything(): string {
    const { issues, commits, branches, releases, runs, about, discussions, projects, changes } = this.state()
    return JSON.stringify([issues, commits, branches, releases, runs, about, discussions, projects, changes])
  }
  /** How often GitHub was asked since the last time. */
  asked(): string[] {
    const all = this.apps.log.filter((one) => one.way === 'call').map((one) => one.what)
    const fresh = all.slice(this.seen)
    this.seen = all.length
    return fresh
  }
  private seen = 0

  call(action: string, input: JsonObject, { version, limit, ...more }: More = {}): ToolCall {
    const known = APPS.github!.actions[action]!
    const attemptId = known.changes ? attemptOf(++this.count, this.time) : null
    const { kept } = this
    return {
      areaId: 'office', connection: 'mine', operation: { app: 'github', action, version: version ?? known.version, ...(limit !== undefined && { limit }) }, input, outputSchema: null, forPerson: null, attemptId, key: null, expectVersion: null, timeoutMs: 20_000,
      ...(attemptId && { memory: { get known() { return kept.get(attemptId) ?? null }, write: async (value: JsonObject) => void kept.set(attemptId, value) } }), ...more,
    } as never
  }
  tried(action: string, input: JsonObject, more?: More): Promise<ToolOutcome> {
    const call = this.call(action, input, more)
    return call.attemptId ? this.connector.write(call) : this.connector.read(call)
  }
  async answered(action: string, input: JsonObject, more?: More): Promise<Extract<ToolOutcome, { kind: 'done' }>> {
    const outcome = await this.tried(action, input, more)
    if (outcome.kind !== 'done') throw new Error(`${action}: ${JSON.stringify(outcome)}`)
    return outcome
  }
  async done<T = any>(action: string, input: JsonObject, more?: More): Promise<T> { return (await this.answered(action, input, more)).output as T }
  /** It is refused with these words, and nothing over there is another one. */
  async refused(action: string, input: JsonObject, words: string | RegExp, code = 'bad_input', more?: More): Promise<void> {
    const before = this.everything()
    const outcome = await this.tried(action, input, more)
    expect(outcome).toMatchObject({ code })
    expect((outcome as { message: string }).message).toMatch(words)
    expect(outcome.kind).toMatch(/^(refused|not_sent)$/)
    expect(this.everything()).toBe(before)
  }
  /** The answer of this change is lost on its way, and then GitHub is asked whether it has happened. */
  async lost(action: string, input: JsonObject, method: string, path = '/repos/'): Promise<any> {
    // a question in GraphQL goes to the same address, and only a change says so
    await this.apps.fault({ fault: 'lost_answer', service: 'github', method, path, ...(path === '/graphql' && { says: 'mutation' }) })
    const call = this.call(action, input)
    expect((await this.connector.write(call)).kind).toBe('not_known')
    return this.connector.findWrite!(call)
  }
  /** Something happens between two calls of the same action. */
  async between(when: Parameters<typeof lineTo>[1], run: () => Promise<void>, person = 'eddie'): Promise<void> {
    const line: Line = await lineTo(this.apps.url, (asked) => when(this.place.isOwn ? { ...asked, path: asCloud(asked.path) } : asked))
    try {
      this.be(person, line.url)
      await run()
    } finally {
      await line.stop()
      this.be(person)
    }
  }
  /** What a start hears of, in the hour after `START` when nobody says another time. */
  async started(start: string, chosen: JsonObject = {}, { since = START, until = new Date(START.getTime() + 60 * 60_000) }: { since?: Date; until?: Date } = {}): Promise<AskedForStart & { ok: true }> {
    const found = await this.connector.happened({ areaId: 'office', connection: 'mine', app: 'github', start, version: '1', chosen: { repo: SHOP, ...chosen }, since, until } as never)
    if (!found.ok) throw new Error(`${start}: ${JSON.stringify(found)}`)
    return found
  }
  /** Only what the workflow would get. */
  async heard(start: string, chosen?: JsonObject, between?: { since?: Date; until?: Date }): Promise<any[]> { return (await this.started(start, chosen, between)).entries.map(({ output }) => output) }
  /** What stands in a file of a branch. Null: there is none. */
  async file(path: string, branch: string): Promise<string | null> {
    const outcome = await this.connector.read(this.call('read-file', { repo: SHOP, path, branch }))
    return outcome.kind === 'done' ? (outcome.output as { text: string }).text : null
  }
}
/** Files of the case, by the names with which an input names them. */
export const filesOf = (all: Record<string, Uint8Array>): Pick<ToolCall, 'files'> => ({
  files: new Map(Object.entries(all).map(([id, bytes]) => [id, { id, name: id, mediaType: 'application/octet-stream', size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'), read: () => (async function* () { yield bytes })() }])),
}) as never
