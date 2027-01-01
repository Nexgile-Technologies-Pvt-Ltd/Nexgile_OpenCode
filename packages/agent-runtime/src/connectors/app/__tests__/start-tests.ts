/**
 * The common list of tests for the starts of a ready connection (CNX-3), from the examples of its description: what is asked and what comes of
 * it, and what the system tells by itself, with every proof that is wrong. `app-tests.ts` plays the system.
 */
import { createHash, createHmac } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from 'jose'
import { eventsIn, listIn, saidUnder, signedBytes, valueAt } from '@nexgile/agent-connectors/calls'
import { rightsFor } from '@nexgile/agent-connectors/rights'
import { type AppDescription, type AppEvent, type AppSignature, type Examples, type ExchangeExample, type Place, stepsOf, type StartDescription, type StartExample } from '@nexgile/agent-connectors/schema'
import { asSent, withAt, withRun } from '@nexgile/agent-connectors/testing'
import type { AskedForStart, AskForStart, EventFound, Json, JsonObject, SentEvent, WaitingStart } from '../../../contracts/index.ts'
import { AppEvents, type AppConnector } from '../index.ts'
import { placed } from '../settings.ts'
import type { Play, Seen } from './app-tests.ts'
import type { SecretsToTry } from '../../../secrets/index.ts'

const EVENT_SECRET = 'made-up-secret-for-events-0123456789'
/** Where the events of the connection go, as an administrator has written it down over there. */
const ADDRESS = 'https://agents.acme.test/api/v1/connection-events/office.mine'
/** What the Runtime tells a system that wants to hear it from a function. */
export const EVENTS = { address: ADDRESS, secret: EVENT_SECRET }
const TOLD = { ...EVENTS, address: `${ADDRESS}?mark=${createHash('sha256').update(EVENT_SECRET).digest('hex').slice(0, 8)}` }
const NOW = new Date('2027-03-30T11:00:00Z')
/** The program that signs for the sender, and somebody else. */
const [theirs, others] = await Promise.all([generateKeyPair('RS256'), generateKeyPair('RS256')])

export interface StartScene {
  /** `hasEvents: false`: nobody has given the secret of the events. */
  connected(play: Play, fields?: Record<string, string>, hasEvents?: boolean): { connector: AppConnector; seen: Seen[]; settings: JsonObject }
  /** What every question of the system begins with, such as which fields there are. The examples of a start do not show it. */
  isBefore(seen: Seen): boolean
  strict(seen: Seen, example: StartExample['ask']['request'], at: string | undefined): string | null
  /** Of the function that the start has in place of a request: whether this is one of its requests, wherever it lies. */
  strictAnywhere(seen: Seen, example: StartExample['ask']['request']): string | null
}

const NONE_KEPT: ReadonlySet<string> = new Set()
/** The question and what a function asks after it, as an example has them. */
const exchangesOf = ({ ask: { request, answer, then = [] } }: StartExample): ExchangeExample[] => [{ request, answer }, ...then]
/** The same for what is asked so that the system tells it by itself. */
const renewalsOf = ({ renew }: StartExample): ExchangeExample[] => (renew ? [renew, ...(renew.then ?? [])] : [])

