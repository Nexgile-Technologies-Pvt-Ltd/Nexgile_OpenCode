/** The ready connection for Google Workspace at its made-up copy, with a clock that a test moves, files of a case, and what an action has written down. */
import { afterAll, beforeAll, beforeEach } from 'bun:test'
import { createHash } from 'node:crypto'
import { APPS } from '@nexgile/agent-connectors/all'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { googleOf, scopeOf } from '../../../../../../../infra/dev/__tests__/fake-apps/google-help.ts'
import { type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import type { Json, JsonObject, SentFile, ToolCall, ToolOutcome } from '../../../../contracts/index.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'

export const [MIA, EDDIE, ADAM, GROUP] = ['member@acme.test', 'editor@acme.test', 'admin@acme.test', 'accounting@fabrikam.test'] as const
export const APP = 'google-workspace'
/** A Monday. In the next night but five the clocks of Europe go forward. */
export const START = new Date('2027-03-22T09:00:00Z')

type More = Partial<ToolCall> & { known?: JsonObject | null }
type Done = Extract<ToolOutcome, { kind: 'done' }> & { written: JsonObject | null }
type Asked = [method: string, url: URL, init: RequestInit]
/** What a test does with a request on its way: lose it, lose its answer, or do something before it. */
type OnTheWay = (asked: Asked, send: () => Promise<Response>) => Promise<Response>

export function googleWorld(app: AppDescription = APPS[APP]!) {
  let apps: FakeApps
  let time = START
  let secret = ''
  let count = 0
  let connector: AppConnector
  let onTheWay: OnTheWay = (_, send) => send()
  /** The settings of the connection, beside its sign-in. */
  const settings: JsonObject = {}
  const asked: string[] = []
  const files = new Map<string, SentFile>()

  const sent = (async (address: string, init: RequestInit = {}) => {
    const url = new URL(address)
    const method = init.method ?? 'GET'
    // the sign-in has tests of its own
    if (url.pathname.endsWith('/token')) return fetch(address, init)
    asked.push(`${method} ${url.pathname}`)
    return onTheWay([method, url, init], () => fetch(address, init))
  }) as unknown as typeof fetch

  beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
  afterAll(() => apps.stop())
  const fresh = async () => {
    time = START
    onTheWay = (_, send) => send()
    apps.reset()
    files.clear()
    for (const name of Object.keys(settings)) delete settings[name]
    asked.length = 0
    await apps.do('google', 'service_account', { delegated_scopes: Object.keys(app.rights) })
    secret = JSON.stringify(await world.google.newKey())
    connector = connect({ service_account: { acts_for: [MIA, EDDIE, ADAM] } }, () => secret)
  }
  beforeEach(fresh)
  const connect = (sign_in: Json, secretOf: () => string, scope: string | null = null): AppConnector => createAppConnector({
    apps: { [APP]: app }, now: () => time, fetch: sent, connectionOf: async () => ({ settings: { app: APP, sign_in, made_up: apps.url, ...settings }, secret: secretOf(), scope }),
  })

  const callOf = (action: string, input: JsonObject, { known, ...more }: More = {}): { call: ToolCall; written: () => JsonObject | null } => {
    const { changes, repeat, version } = app.actions[action]!
    let kept = known ?? null
    return {
      written: () => kept,
      call: {
        areaId: 'office', connection: 'desk', operation: { app: APP, action, version }, input, outputSchema: null, forPerson: null, attemptId: changes ? attemptOf(++count, time) : null,
        key: repeat === 'key' ? `run-${count}/one` : null, expectVersion: null, timeoutMs: 30_000, files, memory: { known: kept, write: async (value) => { kept = value } }, ...more,
      },
    }
  }

  const world = {
    google: googleOf(() => apps, () => time.getTime()),
    settings, asked, connect, callOf,
    get apps() { return apps },
    get connector() { return connector },
    /** Somebody else signs in, or the same with fewer rights: `drive.readonly`. */
    async signIn(who: string, ...scopes: string[]) {
      const token = await world.google.asPerson(who, 'openid', 'userinfo.email', ...scopes)
      connector = connect({ area: { client_id: 'nexgile' } }, () => token, scopes.map(scopeOf).join(' '))
    },
    state: () => apps.state('google') as any,
    tell: (command: string, fields: JsonObject) => apps.do('google', command, fields) as Promise<any>,
    now: () => time,
    later(ms: number) { time = new Date(time.getTime() + ms) },
    onTheWay(what: OnTheWay) { onTheWay = what },
    file(name: string, bytes: string | Uint8Array, mediaType = 'application/pdf'): string {
      const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes
      const id = `f-${files.size + 1}`
      files.set(id, { id, name, mediaType, size: data.length, digest: createHash('sha256').update(data).digest('hex'), async *read() { for (let at = 0; at < data.length; at += 65_536) yield data.subarray(at, at + 65_536) } })
      return id
    },
    async ask(action: string, input: JsonObject = {}, more: More = {}): Promise<ToolOutcome & { written: JsonObject | null }> {
      const { call, written } = callOf(action, input, more)
      const outcome = await (app.actions[action]!.changes ? connector.write(call) : connector.read(call))
      return { ...outcome, written: written() }
    },
    async done(action: string, input: JsonObject = {}, more: More = {}): Promise<Done> {
      const outcome = await world.ask(action, input, more)
      if (outcome.kind !== 'done') throw new Error(`"${action}" should be done: ${JSON.stringify(outcome)}`)
      return outcome as Done
    },
    /**
     * Does an action many times. Each time the line breaks for good at another of its requests, before it arrives or after it was done, and then the
     * same action is asked for once more with the same key, as the gateway does it. `check` looks what is there in the end.
     */
    async broken(action: string, setUp: () => Promise<JsonObject>, check: (output: any, where: string) => Promise<void> | void): Promise<number> {
      let runs = 0
      for (const isDone of [false, true]) {
        for (let at = 0; ; at++) {
          const kept = { ...settings }
          await fresh()
          Object.assign(settings, kept)
          const { call, written } = callOf(action, await setUp())
          let [passed, isBroken] = [0, false]
          onTheWay = async (_, send) => {
            if (!isBroken && passed++ < at) return send()
            if (!isBroken && isDone) await send()
            isBroken = true
            throw new TypeError('The line broke.')
          }
          const first = await connector.write(call)
          onTheWay = (_, send) => send()
          if (!isBroken) break
          runs++
          const where = `${action}, request ${at + 1}, ${isDone ? 'its answer is lost' : 'it never arrives'}`
          if (first.kind === 'refused' || first.kind === 'done') throw new Error(`${where}: ${JSON.stringify(first)}`)
          const second = await connector.write({ ...call, memory: { ...call.memory!, known: written() } })
          if (second.kind !== 'done') throw new Error(`${where}: ${JSON.stringify(second)}`)
          await check(second.output, where)
        }
      }
      if (runs === 0) throw new Error(`"${action}" asked for nothing.`)
      return runs
    },
    /** What an action gives. */
    out: async (action: string, input: JsonObject = {}, more: More = {}): Promise<any> => (await world.done(action, input, more)).output,
  }
  return world
}
