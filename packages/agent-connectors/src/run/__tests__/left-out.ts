/**
 * Runs the functions of the catalogue against the answers of their examples, each time without one field. Many services leave out what is empty, what
 * the account may not see, or what an old entry never had, also where their documents promise it. A function may then leave its own field empty or say
 * in one sentence what is missing. The word "undefined" in a link, a note or a value is neither: a person or a model reads it as a fact.
 */
import { readXml, valueOfXml } from '@nexgile/agent-spec/xml'
import { entryFrom, listIn, type MadeRequest, refusalIn, requestOf, valueAt, withCodes, withSettings } from '../../calls/index.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import type { ActionDescription, ActionExample, AppDescription, AppRequest, ExchangeExample, Examples, FileExample, StartExample } from '../../schema/index.ts'
import { asSent, attemptOf, difference, withRun } from '../../testing/index.ts'
import { type AppFile, type AskedAnswer, type AskHow, BadInput, CHOICE_READERS, FIELD_READERS, FUNCTIONS, type FunctionParts, NotInAnswer, PREPARES, type RecordKind, SHOWS } from '../index.ts'

/**
 * What a program writes when it takes something that is not there for a text, a number, a time or a value. In a question of OData, `eq null` is a word
 * of ours, and in a text that is JSON, `"bullet":null` is right.
 */