export function startTests(app: AppDescription, examples: Examples, run: { since: string; until: string }, { connected, isBefore, strict, strictAnywhere }: StartScene): void {
  for (const [id, start] of Object.entries(app.starts ?? {})) {
    describe(`the start ${id}`, () => {
      const all = examples.starts![id]!.map((one) => withRun(one, { ...run, ...TOLD }))
      const [example] = all as [StartExample]
      const { request, answer: how = {} } = start.ask
      const ask = (more: Partial<AskForStart> = {}): AskForStart => ({
        areaId: 'office', connection: 'mine', app: app.id, start: id, version: start.version, chosen: example.input as JsonObject, since: new Date(run.since), until: new Date(new Date(run.until).getTime() - 1000), ...knownIn(example), ...more,
      })
      const { remembers } = start.ask
      function knownIn(one: StartExample): Pick<AskForStart, 'remembered'> {
        return remembers ? { remembered: (one.remembered ?? null) as JsonObject | null } : {}
      }
      const good = async (asked: Promise<AskedForStart>) => {
        const found = await asked
        if (!found.ok) throw new Error(`${found.code}: ${found.message}`)
        return found
      }
      const renewal = start.event?.renew
      const renewals = renewalsOf(example)
      const renewalOf = (seen: Seen) => all.flatMap(renewalsOf).find(({ request: one }) => (renewal!.request ? strict(seen, one, renewal!.request.at) : strictAnywhere(seen, one)) === null)
      const isRenewal = (seen: Seen): boolean => renewalOf(seen) !== undefined
      /** What the function has to know first. It is there in every test, also when somebody has chosen something else (`isOther`). */
      const early = (seen: Seen, isOther = false) => (isOther ? (example.ask.before ?? []) : all.flatMap((one) => one.ask.before ?? [])).find(({ request: one }) => (isOther ? seen.method === one.method && seen.path.endsWith(one.path) : strictAnywhere(seen, one) === null))
      const requests = (seen: Seen[]) => seen.filter((one) => !/(?:^|&)grant_type=/.test(one.body ?? '') && !isRenewal(one) && !isBefore(one) && !early(one))
      /** The system tells what is new by itself, as long as it is asked to. Everything else is the question. */
      const asking = (play: Play, isOther = false) => {
        let count = 0
        return connected((seen) => {
          const first = early(seen, isOther)
          const again = renewalOf(seen)
          return again ? { status: again.status, body: asSent(again.answer) } : first ? { status: first.status, body: asSent(first.answer) } : play(seen, ++count)
        })
      }
      /** Answers with an example, request by request, and with nothing else. */
      const playing = (one: StartExample): Play => (seen, count) => {
        const there = exchangesOf(one)[count - 1]
        if (!there) return { status: 400, body: { message: `There is no request ${count} in the example.` } }
        const wrong = request ? strict(seen, there.request, request.at) : strictAnywhere(seen, there.request)
        return wrong === null ? { status: there.status, body: asSent(there.answer) } : { status: 400, body: { message: wrong } }
      }

      test.concurrent('asked for what is new, the system gets exactly the request of the examples', async () => {
        for (const one of all) {
          const { connector, seen } = asking(playing(one))
          const found = await good(connector.happened(ask({ chosen: one.input as JsonObject, ...knownIn(one) })))
          expect(found.remember).toEqual(one.remember as JsonObject | undefined)
          // whoever asks again for a shorter time has to know whether that gives fewer
          expect(found.hasUntil).toBe(start.ask.open_end !== true && (request === undefined || start.ask.prepare !== undefined || JSON.stringify(request).includes('${run.until}')))
          expect([found.entries[0]?.output, found.unread, found.more, found.system]).toEqual([one.output as JsonObject, 0, false, app.name])
          expect(requests(seen)).toHaveLength(exchangesOf(one).length)
        }
      })

      const nothing = request ? withAt(withoutNext(example.ask.answer, start), how.list, []) : example.ask.nothing!
      test.concurrent('nothing new is no trouble, and what somebody else would choose is left out', async () => {
        expect((await good(asking(() => ({ body: nothing })).connector.happened(ask()))).entries).toEqual([])
        for (const name of Object.keys(start.only ?? {})) {
          const { connector } = asking((_, count) => ({ body: asSent(count === 1 ? withoutNext(example.ask.answer, start) : exchangesOf(example)[count - 1]?.answer) }), true)
          expect((await good(connector.happened(ask({ chosen: { ...(example.input as JsonObject), [name]: 'another-one' } })))).entries).toEqual([])
        }
      })

      if (remembers) test.concurrent('what the look before has kept stays while nothing is new, and the first look tells nothing', async () => {
        const known = example.remembered as JsonObject
        expect((await good(asking(() => ({ body: nothing })).connector.happened(ask()))).remember).toEqual(example.still === undefined ? known : (example.still as JsonObject))
        const { first: begins } = example.ask
        const { connector, seen } = asking(begins ? (one) => (strictAnywhere(one, begins.request) === null ? { body: asSent(begins.answer) } : { status: 400, body: { message: strictAnywhere(one, begins.request) } }) : playing(example))
        const first = await good(connector.happened(ask({ remembered: null })))
        expect([first.entries, first.more, Object.keys(first.remember!)]).toEqual([[], false, Object.keys(known)])
        // it takes the mark, and reads nothing of what was there
        if (begins) return expect([first.remember, requests(seen).length]).toEqual([(example.still ?? known) as JsonObject, 1])
        // its next look knows all of it
        expect((await good(asking(playing(example)).connector.happened(ask({ remembered: first.remember! })))).entries).toEqual([])
      })

      if (request) test.concurrent('they come in the order in which they happened, and one that nobody can read holds up no other', async () => {
        const [entry] = listIn(example.ask.answer, how)!
        const at = (day: number) => withTime(start, entry!, `2027-03-${String(day).padStart(2, '0')}T08:00:00Z`)
        const { connector } = asking(() => ({ body: withAt(withoutNext(example.ask.answer, start), how.list, [at(12), 'no entry', at(3), withTime(start, entry!, 'last week'), at(20)]) }))
        const { entries, unread } = await good(connector.happened(ask()))
        expect([entries.map((one) => one.at.getUTCDate()), unread]).toEqual([[3, 12, 20], 2])
        // the same thing at another time is another one only where its name says so
        expect(new Set(entries.map(({ name }) => name)).size).toBe(start.ask.id.includes(`{${start.ask.time}}`) ? 3 : 1)
      })

      test.concurrent('a refusal says what it is, with the right that is missing', async () => {
        for (const [status, code] of Object.entries({ 401: 'sign_in_needed', 403: 'not_allowed', 500: 'server_failed' })) {
          const { connector, seen } = asking(() => ({ status: Number(status), body: { message: 'No.' } }))
          const asked = await connector.happened(ask())
          expect(asked).toMatchObject({ ok: false })
          if (asked.ok) continue
          if (status !== '500') expect(asked.code).toBe(code)
          if (status === '403') for (const right of rightsFor(start, example.input as JsonObject)) expect(asked.message).toContain(app.rights[right]!.title.en)
          expect(requests(seen).every(({ method }) => (request ? method === request.method : ['GET', 'HEAD', 'POST'].includes(method)))).toBeTrue()
        }
        for (const body of ['<html>Sign in</html>', '{}', 'null', '7']) if (JSON.stringify(nothing) !== body) expect(await asking(() => ({ body })).connector.happened(ask())).toMatchObject({ ok: false })
      }, 30_000)

      if (renewal) test.concurrent('the system is asked to go on telling by itself, once in its time, and a no holds up nothing', async () => {
        const well = asking(() => ({ body: nothing }))
        const times = ({ seen }: Pick<typeof well, 'seen'> = well) => seen.filter(isRenewal).length
        expect([(await good(well.connector.happened(ask()))).toldByItself, times()]).toEqual([null, renewals.length])
        // it holds for a while, unless the system itself says that it stops
        expect([(await good(well.connector.happened(ask()))).toldByItself, times()]).toEqual([undefined, renewals.length])
        expect([(await good(well.connector.happened(ask({ renew: true })))).toldByItself, times()]).toEqual([null, 2 * renewals.length])
        const refused = connected((seen) => { const first = early(seen); return isRenewal(seen) ? { status: 403, body: { message: 'Not for you.' } } : first ? { status: first.status, body: asSent(first.answer) } : { body: nothing } })
        // it is told each time, and asked for again only after a while
        for (let count = 0; count < 2; count++) expect([(await good(refused.connector.happened(ask()))).toldByItself, times(refused)]).toEqual([expect.any(String), 1])
        if (renewal.code !== undefined) {
          // nobody has given the secret of the events, so nobody asks for them
          const silent = connected((seen) => { const first = early(seen); return isRenewal(seen) ? { status: 500 } : first ? { status: first.status, body: asSent(first.answer) } : { body: nothing } }, undefined, false)
          expect([(await good(silent.connector.happened(ask()))).toldByItself, times(silent)]).toEqual([undefined, 0])
        }
        // without the settings that only the events need, nobody asks for them, and everything else goes on
        const needed = new Set([...JSON.stringify(renewal).matchAll(/\$\{settings\.(\w+)\}/g)].map((match) => match[1]!))
        if (needed.size === 0) return
        const without = connected((seen) => (isRenewal(seen) ? { status: 500 } : { body: nothing }), Object.fromEntries(Object.entries(examples.settings ?? {}).filter(([name]) => !needed.has(name))))
        expect((await good(without.connector.happened(ask()))).toldByItself).toBeUndefined()
        expect(without.seen.filter(isRenewal)).toEqual([])
      })

      const { event } = start
      if (!event) return
      const sample = all.find((one) => one.event !== undefined)!
      const told = asSent(sample.event!.body) as Json
      const body = JSON.stringify(told)
      const waiting: WaitingStart = { trigger: 'p.w.t', connection: 'mine', app: app.id, start: id, version: start.version, chosen: sample.input as JsonObject }
      const isWrong = event.token ? 'wrong_token' : event.secret_in !== undefined ? 'wrong_secret' : 'wrong_signature'

      let kept: JsonObject | null = null
      const ourSettings = (): JsonObject => (kept ??= connected(() => ({ status: 500 })).settings)
      type Signed = SentEvent & { headers: Record<string, string> }
      const sentWith = (headers: Record<string, string>, bytes: Uint8Array): Signed => ({ headers, body: bytes, address: ADDRESS, headerOf: (name) => headers[name.toLowerCase()] ?? null })
      const theirHeaders = () => Object.fromEntries(Object.entries(sample.event!.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]))
      /** As the system signs it. */
      const signedAs = ({ header, part, form, before = '', time, of }: AppSignature, text: string, { secret = EVENT_SECRET, seconds = NOW.getTime() / 1000 } = {}): Signed => {
        const headers: Record<string, string> = theirHeaders()
        if (typeof time === 'string') headers[time.toLowerCase()] = asWritten(headers[time.toLowerCase()], seconds)
        const name = header.toLowerCase()
        if (typeof time === 'object' && 'part' in time) headers[name] = sayingUnder(headers[name]!, time.part, String(Math.floor(seconds)))
        const sent = sentWith(headers, new TextEncoder().encode(typeof time === 'object' && 'at' in time ? withTimeAt(text, time.at, seconds) : text))
        const mark = `${before}${createHmac('sha256', secret).update(signedBytes({ header, of }, sent.headerOf, sent.body, ADDRESS)!).digest(form)}`
        headers[name] = part === undefined ? mark : sayingUnder(headers[name]!, part, mark)
        return sent
      }
      /** With the token that the system gives with it. `claims`: what is different in it. */
      const withToken = async (text: string, claims: JWTPayload = {}, { key = theirs.privateKey, kid = 'k-1' as string | null } = {}): Promise<Signed> => {
        const { issuer, email } = event.token!
        const seconds = NOW.getTime() / 1000
        const token = await new SignJWT({ iss: placed(issuer, ourSettings().made_up as string), aud: ADDRESS, email: examples.settings![email]!, email_verified: true, iat: seconds, exp: seconds + 3600, ...claims }).setProtectedHeader({ alg: 'RS256', ...(kid !== null && { kid }) }).sign(key)
        return sentWith({ ...theirHeaders(), authorization: `Bearer ${token}` }, new TextEncoder().encode(text))
      }
      const signed = async (text: string): Promise<Signed> => (event.token ? withToken(text) : event.signature ? signedAs(event.signature, text) : sentWith(theirHeaders(), new TextEncoder().encode(text)))
      const publicKeys = async () => Response.json({ keys: [{ ...(await exportJWK(theirs.publicKey)), kid: 'k-1', alg: 'RS256', use: 'sig' }] })
      const events = ({ settings = ourSettings(), account = { id: examples.account.id, name: examples.account.name } as { id: string; name: string } | null, secret = EVENT_SECRET, program = null as SecretsToTry | null, noSecret = false, keys = publicKeys as () => Promise<Response> } = {}) =>
        new AppEvents({
          apps: { [app.id]: app }, now: () => NOW, secretOf: () => (program ? Promise.resolve(program) : Promise.reject(new Error('Not asked for'))), eventSecretsOf: () => (program || event.token ? [] : [() => Promise.resolve(noSecret ? [] : [secret])]), accountOf: () => Promise.resolve(account),
          connectionsIn: () => Promise.resolve([{ name: 'mine', settings, secret: 'mine' }]), fetch: keys,
        })

      test.concurrent('an event starts the same as an answer about it', async () => {
        const found = await events().read('office', 'mine', await signed(body), [waiting])
        if (found.kind !== 'proven') throw new Error(JSON.stringify(found))
        if (event.tells_only) return void expect(found.found).toEqual([{ trigger: 'p.w.t', entry: null }])
        const { connector } = asking(playing(sample))
        const { entries } = await good(connector.happened(ask({ chosen: sample.input as JsonObject })))
        expect(found.found).toEqual([{ trigger: 'p.w.t', entry: entries[0]! }])
      })

      if (!event.tells_only) test.concurrent('a number of 19 digits comes out with all of them', async () => {
        const read = async (text: string) => JSON.stringify(((await events().read('office', 'mine', await signed(text), [waiting])) as Partial<Extract<EventFound, { kind: 'proven' }>>).found ?? [])
        const before = await read(body)
        for (const number of new Set(body.match(/(?<=[:,[])\d{3,}(?=[,}\]])/g))) {
          if (before.includes(`"${number}"`)) expect(await read(body.replaceAll(new RegExp(`(?<=[:,[])${number}(?=[,}\\]])`, 'g'), '1234567890123456789'))).not.toContain('1234567890123456800')
        }
      })

      if (event.list) test.concurrent('a list of events starts what one of them means, once for the same thing', async () => {
        const [one] = eventsIn(event, told)
        const read = async (list: Json[]) => events().read('office', 'mine', await signed(JSON.stringify(event.list === true ? list : withAt(told, event.list!, list))), [waiting])
        const { found: alone } = (await read([one!])) as Extract<EventFound, { kind: 'proven' }>
        expect(alone).toHaveLength(1)
        if (event.tells_only) expect(await read([one!, one!])).toEqual({ kind: 'proven', found: alone })
        if (event.secret_in !== undefined) for (const list of [[], [7], [one!, 7], [one!, withAt(one!, event.secret_in, 'somebody-else')]]) expect(await read(list)).toEqual({ kind: 'not_proven', reason: 'wrong_secret' })
        if (!event.is) return
        const other = withAt(one, event.is.at, 'something.else')
        expect(await read([other, 7, one!, other])).toEqual({ kind: 'proven', found: alone })
        expect(await read([other, 7])).toEqual({ kind: 'proven', found: [] })
      })

      const { signature } = event
      if (signature) test.concurrent('without the right signature nobody reads it', async () => {
        const right = signedAs(signature, body)
        const name = signature.header.toLowerCase()
        const mark = signature.part === undefined ? right.headers[name]! : saidUnder(right.headers[name]!, signature.part)[0]!
        const other = (headers: Record<string, string | null>, bytes = right.body): SentEvent => ({ body: bytes, address: ADDRESS, headerOf: (asked) => { const all: Record<string, string | null> = { ...right.headers, ...headers }; return all[asked.toLowerCase()] ?? null } })
        const wrong: SentEvent[] = [
          signedAs(signature, body, { secret: `${EVENT_SECRET}x` }), other({ [name]: null }), other({ [name]: '' }), other({ [name]: right.headers[name]!.replace(mark, `${mark.slice(0, -4)}AAAA`) }), other({ [name]: right.headers[name]!.slice(0, 20) }),
          other({}, new TextEncoder().encode(`${body} `)), other({}, new Uint8Array()),
          ...(signature.before ? [other({ [name]: right.headers[name]!.slice(signature.before.length) })] : []),
          ...(typeof signature.time === 'string' ? [other({ [signature.time.toLowerCase()]: '1700000000' }), other({ [signature.time.toLowerCase()]: null })] : []),
          ...(signature.part !== undefined ? [other({ [name]: mark }), other({ [name]: right.headers[name]!.replace(`${signature.part}=`, 'v0=') })] : []),
          ...(typeof signature.time === 'object' && 'part' in signature.time ? [signature.time.part].flatMap((part) => ['1700000000', ''].map((time) => other({ [name]: sayingUnder(right.headers[name]!, part, time) }))) : []),
          ...(typeof signature.time === 'object' && 'at' in signature.time ? [other({}, new TextEncoder().encode(withTimeAt(body, signature.time.at, NOW.getTime() / 1000 + 1)))] : []),
        ]
        // a system that changes its secret signs with both of them for a while
        if (signature.part !== undefined) for (const both of [`${signature.part}=${'0'.repeat(64)},${right.headers[name]}`, `${right.headers[name]},${signature.part}=${'0'.repeat(64)}`]) expect((await events().read('office', 'mine', other({ [name]: both }), [waiting])).kind).toBe('proven')
        // one that was meant for somebody else
        if (signature.of.includes('{address}')) wrong.push({ ...right, address: `${ADDRESS}-too` })
        for (const one of wrong) expect(await events().read('office', 'mine', one, [waiting])).toEqual({ kind: 'not_proven', reason: 'wrong_signature' })
        if (signature.time) for (const minutes of [-6, 6]) expect(await events().read('office', 'mine', signedAs(signature, body, { seconds: NOW.getTime() / 1000 + minutes * 60 }), [waiting])).toEqual({ kind: 'not_proven', reason: 'old_time' })
        // whoever signs a body without its time sends one that can be sent again at any time
        if (typeof signature.time === 'object' && 'at' in signature.time) for (const text of ['{}', '7', 'no json', JSON.stringify(withAt(told, signature.time.at, { at: 1 }))]) expect(await events().read('office', 'mine', signedAs({ ...signature, time: undefined }, text), [waiting])).toEqual({ kind: 'not_proven', reason: 'old_time' })
        expect(await events({ secret: 'short' }).read('office', 'mine', signedAs(signature, body, { secret: 'short' }), [waiting])).toEqual({ kind: 'not_proven', reason: 'short_secret' })
        expect(await events().read('office', 'another', right, [waiting])).toEqual({ kind: 'not_proven', reason: null })
      })

      const { secret_in: secretIn, question } = event
      if (secretIn !== undefined) test.concurrent('without the right secret in it nobody uses it', async () => {
        const read = async (text: string, more?: Parameters<typeof events>[0]) => events(more).read('office', 'mine', await signed(text), [waiting])
        const withSecret = (secret: Json) => JSON.stringify(withAt(told, [...(event.list === undefined ? [] : event.list === true ? ['*'] : [...stepsOf(event.list), '*']), ...stepsOf(secretIn)], secret))
        for (const secret of ['', `${EVENT_SECRET}x`, EVENT_SECRET.slice(0, -1), EVENT_SECRET.toUpperCase(), null, 7, [EVENT_SECRET], { secret: EVENT_SECRET }]) expect([secret, await read(withSecret(secret))]).toEqual([secret, { kind: 'not_proven', reason: 'wrong_secret' }])
        expect(await read(withSecret('short'), { secret: 'short' })).toEqual({ kind: 'not_proven', reason: 'short_secret' })
        expect(await events().read('office', 'another', await signed(body), [waiting])).toEqual({ kind: 'not_proven', reason: null })
        expect(events().hasSecret('office', { name: 'mine', settings: ourSettings(), secret: 'mine' }, NONE_KEPT)).toBeTrue()
      })
      if (question !== undefined) test.concurrent('asked whether somebody is there, our address gives the words of the system back, and to nobody else', async () => {
        const words = 'Validation: Größe 4 & <b> +/='
        const { answerTo } = { answerTo: (query: Record<string, string>, connection = 'mine', more?: Parameters<typeof events>[0]) => events(more).answerTo('office', connection, query) }
        expect(await answerTo({ [question]: words })).toBe(words)
        expect([await answerTo({}), await answerTo({ [question]: '' }), await answerTo({ another: words }), await answerTo({ [question]: words }, 'another')]).toEqual([null, null, null, null])
        expect(await answerTo({ [question]: words }, 'mine', { settings: { ...ourSettings(), starts: [] } })).toBeNull()
        expect(await answerTo({ [question]: words }, 'mine', { noSecret: true })).toBeNull()
      })
      if (renewal?.when !== undefined) test.concurrent('when the system says that it stops telling, it is asked again at once', async () => {
        const [one] = eventsIn(event, told)
        const about = withAt(one!, renewal.when!, 'reauthorizationRequired')
        const read = async (list: Json[]) => events().read('office', 'mine', await signed(JSON.stringify(event.list === true ? list : withAt(told, event.list!, list))), [waiting])
        expect(await read([about])).toEqual({ kind: 'proven', found: [{ trigger: 'p.w.t', entry: null, renew: true }] })
        expect(await read([one!, about, one!])).toEqual({ kind: 'proven', found: [{ trigger: 'p.w.t', entry: null, renew: true }] })
        expect(await read([one!])).toEqual({ kind: 'proven', found: [{ trigger: 'p.w.t', entry: null }] })
      })

      if (event.token) test.concurrent('without the right token nobody reads it', async () => {
        const seconds = NOW.getTime() / 1000
        const right = await withToken(body)
        const read = (sent: SentEvent, more?: Parameters<typeof events>[0]) => events(more).read('office', 'mine', sent, [waiting])
        const unsigned = right.headers.authorization!.split('.').slice(0, 2).join('.')
        const wrong: Signed[] = [
          sentWith({}, right.body), ...['', 'Bearer', 'Bearer a.b.c', unsigned, `${unsigned}.`, `${right.headers.authorization!.slice(0, -6)}AAAAAA`, right.headers.authorization!.replace('Bearer ', 'Basic ')].map((authorization) => sentWith({ authorization }, right.body)),
          await withToken(body, {}, { key: others.privateKey }), await withToken(body, {}, { kid: 'k-2' }), await withToken(body, {}, { kid: null }),
          // made for another address, by somebody else, or about an account that Google has not looked at
          await withToken(body, { aud: `${ADDRESS}-too` }), await withToken(body, { iss: 'https://another.made-up.test' }), await withToken(body, { email: 'somebody@else.test' }), await withToken(body, { email: undefined }), await withToken(body, { email_verified: false }), await withToken(body, { exp: undefined }), await withToken(body, { nbf: seconds + 3600 }),
        ]
        for (const [index, one] of wrong.entries()) expect([index, await read(one)]).toEqual([index, { kind: 'not_proven', reason: 'wrong_token' }])
        expect(await read(await withToken(body, { iat: seconds - 7200, exp: seconds - 3600 }))).toEqual({ kind: 'not_proven', reason: 'old_time' })
        const { [event.token!.email]: _, ...fields } = ourSettings().fields as JsonObject
        expect(await read(right, { settings: { ...ourSettings(), fields } })).toEqual({ kind: 'not_proven', reason: 'no_sender' })
        expect(events().hasSecret('office', { name: 'mine', settings: { ...ourSettings(), fields }, secret: 'mine' }, NONE_KEPT)).toBeFalse()
        expect(events().hasSecret('office', { name: 'mine', settings: ourSettings(), secret: 'mine' }, NONE_KEPT)).toBeTrue()
        // nobody can read the keys now, so the system sends it again
        for (const keys of [async () => new Response('down', { status: 503 }), async () => Response.json({ keys: [] }), () => Promise.reject(new Error('away'))]) expect(await read(right, { keys })).toEqual({ kind: 'wait' })
        expect(await events().read('office', 'another', right, [waiting])).toEqual({ kind: 'not_proven', reason: null })
      })

      if (signature?.secret === 'client_secret') test.concurrent('a new secret of the program: what it still signs with the one before is taken, as long as that one goes on', async () => {
        const settings = { ...ourSettings(), sign_in: { area: { client_id: 'c-1' } } }
        const read = (sent: SentEvent, old: string | null) => events({ settings, program: { value: 'of-tomorrow-0123456789', old: old === null ? null : { value: old, used: () => {} } } }).read('office', 'mine', sent, [waiting])
        for (const secret of ['of-tomorrow-0123456789', EVENT_SECRET]) expect([secret, (await read(signedAs(signature, body, { secret }), EVENT_SECRET)).kind]).toEqual([secret, 'proven'])
        expect(await read(signedAs(signature, body), null)).toEqual({ kind: 'not_proven', reason: 'wrong_signature' })
        expect(await read(signedAs(signature, body, { secret: 'of-last-year-0123456789' }), EVENT_SECRET)).toEqual({ kind: 'not_proven', reason: 'wrong_signature' })
      })

      test.concurrent('one about something else, or of another account, starts nothing', async () => {
        const nothing: EventFound = { kind: 'proven', found: [] }
        const read = async (text: string, more?: Parameters<typeof events>[0], wants: WaitingStart[] = [waiting]) => events(more).read('office', 'mine', await signed(text), wants)
        /** The event with something else in it, packed as it was. */
        const withOther = (place: Place, put: Json): string => {
          const changed = withAt(event.inside === undefined ? told : eventsIn({ inside: event.inside }, told)[0], inEach(event, place), put)
          return JSON.stringify(event.inside === undefined ? changed : withAt(told, event.inside, Buffer.from(JSON.stringify(changed)).toString('base64')))
        }
        if (event.is) expect(await read(withOther(event.is.at, 'something.else'))).toEqual(nothing)
        // without the time in it, nobody knows when it was signed
        const isTimed = typeof event.signature?.time === 'object' && 'at' in event.signature.time
        const undated: EventFound = { kind: 'not_proven', reason: 'old_time' }
        const unproven: EventFound | null = isTimed ? undated : secretIn !== undefined ? { kind: 'not_proven', reason: 'wrong_secret' } : null
        for (const odd of ['[]', '{}', 'null', '7']) expect(await read(odd)).toEqual(unproven ?? nothing)
        if (event.inside !== undefined) for (const odd of ['', '%', 'bm8gSlNPTg==', '/w==', 7, null]) expect(await read(JSON.stringify(withAt(told, event.inside, odd)))).toEqual(nothing)
        expect(await read('{"half":')).toEqual(unproven ?? { kind: 'not_json' })
        expect(await read(body, undefined, [])).toEqual(nothing)
        expect(await read(body, undefined, [{ ...waiting, connection: 'another' }, { ...waiting, version: '999' }, { ...waiting, app: 'another' }])).toEqual(nothing)
        if (event.account !== undefined) {
          expect(await read(body, { account: { id: 'another-account', name: 'another-account' } })).toEqual(nothing)
          // one that names no account is about nobody, also while nobody can say whose account the connection has
          for (const account of [{ id: 'own-account', name: 'own-account' }, null]) expect(await read(withOther(event.account, null), { account })).toEqual(nothing)
          // nobody can say now whose account the connection has: the system sends it again
          expect(await read(body, { account: null })).toEqual({ kind: 'wait' })
        }
        const { person } = app.sign_in.service_account ?? {}
        if (event.account !== undefined && person !== undefined) {
          // the start works in one name, and nobody has to ask the system for it
          const settings = (...people: string[]) => ({ ...ourSettings(), sign_in: { service_account: { acts_for: people } } })
          const name = examples.account.name!
          const began = expect.objectContaining({ kind: 'proven', found: [expect.objectContaining({ trigger: 'p.w.t' })] })
          const by = (chosen: JsonObject, ...people: string[]) => read(body, { settings: settings(...people), account: null }, [{ ...waiting, chosen }])
          const { [person]: _, ...unnamed } = waiting.chosen
          expect([await by(unnamed, name, 'somebody@acme.test'), await by({ ...unnamed, [person]: name.toUpperCase() }, 'somebody@acme.test', name)]).toEqual([began, began])
          expect([await by(unnamed, 'somebody@acme.test', name), await by({ ...unnamed, [person]: 'somebody@acme.test' }, name, 'somebody@acme.test')]).toEqual([nothing, nothing])
        }
        if (!event.tells_only) for (const name of Object.keys(start.only ?? {})) expect(await read(body, undefined, [{ ...waiting, chosen: { [name]: 'another-one' } }])).toEqual(nothing)
      })

      test.concurrent('the settings of the area can hold it to a few, or forbid it', async () => {
        const settings = ourSettings()
        expect(await events({ settings: { ...settings, starts: [] } }).read('office', 'mine', await signed(body), [waiting])).toEqual({ kind: 'not_proven', reason: 'no_events' })
        for (const [name, field] of Object.entries(start.only ?? {})) {
          const own = String((sample.output as JsonObject)[field])
          const held = (values: string[]) => ({ ...settings, only: { ...(settings.only as JsonObject), [id]: { [name]: values } } })
          const free = { ...waiting, chosen: {} }
          expect(await events({ settings: held(['another-one']) }).read('office', 'mine', await signed(body), [free])).toEqual({ kind: 'proven', found: event.tells_only ? [{ trigger: 'p.w.t', entry: null }] : [] })
          expect(await events({ settings: held(['another-one', own]) }).read('office', 'mine', await signed(body), [free])).toMatchObject({ kind: 'proven', found: [{ trigger: 'p.w.t' }] })
        }
      })
    })
  }
}

