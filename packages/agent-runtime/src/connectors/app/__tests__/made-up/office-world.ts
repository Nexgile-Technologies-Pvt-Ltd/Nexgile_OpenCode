/** The ready connection for an office suite at its made-up copy, with a clock that a test moves, files of a case, and what an action has written down. */
import { afterAll, beforeAll, beforeEach, expect } from 'bun:test'
import { createHash } from 'node:crypto'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { isBusy, type Json, type JsonObject, type SentFile, type ToolCall, type ToolOutcome } from '../../../../contracts/index.ts'
import { type AppConnector, type AppConnectorOptions, createAppConnector } from '../../index.ts'

/** A Monday. In the next night but five the clocks of Europe go forward. */
export const START = new Date('2027-03-22T09:00:00Z')

/** A question that goes as a POST. */
const ONLY_ASKS = /(?:create|close)Session$|\/search\/query$|clientPeoplePicker/

type More = Partial<ToolCall> & { known?: JsonObject | null }
type Done = Extract<ToolOutcome, { kind: 'done' }> & { written: JsonObject | null }
type Asked = [method: string, url: URL, init: RequestInit]
/** What a test does with a request on its way: lose it, lose its answer, or do something before it. */
type OnTheWay = (asked: Asked, send: () => Promise<Response>) => Promise<Response>