const NO_WORDS = /\bundefined\b|(?<!\b(?:eq|ne) |":)\bnull\b|\bNaN\b|\bInvalid Date\b|\[object \w+\]/
/** Every text in it, also the names of fields. */
function* textsIn(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value
  else if (typeof value === 'number' && Number.isNaN(value)) yield 'NaN'
  else if (typeof value === 'object' && value !== null) for (const [name, one] of Object.entries(value)) {
    if (!Array.isArray(value)) yield name
    yield* textsIn(one)
  }
}
/** Those with such a word in them. */
export const wrongIn = ({ said }: Came): Array<{ where: string; text: string }> => said.flatMap(([where, value]) => [...textsIn(value)].filter((text) => NO_WORDS.test(text)).map((text) => ({ where, text })))

const ATTEMPT = attemptOf(1, '2027-03-30T10:00:00.123Z')
const RUN: Record<'key' | 'uuid' | 'uuid4' | 'attempt' | 'since' | 'until', string> & { version: string | null } = { key: 'run-1/make-1', uuid: '3473da1d-a37e-5557-848a-e96ffbc7df01', uuid4: '3473da1d-a37e-4557-848a-e96ffbc7df01', attempt: ATTEMPT, version: '"v-1"', since: '2027-03-30T10:00:00Z', until: '2027-03-30T11:00:00Z' }
/** Where the system knows no key, the Runtime makes these from the attempt. */
const WITHOUT_KEY = { key: ATTEMPT, uuid: '7b8ef6d7-04ea-59ad-aa93-8e3c0684185b', uuid4: '7b8ef6d7-04ea-49ad-aa93-8e3c0684185b' }
const NOW = new Date('2027-03-30T11:00:01Z')
/** How many runs one look of a start begins at most. */
const AT_ONCE = 200
const TOLD = { address: 'https://agents.example.com/events/1', secret: 'made-up-secret-of-the-events' }
const BYTES = 'base64:'

type Step = Pick<ExchangeExample, 'request' | 'status' | 'headers' | 'answer'>
/** One thing that a function does in an example, and every answer that it gets for it. */
export interface Work {
  app: AppDescription
  /** `find-tasks, example 2` */
  name: string
  steps: readonly Step[]
  /** Everything that a person, a model or the system itself gets to read of it. */
  does(steps: readonly Step[]): Promise<Came>
}
export interface Came {
  /** Each with where it stands: the answer, a note, what is asked next. */
  said: Array<[where: string, what: unknown]>
  /** What it asked beyond the steps that it was given, and what another example of the system answers to it. */
  more: Step[]
  /** What the function threw, when it did not come to its end. */
  error: unknown
}
/** The system says no, or nobody answers this. A function sees it with the kind and the code of the Runtime. */
class Refused extends Error {
  readonly kind = 'refused'
  constructor(message: string, readonly code: string | null = null) {
    super(message)
  }
}
/** It asks and asks, and never comes to an end. */
export class Endless extends Error {}
const MOST_ASKED = 400
const CODES: Readonly<Record<number, string>> = { 401: 'sign_in_needed', 403: 'not_allowed', 404: 'not_found', 412: 'version_changed', 429: 'too_many_calls' }
/** What a refusal means here: by its code in the answer, or by its status. */
function codeOf({ refusals }: AppDescription, answer: Json | undefined, status: number): string {
  const at = refusals === undefined ? undefined : valueAt(answer, refusals.code)
  return (typeof at === 'string' || typeof at === 'number' ? refusals!.codes[String(at)] : undefined) ?? refusals?.statuses?.[String(status)] ?? CODES[status] ?? 'server_refused'
}

const fileOf = (text: string): Uint8Array => (text.startsWith(BYTES) ? Uint8Array.from(atob(text.slice(BYTES.length)), (sign) => sign.charCodeAt(0)) : new TextEncoder().encode(text))
/** The addresses of the system with the settings of the examples in them. */
const addressesOf = (app: AppDescription, settings: Readonly<Record<string, string>>): Array<[string, string]> =>
  Object.entries(app.addresses).map(([name, address]) => [name, address.replace(/\$\{settings\.(\w+)\}/g, (_, field: string) => settings[field] ?? '').replace(/\/+$/, '')])

/** The path behind the address of the system, as the examples write it. */
function behind(addresses: ReadonlyArray<[string, string]>, link: string): { path: string; query: Array<[string, string]> } {
  const url = new URL(link, 'https://nowhere.example')
  const query = [...url.searchParams] as Array<[string, string]>
  const whole = `${url.origin}${url.pathname}`
  for (const [, base] of addresses) {
    if (link.startsWith('/')) return { path: url.pathname, query }
    if (whole.startsWith(`${base}/`)) return { path: whole.slice(base.length), query }
    const [, host] = /^https:\/\/\*(\..+)$/.exec(base) ?? []
    if (host !== undefined && url.host.endsWith(host)) return { path: url.pathname, query }
  }
  return { path: whole, query }
}

/** The values of a body, when it is JSON. */
function bodyOf(body: MadeRequest['body']): unknown {
  try {
    return typeof body === 'string' ? JSON.parse(body) : body
  } catch {
    return body
  }
}

/** The system: it answers exactly the requests of the example, as often as they are asked, and nothing else. */
class There {
  private readonly left: Step[]
  readonly asked: Array<[string, unknown]> = []
  /** What the other examples have answered. */
  readonly more: Step[] = []
  constructor(private readonly app: AppDescription, private readonly settings: Readonly<Record<string, string>>, private readonly steps: readonly Step[], private readonly others: readonly Step[], private readonly files: Readonly<Record<string, FileExample>>, private readonly answer?: ActionDescription['answer']) {
    this.left = [...steps]
  }

  private fromOthers(isIt: (step: Step) => boolean): Step | undefined {
    const found = this.others.find(isIt)
    if (found) this.more.push(found)
    return found
  }

  /** A request that needs something which an answer has left out. The Runtime would say that the input lacks it, and that is as wrong as `undefined` in its place. */
  private madeOf(request: AppRequest, values: JsonObject, run: Partial<typeof RUN>): MadeRequest {
    try {
      return requestOf(this.app, request, { input: values, run, settings: this.settings })
    } catch (error) {
      this.asked.push(['a request', `undefined in ${request.path}: ${String(error)}`])
      throw error
    }
  }

  ask = (input: JsonObject, run: Partial<typeof RUN>) => async (request: AppRequest, values: JsonObject = input, how: AskHow = {}): Promise<AskedAnswer> => {
    const made = this.madeOf(request, values, run)
    const sent = { ...made, ...(how.link !== undefined && behind(addressesOf(this.app, this.settings), how.link)), headers: { ...made.headers, ...(how.ifVersion !== undefined && { 'if-match': how.ifVersion }) } }
    if (this.asked.length >= MOST_ASKED) throw new Endless(`It asks more than ${MOST_ASKED} times.`)
    this.asked.push(['a request', [`${sent.method} ${sent.path}`, sent.query, bodyOf(sent.body)]])
    // the bytes of a file are no words of ours, and their tests are elsewhere
    const isIt = ({ request: wanted }: Step) => difference({ ...sent, ...(how.bytes && { body: null }) }, how.bytes ? { ...wanted, body: undefined } : wanted, this.files) === null
    const at = this.left.findIndex(isIt)
    const step = at < 0 ? (this.steps.findLast(isIt) ?? this.more.find(isIt) ?? this.fromOthers(isIt)) : this.left.splice(at, 1)[0]!
    if (!step) throw new Refused(`Nobody answers ${sent.method} ${sent.path}.`)
    const { status = 200, headers = {}, answer } = step
    const value = asSent(answer) as Json | undefined
    if (status >= 400 && !how.takes?.includes(status)) throw new Refused(`The system says ${status}.`, codeOf(this.app, value, status))
    const headerOf = (name: string) => Object.entries(headers).find(([one]) => one.toLowerCase() === name.toLowerCase())?.[1] ?? null
    const said = { status, version: headerOf('etag'), headerOf }
    if (how.asFile !== undefined) {
      const text = answer === undefined ? '' : typeof answer === 'string' ? answer : JSON.stringify(asSent(answer))
      return { ...said, value: undefined, file: status >= 400 ? null : { name: /filename="?([^";]+)/.exec(headerOf('content-disposition') ?? '')?.[1] ?? null, type: headerOf('content-type'), bytes: fileOf(text) } }
    }
    const no = this.answer?.says_no ?? this.app.refusals?.says_no
    const refusal = status < 400 ? refusalIn(value, no, run) : null
    if (refusal !== null) throw new Refused('The system says no.', refusal === 'unclear' || refusal.code === null ? null : (no!.codes?.[refusal.code] ?? null))
    return { ...said, value, file: null }
  }
}