/** The way to a value of an event, also when they come as a list. */
const inEach = ({ list }: Pick<AppEvent, 'list'>, place: Place): Place => (list === undefined ? place : [...(list === true ? [] : stepsOf(list)), '*', ...stepsOf(place)])
const withoutNext = (answer: Json, { ask: { answer: how = {} } }: StartDescription): Json => {
  const { next } = how
  const place = next === undefined ? undefined : 'cursor' in next ? next.cursor : 'link' in next ? next.link : undefined
  return place === undefined ? answer : withAt(answer, place, null)
}

/** The entry as the system would write it when it had happened at this time. */
function withTime(start: StartDescription, entry: Json, time: string): Json {
  const named = start.ask.answer?.fields?.[start.ask.time] ?? start.fields?.[start.ask.time] ?? [start.ask.time]
  const source = typeof named === 'object' && 'time' in named ? named.time : named
  if (typeof source !== 'string' && !Array.isArray(source)) throw new Error('A time that is made of other things needs a test of its own.')
  return withAt(entry, source, time)
}

/** The same body with this time in it, as a number where the example has a number. */
function withTimeAt(text: string, place: Place, seconds: number): string {
  let body: Json = null
  try {
    body = JSON.parse(text) as Json
  } catch {}
  const there = valueAt(body, place)
  if (there === undefined || there === null) return text
  const time = asWritten(String(there), seconds)
  return JSON.stringify(withAt(body, place, typeof there === 'number' ? Number(time) : time))
}

/** A header such as "t=1700000000,v1=5257a8", which says something else under this name. */
const sayingUnder = (header: string, name: string, value: string): string => header.split(',').map((one) => (one.startsWith(`${name}=`) ? `${name}=${value}` : one)).join(',')

/** A time in the way in which the example has one: as seconds, as thousandths of a second, or as a day with its hour. */
function asWritten(example: string | undefined, seconds: number): string {
  if (example !== undefined && Number.isNaN(Number(example))) return new Date(seconds * 1000).toISOString()
  return String(example !== undefined && example.length > 10 ? seconds * 1000 : seconds)
}
