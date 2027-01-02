/**
 * The common list of tests for the systems of the catalogue (CNX-3): what every ready connection has to do with a good answer, an empty one, a
 * hundred pages, each refusal, a lost answer, a slow one and a large one. It plays the system from the examples of its description, and is
 * strict: a request that is not exactly the one of the example is answered with 400 and its difference. So a system that is only a
 * description is tested here without a line of its own. (docs/agents/ready-connections.md)
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { isUtf8 } from 'node:buffer'
import { createHash, createHmac } from 'node:crypto'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { listIn, nextPage, valueAt, withPage, withSettings } from '@nexgile/agent-connectors/calls'
import { rightsFor } from '@nexgile/agent-connectors/rights'
import { fieldNameOf } from '@nexgile/agent-connectors/run'
import { type ActionDescription, type ActionExample, type AppAnswer, type AppDescription, type ExchangeExample, type Examples, type FileExample, isList, type Meaning, type Place, type SentExample, stepsOf } from '@nexgile/agent-connectors/schema'
import { asSent, attemptOf, bodyRead, difference, withAt, withRun } from '@nexgile/agent-connectors/testing'
import { withOwn } from '@nexgile/agent-spec/apps'
import { signsAt } from '@nexgile/agent-connectors/settings'
import { sentData } from '@nexgile/agent-spec/schema'
import { type AppConnector, type AppConnectorOptions, createAppConnector } from '../index.ts'
import { NOBODY } from '../connector.ts'
import { uuidOf } from '../values.ts'
import { EVENTS, type StartScene, startTests } from './start-tests.ts'
import { type Json, type JsonObject, placeOfFile, type SentFile, type ShownBefore, type ToolCall, type ToolOutcome } from '../../../contracts/index.ts'
import { paused } from '../../deadline.ts'
import { givenToUndo } from '../../../gateway/undo-input.ts'
import { bytesOfCame } from '../../../testing/came-along.ts'
import { NO_PAUSES } from '../../http/__tests__/paces-world.ts'
import { selfSignedClient } from '../../../../../../infra/dev/certificates.ts'

const SECRET = 'made-up-key-0123456789'
/** What signs the start of something, for a system where it is another word. */
const SIGNS = 'made-up words that both sides know'
const isSignedWith = (words: string, authorization: string): boolean => {
  const [, head, body, signature] = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(authorization) ?? []
  return signature !== undefined && createHmac('sha256', words).update(`${head}.${body}`).digest('base64url') === signature
}
const KEY = 'run-1/make-1'
const RUN = { key: KEY, uuid: uuidOf(KEY), uuid4: uuidOf(KEY, 4), attempt: attemptOf(1, '2027-03-30T10:00:00.123Z'), version: '"v-1"', since: '2027-03-30T10:00:00Z', until: '2027-03-30T11:00:00Z' }
/** A second after the end of the time that a start asks for. A function that counts back from now asks for the same each time. */
const NOW = new Date('2027-03-30T11:00:01Z')
const SHORT_MS = 300
/** The pauses before a request goes again, a fiftieth as long: 42 systems fail here thousands of times, and `way.test.ts` holds the pauses themselves. */
const shortly: typeof paused = (ms, signal) => paused(ms / 50, signal)
/** Calls within a second: more than any example has, so that nobody waits here for the next second. `gate.test.ts` holds the pace that a system asks for. */
const UNHURRIED = 1_000
const LIMIT = 1_000
/** So many questions of a function are on their way together at most. */
const AT_ONCE = 20

export interface Seen {
  method: string
  /** Behind the address of the system. */
  path: string
  query: Array<[string, string]>
  headers: Record<string, string>
  /** `base64:…` for bytes that are no text, as an example writes them. */
  body: string | null
}
interface Reply {
  status?: number
  headers?: Record<string, string>
  /** A text goes as it is, everything else as JSON. Undefined: nothing. */
  body?: unknown
  /** The line breaks before the answer. */
  lost?: true
  /** It never comes. */
  silent?: true
}
export type Play = (seen: Seen, count: number) => Reply

type First = (seen: Seen) => Reply | null

const BYTES = 'base64:'
const textIn = (bytes: Buffer): string => (isUtf8(bytes) ? bytes.toString('utf8') : `${BYTES}${bytes.toString('base64')}`)

/** One server for a whole file of tests. Every scene has an address of its own in it. */
class Stage {
  private readonly scenes = new Map<string, { base: string; play: Play; first: First; seen: Seen[] }>()
  private readonly server = http.createServer((request, response) => void this.answer(request, response))
  private count = 0

  async open(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
  }
  async close(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise((resolve) => this.server.close(resolve))
  }