/** An answer in XML as the functions get it. */
function read(app: AppDescription, step: Step): Step {
  if (typeof step.answer !== 'string' || !step.answer.trimStart().startsWith('<')) return step
  const all = readXml(step.answer)
  if (!all.ok) return step
  let { root } = all
  if (app.soap && root.name === 'Envelope') root = root.children.find(({ name }) => name === 'Body')!.children[0]!
  return { ...step, answer: valueOfXml(root, null) as Json }
}

/** Everything that a function gets beside the way to ask. */
function partsFor(app: AppDescription, examples: Examples, there: There, came: Came, { input, run, own = {}, files = {} }: { input: JsonObject; run: Partial<typeof RUN>; own?: ActionExample['own']; files?: ActionExample['files'] }): FunctionParts {
  const ask = there.ask(input, run)
  const settings = examples.settings ?? {}
  let now = NOW.getTime()
  const kinds = new Map<string, Promise<RecordKind>>()
  return {
    input, run, settings, now: () => new Date(now), limit: 1_000, own: Object.keys(own), isProgram: false, known: null, ask,
    note: (words) => void came.said.push(['a note', words]),
    fields: (kind) => {
      const known = kinds.get(kind) ?? FIELD_READERS[app.id]!.of(kind, { ask, settings }).then((found) => {
        if (!found) throw new BadInput(`There is no "${kind}" here.`)
        return found
      })
      kinds.set(kind, known)
      return known
    },
    me: async () => {
      const { value } = await ask(app.account.request, {})
      const id = valueAt(value, app.account.id!)
      if (typeof id !== 'string' && typeof id !== 'number') throw new TypeError('The system does not say whose account it is.')
      return String(id)
    },
    file: (id): AppFile => {
      const { type, text } = files[String(id)]!
      const bytes = fileOf(text)
      return { name: String(id), type, size: bytes.length, digest: new Bun.CryptoHasher('sha256').update(bytes).digest('hex'), link: `https://files.fabrikam.test/${String(id)}`, read: async function* () { yield bytes }, sha1: async () => new Uint8Array(new Bun.CryptoHasher('sha1').update(bytes).digest()) }
    },
    keep: ({ name }) => (came.said.push(['the name of a file', name]), String(name)),
    writeDown: async (value) => void came.said.push(['what it writes down', structuredClone(value)]),
    turn: async () => {}, inRun: async () => [], wait: async (ms) => void (now += ms),
  }
}

/** `work` to its end, or to what it threw. A person reads the words of our own errors, and never those of the language: the Runtime says "an answer that nobody expects" for them. */
async function cameOf(came: Came, there: There, work: () => Promise<unknown>): Promise<Came> {
  try {
    const value = await work()
    came.said.push(['the answer', value])
  } catch (error) {
    came.error = error
    if (error instanceof NotInAnswer || !(error instanceof TypeError || error instanceof RangeError || error instanceof Refused)) came.said.push(['what it says when it stops', String(error instanceof Error ? error.message : error)])
  }
  came.said.push(...there.asked)
  came.more = there.more
  return came
}