/** `connected`: signs in at the made-up copy, which has just forgotten everything. `isChange`: for a system where every question is a POST too. */
export function officeWorld(app: AppDescription, connected: () => Promise<AppConnector>, code: Pick<AppConnectorOptions, 'functions'> = {}, isChange = ([method]: Asked): boolean => method !== 'GET') {
  let apps: FakeApps
  let time = START
  let count = 0
  let connector: AppConnector
  /** Where the events of the connection go, and what they bring. Null: nobody has given a secret for them. */
  let events: { address: string; secret: string } | null = null
  let signedIn: Json = null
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
    events = null
    onTheWay = (_, send) => send()
    apps.reset()
    files.clear()
    for (const name of Object.keys(settings)) delete settings[name]
    asked.length = 0
    connector = await connected()
  }
  beforeEach(fresh)
  /** `tokenFor`: the token of the same account for another interface of the vendor. */
  const connect = (sign_in: Json, secretOf: () => string, scope: string | null = null, tokenFor?: (scope: string) => Promise<string>): AppConnector => {
    signedIn = sign_in
    return createAppConnector({
      ...code, apps: { [app.id]: app }, now: () => time, fetch: sent, zoneOf: async () => 'Europe/Berlin', eventsOf: async () => events, connectionOf: async () => ({ settings: { app: app.id, sign_in, made_up: apps.url, ...settings }, secret: secretOf(), scope, ...(tokenFor && { tokenFor }) }),
    })
  }

  const callOf = (action: string, input: JsonObject, { known, ...more }: More = {}): { call: ToolCall; written: () => JsonObject | null } => {
    const { changes, repeat, version } = app.actions[action]!
    let kept = known ?? null
    return {
      written: () => kept,
      call: {
        areaId: 'office', connection: 'desk', operation: { app: app.id, action, version }, input, outputSchema: null, forPerson: null, attemptId: changes ? attemptOf(++count, time) : null,
        key: repeat === 'key' ? `run-${count}/one` : null, expectVersion: null, timeoutMs: 30_000, files, memory: { known: kept, write: async (value) => { kept = value } }, ...more,
      },
    }
  }

  const world = {
    app, settings, asked, connect, callOf,
    get apps() { return apps },
    get connector() { return connector },
    /** Whoever asks from now on. */
    use(other: AppConnector) { connector = other },
    /** As they stand in the area for whoever signed in last. */
    allSettings: (): JsonObject => ({ app: app.id, sign_in: signedIn, made_up: apps.url, ...settings }),
    now: () => time,
    /** Whoever has given the secret of the events, and where they go. */
    eventsGoTo(told: { address: string; secret: string } | null) { events = told },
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
     * same action is asked for once more with the same key, as the gateway does it. `check` looks what is there in the end. `pause`: so many
     * milliseconds later, for a system that takes one request a second. At last each change is done, and the system answers it with a failure of its
     * own, while the line holds: then the connector itself may ask once more, and must not take its own work for the work of somebody else. The number
     * that comes back is that of the broken lines.
     */
    async broken(action: string, setUp: () => Promise<JsonObject>, check: (output: any, where: string, notes: readonly string[]) => Promise<void> | void, pause = 0): Promise<number> {
      let runs = 0
      for (const isDone of [false, true]) {
        for (let at = 0; ; at++) {
          const kept = { ...settings }
          await fresh()
          Object.assign(settings, kept)
          const input = await setUp()
          world.later(pause)
          const { call, written } = callOf(action, input)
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
          // whether a session over there has ended, or a helper file is gone, says nothing about the work that was done with it
          if (first.kind === 'done' && /\/closeSession$|^DELETE .*\/drive\/v3\/files\//.test(asked.at(-1)!)) {
            await check(first.output, where, first.notes ?? [])
            continue
          }
          if (first.kind === 'refused' || first.kind === 'done') throw new Error(`${where}: ${JSON.stringify(first)}`)
          world.later(pause)
          const second = await connector.write({ ...call, memory: { ...call.memory!, known: written() } })
          if (second.kind !== 'done') throw new Error(`${where}: ${JSON.stringify(second)}`)
          await check(second.output, where, second.notes ?? [])
        }
      }
      for (let at = 0; ; at++) {
        const kept = { ...settings }
        await fresh()
        Object.assign(settings, kept)
        const input = await setUp()
        world.later(pause)
        const { call, written } = callOf(action, input)
        let passed = 0
        onTheWay = async (asked, send) => {
          const answer = await send()
          return isChange(asked) && passed++ === at ? new Response('{"error":"Internal failure"}', { status: 500, headers: { 'content-type': 'application/json' } }) : answer
        }
        let outcome = await connector.write(call)
        onTheWay = (_, send) => send()
        if (passed <= at) break
        const where = `${action}, change ${at + 1}, it is done and answered with a failure`
        // it takes no more calls for now, because the connector has asked once more by itself: the gateway waits, and then the same call comes again
        const isLate = outcome.kind === 'refused' && isBusy(outcome.code)
        if (isLate || (outcome.kind !== 'done' && outcome.kind !== 'refused')) {
          world.later(isLate ? Math.max(pause, 60_000) : pause)
          outcome = await connector.write({ ...call, memory: { ...call.memory!, known: written() } })
        }
        if (outcome.kind !== 'done') throw new Error(`${where}: ${JSON.stringify(outcome)}`)
        await check(outcome.output, where, [])
      }
      if (runs === 0) throw new Error(`"${action}" asked for nothing.`)
      return runs
    },
    /** The line breaks at the change itself, `before` it arrives or when it was done. Then something happens over there, and the same call comes again. */
    async lost(action: string, input: JsonObject, meanwhile: () => Promise<unknown>, arrives: 'arrives' | 'never arrives' = 'arrives'): Promise<ToolOutcome> {
      const { call, written } = callOf(action, input)
      onTheWay = async (asked, send) => {
        if (!isChange(asked)) return send()
        if (arrives === 'arrives') await send()
        throw new TypeError('The line broke.')
      }
      const first = await connector.write(call)
      if (first.kind !== 'not_known') throw new Error(`"${action}" should have no answer: ${JSON.stringify(first)}`)
      onTheWay = (_, send) => send()
      await meanwhile()
      return connector.write({ ...call, memory: { ...call.memory!, known: written() } })
    },
    /** Refused with these words, before anything was changed over there. */
    async refused(action: string, input: JsonObject, words: string | RegExp, code = 'bad_input', more: More = {}): Promise<void> {
      const before = asked.length
      const outcome = await world.ask(action, input, more)
      expect({ action, ...outcome }).toMatchObject({ action, code })
      expect((outcome as { message: string }).message).toMatch(words)
      expect(asked.slice(before).filter((one) => !one.startsWith('GET ') && !ONLY_ASKS.test(one))).toEqual([])
    },
    /** What somebody sees who has to say yes first. */
    async shown(action: string, input: JsonObject): Promise<any> {
      world.later(2_000)
      return ((await connector.shows!(callOf(action, input).call)) as any).output
    },
    /** Refused with these words before a person is asked at all. */
    async notShown(action: string, input: JsonObject, words: string | RegExp): Promise<void> {
      world.later(2_000)
      const outcome = await connector.shows!(callOf(action, input).call)
      expect({ action, ...outcome }).toMatchObject({ action, message: expect.stringMatching(words) })
      expect(outcome?.kind).toMatch(/^(refused|not_sent)$/)
    },
    /** With the yes of a person to what is there now. */
    async agreed(action: string, input: JsonObject): Promise<any> {
      const agreed = await world.shown(action, input)
      return (await world.done(action, input, { agreed } as never)).output
    },
    /** What an action gives. */
    out: async (action: string, input: JsonObject = {}, more: More = {}): Promise<any> => (await world.done(action, input, more)).output,
  }
  return world
}
