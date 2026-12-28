/**
 * The common list of tests for the starts of a ready connection (CNX-3), from the examples of its description: what is asked and what comes of
 * it, and what the system tells by itself, with every proof that is wrong. `app-tests.ts` plays the system.
 */
import { createHmac } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { listIn, signedBytes } from '@nexgile/agent-connectors/calls'
import { type AppDescription, type AppEvent, type Examples, type Place, rightsOf, stepsOf, type StartDescription, type StartExample } from '@nexgile/agent-connectors/schema'
import { withAt, withRun } from '@nexgile/agent-connectors/testing'
import type { AskedForStart, AskForStart, EventFound, Json, JsonObject, SentEvent, WaitingStart } from '../../../contracts/index.ts'
import { AppEvents, type AppConnector } from '../index.ts'
import type { Play, Seen } from './app-tests.ts'
import type { SecretsToTry } from '../../../secrets/index.ts'

const EVENT_SECRET = 'made-up-secret-for-events-0123456789'
const ADDRESS = 'https://agents.acme.test/api/v1/connection-events/office.mine'
const NOW = new Date('2027-03-30T11:00:00Z')

export interface StartScene {
  connected(play: Play): { connector: AppConnector; seen: Seen[]; settings: JsonObject }
  strict(seen: Seen, example: StartExample['ask']['request'], at: string | undefined): string | null
}

