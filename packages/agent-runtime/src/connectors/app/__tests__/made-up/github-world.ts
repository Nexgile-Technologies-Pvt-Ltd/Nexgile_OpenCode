/** What the tests of the parts of GitHub have in common: its made-up copy, a connector for a person, and short words for a call and what came of it. */
import { afterAll, beforeAll, beforeEach, expect } from 'bun:test'
import { createHash } from 'node:crypto'
import { APPS } from '@nexgile/agent-connectors/all'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { type FakeApps, githubToken, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../../contracts/index.ts'
import type { AskedForStart } from '../../../../contracts/index.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'
import { type Line, lineTo } from './line.ts'

export const SHOP = 'acme/shop'
export const START = new Date('2027-03-31T09:00:00Z')
type More = Partial<ToolCall> & { version?: string; limit?: number }

export class AtGithub {
  apps!: FakeApps
  connector!: AppConnector
  /** What the settings of the connection say: in which branches an agent writes. */
  fields: Record<string, string> = {}
  time = START
  private count = 0
  private readonly kept = new Map<string, JsonObject>()

  constructor() {
    beforeAll(async () => { this.apps = await startFakeApps({ port: 0, now: () => this.time }) })
    afterAll(() => this.apps.stop())
    beforeEach(() => {
      this.time = START
      this.fields = {}
      this.apps.reset()
      this.seen = 0
      this.be('eddie')
    })
  }
  /** Whose account the connection has from now on, and where it finds GitHub. */
  be(person: string, url = this.apps.url): void {
    const secret = githubToken(person)
    this.connector = createAppConnector({ now: () => this.time, connectionOf: async () => ({ settings: { app: 'github', sign_in: 'key', made_up: url, fields: this.fields, per_second: 1_000 }, secret }) })
  }
  later(ms: number): void { this.time = new Date(this.time.getTime() + ms) }
  do(command: string, input: JsonObject): Promise<any> { return this.apps.do('github', command, input) }
  /** What GitHub says to somebody who asks it without a connector. */
  direct(path: string, how: { method?: string; body?: JsonObject; person?: string } = {}): Promise<Response> {
    return fetch(`${this.apps.url}/api.github.com${path}`, { method: how.method ?? 'GET', headers: { authorization: `Bearer ${githubToken(how.person ?? 'eddie')}`, 'user-agent': 'test' }, ...(how.body && { body: JSON.stringify(how.body) }) })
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
    const line: Line = await lineTo(this.apps.url, when)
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