/** Everything that the examples of a system know an answer to: whose account it is, which fields there are, and what each action and start asks. */
function answersOf(app: AppDescription, { account, fields_of: fields, choices = {}, actions, starts = {} }: Examples): Step[] {
  const played: Step[] = [
    { request: account.request, answer: account.answer }, ...(fields?.asks ?? []), ...(fields?.others ?? []), ...(fields?.kinds?.asks ?? []),
    ...Object.values(actions).flat().flatMap((one) => [...(one.before ?? []), one, ...(one.then ?? [])]),
    ...Object.values(starts).flat().flatMap(({ ask: { before = [], then = [], ...first } }) => [...before, first, ...then]),
    ...Object.values(choices).flat().flatMap(({ asks }) => asks),
  ]
  return played.map((one) => read(app, withRun(one, RUN)))
}

interface Played {
  app: AppDescription
  examples: Examples
  others: readonly Step[]
}
interface Given {
  input?: JsonObject
  run?: Partial<typeof RUN>
  own?: ActionExample['own']
  files?: ActionExample['files']
  answer?: ActionDescription['answer']
}
/** `all`: what is asked in the example, in its order. */
const workOf = ({ app, examples, others }: Played, name: string, all: readonly Step[], { input = {}, run = {}, own, files = {}, answer }: Given, does: (parts: FunctionParts) => Promise<unknown>): Work => ({
  app, name, steps: all.map((one) => read(app, one)),
  async does(steps) {
    const came: Came = { said: [], more: [], error: null }
    const there = new There(app, examples.settings ?? {}, steps, others, files, answer)
    return cameOf(came, there, () => does(partsFor(app, examples, there, came, { input, run, own, files })))
  },
})

/** The names of what an action gives, or of an entry of its list. */
function namesOf({ output }: ActionDescription): string[] {
  const one = output.type === 'array' ? output.items : output
  return one.type === 'object' ? Object.keys(one.properties) : []
}
const ofDescription = (app: AppDescription, name: string, step: Step, made: (value: Json | undefined) => unknown): Work => ({
  app, name: `${name}, by the description`, steps: [read(app, step)],
  does: async ([one]) => ({ said: [['the answer', made(asSent(one!.answer) as Json | undefined)]], more: [], error: null }),
})

function ofAction(played: Played, id: string, raw: ActionExample, at: number): Work[] {
  const { app, examples } = played
  const action = app.actions[id]!
  const answer = action.answer && withSettings(action.answer, examples.settings ?? {})
  const example = withRun(raw, RUN)
  const [input, name] = [withCodes(action.codes, example.input as JsonObject), `${id}, example ${at + 1}`]
  const run = { ...RUN, ...(action.repeat !== 'key' && WITHOUT_KEY), ...(example.version !== undefined && { version: example.version }) }
  const given: Given = { input, run, own: example.own, files: example.files, answer }
  const [before, its] = [example.before ?? [], [example, ...(example.then ?? [])]]
  const [make, does, show] = [action.prepare === undefined ? null : PREPARES[app.id]![action.prepare]!, action.code === undefined ? null : FUNCTIONS[app.id]![action.code]!, action.shows === undefined ? null : SHOWS[app.id]![action.shows]!]
  const known = (example.known as JsonObject | undefined) ?? null
  const all = [
    workOf(played, name, [...before, ...its], given, async (parts) => {
      const made = make && (await make(parts))
      if (!does) return made
      return does({ ...parts, limit: example.limit ?? parts.limit, known, ...(show && { agreed: (example.agreed as FunctionParts['agreed']) ?? { parts: [], facts: [] } }) })
    }),
  ]
  // without a function, the description alone says what becomes of the answer
  if (!does && answer !== undefined) all.push(ofDescription(app, name, example, (value) => (answer.list === undefined ? entryFrom(value!, { fields: answer.fields, codes: action.codes }, namesOf(action), run) : listIn(value, answer, run)?.map((one) => entryFrom(one, { fields: answer.fields, codes: action.codes }, namesOf(action), run)))))
  // what a person sees before they say yes. Where the example begins after the yes, nobody plays what is asked for it
  if (show) all.push(workOf(played, `${name}, before the yes`, [...before, ...its], given, (parts) => show({ ...parts, known })))
  const { look } = example
  if (look && action.look?.code !== undefined) {
    const looks = FUNCTIONS[app.id]![action.look.code]!
    all.push(workOf(played, `${name}, looked for`, [look, ...(look.then ?? [])], given, (parts) => looks({ ...parts, known: (look.known as JsonObject | undefined) ?? known })))
  }
  return all
}