  /** `first`: what the system says to something that is no part of the example. Nobody counts it. */
  scene(play: Play, first: First = () => null): { url: string; seen: Seen[] } {
    const name = `scene-${++this.count}`
    const url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/${name}`
    const seen: Seen[] = []
    this.scenes.set(name, { base: url, play, first, seen })
    return { url, seen }
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url!, 'http://made-up.test')
    const [, name = '', ...path] = url.pathname.split('/')
    const parts: Buffer[] = []
    for await (const part of request) parts.push(part as Buffer)
    const scene = this.scenes.get(name)
    if (!scene) return void response.writeHead(404).end()
    const body = textIn(Buffer.concat(parts))
    const seen: Seen = { method: request.method!, path: `/${path.join('/')}`, query: [...url.searchParams], headers: request.headers as Record<string, string>, body: body === '' ? null : body }
    const { status = 200, headers = {}, body: given, lost, silent } = scene.first(seen) ?? scene.play(seen, scene.seen.push(seen))
    if (silent) return
    if (lost) return void request.socket.destroy()
    const text = given === undefined ? '' : typeof given === 'string' ? given : JSON.stringify(given)
    response.writeHead(status, { ...(text !== '' && { 'content-type': 'application/json' }), ...headers }).end(text.startsWith(BYTES) ? Buffer.from(text.slice(BYTES.length), 'base64') : text)
  }
}

/**
 * Where two records can be made one and the old number still works, the system is asked before a change whether this record is still the one. That is no
 * part of what an action does, so no example has it (made-up/merged.test.ts). Here, it always is.
 */
const STILL_THE_ONE: Readonly<Record<string, { ask: readonly [name: string, value: string]; says(path: string): Json }>> = {
  dynamics: { ask: ['$select', '_masterid_value'], says: () => ({ _masterid_value: null }) },
  hubspot: { ask: ['properties', 'hs_object_id'], says: (path) => ({ id: path.slice(path.lastIndexOf('/') + 1), updatedAt: RUN.version }) },
}

/** What a system says beside the way to the next page: whether there is one. */
function goingOn(body: Json, next: AppAnswer['next'], isMore: boolean): Json {
  const { while: more, until: end } = next && ('cursor' in next || 'link' in next) ? next : {}
  const said = more === undefined ? body : withAt(body, more, isMore)
  return end === undefined ? said : withAt(said, end, !isMore)
}

/** Where a system that takes no bytes gets a file of an example, by its name. */
const LINKS = 'https://files.fabrikam.test/'
/** Files can lie at many hosts below one name: `/*.files.example.com` is the host of this request then. */
const baseOf = (address: string, path: string): string => {
  const host = /^\/[^/]+/.exec(path)?.[0] ?? ''
  return address.startsWith('/*.') && host.endsWith(address.slice(2)) ? host : address
}
/** The name behind "?" that takes the key at this address, for a system that takes it in no header there. */
const keyBehind = ({ sign_in: { key } }: AppDescription, at: string): string | null =>
  typeof key?.as === 'object' && 'header' in key.as && key.as.in_address?.at.includes(at) ? key.as.in_address.name : null
/** Whether this request is the one of the example. Otherwise the system says no, and says why. */
const strict = (app: AppDescription, addresses: Readonly<Record<string, string>>, at: string | undefined, seen: Seen, example: SentExample): string | null => {
  const base = baseOf(addresses[at ?? 'api']!, seen.path)
  if (!seen.path.startsWith(`${base}/`)) return `The request goes to ${seen.path}, and "${at ?? 'api'}" of ${app.name} is ${base}.`
  const behind = keyBehind(app, at ?? 'api')
  if (behind !== null) {
    const isSaidOnce = seen.query.filter(([name, value]) => name === behind && value === SECRET).length === 1 && !JSON.stringify(seen.headers).includes(SECRET)
    return isSaidOnce ? difference({ ...seen, path: seen.path.slice(base.length), query: seen.query.filter(([name]) => name !== behind) }, example) : `The key does not stand behind "?" as "${behind}", or it stands somewhere else too.`
  }
  return difference({ ...seen, path: seen.path.slice(base.length) }, example)
}

const exchangesOf = (example: ActionExample): ExchangeExample[] => [example, ...(example.then ?? [])]
/** What a call says of itself for a meaning. */
const codeOf = (meaning: Meaning): string => (meaning === 'not_possible' ? 'server_refused' : meaning)
/** With GraphQL, a question goes with POST too, and its first word says what it is. */
const isQuestion = ({ request: { method, body }, costs }: ExchangeExample): boolean => (['GET', 'HEAD'].includes(method) && costs !== true) || (typeof body === 'object' && body !== null && !Array.isArray(body) && typeof body.query === 'string' && /^\s*(\{|query\b)/.test(body.query))
/** Where everything goes with POST, also whose account it is, the function says of a question that it changes nothing and can be asked twice. */
const isLook = ({ account }: AppDescription, one: ExchangeExample): boolean => isQuestion(one) || (account?.request.method === 'POST' && one.prepares === true && one.repeats === true)
/** Whether the way sends it again by itself when nobody answers. */
const goesAgain = (one: ExchangeExample): boolean => isQuestion(one) || one.repeats === true

/** Everything that every ready connection has to do. */
export function appTests(app: AppDescription, examples: Examples, code: Pick<AppConnectorOptions, 'functions' | 'prepares' | 'fieldReaders'> = {}): void {
  const stage = new Stage()
  const fields = examples.settings ?? {}
  const client = { client_id: 'made-up-client' }
  // a program is somebody else where people work in their own mailboxes, and has tests of its own
  const isSomebodyElse = app.acts_for !== undefined || app.account.of_program !== undefined
  const mailboxes = app.acts_for ? [...new Set([...Object.values(examples.actions), ...Object.values(examples.starts ?? {})].flat().flatMap(({ input }) => textsIn((input as JsonObject)[app.acts_for!.field])))] : []
  // where nobody agrees and nobody has a key, a program signs a statement for one account
  const { consent, certificate } = app.sign_in
  const way: 'none' | 'key' | { [kind: string]: { client_id: string; acts_for?: string[]; user?: string } } = app.sign_in.none ? 'none' : app.sign_in.key ? 'key' : app.sign_in.program && !isSomebodyElse ? { program: client } : !consent && certificate ? { certificate: { ...client, ...(certificate.account && { user: certificate.account.example }) } } : { person: { ...client, ...(mailboxes.length > 0 && { acts_for: mailboxes }) } }
  const certified = typeof way === 'object' && 'certificate' in way ? { ...way.certificate, ...selfSignedClient() } : null
  /** After a no to a number, a system with a bin is asked whether its record was made one with another one. That changes nothing, and has its own tests (made-up/merged.test.ts). */
  const isMergeAsk = ({ method, path, query }: Seen): boolean => app.merged !== undefined && method === 'GET' && path.endsWith('/queryAll') && query.some(([, value]) => value.startsWith('SELECT Id, IsDeleted, MasterRecordId FROM '))
  const isTokenAsk = ({ path, body }: Seen): boolean => path.endsWith('/made-up-token') || (typeof way === 'object' && !('person' in way) && /(?:^|&)grant_type=/.test(body ?? ''))
  const forPerson = typeof way === 'object' && 'person' in way ? 'person-1' : null
  /** `/bot<key>` for a system that finds the key in the address. */
  const { as } = app.sign_in.key ?? {}
  /** Those that take a signature with other words. */
  const signed = signsAt(app)
  const keyInPath = typeof as === 'object' && 'path' in as ? `${as.path}${SECRET}` : ''
  /** Where a key is asked about itself, it stands behind the path, and the examples have it without. */
  const ofItself = (request: SentExample): SentExample => (typeof as === 'object' && 'header' in as && as.asks_itself === request.path ? { ...request, path: `${request.path}/${SECRET}` } : request)
  /** The addresses at the made-up copy, without the part of the scene: `/api.todoist.com/api/v1`. */
  const addresses = Object.fromEntries(Object.entries(app.addresses).map(([name, address]) => [name, `/${address.replace(/\$\{settings\.(\w+)\}/g, (_, field: string) => fields[field] ?? '').replace(/^https:\/\//, '').replace(/\/+$/, '')}${name === 'api' ? keyInPath : ''}`]))

  /** The token that a system wants beside each change, and the cookies that go with it. */
  const { change_token: guard } = app
  const [TOKEN, COOKIES] = ['made-up-token-for-changes', ['made_up_session=9876-made-up; path=/; HttpOnly', 'made_up_guard=5432-made-up; secure']]
  const guarded = ({ method, headers }: Seen): Reply | null => {
    const said = guard && headers[guard.header.toLowerCase()]
    if (method === 'GET' || method === 'HEAD') return said === guard?.ask && said !== undefined ? { headers: { [guard!.header]: TOKEN, 'set-cookie': COOKIES as never }, body: {} } : null
    return !guard || (said === TOKEN && headers.cookie === COOKIES.map((one) => one.split(';')[0]).join('; ')) ? null : { status: 403, headers: { [guard.header]: guard.again }, body: { message: 'The token is missing.' } }
  }

  const still = STILL_THE_ONE[app.id]
  const isStillTheOne = ({ method, path, query }: Seen): Reply | null => (still && method === 'GET' && JSON.stringify(query) === JSON.stringify([still.ask]) ? { body: still.says(path) } : null)

  function connected(play: Play, given: Record<string, string> = fields, sign_in: Json = way, hasEvents = true): { connector: AppConnector; seen: Seen[]; url: string; settings: JsonObject } {
    const { url, seen } = stage.scene((one, count) => (isTokenAsk(one) ? { body: { access_token: SECRET, token_type: 'bearer', expires_in: 3600 } } : play(one, count)), (one) => guarded(one) ?? isStillTheOne(one))
    const settings: JsonObject = { app: app.id, sign_in, per_second: UNHURRIED, ...(Object.keys(given).length > 0 && { fields: given }), only: onlyOf(app, examples), ...(Object.values(app.actions).some((one) => one.when_named) && { actions: Object.keys(app.actions), starts: Object.keys(app.starts ?? {}) }), made_up: url }
    return { connector: createAppConnector({ apps: { [app.id]: app }, ...code, paces: NO_PAUSES, pause: shortly, now: () => NOW, eventsOf: async () => (hasEvents ? EVENTS : null), connectionOf: async () => ({ settings, secret: way === 'none' ? null : certified ? `${certified.key}\n${certified.certificate}` : signed.length > 0 ? JSON.stringify({ key: SECRET, signing_key: SIGNS }) : SECRET, scope: null, ...(app.own_tokens && { tokenFor: async () => SECRET }) }) }), seen, url, settings }
  }

  const callOf = (id: string, { version }: ActionDescription, input: JsonObject, more: Partial<ToolCall> = {}): ToolCall => ({
    areaId: 'office', connection: 'mine', operation: { app: app.id, action: id, version, ...(isList(app.actions[id]!) && { limit: LIMIT }), ...(app.actions[id]!.changes && { key_sent_as: 'connection' }) }, input, outputSchema: null, forPerson,
    attemptId: app.actions[id]!.changes ? RUN.attempt : null, key: app.actions[id]!.repeat === 'key' ? KEY : null, expectVersion: app.actions[id]!.changes ? RUN.version : null, timeoutMs: 20_000, ...more,
  })
  const askOf = async (connector: AppConnector, id: string, call: ToolCall): Promise<ToolOutcome> => {
    const outcome = await (app.actions[id]!.changes ? connector.write(call) : connector.read(call))
    // whatever it is, nobody gets to read the secret in it, and not in a file either. A large file as a list of numbers would take seconds and hide it
    const all = JSON.stringify(outcome, (_, value: unknown) => (value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : value))
    for (const secret of [...(way === 'none' ? [] : [SECRET]), ...(signed.length > 0 ? [SIGNS] : []), TOKEN, '9876-made-up']) if (all.includes(secret)) throw new Error(`The secret "${secret}" stands in what came back`)
    return outcome
  }

  /** What the package says of the answer when it names fields that the company has added. Otherwise it takes all that comes. */
  const schemaOf = ({ output, own_fields: about }: ActionDescription, own: ActionExample['own'], more: ActionExample['own'] = {}): JsonObject | null =>
    own === undefined ? null : (withOwn(output, about?.output, { ...own, ...more }) as unknown as JsonObject)
  /** Whether a request goes to the system for this. */
  const isAsked = (seen: Seen, { request }: { request: SentExample }): boolean => Object.keys(addresses).some((at) => strict(app, addresses, at, seen, request) === null)
  /** Whose account it is, a function hears from the connector, which asks the system once for all of them. A function that asks by itself has it in its examples. */
  const { request: who, answer: whose } = examples.account
  const asks = (part: unknown): boolean => (Array.isArray(part) ? part.some(asks) : typeof part === 'object' && part !== null && ((part as Partial<SentExample>).path === who.path && (part as Partial<SentExample>).method === who.method && Bun.deepEquals((part as Partial<SentExample>).query ?? {}, who.query ?? {}) ? true : Object.values(part).some(asks)))
  const account: NonNullable<ActionExample['before']> = asks([examples.actions, examples.starts ?? {}]) ? [] : [{ request: who, answer: whose }]
  /** What is asked before `mine`, such as which fields there are. */
  const early = (example: Pick<ActionExample, 'before'>, seen: Seen, mine: readonly SentExample[] = []) => (mine.some((request) => isAsked(seen, { request })) ? undefined : [...(example.before ?? []), ...(examples.fields_of?.asks ?? []), ...(examples.fields_of?.others ?? []), ...account].find((one) => isAsked(seen, one)))
  /** The files that the input of an example names: their names are their numbers. */
  const filesOf = (files: ActionExample['files'] = {}, hasLinks = false): ReadonlyMap<string, SentFile> => new Map(Object.entries(files).map(([name, { type, text }]) => {
    const bytes = text.startsWith(BYTES) ? Buffer.from(text.slice(BYTES.length), 'base64') : Buffer.from(text, 'utf8')
    return [name, { id: name, name, mediaType: type, size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'), read: () => piecesOf(bytes), ...(hasLinks && { link: `${LINKS}${name}` }) }]
  }))
  /** The call of an example, with what its function has written down before. */
  const callFor = (id: string, action: ActionDescription, example: ActionExample, more: Partial<ToolCall> = {}, known: JsonObject | null = (example.known as JsonObject | undefined) ?? null): ToolCall & { written: JsonObject[] } => {
    const written: JsonObject[] = []
    // what a person sees before the yes has its own requests, and its own tests: an example begins after the yes
    const call = callOf(id, action, example.input as JsonObject, { ...(action.shows !== undefined && { agreed: (example.agreed as unknown as ShownBefore | undefined) ?? { parts: [], facts: [] } }), outputSchema: schemaOf(action, example.own), files: filesOf(example.files, action.fetches !== undefined), ...(example.version !== undefined && { expectVersion: example.version }), ...(action.changes && { memory: { known, write: async (value) => void written.push(value) } }), ...more })
    if (example.limit !== undefined && more.operation === undefined) call.operation = { ...call.operation, limit: example.limit }
    return { ...call, written }
  }
  /** What came, with the names of the files in place of their places, as an example says it. */
  const outputOf = (outcome: ToolOutcome): { output: Json; kept: Record<string, FileExample> } | null => {
    if (outcome.kind !== 'done') return null
    const { output, files = [] } = outcome
    const named = files.reduce((text, { name }, at) => text.replaceAll(JSON.stringify(placeOfFile(at)), JSON.stringify(name)), JSON.stringify(output))
    return { output: JSON.parse(named) as Json, kept: Object.fromEntries(files.map((file) => [file.name, { type: file.mediaType!, text: textIn(Buffer.from(bytesOfCame(file))) }])) }
  }

  /** The example with the number of entries that this limit asks for. */
  const exampleOf = (action: ActionDescription, raw: ActionExample, run: typeof RUN = RUN): ActionExample => {
    const example = withRun(raw, run)
    const size = action.answer?.size
    if (!size) return example
    const entries = Math.min(size.most, LIMIT + 1)
    const { request } = example
    return { ...example, request: size.in === 'body' ? { ...request, body: withPage(request.body, { [size.as]: entries }) } : { ...request, query: { ...request.query, [size.as]: String(entries) } } }
  }
  /** The same for a request of a function, which names its address itself. */
  const strictAnywhere = (seen: Seen, request: SentExample): string | null => (isAsked(seen, { request }) ? null : strict(app, addresses, Object.keys(addresses).find((at) => seen.path.startsWith(`${baseOf(addresses[at]!, seen.path)}/`)) ?? 'api', seen, request))
  /** Plays the example, request by request. */
  const playing = (action: ActionDescription, example: ActionExample): Play => (seen, count) => {
    const all = exchangesOf(example)
    // a function may ask for several records at the same time, and nobody knows which question arrives first. One that got no answer comes again beside the others
    const one = action.request || (all[count - 1] && isAsked(seen, all[count - 1]!)) ? all[count - 1] : (all.slice(Math.max(0, count - 1 - AT_ONCE), count - 1 + AT_ONCE).find((each) => isAsked(seen, each)) ?? all[count - 1])
    if (!one) return { status: 400, body: { message: `There is no request ${count} in the example.` } }
    const { request, status, headers, answer } = one
    const wrong = action.request ? strict(app, addresses, action.request.at, seen, request) : strictAnywhere(seen, request)
    return wrong === null ? { status, headers, body: asSent(answer) } : { status: 400, body: { message: wrong } }
  }

  beforeAll(() => stage.open())
  afterAll(() => stage.close())

  test.concurrent('the account of the connection is read, and nothing is changed', async () => {
    const { also } = app.account
    let refuses = false
    const { connector, seen } = connected((one, count) => {
      const wrong = also && count % 2 === 0 ? strict(app, addresses, also.at, one, { method: also.method, path: also.path, ...(also.query && { query: also.query }) } as SentExample) : strict(app, addresses, app.account.request.at, one, ofItself(withRun(examples.account.request, RUN)))
      if (also && count % 2 === 0 && refuses) return { status: 403 }
      return wrong === null ? { body: count % 2 === 0 && also ? {} : examples.account.answer } : { status: 400, body: { message: wrong } }
    })
    const { name, id } = way === 'none' ? { name: app.name, id: NOBODY } : certified ? { name: certified.user, id: certified.user } : examples.account
    expect(await connector.account('office', 'mine', forPerson)).toMatchObject({ ok: true, name, id })
    expect(seen.filter(({ method }) => method !== 'GET').length).toBe(seen.filter(isTokenAsk).length + (app.account.request.method === 'GET' ? 0 : 1))
    // whoever gets an access has shown who it is (certificate.test.ts), and nothing more is asked
    if (certified) return
    refuses = true
    if (also) expect(await connector.account('office', 'mine', forPerson)).toMatchObject({ ok: false, code: 'not_allowed' })
    const { connector: closed } = connected(() => ({ status: 401 }))
    expect(await closed.account('office', 'mine', forPerson)).toMatchObject({ ok: false, code: 'sign_in_needed' })
    for (const body of [undefined, {}, [], null, '<html>']) expect(await connected(() => ({ body })).connector.account('office', 'mine', forPerson)).toMatchObject({ ok: false })
  })

  describe.each(Object.entries(app.actions))('%s', (id, action) => {
    const example = exampleOf(action, examples.actions[id]!.find((one) => !isList(action) || (one.output as Json[]).length > 0) ?? examples.actions[id]![0]!)
    const input = example.input as JsonObject
    /** What the action itself asks. A function can ask for the columns of a list as its own work. */
    const itsOwn = (one: ActionExample): SentExample[] => (action.request ? [one.request] : exchangesOf(one).map(({ request }) => request))
    /** The system answers what is asked first. `play` gets the rest. */
    const connect = (play: Play, one = example, mine: readonly SentExample[] = itsOwn(one)) => {
      let count = 0
      return connected((seen) => {
        const first = early(one, seen, mine)
        return first ? { status: first.status, body: asSent(first.answer) } : play(seen, ++count)
      })
    }
    const isSentAgain = !action.changes || action.repeat === 'key' || goesAgain(example)

    if (action.undo) test('what takes it back can be asked with what each example took and gave', () => {
      const { input: wanted } = app.actions[action.undo!]!
      for (const { input: took, output: gave } of examples.actions[id]!.map((one) => withRun(one, RUN))) {
        const known = { ...(took as JsonObject), ...(typeof gave === 'object' && gave !== null && !Array.isArray(gave) ? (gave as JsonObject) : {}) }
        const sent = sentData(wanted, givenToUndo(wanted, known))
        expect({ took, problems: sent.ok ? [] : sent.problems }).toEqual({ took, problems: [] })
      }
    })
    const call = (more: Partial<ToolCall> = {}, known?: JsonObject | null) => callFor(id, action, example, more, known)
    /** Only a function makes requests that change nothing on the way to a change. */
    const isChange = (one: ExchangeExample): boolean => action.changes && !isQuestion(one) && one.prepares !== true && (one.status ?? 200) < 400
    /** What is known when nobody answers the first request, or answers something else. */
    const unclear = !action.changes || isChange(example) ? 'not_known' : 'not_sent'
    const requests = (seen: Seen[]) => seen.filter((one) => !isTokenAsk(one) && !isMergeAsk(one) && !early(example, one, itsOwn(example)))

    test.concurrent('a good answer gives what the examples say, for exactly their requests', async () => {
      for (const raw of examples.actions[id]!) {
        const one = exampleOf(action, raw)
        const { connector, seen } = connect(playing(action, one), one)
        const itsCall = callFor(id, action, one)
        const outcome = await askOf(connector, id, itsCall)
        expect(outcome).toMatchObject({ kind: 'done', more: one.more === true })
        expect(outputOf(outcome)).toEqual({ output: one.output as Json, kept: one.kept ?? {} })
        const its = [...(one.before ?? []), ...exchangesOf(one)]
        const asksWho = (sent: Seen) => account.some((each) => isAsked(sent, each))
        const others = seen.filter((sent) => !isTokenAsk(sent) && !isMergeAsk(sent) && !asksWho(sent))
        expect([others.length, seen.filter(isTokenAsk).length <= 1, seen.filter(asksWho).length <= 1]).toEqual([its.length, true, true])
        expect(itsCall.written.at(-1)).toEqual(one.written as JsonObject | undefined)
        // what is written down is for the next try, so an example has to show that one too
        if (one.written) expect(examples.actions[id]!.some(({ known }) => known !== undefined)).toBeTrue()
        // whoever keeps the files of a system gets no word of the sign-in, and everybody else has to
        for (const { path, query, headers, body } of requests(seen)) {
          // the files of a system can lie at the host of an interface that wants a token of its own
          const isOwn = Object.entries(app.own_tokens ?? {}).some(([at, { rights_begin: begin }]) => path.startsWith(`${addresses[at]!}/`) && rightsFor(action, one.input as JsonObject).some((right) => right.startsWith(begin)))
          // "https://*.freshdesk.com" is every host where files lie, and the host of the customer, which is named in full, is none of them
          const isNamed = Object.entries(addresses).some(([at, base]) => !(app.stores ?? []).includes(at) && !(at in (app.own_tokens ?? {})) && !base.includes('*') && path.startsWith(`${base}/`))
          const isStore = !isOwn && (app.stores ?? []).some((at) => path.startsWith(`${baseOf(addresses[at]!, path)}/`) && (!isNamed || !addresses[at]!.includes('*')))
          // the start of a workflow has a signature, and never the key
          if (signed.some((at) => path.startsWith(`${addresses[at]!}/`))) {
            expect({ path, isSigned: isSignedWith(SIGNS, String(headers.authorization)), hasKey: JSON.stringify([headers, query, body]).includes(SECRET) || JSON.stringify([headers, query, body]).includes(SIGNS) }).toEqual({ path, isSigned: true, hasKey: false })
            continue
          }
          expect({ path, isSignedIn: JSON.stringify(headers).includes(SECRET) || JSON.stringify(headers).includes('Basic ') || (keyInPath !== '' && path.includes(`${keyInPath}/`)) || query.some(([, value]) => value === SECRET) || (app.soap !== undefined && body?.includes(`>${SECRET}</${app.soap.session[1]}>`) === true) }).toEqual({ path, isSignedIn: !isStore && way !== 'none' })
          if (way === 'none') expect(Object.keys(headers).filter((name) => /auth|token|key|cookie/i.test(name))).toEqual([])
        }
      }
    })

    test.concurrent('an empty answer is an empty list, or none at all', async () => {
      const { answer = {} } = action
      // which answers of several make an empty list, only an example can say
      if (isList(action) && action.code !== undefined) expect(examples.actions[id]!.some(({ output }) => (output as Json[]).length === 0)).toBeTrue()
      else if (isList(action)) {
        const { connector } = connect(() => ({ body: withAt(withoutNext(example.answer, action), answer.list, []) }))
        expect(await askOf(connector, id, call())).toMatchObject({ kind: 'done', output: [], more: false })
      }
      const nothing = await askOf(connect(() => ({ status: 204 })).connector, id, call())
      const mayBeEmpty = !isList(action) && (action.output.type !== 'object' || (action.output.required ?? []).length === 0) && answer.says_no?.yes === undefined
      // of a change that was taken without a word nobody knows its number, and the check of the package looks for it
      if (action.changes) expect(nothing.kind).toMatch(action.code !== undefined ? /^(done|not_known|not_sent|refused)$/ : answer.says_no?.yes === undefined ? /^done$/ : /^(done|not_known)$/)
      else expect(nothing.kind).toBe(mayBeEmpty ? 'done' : 'refused')
    })

    if (isList(action) && action.code === undefined) {
      test.concurrent('up to a hundred pages come in their order, and no more is asked than is wanted', async () => {
        const { answer = {} } = action
        const [entry] = listIn(example.answer, answer) ?? []
        if (entry === undefined) throw new Error(`"${id}" needs an example with an entry.`)
        const { next, size } = answer
        const full = next !== undefined && ('page' in next || 'skip' in next)
        const { full: whole, pages: most = 100 } = next && 'page' in next ? next : {}
        const each = full ? Math.min(whole ?? size?.most ?? 1, LIMIT + 1) : 1
        // a system that takes few calls in a second is not hurried for a test
        const pages = next === undefined ? 1 : Math.min(most, (app.pace?.per_second ?? 100) * 4)
        const { connector, seen, url } = connect((one, count) => {
          const list = Array.from({ length: full && count === pages ? Math.max(0, each - 1) : each }, () => entry)
          const isLast = count >= pages
          const link = `${url}${addresses[action.request?.at ?? 'api']!}${action.request!.path.replace(/\{(\w+)\}/g, (_, field: string) => encodeURIComponent(String(input[field])))}?page=${count + 1}`
          let body = withAt(example.answer, answer.list, list)
          if (next && 'cursor' in next) body = withAt(body, next.cursor, isLast ? null : `page-${count + 1}`)
          if (next && 'link' in next) body = withAt(body, next.link, isLast ? null : link)
          body = goingOn(body, next, !isLast)
          return { body, ...(next && 'link_header' in next && !isLast && { headers: { link: `<${url}/first>; rel="first", <${link}>; rel="next"` } }) }
        })
        const outcome = await askOf(connector, id, call())
        const there = each * (pages - 1) + (full ? Math.max(0, each - 1) : each)
        expect(outcome).toMatchObject({ kind: 'done', more: there > LIMIT })
        expect((outcome as { output: Json[] }).output.length).toBe(Math.min(there, LIMIT))
        const sent = requests(seen)
        if (there <= LIMIT) expect(sent.length).toBe(pages)
        for (const [index, one] of sent.entries()) {
          if (index === 0 || next === undefined) continue
          const wanted = nextPage(next, { answer: 'cursor' in next ? withAt({}, next.cursor, `page-${index + 1}`) : {}, link: null, page: index, count: each, had: each * index, size: each })
          if ('link' in next || 'link_header' in next) expect(Object.fromEntries(one.query)).toEqual({ page: String(index + 1) })
          else if (next.in === 'body') expect(bodyRead(one.body, one.headers['content-type'] ?? '')).toMatchObject(withPage({}, (wanted as { body: JsonObject }).body) as JsonObject)
          else expect(Object.fromEntries(one.query)).toMatchObject(Object.fromEntries(Object.entries((wanted as { query: JsonObject }).query).map(([name, value]) => [name, String(value)])))
        }
        // a small limit asks for one entry more than it needs, and gives no more than it says
        const few = await askOf(connector, id, call({ operation: { ...call().operation, limit: 1 } }))
        expect((few as { output: Json[] }).output.length).toBe(1)
      }, 30_000)

      test.concurrent('a list whose next page is the same again ends, and an address of somebody else is never called', async () => {
        const { answer = {} } = action
        const { next } = answer
        if (next === undefined || 'page' in next || 'skip' in next) return
        const place = 'cursor' in next ? next.cursor : 'link' in next ? next.link : null
        const at = (value: string): Play => () => ({ body: place === null ? example.answer : goingOn(withAt(example.answer, place, value), next, true), ...(place === null && { headers: { link: `<${value}>; rel="next"` } }) })
        const isLink = !('cursor' in next)
        const circle = connect(at(isLink ? action.request!.path : 'same'))
        expect(await askOf(circle.connector, id, call())).toMatchObject({ kind: 'refused', code: 'bad_answer' })
        if (!isLink) return
        const away = connect(at('https://evil.example.test/next'))
        expect(await askOf(away.connector, id, call())).toMatchObject({ kind: 'refused', code: 'redirected' })
        expect(requests(away.seen).length).toBe(1)
      })
    }

    test.concurrent('each refusal says what it is, and a right that is missing has its name and where to get it', async () => {
      const refusals = { 401: 'sign_in_needed', 403: 'not_allowed', 404: 'not_found', 409: 'server_refused', 412: 'version_changed', 422: 'server_refused', ...app.refusals?.statuses }
      for (const [status, code] of Object.entries(refusals)) {
        if (example.takes?.includes(Number(status))) continue
        const { connector, seen } = connect(() => ({ status: Number(status), body: { message: `No. ${SECRET}` } }))
        const outcome = await askOf(connector, id, call())
        // the same call came before and is not done yet
        if (code === 'still_running') {
          expect(outcome.kind).toBe(action.changes ? unclear : 'not_known')
          continue
        }
        expect(outcome).toMatchObject({ kind: 'refused', code: code === 'not_possible' ? 'server_refused' : code })
        // it is asked again after a pause, which has a test of its own
        if (code === 'too_many_calls') continue
        if (status === '403') {
          const { message } = outcome as { message: string }
          expect(message).toContain(withSettings(app.rights_page, fields))
          for (const right of rightsFor(action, input)) expect(message).toContain(app.rights[right]!.title.en)
        }
        // one that signs in as a program asks once for another token
        expect(requests(seen).length).toBe(status === '401' && typeof way === 'object' && !('person' in way) ? 2 : 1)
      }
    })

    if (action.holds_version) {
      test.concurrent('a change that rests on an older version is refused, and nothing that changes something is sent', async () => {
        for (const raw of examples.actions[id]!) {
          const one = exampleOf(action, raw)
          const { connector, seen } = connect(playing(action, one), one)
          const outcome = await askOf(connector, id, callFor(id, action, one, { expectVersion: 'an older one' }))
          // where the try before this one has made the change, the newer version is its own, and nothing is left to do
          const isMade = one.known !== undefined && exchangesOf(one).every((exchange) => isLook(app, exchange))
          expect(outcome).toMatchObject(isMade ? { kind: 'done' } : { kind: 'refused', code: 'version_changed' })
          const asked = [...(one.before ?? []), ...account, ...exchangesOf(one).filter((exchange) => isLook(app, exchange))]
          expect(seen.filter((sent) => !isTokenAsk(sent) && !asked.some((question) => isAsked(sent, question)))).toEqual([])
        }
      })
    }

    test.concurrent('too many calls, a failure of the server, a broken line: a read is asked again, and a change only when the system knows its key', async () => {
      // after a change of which nobody knows the end, it may look for what is left behind over there, and do nothing more before it knows
      const howOften = (seen: Seen[]) => requests(seen).filter((one, at) => !action.changes || at === 0 || one.method !== 'GET' || isAsked(one, example)).length
      const good = playing(action, example)
      const busy = connect((seen, count) => (count <= 2 ? { status: 429, headers: { 'retry-after': '0' } } : good(seen, count - 2)))
      const outcome = await askOf(busy.connector, id, call())
      if (isSentAgain) expect(outputOf(outcome)?.output).toEqual(example.output as Json)
      // a function that reads this answer itself knows that nothing was done
      else expect([outcome.kind, 'code' in outcome && outcome.code, requests(busy.seen).length]).toEqual([example.takes?.includes(429) ? 'not_sent' : 'refused', 'too_many_calls', 1])
      for (const broken of [{ status: 500 }, { status: 503 }, { lost: true }] as Reply[]) {
        const { connector, seen } = connect((one, count) => (count <= 2 ? broken : good(one, count - 2)))
        const again = await askOf(connector, id, call())
        if (action.changes && !goesAgain(example)) expect([again.kind, howOften(seen)]).toEqual([unclear, 1])
        else expect(outputOf(again)?.output).toEqual(example.output as Json)
      }
      const dead = connect(() => ({ status: 500 }))
      expect((await askOf(dead.connector, id, call())).kind).toBe(unclear)
      expect(howOften(dead.seen)).toBe(action.changes && !goesAgain(example) ? 1 : 3)
    }, 30_000)

    test.concurrent('an answer that never comes ends in time, and one that is too large is not read', async () => {
      const began = performance.now()
      // what is read before a change is answered, and a busy machine needs time for that
      const timeoutMs = example.before ? 5 * SHORT_MS : SHORT_MS
      expect(await askOf(connect(() => ({ silent: true })).connector, id, call({ timeoutMs }))).toMatchObject({ kind: unclear, code: 'timeout' })
      expect(performance.now() - began).toBeLessThan(timeoutMs + 5_000)
      const large = await askOf(connect(() => ({ body: { much: 'x'.repeat(10_500_000) } })).connector, id, call())
      // a file may be that large
      if (!(example.kept && large.kind === 'done')) expect(large.kind).toBe(isChange(example) ? 'not_known' : action.changes ? 'not_sent' : 'refused')
    }, 30_000)

    test.concurrent('an answer of another form is never taken for a good one', async () => {
      for (const body of ['<html>Sign in</html>', '{"half":', '[]', 'null', '"text"', '7', '{}', JSON.stringify({ [String((action.answer?.list as string | undefined) ?? 'x')]: 'no list' })]) {
        const outcome = await askOf(connect(() => ({ body })).connector, id, call())
        if (outcome.kind !== 'done') continue
        // it can only be done when nothing has to be in the answer
        if (isList(action)) expect(outcome.output).toEqual([])
        else expect(action.output.type === 'object' ? (action.output.required ?? []).filter((name) => !Object.hasOwn((outcome.output ?? {}) as object, name) && outcome.output !== null) : []).toEqual([])
      }
    }, 30_000)

    if (app.refusals) {
      test.concurrent('a code says more than a bad status, and a day whose calls are used up is no refusal of this one', async () => {
        const { code, codes } = app.refusals!
        const isTaken = example.takes?.includes(403) === true
        for (const [name, meaning] of Object.entries(codes)) {
          // what a 403 means for it, such a function says itself. Only a day that is used up ends every call
          if (isTaken && meaning !== 'day_used_up') continue
          const { connector, seen } = connect(() => ({ status: 403, body: withAt(undefined, code, name) }))
          const outcome = await askOf(connector, id, call({ timeoutMs: 5_000 }))
          if (meaning === 'still_running') {
            expect(outcome.kind).toBe(unclear)
            continue
          }
          expect(outcome).toMatchObject({ kind: 'refused', code: codeOf(meaning) })
          if (meaning !== 'day_used_up') continue
          // for some minutes nobody asks again, and that is no refusal either
          const before = seen.length
          expect(await askOf(connector, id, call({ timeoutMs: 5_000 }))).toMatchObject({ kind: 'not_sent', code: meaning })
          expect(seen.length).toBe(before)
        }
        // another code leaves the status its meaning
        if (!isTaken) expect(await askOf(connect(() => ({ status: 403, body: withAt(undefined, code, 'something-else') })).connector, id, call())).toMatchObject({ kind: 'refused', code: 'not_allowed' })
      }, 30_000)

      test.concurrent('the words beside a code can mean another thing, and a person reads which field is wrong', async () => {
        const { code, unless = [], details = [] } = app.refusals!
        const isFirst = action.changes && example.prepares !== true && !['GET', 'HEAD'].includes(example.request.method) && action.prepare === undefined
        for (const one of unless.filter((one) => one.only_changes !== true || isFirst)) {
          const words = `So it is: ${one.says.toUpperCase()}.`
          const answer = one.status === undefined ? { status: 403, body: withAt(withAt(undefined, code, one.code!), [...stepsOf(code).slice(0, -1), 'words'], words) } : { status: one.status, body: { words } }
          expect(await askOf(connect(() => answer).connector, id, call({ timeoutMs: 5_000 }))).toMatchObject({ kind: 'refused', code: codeOf(one.means) })
        }
        for (const { at, says } of details) {
          const place = stepsOf(at).map((step, index, all) => (step !== '*' ? step : index === all.length - 1 ? 0 : 'First'))
          if (says === undefined) {
            const outcome = await askOf(connect(() => ({ status: 400, body: withAt(undefined, place, 'These are the words.') })).connector, id, call())
            expect((outcome as { message: string }).message).toContain('These are the words.')
            continue
          }
          const names = [...says.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]!)
          const body = names.reduce<Json | undefined>((value, name, index) => withAt(value, [...place, ...name.split('.').map((step) => (/^\d+$/.test(step) ? Number(step) : step))], `word ${index}`), undefined)
          const outcome = await askOf(connect(() => ({ status: 400, body })).connector, id, call())
          expect((outcome as { message: string }).message).toContain(names.reduce((text, name, index) => text.replace(`{${name}}`, `word ${index}`), says))
        }
      }, 30_000)
    }

    const { own_fields: about } = action
    const unknown = 'no_such_field_x'
    if (about?.output !== undefined) {
      test.concurrent('a field of the company that is not there, or that the account may not see, is missing and not empty, and somebody hears it', async () => {
        const { connector } = connect(playing(action, example))
        const outcome = await askOf(connector, id, call({ outputSchema: schemaOf(action, example.own ?? {}, { [unknown]: { type: 'string', nullable: true } }) }))
        expect(outcome).toMatchObject({ kind: 'done' })
        const { output, notes } = outcome as { output: Json; notes: string[] }
        for (const one of [output].flat() as JsonObject[]) expect(Object.keys(one[about.output!] as JsonObject)).not.toContain(unknown)
        expect(notes.join(' ')).toMatch(new RegExp(`"${unknown}".* does not mean that it is empty`))
      })
    }
    if (about?.input !== undefined) {
      test.concurrent('a field of the company that is not there is refused before anything is changed', async () => {
        const { connector, seen } = connect(playing(action, example))
        const outcome = await askOf(connector, id, call({ input: { ...input, [about.input!]: { ...(input[about.input!] as JsonObject), [unknown]: 'x' } } }))
        expect(outcome).toMatchObject({ kind: action.changes ? 'not_sent' : 'refused', code: 'bad_input' })
        expect((outcome as { message: string }).message).toContain(`"${unknown}"`)
        expect(await askOf(connector, id, call({ input: { ...input, [about.input!]: 'a text' } }))).toMatchObject({ code: 'bad_input' })
        expect(requests(seen).length).toBe(0)
      })
    }
    if (example.before) {
      test.concurrent('when what has to be asked first goes wrong, nothing else is sent, and nobody says that something may have happened', async () => {
        // a function may ask something of its own first, such as whose case it is
        const all = exchangesOf(example)
        const opening = action.changes ? all.slice(0, all.findIndex(isChange)) : []
        for (const reply of [{ status: 403 }, { status: 500 }, { lost: true }, { body: '<html>' }, { body: '{}' }, { body: 'null' }] as Reply[]) {
          const opened = (one: Seen) => opening.find(({ request }) => isAsked(one, { request }))
          const { connector, seen } = connected((one) => {
            const own = opened(one)
            return early(example, one) ? reply : own ? { status: own.status, body: asSent(own.answer) } : { status: 500 }
          })
          const outcome = await askOf(connector, id, call())
          expect(outcome.kind).toMatch(action.changes ? /^(refused|not_sent)$/ : /^(refused|not_known)$/)
          expect(requests(seen).filter((one) => !opened(one)).length).toBe(0)
        }
      }, 30_000)
    }

    const { says_no: no } = action.answer ?? {}
    if (no) {
      test.concurrent('a refusal behind a good status is a refusal', async () => {
        const refusal = (code: Json, status: number): Json => {
          const inside = [[no.code, code], [no.status, status], [no.words, `Not possible. ${SECRET}`]].reduce<Json>((value, [place, put]) => (place === undefined ? value : withAt(value, place as Place, put as Json)), {})
          const said = withAt(example.answer, no.at, no.code === undefined && no.status === undefined && no.words === undefined ? code : inside, RUN)
          return no.beside === undefined ? said : withAt(said, no.beside, `Not possible. ${SECRET}`, RUN)
        }
        const answered = await askOf(connect(() => ({ body: refusal('no_such_thing', 400) })).connector, id, call())
        expect(answered.kind).toBe('refused')
        if (no.words || no.beside) expect((answered as { message: string }).message).toContain('Not possible.')
        expect(JSON.stringify(answered)).not.toContain(SECRET)
        if (no.status) {
          expect(await askOf(connect(() => ({ body: refusal('x', 403) })).connector, id, call())).toMatchObject({ kind: 'refused', code: 'not_allowed' })
          expect((await askOf(connect(() => ({ body: refusal('x', 500) })).connector, id, call({ timeoutMs: 5_000 }))).kind).toBe('not_known')
        }
        for (const [code, meaning] of Object.entries(no.codes ?? {})) {
          expect(await askOf(connect(() => ({ body: refusal(code, 400) })).connector, id, call({ timeoutMs: 5_000 }))).toMatchObject(meaning === 'still_running' ? { kind: 'not_known' } : { kind: 'refused', code: codeOf(meaning) })
        }
        if (no.yes !== undefined) {
          const unsaid = await askOf(connect(() => ({ body: withAt(example.answer, no.at, null, RUN) })).connector, id, call())
          expect(unsaid.kind).toBe(action.changes ? 'not_known' : 'refused')
        }
      }, 30_000)
    }

    test.concurrent('what the input has to have is asked for before anything leaves', async () => {
      const { connector, seen } = connect(playing(action, example))
      for (const name of action.input.required ?? []) {
        const { [name]: _, ...rest } = input
        expect(await askOf(connector, id, call({ input: rest }))).toMatchObject({ kind: action.changes ? 'not_sent' : 'refused', code: 'bad_input' })
      }
      expect(requests(seen).length).toBe(0)
    })

    if (action.changes) {
      test.concurrent('the same key makes the same requests, and another key others', async () => {
        const sentWith = async (key: string, attempt: string): Promise<string> => {
          const own = exampleOf(action, examples.actions[id]![0]!, { ...RUN, key, uuid: uuidOf(key), uuid4: uuidOf(key, 4), attempt })
          const { connector, seen } = connect(playing(action, own))
          await askOf(connector, id, call({ key: call().key === null ? null : key, attemptId: attempt }))
          const sent = requests(seen).map(({ method, path, query, body, headers }) => JSON.stringify([method, path, query, body, Object.entries(headers).filter(([name]) => !['host', 'connection', 'content-length'].includes(name)).map(([name, value]) => (name === 'authorization' && signed.length > 0 && isSignedWith(SIGNS, String(value)) ? [name, 'signed, for this moment'] : [name, value]))]))
          // what is read at the same time gets there in any order
          const [reads, changes] = [true, false].map((isRead) => sent.filter((one) => one.startsWith('["GET"') === isRead)) as [string[], string[]]
          return [...reads.toSorted(), ...changes].join('\n')
        }
        const [first, second, third] = [await sentWith(KEY, RUN.attempt), await sentWith(KEY, RUN.attempt), await sentWith('run-2/make-1', attemptOf(2, '2027-03-30T10:05:00Z'))]
        expect(second).toBe(first)
        // a function that writes down what it has made has no need of the key
        // neither has one that finds some changes by what they did, and what is deleted has its own number: nothing marks those
        const isMarked = exchangesOf(examples.actions[id]![0]!).some(({ request }) => /\$\{run\.(key|uuid4?|attempt)\}/.test(JSON.stringify(request)))
        // and what is as if it were done once, however often it is done, needs none
        const isAlwaysOnce = exchangesOf(example).filter(isChange).every(({ repeats }) => repeats === true)
        if (action.repeat === 'never') expect(third).toBe(first)
        else if (isMarked || (example.written === undefined && action.look?.code === undefined && action.request?.method !== 'DELETE' && !isAlwaysOnce)) expect(third).not.toBe(first)
      })

      test.concurrent('what was done is found again by our mark, when the system keeps one', async () => {
        const { look } = action
        if (!look) {
          const { connector } = connect(() => ({ status: 500 }))
          expect([await connector.findWrite!(call()), connector.leavesNoTrace!(call().operation, call().input)]).toEqual([null, action.unseen === true || (action.unseen !== undefined && !action.unseen.without.some((field) => Object.hasOwn(example.input, field)))])
          return
        }
        const shown = example.look
        const itsLook = (): ToolCall => call({}, shown?.known as JsonObject | undefined)
        if (!shown) throw new Error(`"${id}" needs an example of "look".`)
        const parts = [{ request: shown.request, status: shown.status, answer: shown.answer }, ...(shown.then ?? [])]
        /** With another answer at the end. */
        const play = (answer: Json | undefined): Play => (seen, count) => {
          const { request, status, answer: usual } = parts[(count - 1) % parts.length]!
          const wrong = look.request ? strict(app, addresses, look.request.at, seen, request) : strictAnywhere(seen, request)
          return wrong === null ? { status, body: count % parts.length === 0 ? answer : usual } : { status: 400, body: { message: wrong } }
        }
        if (look.code !== undefined) {
          expect(await connect(play(parts.at(-1)!.answer), example, parts.map(({ request }) => request)).connector.findWrite!(itsLook())).toMatchObject({ kind: 'found', times: 1, output: shown.output })
          // what a deletion took away is not there: then it was done
          for (const status of [404, 500]) expect(['not_known', ...(status === 404 ? ['not_found', ...(exchangesOf(example).some(({ request }) => request.method === 'DELETE') ? ['found'] : [])] : [])]).toContain((await connect(() => ({ status }), example, parts.map(({ request }) => request)).connector.findWrite!(itsLook()))!.kind)
          return
        }
        if (shown.answer === undefined) throw new Error(`"${id}" needs an answer in "look".`)
        expect(await connect(play(shown.answer)).connector.findWrite!(itsLook())).toMatchObject({ kind: 'found', times: 1, output: shown.output })
        if (look.answer.list !== undefined) {
          const entry = listIn(shown.answer, look.answer)!.find((one) => look.mark === undefined || [valueAt(one, look.mark)].flat().some((mark) => mark === RUN.attempt || mark === RUN.uuid))
          expect(await connect(play(withAt(shown.answer, look.answer.list, []))).connector.findWrite!(itsLook())).toEqual({ kind: 'not_found' })
          expect(await connect(play(withAt(shown.answer, look.answer.list, [entry!, entry!]))).connector.findWrite!(itsLook())).toMatchObject({ kind: 'found', times: 2 })
        } else expect(await connect(() => ({ status: 404 })).connector.findWrite!(itsLook())).toEqual({ kind: 'not_found' })
        expect((await connect(() => ({ status: 500 })).connector.findWrite!(itsLook()))?.kind).toBe('not_known')
      })
    }

    if (example.then) {
      const all = exchangesOf(example)
      /** What came of it when the request `at` goes wrong like this: once, or always. */
      const wrongAt = async (at: number, reply: Reply, isOnce = false): Promise<ToolOutcome> => {
        const good = playing(action, example)
        // a function can ask two things at once, and then the second can be here first: it is known by what it asks for, and not by when it comes
        const before = all.slice(0, at).filter(({ request }) => requestIs(request, all[at]!)).length
        let [same, wrong] = [0, 0]
        const { connector } = connect((seen, count) => {
          const isIt = requestIs(seen, all[at]!) ? ++same > before : count === at + 1 && !all.some((one) => requestIs(seen, one))
          return isIt && !(isOnce && wrong > 0) ? (wrong++, reply) : good(seen, count - (isOnce && goesAgain(all[at]!) ? wrong : 0))
        })
        return askOf(connector, id, call())
      }
      const requestIs = ({ method, path }: Pick<Seen, 'method' | 'path'>, { request }: ExchangeExample): boolean => method === request.method && path.endsWith(request.path)

      test.concurrent('when a later part goes wrong, nobody says that nothing happened', async () => {
        for (const [at, one] of all.entries()) {
          if (at === 0) continue
          const isBegun = all.slice(0, at).some(isChange)
          if (one.tidies) {
            for (const reply of [{ status: 401 }, { status: 403 }, { status: 500 }, { lost: true }, { body: '<html>Sign in</html>' }] satisfies Reply[]) expect({ at, reply, output: outputOf(await wrongAt(at, reply))?.output }).toEqual({ at, reply, output: example.output as Json })
            continue
          }
          if (!one.takes?.includes(403)) expect({ at, kind: (await wrongAt(at, { status: 403 })).kind }).toEqual({ at, kind: isBegun ? 'not_known' : 'refused' })
          expect({ at, kind: (await wrongAt(at, { lost: true })).kind }).toEqual({ at, kind: isBegun || !action.changes || isChange(one) || one.stays ? 'not_known' : 'not_sent' })
          if (goesAgain(one)) expect({ at, output: outputOf(await wrongAt(at, { status: 503 }, true))?.output }).toEqual({ at, output: example.output as Json })
          for (const body of ['<html>Sign in</html>', '{"half":', '[]', 'null', '"text"', '7', '{}']) {
            const { kind } = await wrongAt(at, { body })
            if (isBegun || (isChange(one) && kind !== 'done')) expect({ at, body, kind }).toEqual({ at, body, kind: expect.stringMatching(/^(done|not_known)$/) as unknown as 'done' })
          }
        }
      }, 60_000)
    }
  })

  const answering = (all: readonly { request: SentExample; status?: number; headers?: Record<string, string>; answer?: Json }[]): Play => (seen) => {
    const one = all.find((asked) => isAsked(seen, asked))
    return one ? { status: one.status, headers: one.headers, body: one.answer } : { status: 400, body: { message: `Nobody expects ${seen.method} ${seen.path} here.` } }
  }
  const withoutToken = (seen: readonly Seen[]) => seen.filter(({ body }) => !body?.includes('grant_type=client_credentials'))
  const { fields_of: example } = examples
  if (app.fields_of && example) {
    describe('the fields that a company has', () => {
      const [read, readKinds] = [(connector: AppConnector) => connector.fields('office', 'mine', forPerson, example.kind), (connector: AppConnector) => connector.kinds('office', 'mine', forPerson)]
      test.concurrent('are read with their names, their kinds and what can be chosen', async () => {
        const { connector, seen } = connected(answering(example.asks))
        expect(await read(connector)).toEqual({ ok: true, found: { kind: example.kind, title: expect.any(String), fields: example.gives, ...example.names } } as never)
        expect(withoutToken(seen).length).toBe(example.asks.length)
        for (const { name } of example.gives) expect(fieldNameOf(name as string)).toBe(name as string)
      })
      test.concurrent('the kinds are those of the description, or those that the system names. Where only an address leads to one, there are none', async () => {
        const { connector, seen } = connected(answering(example.kinds?.asks ?? []))
        const { kinds, by_name: byName } = app.fields_of!
        expect(await readKinds(connector)).toEqual({ ok: true, found: kinds ? Object.entries(kinds).map(([kind, { en }]) => ({ kind, title: en })) : byName ? [] : example.kinds!.gives })
        if (kinds || byName) expect(seen.length).toBe(0)
      })
      test.concurrent('a refusal, a failure and an answer of another form say what they are', async () => {
        for (const ask of [read, ...(app.fields_of!.kinds || app.fields_of!.by_name ? [] : [readKinds])]) {
          const refused = ask === readKinds ? example.kinds!.refused : undefined
          for (const [status, code] of Object.entries({ 401: 'sign_in_needed', 403: 'not_allowed', 404: 'not_found', 500: 'server_error' })) expect(await ask(connected(() => ({ status: Number(status) })).connector)).toMatchObject(status === '403' && refused ? { ok: true, found: refused } : { ok: false, code })
          for (const body of ['<html>', '{}', 'null', '7', '[]']) expect(await ask(connected(() => ({ body })).connector)).toMatchObject({ ok: false })
        }
      }, 60_000)
    })
  } else if (app.fields_of) throw new Error('Write "fields_of" into the examples.')

  for (const [of, { within: others = {} }] of Object.entries(app.choices ?? {})) {
    describe(`to choose: ${of}`, () => {
      const played = examples.choices?.[of]
      if (!played) throw new Error(`Write "choices.${of}" into the examples.`)
      const asking = (connector: AppConnector, within: Record<string, string> = played[0]!.within ?? {}) => connector.choices('office', 'mine', forPerson, { of, within })

      test.concurrent.each(played)('what the company has there, and nothing of a record', async ({ within, asks, gives }) => {
        const { connector, seen } = connected(answering(asks))
        expect(await asking(connector, within ?? {})).toEqual({ ok: true, found: gives } as never)
        for (const asked of asks) expect(seen.some((one) => isAsked(one, asked))).toBe(true)
        // nobody could tell two of them apart
        expect(new Set(gives.map(({ value }) => value)).size).toBe(gives.length)
        for (const { method, body } of withoutToken(seen)) expect(method === 'GET' || (method === 'POST' && !body?.includes('mutation'))).toBe(true)
      })
      test.concurrent('what it is within is said first, where nobody can say it without', async () => {
        const needed = Object.keys(others).filter((other) => others[other] === 'needed')
        for (const other of needed) {
          const { connector, seen } = connected(answering(played.flatMap(({ asks }) => asks)))
          expect(await asking(connector, Object.fromEntries(Object.entries(played[0]!.within ?? {}).filter(([name]) => name !== other)))).toMatchObject({ ok: false, code: 'bad_input' })
          expect(seen.length).toBe(0)
        }
      })
      test.concurrent('a refusal, a failure and an answer of another form say what they are', async () => {
        const { refused } = played[0]!
        for (const [status, code] of Object.entries({ 401: 'sign_in_needed', 403: 'not_allowed', 404: 'not_found', 500: 'server_error' })) expect({ status, ...(await asking(connected(() => ({ status: Number(status) })).connector)) }).toMatchObject(status === '403' && refused ? { status, ok: true, found: refused } : { status, ok: false, code })
        for (const body of ['<html>', '{}', 'null', '7', '"text"']) expect({ body, ...(await asking(connected(() => ({ body })).connector)) }).toMatchObject({ body, ok: false })
      }, 60_000)
    })
  }
  if (Object.keys(examples.choices ?? {}).some((of) => !Object.hasOwn(app.choices ?? {}, of))) throw new Error('The examples play a choice that the description does not have.')

  // a start works for the area, and no person is there whose account it could have
  const forArea: StartScene['connected'] = (play, given, hasEvents) => connected(play, given, forPerson === null ? way : { area: { ...client, ...(mailboxes.length > 0 && { acts_for: mailboxes }) } }, hasEvents)
  startTests(app, examples, RUN, {
    // a function may ask first which fields there are
    connected: (play, fields, hasEvents) => forArea((seen, count) => { const known = early({}, seen); return known ? { status: known.status, body: known.answer } : play(seen, count) }, fields, hasEvents),
    isBefore: (seen) => early({}, seen) !== undefined,
    strict: (seen, example, at) => strict(app, addresses, at, seen, example),
    strictAnywhere,
  })

  /** Without the place that leads to another page. */
  function withoutNext(answer: Json | undefined, { answer: how = {} }: ActionDescription): Json | undefined {
    const { next } = how
    const place = next === undefined ? undefined : 'cursor' in next ? next.cursor : 'link' in next ? next.link : undefined
    return place === undefined || valueAt(answer, place) === undefined ? answer : withAt(answer, place, null)
  }
}

async function* piecesOf(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.length; at += 7) yield bytes.subarray(at, at + 7)
}

/** For fields that need a list in the settings: what the examples have in them. */
function onlyOf(app: AppDescription, examples: Examples): JsonObject {
  return Object.fromEntries(Object.entries(app.actions).flatMap(([id, { bounds = {} }]): Array<[string, Json]> => {
    const needed = Object.entries(bounds).filter(([, { needed }]) => needed === true)
    if (needed.length === 0) return []
    return [[id, Object.fromEntries(needed.map(([field, { of }]): [string, Json] => {
      const texts = examples.actions[id]!.flatMap(({ input }) => textsIn((input as JsonObject)[field]))
      return [field, [...new Set(of === 'values' ? texts : texts.filter((text) => text.includes('@')).map((text) => text.split('@').at(-1)!))]]
    }))]]
  }))
}
const textsIn = (value: Json | undefined): string[] => (value === undefined || value === null ? [] : Array.isArray(value) ? value.flatMap(textsIn) : typeof value === 'object' ? Object.values(value).flatMap(textsIn) : [String(value)])
