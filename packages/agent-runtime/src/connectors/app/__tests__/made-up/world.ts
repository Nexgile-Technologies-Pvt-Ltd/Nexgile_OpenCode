/** One connection to a made-up system, and what a test does with it. */
import { afterAll, beforeAll, beforeEach, expect } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import type { AskForStart, FoundWrite, JsonObject, ToolOutcome } from '../../../../contracts/index.ts'
import { NO_PAUSES } from '../../../http/__tests__/paces-world.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'

export const MINUTE = 60_000
export const START = new Date('2027-03-31T09:00:00Z')
/** As fast as the settings allow: the made-up systems have limits of their own. */
const PER_SECOND = 1_000

type Service = Parameters<FakeApps['state']>[0]
type OnTheWay = (call: [method: string, address: URL, init: RequestInit], send: () => Promise<Response>) => Promise<Response>
export interface World {
  app: string
  service: Service
  /** How a person signs in, where the system has no key. The secret is the access that this leads to. */
  signIn?: JsonObject | 'none'
  /** The secret of a person. */
  secretOf(person: string): string | null
  /** Who asks when a test names nobody. */
  person: string
  /** One for all, or for a system where the settings name whoever signs in, by the person. */
  fields?: Record<string, string> | ((person: string) => Record<string, string>)
  /** What only a call says that changes something, when a question goes the same way. */
  changesSay?: string
  /** What an administrator has allowed, for an action that needs it. */
  only?: Record<string, Record<string, string[]>>
}