function ofStart(played: Played, id: string, raw: StartExample, at: number): Work[] {
  const { app } = played
  const { ask, codes, event } = app.starts![id]!
  const example = withRun(raw, { ...RUN, ...TOLD })
  const [input, name] = [withCodes(codes, example.input as JsonObject), `${id}, example ${at + 1}`]
  const all: Work[] = []
  const { before = [], then = [], first } = example.ask
  if (ask?.code !== undefined) {
    const does = FUNCTIONS[app.id]![ask.code]!
    const looks = (remembered: JsonObject | null) => (parts: FunctionParts) => does({ ...parts, limit: AT_ONCE, ...(ask.remembers && { remembered }) })
    all.push(workOf(played, name, [...before, example.ask, ...then], { input, run: RUN }, looks((example.remembered as JsonObject | undefined) ?? null)))
    if (first) all.push(workOf(played, `${name}, the first look`, [...before, first, ...then], { input, run: RUN }, looks(null)))
  }
  if (event?.renew?.code !== undefined && example.renew) {
    const tells = FUNCTIONS[app.id]![event.renew.code]!
    all.push(workOf(played, `${name}, where its events go`, [example.renew, ...(example.renew.then ?? [])], { input, run: RUN }, (parts) => tells({ ...parts, told: TOLD })))
  }
  return all
}

function ofFields(played: Played): Work[] {
  const { app, examples: { fields_of: about } } = played
  if (!app.fields_of || !about) return []
  const { of, kinds } = FIELD_READERS[app.id]!
  return [
    workOf(played, `the fields of ${about.kind}`, about.asks, {}, (parts) => of(about.kind, parts)),
    ...(kinds && about.kinds ? [workOf(played, 'the kinds of records', about.kinds.asks, {}, (parts) => kinds(parts))] : []),
  ]
}

const ofChoices = (played: Played): Work[] =>
  Object.entries(played.examples.choices ?? {}).flatMap(([of, all]) => all.map(({ within = {}, asks }, at) => workOf(played, `to choose ${of}, example ${at + 1}`, asks, {}, (parts) => CHOICE_READERS[played.app.id]![of]!({ ...parts, within }))))

/** Every function of a system with every example that it has. */
export function worksOf(app: AppDescription, examples: Examples): Work[] {
  const played: Played = { app, examples, others: answersOf(app, examples) }
  return [
    ...Object.entries(examples.actions).flatMap(([id, all]) => all.flatMap((one, at) => ofAction(played, id, one, at))),
    ...Object.entries(examples.starts ?? {}).flatMap(([id, all]) => all.flatMap((one, at) => ofStart(played, id, one, at))),
    ...ofFields(played),
    ...ofChoices(played),
  ]
}

export type Way = Array<string | number>
/** Every field in it. Of a long list the first entries, since the others are like them. */
export function* waysIn(value: unknown, most = 3): Generator<Way> {
  if (Array.isArray(value)) for (const [at, one] of value.slice(0, most).entries()) for (const way of waysIn(one, most)) yield [at, ...way]
  else if (isObject(value)) for (const [name, one] of Object.entries(value)) {
    yield [name]
    for (const way of waysIn(one, most)) yield [name, ...way]
  }
}
/** The same without this field. */
export function without(value: Json, [first, ...more]: Way): Json {
  if (Array.isArray(value)) return value.map((one, at) => (at === first ? without(one, more) : one))
  const { [first as string]: gone, ...others } = value as JsonObject
  return more.length === 0 ? others : { ...(value as JsonObject), [first as string]: without(gone!, more) }
}

/** The words that nobody wrote and that somebody gets to read, for each field that an answer can lack. */
export async function wrongWords({ steps: its, does }: Work): Promise<Array<{ gone: string; where: string; text: string }>> {
  const found: Array<{ gone: string; where: string; text: string }> = []
  const good = await does(its)
  const steps = [...its, ...good.more]
  // an example can have such a word in its own texts
  const known = new Set(wrongIn(good).map(({ text }) => text))
  for (const [at, step] of steps.entries()) {
    const answer = asSent(step.answer) as Json | undefined
    if (typeof answer !== 'object' || answer === null) continue
    for (const way of waysIn(answer)) {
      const came = await does(steps.with(at, { ...step, answer: without(answer, way) }))
      const gone = `answer ${at + 1}: ${way.join('.')}`
      if (came.error instanceof Endless) found.push({ gone, where: 'its end', text: came.error.message })
      found.push(...wrongIn(came).filter(({ text }) => !known.has(text)).map((one) => ({ gone, ...one })))
    }
  }
  return found
}