export function startTests(app: AppDescription, examples: Examples, run: { since: string; until: string }, { connected, strict }: StartScene): void {
  for (const [id, start] of Object.entries(app.starts ?? {})) {
    describe(`the start ${id}`, () => {
      const all = examples.starts![id]!.map((one) => withRun(one, run))
      const [example] = all as [StartExample]
      const ask = (more: Partial<AskForStart> = {}): AskForStart => ({
        areaId: 'office', connection: 'mine', app: app.id, start: id, version: start.version, chosen: example.input as JsonObject, since: new Date(run.since), until: new Date(new Date(run.until).getTime() - 1000), ...more,
      })
      const good = async (asked: Promise<AskedForStart>) => {
        const found = await asked
        if (!found.ok) throw new Error(`${found.code}: ${found.message}`)
        return found
      }
      const requests = (seen: Seen[]) => seen.filter(({ body }) => !body?.includes('grant_type=client_credentials'))

      test.concurrent('asked for what is new, the system gets exactly the request of the examples', async () => {
        for (const one of all) {
          const { connector } = connected((seen) => {
            const wrong = strict(seen, one.ask.request, start.ask.request.at)
            return wrong === null ? { body: one.ask.answer } : { status: 400, body: { message: wrong } }
          })
          const found = await good(connector.happened(ask({ chosen: one.input as JsonObject })))
          // whoever asks again for a shorter time has to know whether that gives fewer
          expect(found.hasUntil).toBe(start.ask.open_end !== true && (start.ask.prepare !== undefined || JSON.stringify(start.ask.request).includes('${run.until}')))
          expect([found.entries[0]?.output, found.unread, found.more, found.system]).toEqual([one.output as JsonObject, 0, false, app.name])
        }
      })

      test.concurrent('nothing new is no trouble, and what somebody else would choose is left out', async () => {
        const nothing = connected(() => ({ body: withAt(withoutNext(example.ask.answer, start), start.ask.answer.list, []) }))
        expect((await good(nothing.connector.happened(ask()))).entries).toEqual([])
        for (const name of Object.keys(start.only ?? {})) {
          const { connector } = connected(() => ({ body: withoutNext(example.ask.answer, start) }))
          expect((await good(connector.happened(ask({ chosen: { ...(example.input as JsonObject), [name]: 'another-one' } })))).entries).toEqual([])
        }
      })

      test.concurrent('they come in the order in which they happened, and one that nobody can read holds up no other', async () => {
        const [entry] = listIn(example.ask.answer, start.ask.answer)!
        const at = (day: number) => withTime(start, entry!, `2027-03-${String(day).padStart(2, '0')}T08:00:00Z`)
        const { connector } = connected(() => ({ body: withAt(withoutNext(example.ask.answer, start), start.ask.answer.list, [at(12), 'no entry', at(3), withTime(start, entry!, 'last week'), at(20)]) }))
        const { entries, unread } = await good(connector.happened(ask()))
        expect([entries.map((one) => one.at.getUTCDate()), unread]).toEqual([[3, 12, 20], 2])
        // the same thing at another time is another one only where its name says so
        expect(new Set(entries.map(({ name }) => name)).size).toBe(start.ask.id.includes(`{${start.ask.time}}`) ? 3 : 1)
      })

      test.concurrent('a refusal says what it is, with the right that is missing', async () => {
        for (const [status, code] of Object.entries({ 401: 'sign_in_needed', 403: 'not_allowed', 500: 'server_failed' })) {
          const { connector, seen } = connected(() => ({ status: Number(status), body: { message: 'No.' } }))
          const asked = await connector.happened(ask())
          expect(asked).toMatchObject({ ok: false })
          if (asked.ok) continue
          if (status !== '500') expect(asked.code).toBe(code)
          if (status === '403') for (const right of rightsOf(start)) expect(asked.message).toContain(app.rights[right]!.title.en)
          expect(requests(seen).every(({ method }) => method === start.ask.request.method)).toBeTrue()
        }
        for (const body of ['<html>Sign in</html>', '{}', 'null', '7']) expect(await connected(() => ({ body })).connector.happened(ask())).toMatchObject({ ok: false })
      }, 30_000)

      const { event } = start
      if (!event) return
      const sample = all.find((one) => one.event !== undefined)!
      const body = JSON.stringify(sample.event!.body)
      const waiting: WaitingStart = { trigger: 'p.w.t', connection: 'mine', app: app.id, start: id, version: start.version, chosen: sample.input as JsonObject }

      /** As the system signs it. `change` is what somebody on the way does to it. */
      const signed = (text: string, { secret = EVENT_SECRET, seconds = NOW.getTime() / 1000 } = {}): SentEvent & { headers: Record<string, string> } => {
        const { header, form, before = '', time } = event.signature
        const headers: Record<string, string> = Object.fromEntries(Object.entries(sample.event!.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]))
        if (time) headers[time.toLowerCase()] = asWritten(headers[time.toLowerCase()], seconds)
        const headerOf = (name: string) => headers[name.toLowerCase()] ?? null
        const bytes = new TextEncoder().encode(text)
        headers[header.toLowerCase()] = `${before}${createHmac('sha256', secret).update(signedBytes(event.signature, headerOf, bytes, ADDRESS)!).digest(form)}`
        return { headers, headerOf, body: bytes, address: ADDRESS }
      }
      const events = ({ settings = connected(() => ({ status: 500 })).settings, account = examples.account.id as string | null, secret = EVENT_SECRET, program = null as SecretsToTry | null } = {}) =>
        new AppEvents({
          apps: { [app.id]: app }, now: () => NOW, secretOf: () => (program ? Promise.resolve(program) : Promise.reject(new Error('Not asked for'))), eventSecretsOf: () => (program ? [] : [() => Promise.resolve([secret])]), accountIdOf: () => Promise.resolve(account),
          connectionsIn: () => Promise.resolve([{ name: 'mine', settings, secret: 'mine' }]),
        })

      test.concurrent('an event starts the same as an answer about it', async () => {
        const found = await events().read('office', 'mine', signed(body), [waiting])
        if (found.kind !== 'proven') throw new Error(JSON.stringify(found))
        if (event.tells_only) return void expect(found.found).toEqual([{ trigger: 'p.w.t', entry: null }])
        const { connector } = connected(() => ({ body: sample.ask.answer }))
        const { entries } = await good(connector.happened(ask({ chosen: sample.input as JsonObject })))
        expect(found.found).toEqual([{ trigger: 'p.w.t', entry: entries[0]! }])
      })

      if (event.list) test.concurrent('a list of events starts what one of them means, once for the same thing', async () => {
        const [one] = sample.event!.body as Json[]
        const other = withAt(one, event.is.at, 'something.else')
        const { found: alone } = (await events().read('office', 'mine', signed(body), [waiting])) as Extract<EventFound, { kind: 'proven' }>
        expect(await events().read('office', 'mine', signed(JSON.stringify([other, 7, one!, other])), [waiting])).toEqual({ kind: 'proven', found: alone })
        expect(await events().read('office', 'mine', signed(JSON.stringify([other, 7])), [waiting])).toEqual({ kind: 'proven', found: [] })
        if (event.tells_only) expect(await events().read('office', 'mine', signed(JSON.stringify([one!, one!])), [waiting])).toEqual({ kind: 'proven', found: alone })
      })

      test.concurrent('without the right signature nobody reads it', async () => {
        const right = signed(body)
        const name = event.signature.header.toLowerCase()
        const other = (headers: Record<string, string | null>, bytes = right.body): SentEvent => ({ body: bytes, address: ADDRESS, headerOf: (asked) => { const all: Record<string, string | null> = { ...right.headers, ...headers }; return all[asked.toLowerCase()] ?? null } })
        const wrong: SentEvent[] = [
          signed(body, { secret: `${EVENT_SECRET}x` }), other({ [name]: null }), other({ [name]: '' }), other({ [name]: `${right.headers[name]!.slice(0, -4)}AAAA` }), other({ [name]: right.headers[name]!.slice(0, 20) }),
          other({}, new TextEncoder().encode(`${body} `)), other({}, new Uint8Array()),
          ...(event.signature.before ? [other({ [name]: right.headers[name]!.slice(event.signature.before.length) })] : []),
          ...(event.signature.time ? [other({ [event.signature.time.toLowerCase()]: '1700000000' }), other({ [event.signature.time.toLowerCase()]: null })] : []),
        ]
        // one that was meant for somebody else
        if (event.signature.of.includes('{address}')) wrong.push({ ...right, address: `${ADDRESS}-too` })
        for (const one of wrong) expect(await events().read('office', 'mine', one, [waiting])).toEqual({ kind: 'not_proven', reason: 'wrong_signature' })
        if (event.signature.time) for (const minutes of [-6, 6]) expect(await events().read('office', 'mine', signed(body, { seconds: NOW.getTime() / 1000 + minutes * 60 }), [waiting])).toEqual({ kind: 'not_proven', reason: 'old_time' })
        expect(await events({ secret: 'short' }).read('office', 'mine', signed(body, { secret: 'short' }), [waiting])).toEqual({ kind: 'not_proven', reason: 'short_secret' })
        expect(await events().read('office', 'another', right, [waiting])).toEqual({ kind: 'not_proven', reason: null })
      })

      if (event.signature.secret === 'client_secret') test.concurrent('a new secret of the program: what it still signs with the one before is taken, as long as that one goes on', async () => {
        const settings = { ...connected(() => ({ status: 500 })).settings, sign_in: { area: { client_id: 'c-1' } } }
        const read = (sent: SentEvent, old: string | null) => events({ settings, program: { value: 'of-tomorrow-0123456789', old: old === null ? null : { value: old, used: () => {} } } }).read('office', 'mine', sent, [waiting])
        for (const secret of ['of-tomorrow-0123456789', EVENT_SECRET]) expect([secret, (await read(signed(body, { secret }), EVENT_SECRET)).kind]).toEqual([secret, 'proven'])
        expect(await read(signed(body), null)).toEqual({ kind: 'not_proven', reason: 'wrong_signature' })
        expect(await read(signed(body, { secret: 'of-last-year-0123456789' }), EVENT_SECRET)).toEqual({ kind: 'not_proven', reason: 'wrong_signature' })
      })

      test.concurrent('one about something else, or of another account, starts nothing', async () => {
        const nothing: EventFound = { kind: 'proven', found: [] }
        const read = (text: string, more?: Parameters<typeof events>[0], wants: WaitingStart[] = [waiting]) => events(more).read('office', 'mine', signed(text), wants)
        expect(await read(JSON.stringify(withAt(sample.event!.body as Json, inEach(event, event.is.at), 'something.else')))).toEqual(nothing)
        for (const odd of ['[]', '{}', 'null', '7']) expect(await read(odd)).toEqual(nothing)
        expect(await read('{"half":')).toEqual({ kind: 'not_json' })
        expect(await read(body, undefined, [])).toEqual(nothing)
        expect(await read(body, undefined, [{ ...waiting, connection: 'another' }, { ...waiting, version: '999' }, { ...waiting, app: 'another' }])).toEqual(nothing)
        if (event.account !== undefined) {
          expect(await read(body, { account: 'another-account' })).toEqual(nothing)
          // one that names no account is about nobody, also while nobody can say whose account the connection has
          for (const account of ['own-account', null]) expect(await read(JSON.stringify(withAt(sample.event!.body as Json, inEach(event, event.account!), null)), { account })).toEqual(nothing)
          // nobody can say now whose account the connection has: the system sends it again
          expect(await read(body, { account: null })).toEqual({ kind: 'wait' })
        }
        if (!event.tells_only) for (const name of Object.keys(start.only ?? {})) expect(await read(body, undefined, [{ ...waiting, chosen: { [name]: 'another-one' } }])).toEqual(nothing)
      })

      test.concurrent('the settings of the area can hold it to a few, or forbid it', async () => {
        const { settings } = connected(() => ({ status: 500 }))
        expect(await events({ settings: { ...settings, starts: [] } }).read('office', 'mine', signed(body), [waiting])).toEqual({ kind: 'not_proven', reason: 'no_events' })
        for (const [name, field] of Object.entries(start.only ?? {})) {
          const own = String((sample.output as JsonObject)[field])
          const held = (values: string[]) => ({ ...settings, only: { ...(settings.only as JsonObject), [id]: { [name]: values } } })
          const free = { ...waiting, chosen: {} }
          expect(await events({ settings: held(['another-one']) }).read('office', 'mine', signed(body), [free])).toEqual({ kind: 'proven', found: event.tells_only ? [{ trigger: 'p.w.t', entry: null }] : [] })
          expect(await events({ settings: held(['another-one', own]) }).read('office', 'mine', signed(body), [free])).toMatchObject({ kind: 'proven', found: [{ trigger: 'p.w.t' }] })
        }
      })
    })
  }
}