export function madeUpWorld({ app: id, service, signIn, secretOf, person, fields, changesSay, only }: World) {
  const app = APPS[id]!
  let apps: FakeApps
  let time = START
  let count = 0
  let connector: AppConnector
  const kept = new Map<string, JsonObject>()
  let onTheWay: OnTheWay = (_, send) => send()
  const sent = ((address: string, init: RequestInit = {}) => onTheWay([init.method ?? 'GET', new URL(address), init], () => fetch(address, init))) as unknown as typeof fetch
  const connect = (sign_in: JsonObject | 'key' | 'none', secret: string | null, who = person): void => void (connector = createAppConnector({ paces: NO_PAUSES, now: () => time, fetch: sent, zoneOf: async () => 'Europe/Berlin', connectionOf: async () => ({ settings: { app: id, sign_in, made_up: apps.url, per_second: PER_SECOND, ...(fields && { fields: typeof fields === 'function' ? fields(who) : fields }), ...(only && { only }), ...(Object.values(app.actions).some((one) => one.when_named) && { actions: Object.keys(app.actions), starts: Object.keys(app.starts ?? {}) }) }, secret }) }))
  const as = (who: string) => connect(signIn ?? 'key', secretOf(who), who)
  beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
  afterAll(() => apps.stop())
  beforeEach(() => {
    time = START
    apps.reset()
    apps.clearFaults()
    kept.clear()
    onTheWay = (_, send) => send()
    as(person)
  })

  /** The same call again is the same attempt, with what it has written down. */
  const call = (action: string, input: JsonObject, { limit, ...more }: JsonObject & { limit?: number } = {}) => {
    const { changes, version } = app.actions[action]!
    const attemptId = changes ? attemptOf(++count, time) : null
    return {
      areaId: 'office', connection: 'mine', operation: { app: id, action, version, ...(limit !== undefined && { limit }) }, input, outputSchema: null, forPerson: null, attemptId, key: null, expectVersion: null, timeoutMs: 20_000,
      ...(attemptId && { memory: { get known() { return kept.get(attemptId) ?? null }, write: async (value: JsonObject) => void kept.set(attemptId, value) } }), ...more,
    } as never
  }
  const write = (action: string, input: JsonObject, more: JsonObject = {}): Promise<ToolOutcome> => connector.write(call(action, input, more))
  const answered = async (action: string, input: JsonObject, more: JsonObject & { limit?: number } = {}) => {
    const outcome = await connector.read(call(action, input, more))
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome
  }
  const good = async (action: string, input: JsonObject, more: JsonObject = {}) => {
    const outcome = await write(action, input, more)
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome
  }
  const held = (found: ToolOutcome, words: string | RegExp, code: string) => {
    expect(found).toMatchObject({ code })
    expect((found as { message: string }).message).toMatch(words)
    expect(found.kind).toMatch(/^(refused|not_sent)$/)
  }
  /** How long ago the last question about something new was asked, and what came. */
  const happened = (start: string, chosen: JsonObject, minutes = 10) => {
    const { version } = app.starts![start]!
    return connector.happened({ areaId: 'office', connection: 'mine', app: id, start, version, chosen, since: new Date(time.getTime() - minutes * MINUTE), until: time, limit: 100, timeoutMs: 20_000 } as unknown as AskForStart)
  }
  /** Several changes of one run: each sees what the others have written down, and has a memory of its own. */
  function inOneRun() {
    const written: Array<JsonObject | null> = []
    return (action: string, input: JsonObject, again?: number) => {
      const place = again ?? written.push(null) - 1
      const memory = { get known() { return written[place] ?? null }, write: async (value: JsonObject) => void (written[place] = JSON.parse(JSON.stringify(value))), inRun: async () => ({ turn: { isOurs: () => true, end: async () => {} }, written: written.filter((one, index): one is JsonObject => one !== null && index !== place) }) }
      return write(action, input, { memory: memory as unknown as JsonObject })
    }
  }
  return {
    get apps() { return apps },
    get connector() { return connector },
    get time() { return time },
    as, call, write, answered, good, happened, inOneRun,
    later: (ms: number) => { time = new Date(time.getTime() + ms) },
    /** What happens to a call between here and the system. */
    onTheWay: (what: OnTheWay) => { onTheWay = what },
    /** The answers of these addresses come otherwise. */
    instead(of: RegExp, change: (body: any) => unknown) {
      onTheWay = async ([, { pathname }], send) => {
        const answer = await send()
        return of.test(pathname) ? Response.json(change(await answer.json().catch(() => null)), { status: answer.status }) : answer
      }
    },
    read: async <T = any>(action: string, input: JsonObject, more: JsonObject & { limit?: number } = {}): Promise<T> => (await answered(action, input, more)).output as T,
    done: async (action: string, input: JsonObject, more: JsonObject = {}): Promise<any> => (await good(action, input, more)).output,
    /** A question that is refused, and nobody was asked in vain. */
    notRead: async (action: string, input: JsonObject, words: string | RegExp, code = 'bad_input') => held(await connector.read(call(action, input)), words, code),
    /** A change that is refused, with nothing changed. */
    async notDone(action: string, input: JsonObject, words: string | RegExp, code = 'bad_input', more: JsonObject = {}) {
      // which rights were asked for, and how often, is a note of the copy about its callers, and no change over there
      const there = () => JSON.stringify({ ...apps.state(service), rights_used: null, calls_today: null })
      const before = there()
      held(await write(action, input, more), words, code)
      expect(there()).toBe(before)
    },
    /** The answer of a change is lost. What the system says about it afterwards, and the call itself. */
    async lost(action: string, input: JsonObject, fault: JsonObject = {}, more: JsonObject = {}): Promise<{ found: FoundWrite; again(): Promise<FoundWrite> }> {
      apps.fault({ fault: 'lost_answer', service, ...(changesSay && { says: changesSay }), ...fault })
      const wants = call(action, input, more)
      expect((await connector.write(wants)).kind).toBe('not_known')
      const again = async () => (await connector.findWrite!(wants))!
      return { found: await again(), again }
    },
    /** As a run does it: after an end that nobody knows, it looks, and sends again only when it was not done. */
    async untilDone(wants: ReturnType<typeof call>, step = 20_000): Promise<{ outcome: any; sent: number; looks: string[] }> {
      const looks: string[] = []
      for (let sent = 1; sent < 30; sent++) {
        const outcome: any = await connector.write(wants)
        if (outcome.kind === 'done') return { outcome, sent, looks }
        if (outcome.kind !== 'not_known') throw new Error(JSON.stringify(outcome))
        for (;;) {
          const found: any = await connector.findWrite!(wants).catch((error: Error) => ({ kind: error.constructor.name }))
          looks.push(found?.kind ?? 'no look')
          // nothing to look for: the same call can be sent again
          if (found === null) break
          if (found.kind === 'found' || found.kind === 'done') return { outcome: { ...found, kind: 'done' }, sent, looks }
          if (found.kind === 'not_found' || looks.length > 60) break
          time = new Date(time.getTime() + step)
        }
      }
      throw new Error('It never ended')
    },
    /** What the person sees who has to say yes. */
    async shown(action: string, input: JsonObject): Promise<any> {
      const outcome: any = await connector.shows!(call(action, input))
      if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
      return outcome.output
    },
    /** What the start gives for the last minutes. */
    async entries(start: string, chosen: JsonObject = {}, minutes = 10): Promise<any[]> {
      const outcome = await happened(start, chosen, minutes)
      if (!outcome.ok) throw new Error(JSON.stringify(outcome))
      return outcome.entries.map(({ output }) => output)
    },
    state: () => apps.state(service) as any,
    /** From now on the connection has this key. */
    withKey: (key: string) => connect('key', key),
    /** From now on the connection signs in as a program of the company. */
    asProgram: (client_id: string, secret: string) => connect({ program: { client_id } }, secret),
    /** The same with a certificate, as one account. */
    withCertificate: (client_id: string, user: string, key: string) => connect({ certificate: { client_id, user } }, key),
  }
}