/** The way to a value of an event, also when they come as a list. */
const inEach = ({ list }: Pick<AppEvent, 'list'>, place: Place): Place => (list ? ['*', ...stepsOf(place)] : place)
const withoutNext = (answer: Json, { ask: { answer: how } }: StartDescription): Json => {
  const { next } = how
  const place = next === undefined ? undefined : 'cursor' in next ? next.cursor : 'link' in next ? next.link : undefined
  return place === undefined ? answer : withAt(answer, place, null)
}

/** The entry as the system would write it when it had happened at this time. */
function withTime(start: StartDescription, entry: Json, time: string): Json {
  const named = start.ask.answer.fields?.[start.ask.time] ?? start.fields?.[start.ask.time] ?? [start.ask.time]
  const source = typeof named === 'object' && 'time' in named ? named.time : named
  if (typeof source !== 'string' && !Array.isArray(source)) throw new Error('A time that is made of other things needs a test of its own.')
  return withAt(entry, source, time)
}

/** A time in the way in which the example has one: as seconds, as thousandths of a second, or as a day with its hour. */
function asWritten(example: string | undefined, seconds: number): string {
  if (example !== undefined && Number.isNaN(Number(example))) return new Date(seconds * 1000).toISOString()
  return String(example !== undefined && example.length > 10 ? seconds * 1000 : seconds)
}
