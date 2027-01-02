/** Starting a run (RTM-7): by a person, by a program with an access key, and by an event of another system. docs/agents/starts.md is the page. */
import { APPS } from '@nexgile/agent-connectors/all'
import { startIn } from '@nexgile/agent-connectors/calls'
import { MARK_OF_SECRET, openApp } from '@nexgile/agent-runtime/connectors/app'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { type FileBeside, type FileRefused, MOST_WITH_A_START, tooLargeTogether } from '@nexgile/agent-runtime/files'
import { CALLED_FOR } from '@nexgile/agent-runtime/programs'
import { SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { tryAgainSchema, type TryAgainSetting } from '@nexgile/agent-runtime/series'
import { type AreaTx, getRun, listConnections, listRunWebhooks, listSecrets, type ProgramGrant, sha256 } from '@nexgile/agent-runtime/store'
import { SIGN_FORMS } from '@nexgile/agent-runtime/event-addresses'
import { CALL_PACKAGE } from '@nexgile/agent-runtime/schedules'
import { type EventFromSender, listStarts, MOST_CANCELED, noSuchStart, noSuchWorkflow, type StartRefusal, type StartRefused, type StartToSee } from '@nexgile/agent-runtime/triggers'
import { INFORMATION_CLASSES, type InformationClass } from '@nexgile/agent-spec/classes'
import { startOf } from '@nexgile/agent-spec/cut'
import { parseJson } from '@nexgile/agent-spec/json-text'
import { z } from 'zod'
import { addressOfEvents } from '../event-secrets.ts'
import { MAX_BODY, MOST_OF_ANY_BODY } from '../http/body.ts'
import { MOST_OF_AN_EVENT, mostOfAnEvent } from '../http/event-size.ts'
import { actorOf, type Caller, isProgramKey, keyCaller, notForThisKey } from '../http/caller.ts'
import { HttpError, type HttpErrorCode, limitHeaders, overBudget } from '../http/errors.ts'
import { BudgetStop, Id, reason, Time } from '../http/fields.ts'
import { boundaryOf, type FormPart, partsOfForm } from '../http/multipart.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { hasFeature } from '../features.ts'
import type { Runtime } from '../runtime.ts'
import { errorWords } from '../log.ts'
import { MAY_START, rolesOf, seesAllRuns } from '../runs/may-see.ts'
import { choicesForForm, FormChoices } from './connection-choices.ts'
import { workflowTitles } from '../runs/workflow-titles.ts'
import { realSystems } from '../real-systems.ts'
import { giverOf, refusedFile } from './files.ts'
import { howTaken, HowTaken } from './how-files-are-taken.ts'
import { classStated, NamedClass, namedClass } from './classes.ts'
import { personOf } from './people.ts'
import { isThere, noSuchRun } from './runs.ts'
import { StoppedNow } from './stopped-now.ts'

const CODES: Record<StartRefusal, HttpErrorCode> = {
  no_such_workflow: 'not_found',
  not_started_this_way: 'conflict',
  not_open: 'forbidden',
  case_taken: 'conflict',
  say_which: 'bad_request',
  release_revoked: 'conflict',
  release_unusable: 'conflict',
  no_connection: 'conflict',
  input_wrong: 'bad_request',
  no_case_key: 'bad_request',
  case_key_hidden: 'bad_request',
  content_refused: 'bad_request',
  header_wrong: 'bad_request',
  no_json: 'bad_request',
  choice_wrong: 'bad_request',
  other_choice: 'conflict',
  other_input: 'conflict',
  busy: 'unavailable',
  files_wait: 'unavailable',
  budget_over: 'too_many',
  tries_wrong: 'bad_request',
  runtime_full: 'unavailable',
  only_thanks: 'conflict',
}

export const refusedStart = ({ reason, message, fields, stop, say }: StartRefused): HttpError =>
  new HttpError(CODES[reason], message, { reason, ...(say !== undefined && { say }), ...(fields ? { fields } : {}), ...(reason === 'files_wait' ? { headers: { 'retry-after': '10' } } : {}), ...(stop && overBudget(stop)) })

/** By the names of the package: the keys of the choices. What is wrong with them says the start, with those that the caller may use. */
export const Connections = z.record(z.string().min(1).max(100), z.string().min(1).max(100)).refine((all) => Object.keys(all).length <= 100, 'names more than 100 connections')

/** The name that a caller gives to a request, so that it can send it again after an answer that did not arrive. */
export function idempotencyKey(request: Request): string | undefined {
  const key = request.headers.get('idempotency-key')
  if (key === null) return undefined
  if (key === '' || key.length > 255) throw new HttpError('bad_request', 'An Idempotency-Key has between 1 and 255 characters.')
  return key
}

const Started = z.object({
  runId: Id,
  /** False: the case had this run already, and nothing was started. */
  isNew: z.boolean(),
  /** The case had this run already, and what you sent says something else than that run has: it stands with the run now, as this one of the things that came later, and people there read it (docs/agents/came-again.md). Left out: it is the same once more, or the package says that nobody has to know. */
  cameAs: z.int().optional(),
  /** The run is written down, and begins by itself when this budget of the area has something free. */
  waitsFor: BudgetStop.optional(),
  /** Of a request with a `webhook`: whether this run calls that address. False: the case had its run already, and another start began it. Follow the run by its events. */
  callsWebhook: z.boolean().optional(),
  /** Only where it is false: the case has a class of information, such as PROTECTED, that whoever starts the run may not see. The run goes on, and people with the right role see it. */
  isSeen: z.literal(false).optional(),
})
/** Which address is called for one run. An administrator allows its host (docs/agents/programs.md). */
const Webhook = z.strictObject({
  address: z.string().min(1).max(2000),
  /** Without it, all of them. */
  events: z.array(z.enum(CALLED_FOR)).min(1).max(CALLED_FOR.length).optional(),
})

/** Which starts a caller may use. Null: every one. The others are open to a person by a role that the start itself names (`open_to`), never to an access key. */
export function openFor(caller: Caller, area: string): readonly string[] | null {
  const roles = rolesOf(caller, area)
  if (isProgramKey(caller) || MAY_START.some((role) => roles.has(role))) return null
  if (caller.kind !== 'person') throw new HttpError('forbidden', `This needs the role ${MAY_START.join(' or ')} in this area.`)
  return [...roles]
}

/** One answer for everything that does not prove who sent it. Whether there is such a start is no matter of a stranger. */
const notProven = (): HttpError => new HttpError('not_signed_in', 'This address is not known, or the event does not show who sent it: look at the address, the secret, the time and the way of the proof.')

/** `finance.refunds.refund.order-returned`: the area, and the name of the start in it. One that the area has made begins with a line: `finance.refunds.refund._k3f9a2xy`. */
const ADDRESS = /^([a-z0-9-]{1,63})\.([a-z0-9-]{1,100}\.[a-z0-9-]{1,100}\._?[a-z0-9-]{1,100})$/
function placeOfEvent(address: string): { areaId: string; trigger: string } {
  const [, areaId, trigger] = ADDRESS.exec(address) ?? []
  if (areaId === undefined || trigger === undefined) throw notProven()
  return { areaId, trigger }
}

const areaIn = (address: string): string => address.split('.')[0]!

const TakenEvent = z.object({
  /** Null: this event begins none. The address takes other events, it was only a question, or a letter that says nothing but thanks. */
  runId: Id.nullable(),
  /** False: the event was here before, or its case had this run already. */
  isNew: z.boolean(),
  /** Its case had a run already, and it says something else than that run has: it stands with the run now, as this one of the things that came later. */
  cameAs: z.int().optional(),
  waitsFor: BudgetStop.optional(),
  /** Of a message with several events: what became of each, in their order. */
  events: z.array(z.object({ runId: Id.nullable(), isNew: z.boolean(), cameAs: z.int().optional() })).optional(),
})
const eventLater = (): HttpError => new HttpError('unavailable', 'The event cannot be checked at the moment. Send it again.', { headers: { 'retry-after': '30' } })
const BY_STATUS: Record<number, HttpErrorCode> = { 400: 'bad_request', 403: 'forbidden', 404: 'not_found', 409: 'conflict', 413: 'too_large', 415: 'wrong_type', 422: 'unprocessable', 429: 'too_many', 503: 'unavailable' }
/** What Salesforce waits for. Without it, it sends the message again for a day. */
const ACK = '<?xml version="1.0" encoding="UTF-8"?>\n<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><notificationsResponse xmlns="http://soap.sforce.com/2005/09/outbound"><Ack>true</Ack></notificationsResponse></soapenv:Body></soapenv:Envelope>'

/** At an address that people of the area look after (FLW-2). What the other system is told says nothing about what it does not know already. */
async function takeAtAddress(runtime: Runtime, { areaId, trigger, headers, query, body }: { areaId: string; trigger: string; headers: Headers; query: Record<string, string | undefined>; body: Uint8Array }): Promise<Response> {
  const { clientCertificateHeader } = runtime.settings
  runtime.whole?.askForCall()
  let hasKey = false
  const certificate = clientCertificateHeader === null ? null : headers.get(clientCertificateHeader)
  const answer = await runtime.addressDoor.take({
    areaId, trigger,
    message: { headerOf: (name) => headers.get(name), query: Object.fromEntries(Object.entries(query).filter((one): one is [string, string] => one[1] !== undefined)), bytes: body, certificate },
    headers: [...headers].filter(([name]) => name !== clientCertificateHeader),
    async accessKey() {
      const key = await keyCaller(runtime, headers.get('authorization'))
      if (!key) return null
      hasKey = true
      if (key.area !== areaId) throw notProven()
      if (!MAY_START.some((role) => role === key.role)) throw new HttpError('forbidden', `This needs an access key with the role ${MAY_START.join(' or ')}.`)
      const id = headers.get('webhook-id')
      if (id !== null && (id === '' || id.length > 255)) throw new HttpError('bad_request', 'A webhook-id has between 1 and 255 characters.')
      return { id: key.id }
    },
  }).catch((err: unknown) => {
    if (err instanceof SecretUnreadable) throw eventLater()
    throw err
  })
  if (answer === null || answer.kind === 'not_proven') throw notProven()
  if (!hasKey) runtime.whole?.countCall()
  if (answer.kind === 'too_many') throw new HttpError('too_many', 'More events came to this address than it takes in a minute. Send this one again later.', { headers: { 'retry-after': String(answer.seconds) } })
  if (answer.kind === 'question') return new Response(answer.text, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  const { status, form, events } = answer
  if (status >= 300) {
    const { refused, message } = events.find((one) => one.status === status)!
    const { more } = refused ? refusedStart(refused) : new HttpError('unprocessable', '')
    throw new HttpError(BY_STATUS[status] ?? 'unprocessable', message ?? 'This event starts nothing.', { ...more, ...(status === 503 && { headers: { 'retry-after': '10' } }) })
  }
  if (form === 'slack') return new Response(null, { status })
  if (form === 'salesforce') return new Response(ACK, { status, headers: { 'content-type': 'text/xml; charset=utf-8' } })
  const said = events.map(({ runId, outcome, waitsFor, cameAs }) => ({ runId, isNew: outcome === 'started', ...(cameAs !== undefined && { cameAs }), ...(waitsFor && { waitsFor }) }))
  return Response.json(TakenEvent.parse({ ...said[0], ...(said.length > 1 && { events: said }) }), { status })
}

type StartContext = Pick<RouteContext<{ workflow: string }>, 'runtime' | 'request' | 'caller' | 'area' | 'params'>
interface StartFields {
  input: Record<string, unknown>
  connections?: Record<string, string>
  class?: InformationClass | undefined
  package?: string
  trigger?: string
  inMyName?: boolean
  trial?: boolean
  webhook?: z.output<typeof Webhook>
  tryAgain?: TryAgainSetting
}

/** The package of the workflow that a key which was made for one example may start. Every other one is refused, whether it is there or not. */
function packageForKey({ program }: { program: ProgramGrant }, { workflow, package: name, trial, tryAgain }: { workflow: string } & Pick<StartFields, 'package' | 'trial' | 'tryAgain'>): string {
  if (program.kind !== 'workflow' || workflow !== program.name || (name !== undefined && name !== program.package) || trial || tryAgain) throw notForThisKey({ program })
  return program.package
}

async function startRun(ctx: StartContext, fields: StartFields, filesBeside?: readonly FileBeside[]): Promise<Response> {
  const { own, ...started } = await beginRun(ctx, fields, filesBeside)
  return Response.json(Started.parse(started), { status: started.isNew ? 201 : 200, ...(own && { headers: limitHeaders(own) }) })
}

/** Begins a run for this caller, by the rules that hold for every start. Throws the answer to whoever may not, or whose input is wrong. */
export async function beginRun({ runtime, request, caller, area, params }: StartContext, { input, connections, class: stated, package: named, trigger, inMyName, trial, webhook, tryAgain }: StartFields, filesBeside?: readonly FileBeside[]): Promise<z.input<typeof Started> & { own?: Parameters<typeof limitHeaders>[0] }> {
  if (caller.kind === 'nobody') throw new HttpError('not_signed_in', 'Sign in first, or send an access key.')
  const name = isProgramKey(caller) ? packageForKey(caller, { workflow: params.workflow, package: named, trial, tryAgain }) : named
  if (inMyName && caller.kind !== 'person') throw new HttpError('bad_request', 'An access key has no rights of a person. Leave out "inMyName".')
  const openTo = openFor(caller, area)
  if (openTo && trial) throw new HttpError('forbidden', `A trial needs the role ${MAY_START.join(' or ')} in this area.`)
  if (openTo && tryAgain) throw new HttpError('forbidden', `To say how often a run is tried again needs the role ${MAY_START.join(' or ')} in this area.`)
  const at = trial && (await runtime.recording?.tape.timeOf(area, { workflow: params.workflow, input: input as JsonObject }))
  if (at) runtime.recording?.clock?.goOnTo(at)
  const called = webhook && (await calledFor(runtime, area, webhook))
  const result = await runtime.starts.start({
    areaId: area, workflow: params.workflow, package: name, trigger, input, connections, class: classStated(runtime, area, stated), idempotencyKey: idempotencyKey(request), headers: request.headers,
    by: { kind: caller.kind === 'person' ? 'person' : 'api', id: caller.id }, inTheirName: inMyName || openTo !== null, isTrial: trial,
    ...(openTo && { openTo }), seesOnlyOwn: !seesAllRuns(caller, area), ...(filesBeside && filesBeside.length > 0 && { filesBeside }), ...(called && { alsoWrite: called.write }), ...(tryAgain && { tryAgain }),
  })
  if (result.kind === 'refused') throw refusedStart(result.reason === 'not_open' && !seesAllRuns(caller, area) ? noSuchWorkflow(params.workflow) : result)
  const { runId, isNew, cameAs, waitsFor, own } = result
  const isSeen = !runtime.classes.isOn(area) || (await runtime.store.inArea(area, (tx) => getRun(tx, runId), 'starts.seen')) !== null
  return { runId, isNew, ...(cameAs !== undefined && { cameAs }), waitsFor, ...(!isSeen && { isSeen }), ...(called && { callsWebhook: isNew || (await called.isOf(runId)) }), ...(own && { own }) }
}

/** The address that a start names, looked at before anything begins. */
async function calledFor(runtime: Runtime, area: string, { address, events }: z.output<typeof Webhook>): Promise<{ write(tx: AreaTx, runId: string): Promise<void>; isOf(runId: string): Promise<boolean> }> {
  const wrong = (field: string, message: string) => new HttpError('bad_request', `The request is wrong: ${field}: ${message}`, { fields: [{ field, message }] })
  if (!hasFeature(runtime.settings, area, 'programs')) throw wrong('webhook', 'belongs to the part "programs", which this area has switched off')
  const taken = await runtime.programs.webhooks.forRun(area, { address, events })
  if (taken.kind === 'refused') throw wrong(taken.field ?? 'webhook', taken.message)
  return {
    async write(tx, runId) {
      if (!(await taken.add(tx, runId))) throw wrong('webhook.address', 'is at a host that an administrator has just taken away')
    },
    isOf: async (runId) => (await runtime.store.inArea(area, (tx) => listRunWebhooks(tx, [runId]), 'starts.webhook')).some((one) => one.address === taken.address),
  }
}

/** Of a form with files. More comes in parts, with files.begin. The server itself takes no larger request. */
const MOST_OF_A_FORM = MOST_OF_ANY_BODY
/** In an area that has said nothing about the files of one start. */
const USUAL_MOST_OF_A_FORM = 120 * 1024 * 1024

/** Parts of a form that are no files. */
const FORM_FIELDS = ['input', 'connections', 'package', 'trigger', 'class'] as const
type FormField = (typeof FORM_FIELDS)[number]

/** The fields of a form, and `take` gets each of its files on the way. */
async function formOf(pieces: AsyncIterable<Uint8Array>, contentType: string | null, take: (file: Pick<FormPart, 'name' | 'type' | 'bytes'> & { fileName: string }) => Promise<void>): Promise<StartFields> {
  const wrong = (field: string, message: string) => new HttpError('bad_request', `The form is wrong: ${field}: ${message}`, { fields: [{ field, message }] })
  const texts = new Map<FormField, string>()
  for await (const { name, fileName, type, bytes } of partsOfForm(pieces, boundaryOf(contentType))) {
    if (fileName !== null) {
      // a browser sends a field for a file that nobody chose like this
      if (fileName !== '') await take({ name, fileName, type, bytes })
      continue
    }
    const field = FORM_FIELDS.find((one) => one === name)
    if (!field) throw wrong(startOf(name, 100), 'is no file and no part of this form. The fields of the input stand in "input", as JSON')
    if (texts.has(field)) throw wrong(field, 'is there twice')
    texts.set(field, await textOf(field, bytes))
  }
  const jsonIn = (field: 'input' | 'connections'): unknown => {
    const text = texts.get(field)
    if (text === undefined) return undefined
    try {
      return parseJson(text)
    } catch {
      throw wrong(field, 'is not JSON')
    }
  }
  const input = jsonIn('input') ?? {}
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw wrong('input', 'has to be an object, such as {"order": "A-1"}')
  const idIn = (field: 'package' | 'trigger') => {
    const read = Id.optional().safeParse(texts.get(field))
    if (!read.success) throw wrong(field, read.error.issues[0]!.message)
    return read.data
  }
  const classIn = () => {
    const read = z.enum(INFORMATION_CLASSES).optional().safeParse(texts.get('class'))
    if (!read.success) throw wrong('class', `has to be one of: ${INFORMATION_CLASSES.join(', ')}`)
    return read.data
  }
  const connections = Connections.optional().safeParse(jsonIn('connections'))
  if (!connections.success) throw wrong('connections', 'has to be an object with the key of a choice for each connection, such as {"supplier": "south"}')
  return { input: input as Record<string, unknown>, connections: connections.data, package: idIn('package'), trigger: idIn('trigger'), class: classIn() }

  async function textOf(field: string, bytes: AsyncIterable<Uint8Array>): Promise<string> {
    const pieces: Uint8Array[] = []
    let size = 0
    for await (const piece of bytes) {
      size += piece.length
      if (size > MAX_BODY) throw new HttpError('too_large', `"${field}" is larger than ${MAX_BODY} bytes.`)
      pieces.push(Uint8Array.from(piece))
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(pieces))
    } catch {
      throw wrong(field, 'is not in UTF-8')
    }
  }
}

const Limit = z.int().nullable()
const Start = z.object({
  /** The package, the workflow and the name of the start in it. */
  id: z.string(),
  package: z.string(),
  workflow: z.string(),
  /** Null for a moment after another release became active, and when the packages cannot be read now. */
  workflowTitle: z.string().nullable(),
  name: z.string(),
  title: z.string().nullable(),
  kind: z.enum(['manual', 'api', 'event', 'app', 'schedule']),
  /** The roles whose people may use it beside the operators and the builders. */
  openTo: z.array(z.string()),
  /** The caller may use it: by hand as a person, through `runs.start` with an access key. */
  isForYou: z.boolean(),
  /** The most runs that are open at once, and that begin in an hour. Above it, runs wait in a line. */
  limit: z.object({ atOnce: Limit, perHour: Limit, /** The most in an hour from the same sender: those after them wait in `held`. */ perSender: Limit }),
  /** Null: no run waits, or the caller sees only the runs in their own name. */
  line: z.object({ waiting: z.int(), since: Time }).nullable(),
  /** One entry for each sender from whom more came than `perSender`: what came after that waits until a person decides (`starts.sender_goes_on`, `starts.sender_cancel`). `runId`: the last one. Empty for a caller who sees only the runs in their own name. */
  held: z.array(z.object({ runId: Id, runs: z.int(), since: Time })),
  /** A letter that says nothing but thanks begins no run here: so many came, and when the last one did. Null: it begins one, like any other. */
  thanks: z.object({ letters: z.int(), lastAt: Time.nullable() }).nullable(),
  /** `hasSecret`: false when it takes signatures and the settings name no secret, so that all of its events are refused. */
  event: z.object({ address: z.string(), proof: z.enum(['signature', 'access_key']), hasSecret: z.boolean(), /** How the other system signs, where the area can say it. Null: as Standard Webhooks has it, or with an access key. */ form: z.enum(SIGN_FORMS).nullable() }).nullable(),
  /** `nextAt` is over while a stop holds the schedule. */
  schedule: z.object({
    /** One line for each time, when the area has given it several. */
    cron: z.string(), timeZone: z.string(), isNeverLate: z.boolean(), nextAt: Time.nullable(), lastAt: Time.nullable(),
    /** Nothing starts until somebody lets it go on (`schedules.go_on`). */
    pausedAt: Time.nullable(),
  }).nullable(),
  /** What it waits for in a ready connection of the area. */
  app: z.object({
    connection: z.string(),
    /** The system by its id in the catalogue, and its name for people. */
    app: z.string(),
    system: z.string(),
    start: z.string(),
    version: z.string(),
    /** What has to happen, in the words of the catalogue. Null: this version of the Runtime does not know it. */
    what: z.object({ en: z.string(), de: z.string() }).nullable(),
    /** The system is asked this often for what is new, also when it tells it by itself. */
    everySeconds: z.int(),
    /** What happened before starts nothing. */
    since: Time.nullable(),
    /** The last answer of the system, and the last event that it sent by itself. */
    askedAt: Time.nullable(),
    eventAt: Time.nullable(),
    /** Why nobody can ask now. */
    problem: z.object({ code: z.string(), message: z.string() }).nullable(),
    /** Where the system can send what happens, so that a run begins at once. `page`: where somebody writes it down over there. Null: the system sends none, or this area does not allow it. Only for operators, builders and administrators. */
    events: z.object({ address: z.string(), /** Where somebody writes the address down. Null: the Runtime tells it to the system itself, as soon as the connection has a secret for events. */ page: z.string().nullable(), hasSecret: z.boolean() }).nullable(),
  }).nullable(),
})

const Form = z.object({
  id: z.string(),
  kind: Start.shape.kind,
  /** Of the start itself. */
  title: z.string().nullable(),
  package: z.string(),
  packageTitle: z.string(),
  workflow: z.string(),
  workflowTitle: z.string(),
  description: z.string().nullable(),
  /** `input` of the workflow, as its file has it: docs/agents/package-format.md. */
  input: z.record(z.string(), z.unknown()),
  /** Something holds this work now: the workflow, an agent that works in it, its release or the area. Null: nothing does. */
  stopped: StoppedNow,
  /** What the workflow cannot do without `inMyName`: the connections that it uses with the access of a person, its actions with a limit for each person, its reads that answer a question with the rows that a person may see, and (`named`) what tells its system who the person is. Null: it needs nobody. */
  needsPerson: z.object({ connections: z.array(z.object({ id: z.string(), title: z.string() })), limits: z.array(z.object({ id: z.string(), title: z.string() })), questions: z.array(z.object({ id: z.string(), title: z.string() })).optional(), named: z.array(z.object({ id: z.string(), title: z.string() })).optional() }).nullable(),
  /** The run works in the name of the caller whether they ask for it or not: the start is open to a role of theirs, and they are no operator and no builder. */
  isInYourName: z.boolean(),
  /** How a field with `format: file` is filled: with the number of a file that was handed in before (`files.begin`). `most`: the largest one, in bytes, where the field names no limit. `ofArea`: the largest one that this area takes, whatever a field says. `together`: so many bytes all files of one start may have, or null when nobody counts them. `lookedBy`: the program that looks for viruses in it, or null when nobody does. Null: the area takes no files, and such a field is a text like every other. */
  files: HowTaken.nullable(),
  /** Inputs to try it with, from the tests of the package. Only a Runtime for trials has them: its made-up systems hold what they need. Elsewhere it is empty. */
  examples: z.array(z.object({ id: z.string(), title: z.string(), input: z.record(z.string(), z.unknown()) })),
  /** What the start has to choose, where the area has several connections under one name: docs/agents/connection-choices.md. Empty: there is nothing to choose. */
  connections: z.array(FormChoices),
  /** The classes of information that `class` of a start can be, from the lowest to the highest. Empty: the area has no rules for them. */
  classes: z.array(NamedClass),
  /** Of an area for tests: the connections through which its runs can change something outside, and that the settings do not call ones for tests. Empty: there are none, or the area is one for real work. */
  realSystems: z.array(z.string()),
})

/** What a start waits for, in words for people and with the address for its events. */
async function appsToSee(runtime: Runtime, area: string, starts: readonly StartToSee[]) {
  const [rows, secrets] = starts.some(({ app }) => app) ? await runtime.store.inArea(area, async (tx) => [await listConnections(tx), await listSecrets(tx)] as const, 'starts.connections') : [[], []]
  const kept = new Set(secrets.map(({ name }) => name))
  return ({ everyMs, ...app }: NonNullable<StartToSee['app']>) => {
    const system = Object.hasOwn(APPS, app.app) ? APPS[app.app]! : null
    const row = rows.find(({ name, kind }) => name === app.connection && kind === 'app')
    const start = system && startIn(system, app, row ? openApp(row.settings)?.fields : undefined)
    const hasSecret = row ? runtime.appEvents.hasSecret(area, row, kept) : null
    const events = start?.event && hasSecret !== null ? { address: addressOfEvents(runtime.settings, area, app.connection), page: start.event.page ?? null, hasSecret } : null
    return { ...app, system: system?.name ?? app.app, what: start?.title ?? null, everySeconds: Math.round(everyMs / 1000), events }
  }
}

/** `finance.to-do`: the area, and the name of its connection. */
const CONNECTION_ADDRESS = /^([a-z0-9-]{1,63})\.([a-z][a-z0-9-]{0,62})$/

const LOOKS_AFTER = { kind: 'roles', roles: ['operator'], people: true } as const
/** What waits because one sender has sent so much: any run of them names them all. */
const HELD = '/api/v1/areas/:area/starts/:start/held/:run'
const HeldPath = z.object({ area: z.string(), /** As `starts.list` has it. */ start: z.string(), run: Id })
/** Nothing waits: somebody else was faster, and that is no mistake. A run that is nowhere in this area is one. */
async function hasToBeThere(runtime: Runtime, caller: Caller, area: string, run: string): Promise<void> {
  if (!(await runtime.store.inArea(area, (tx) => isThere(tx, run, caller, area), 'starts.held'))) throw noSuchRun()
}

export const startRoutes = [
  route({
    id: 'starts.list',
    method: 'GET',
    path: '/api/v1/areas/:area/starts',
    who: { kind: 'any_role' },
    summary: 'What starts runs in the area, as its active releases say: people, programs, events and the clock (a schedule that only calls a web address has no release, and stands in `schedules.list`), each with its limit and the runs that wait in its line. Whoever has only a role that a package names gets the starts that are open to them.',
    answer: z.object({ starts: z.array(Start) }),
    async handle({ runtime, area, caller }) {
      const { origin, path } = runtime.settings.address
      const [seesAll, roles] = [seesAllRuns(caller, area), rolesOf(caller, area)]
      const mayStart = MAY_START.some((role) => roles.has(role))
      const isForYou = ({ kind, openTo }: StartToSee): boolean => (caller.kind === 'person' ? kind === 'manual' && (mayStart || openTo.some((role) => roles.has(role))) : kind === 'api' && mayStart)
      const starts = (await listStarts(runtime.store, area)).filter((start) => start.package !== CALL_PACKAGE && (seesAll || isForYou(start)))
      const titleOf = await workflowTitles(runtime, area)
      const appOf = await appsToSee(runtime, area, starts)
      const isSetUpHere = hasFeature(runtime.settings, area, 'event_addresses') && starts.some(({ kind }) => kind === 'event')
      const addresses = new Map((isSetUpHere ? await runtime.eventAddresses.list(area) : []).map((one) => [one.id, one]))
      return {
        starts: starts.map(({ proof, line, held, app, ...start }) => ({
          ...start, workflowTitle: titleOf(start.package, start.workflow), isForYou: isForYou({ proof, line, held, app, ...start }), line: seesAll ? line : null, held: seesAll ? held : [], app: app && appOf(app), event: proof && { address: `${origin}${path}/api/v1/events/${area}.${start.id}`, proof, hasSecret: proof === 'access_key' || (isSetUpHere ? addresses.get(start.id)?.state !== 'no_secret' : runtime.eventDoor.hasSecret(area, start.id)), form: addresses.get(start.id)?.value?.sign.form ?? null },
        })),
      }
    },
  }),
  route({
    id: 'starts.sender_goes_on',
    method: 'POST',
    path: `${HELD}/go-on`,
    who: LOOKS_AFTER,
    summary: 'One sender has begun more runs within an hour than the package allows, and what came after them waits for a person. All of it goes on: it stands in the line with the others, and what else comes from this sender is counted anew.',
    params: HeldPath,
    body: z.strictObject({ reason: reason('say why they go on') }),
    /** How many runs: 0 when nothing of this sender waits for a person any more. */
    answer: z.object({ runs: z.int() }),
    async handle({ runtime, area, caller, params: { start, run }, body: { reason } }) {
      const by = personOf(caller).id
      const runs = await runtime.senders.goOn(area, { triggerId: start, runId: run }, { by, reason })
      if (runs > 0) runtime.log.info('sender_goes_on', { area, start, run, runs, by })
      else await hasToBeThere(runtime, caller, area, run)
      return { runs }
    },
  }),
  route({
    id: 'starts.sender_cancel',
    method: 'POST',
    path: `${HELD}/cancel`,
    who: LOOKS_AFTER,
    summary: `Everything that waits for a person because one sender has sent so much is canceled, and never begins. At most ${MOST_CANCELED} runs with one request. What else comes from this sender is held as before, for as long as it comes this fast.`,
    params: HeldPath,
    body: z.strictObject({ reason: reason('say why they are canceled') }),
    answer: z.object({ ended: z.int(), /** So many more wait, and another request cancels them. */ left: z.int() }),
    async handle({ runtime, area, caller, params: { start, run }, body: { reason } }) {
      const by = personOf(caller).id
      const done = await runtime.senders.cancel(area, { triggerId: start, runId: run }, { by, reason })
      if (done.ended > 0) runtime.log.info('sender_canceled', { area, start, run, runs: done.ended, by })
      else await hasToBeThere(runtime, caller, area, run)
      return done
    },
  }),
  route({
    id: 'starts.form',
    method: 'GET',
    path: '/api/v1/areas/:area/starts/:start/form',
    who: { kind: 'any_role' },
    summary: 'What the workflow of a start wants to know, as its active release says: its titles, its input, and whether it has to work in the name of a person, for a form that a person fills in. For an operator, a builder, and who has a role that the start is open to.',
    params: z.object({ area: z.string(), /** As `starts.list` has it. */ start: z.string() }),
    answer: Form,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params }) {
      const openTo = openFor(caller, area)
      await runtime.areaSettings.look()
      const found = await runtime.starts.form(area, params.start, openTo ?? undefined, { personId: caller.kind === 'person' ? caller.id : null, accessKey: caller.kind === 'access_key' ? caller.id : null })
      if ('reason' in found) throw refusedStart(found.reason === 'not_open' && !seesAllRuns(caller, area) ? noSuchStart() : found)
      return { ...found, input: { ...found.input }, connections: await choicesForForm(runtime, caller, area, found.connections), isInYourName: openTo !== null, classes: runtime.classChanges.choices(area).map(namedClass), examples: hasFeature(runtime.settings, area, 'hosted') ? found.examples : [], files: runtime.files.isOn(area) ? howTaken(runtime.files, area) : null, realSystems: (await realSystems(runtime, area, [found]))[0]! }
    },
  }),
  route({
    id: 'runs.start',
    method: 'POST',
    path: '/api/v1/areas/:area/workflows/:workflow/runs',
    who: { kind: 'any_role', programKey: ['start'] },
    summary: 'Starts a run of the active release, and answers before its work begins. The same case gives the run that is there. For an operator, a builder, and who has a role that the start is open to. With the header Idempotency-Key, the same request can be sent again.',
    params: z.object({ area: z.string(), workflow: Id }),
    body: z.strictObject({
      input: z.record(z.string(), z.unknown()),
      /** With which connection of the area the run works, where the area has several under one name: `{ "supplier": "south" }`. The keys are those that `starts.form` names. Never an address: an administrator sets up what can be chosen. */
      connections: Connections.optional(),
      /** The class of information that the new case has from the beginning, such as `protected`, where the area has rules for classes. A marking in the input can say a higher one. */
      class: z.enum(INFORMATION_CLASSES).optional(),
      /** Only needed when two packages have a workflow of this name. */
      package: Id.optional(),
      /** Only needed when the workflow has several starts of this kind. */
      trigger: Id.optional(),
      /** The run acts in the name and with the rights of the person who calls. It always does for somebody who may use the start only because it is open to a role of theirs. */
      inMyName: z.boolean().optional(),
      /** Only in development: a case that has a run begins anew, and every kind of start will do. */
      trial: z.boolean().optional(),
      /** The run calls this address when it waits for a person and when it is over. */
      webhook: Webhook.optional(),
      /** When the run fails, it is tried again as a whole, as this says: docs/agents/tries.md. */
      tryAgain: tryAgainSchema.optional(),
    }),
    anyText: 'the input goes into the run as it came, as that of an event does, and the key of its case is one that can be saved',
    answer: { own: '201: the run is new. 200: the case had this run already.', json: { 200: Started, 201: Started } },
    errors: ['conflict', 'too_many', 'unavailable'],
    handle: (ctx) => startRun(ctx, ctx.body),
  }),
  route({
    id: 'runs.start_with_files',
    method: 'POST',
    path: '/api/v1/areas/:area/workflows/:workflow/runs/with-files',
    who: { kind: 'any_role', programKey: ['files'] },
    feature: 'files',
    summary: 'The same with the files in the request: a form (multipart/form-data) whose part `input` is the input as JSON, and in which each file has the name of its field. Several files for a list have the same name. For small programs; whoever has large files or a slow line sends them first, with files.begin. A release and a start are named with `package` and `trigger`, as in runs.start.',
    params: z.object({ area: z.string(), workflow: Id }),
    pieces: { type: 'multipart/form-data', max: MOST_OF_A_FORM },
    answer: { own: '201: the run is new. 200: the case had this run already, and the files of this request are deleted.', json: { 200: Started, 201: Started } },
    errors: ['conflict', 'too_many', 'unavailable'],
    async handle(ctx) {
      const { runtime, area, caller, request, pieces } = ctx
      const by = await giverOf(runtime, caller, area)
      const files: FileBeside[] = []
      await runtime.areaSettings.look()
      const { file: most, start } = runtime.files.sizesOf(area)
      const sizes = { start: start ?? USUAL_MOST_OF_A_FORM }
      let sum = 0
      const forget = async () => {
        for (const { id } of files) await runtime.files.drop(area, id, by)
      }
      try {
        const fields = await formOf(pieces, request.headers.get('content-type'), async ({ name, fileName, type, bytes }) => {
          const refuse = (refused: FileRefused) => {
            const { code, message, more } = refusedFile(refused)
            return new HttpError(code, message, { ...more, fields: [{ field: name, message, code: refused.reason }] })
          }
          if (files.length === MOST_WITH_A_START) throw new HttpError('bad_request', `One request brings ${MOST_WITH_A_START} files at most.`, { reason: 'too_many_files' })
          const begun = await runtime.files.begin({ areaId: area, by, name: fileName, type: type ?? undefined, size: most })
          if (begun.kind === 'refused') throw refuse(begun)
          const { id } = begun.file
          files.push({ field: name, id })
          const received = await runtime.files.receive({ areaId: area, id, by, from: 0, bytes, isEnd: true })
          if (received.kind === 'refused') throw refuse(received.reason === 'more_than_said' ? { ...received, reason: 'file_too_large', message: `This file is larger than ${most / 1024 / 1024} MB, and nothing takes such a file here.` } : received)
          sum += received.file.size
          const tooMuch = tooLargeTogether([{ path: [name], id }], () => sum, sizes)
          // those behind it do not come in, only to be thrown away
          if (tooMuch) throw new HttpError('too_large', tooMuch.message, { reason: tooMuch.code, fields: [{ field: name, message: tooMuch.message, code: tooMuch.code }] })
        })
        const answer = await startRun(ctx, fields, files)
        // they belong to the new run now
        if (answer.status === 201) files.length = 0
        return answer
      } finally {
        // one that cannot be deleted now goes when its time is over
        await forget().catch((err: unknown) => runtime.log.warn('unused_files_left', { area, ...errorWords(err) }))
      }
    },
  }),
  route({
    id: 'events.take',
    method: 'POST',
    path: '/api/v1/events/:address',
    who: { kind: 'anyone', why: 'the event proves who sent it, with a signature or an access key, before anything in it is read' },
    summary: 'Takes an event of another system and starts the workflow that waits for it. When the answer comes, the run is written down. Signed as Standard Webhooks has it (webhook-id, webhook-timestamp, webhook-signature), or with an access key. Where the area has the part "event_addresses", the event comes as the page of the address says: signed by one of 13 ways, as JSON, as a form or as XML.',
    params: z.object({ address: z.string() }),
    query: z.object({ /** Microsoft Graph asks with it whether somebody is there. */ validationToken: z.string().max(4_000).optional(), /** Of an outbound message of Salesforce: the secret of its address. */ key: z.string().max(1_000).optional() }),
    anyText: 'an address that cannot be saved is one that nobody has, and a stranger hears the same about it as about every other',
    file: {
      type: 'application/json', max: MOST_OF_AN_EVENT,
      maxHere: ({ files, settings }, { address = '' }) => (hasFeature(settings, areaIn(address), 'event_addresses') ? MOST_OF_AN_EVENT : mostOfAnEvent(files.isOn(areaIn(address)))),
      anyTypeHere: ({ settings }, { address = '' }) => hasFeature(settings, areaIn(address), 'event_addresses'),
    },
    answer: { own: '202, or 200 where the documents of the other system ask for exactly that: the run is written down, and its work begins. The same event again gives the same run. A question of the other system, whether somebody is there, is answered as text, and an outbound message of Salesforce with the XML that it wants to read.', type: ['text/plain', 'text/xml'], json: { 200: TakenEvent, 202: TakenEvent } },
    errors: ['not_signed_in', 'forbidden', 'not_found', 'conflict', 'unprocessable', 'too_many'],
    async handle({ runtime, request, params, query, file: body }) {
      const { headers } = request
      const { areaId, trigger } = placeOfEvent(params.address)
      if (hasFeature(runtime.settings, areaId, 'event_addresses')) return takeAtAddress(runtime, { areaId, trigger, headers, query, body })
      runtime.whole?.askForCall()
      const key = await keyCaller(runtime, headers.get('authorization'))
      if (key && key.area !== areaId) throw notProven()
      if (key && !MAY_START.some((role) => role === key.role)) throw new HttpError('forbidden', `This needs an access key with the role ${MAY_START.join(' or ')}.`)
      const id = headers.get('webhook-id')
      if (key && id !== null && (id === '' || id.length > 255)) throw new HttpError('bad_request', 'A webhook-id has between 1 and 255 characters.')
      const proof: EventFromSender['proof'] = key
        ? { kind: 'access_key', keyId: key.id, eventId: id }
        : { kind: 'signature', id: id ?? '', timestamp: headers.get('webhook-timestamp') ?? '', signature: headers.get('webhook-signature') ?? '' }
      const result = await runtime.eventDoor.take({ areaId, trigger, body, headers, proof }).catch((err: unknown) => {
        if (err instanceof SecretUnreadable) throw new HttpError('unavailable', 'The signature cannot be checked at the moment. Send the event again.', { headers: { 'retry-after': '30' } })
        throw err
      })
      if (result.kind === 'not_proven') throw notProven()
      if (!key) runtime.whole?.countCall()
      // nothing went wrong, and the other system sends it no second time
      if (result.kind === 'refused' && result.reason === 'only_thanks') return Response.json(TakenEvent.parse({ runId: null, isNew: false }), { status: 202 })
      if (result.kind === 'refused') throw refusedStart(result)
      return Response.json(Started.parse(result), { status: 202 })
    },
  }),
  route({
    id: 'events.take_of_connection',
    method: 'POST',
    path: '/api/v1/connection-events/:address',
    who: { kind: 'anyone', why: 'the system signs the event with a secret of the connection, and that is checked before anything in it is read' },
    summary: 'Takes what a ready connection tells by itself, and starts the workflows that wait for it. One address for each connection: the area and its name. An event that no workflow waits for is taken and forgotten. The same event again gives the same run.',
    params: z.object({ address: z.string() }),
    query: z.object({ /** Microsoft Graph asks with it whether somebody is there, and wants it back as a text. */ validationToken: z.string().max(4_000).optional(), /** The Runtime has put it there when it told the system this address. It says which secret goes with it. */ [MARK_OF_SECRET]: z.string().max(100).optional() }),
    anyText: 'an address that cannot be saved is one that nobody has, and a stranger hears the same about it as about every other',
    // the question whether somebody is there comes as an empty text
    file: { type: ['application/json', 'text/plain'], max: MAX_BODY },
    answer: { own: 'The event is taken. A question of the system, whether somebody is there, is answered with its own text (text/plain).', type: 'text/plain', json: { 200: z.object({ /** How many runs there are for it. */ runs: z.int() }) } },
    errors: ['not_signed_in', 'unavailable'],
    async handle({ runtime, request: { headers }, params, query, file: body }) {
      const [, area, connection] = CONNECTION_ADDRESS.exec(params.address) ?? []
      if (area === undefined || connection === undefined || !hasFeature(runtime.settings, area, 'connections')) throw notProven()
      const later = () => new HttpError('unavailable', 'This event cannot be taken at the moment. Send it again.', { headers: { 'retry-after': '30' } })
      const unread = (err: unknown): never => {
        throw err instanceof SecretUnreadable ? later() : err
      }
      if (Object.entries(query).some(([name, value]) => name !== MARK_OF_SECRET && value !== undefined)) {
        const answer = await runtime.appEventDoor.answerTo(area, connection, query).catch(unread)
        if (answer === null) throw notProven()
        return new Response(answer, { headers: { 'content-type': 'text/plain; charset=utf-8' } })
      }
      runtime.whole?.askForCall()
      const result = await runtime.appEventDoor.take({ areaId: area, connection, body, address: addressOfEvents(runtime.settings, area, connection), headerOf: (name) => headers.get(name) }).catch(unread)
      if (result.kind === 'not_proven') throw notProven()
      runtime.whole?.countCall()
      if (result.kind === 'not_json') throw new HttpError('bad_request', 'The body of the event is not JSON in UTF-8.')
      if (result.kind === 'later') throw later()
      return Response.json({ runs: result.runs.length })
    },
  }),
  route({
    id: 'events.tell',
    method: 'POST',
    path: '/api/v1/areas/:area/events',
    who: { kind: 'roles', roles: MAY_START },
    summary: 'Brings an event to the runs whose step waits for it, and says how many heard it. Nobody keeps an event that no step waits for. With the header Idempotency-Key, the same request can be sent again.',
    body: z.strictObject({
      /** As the step names it: `event: payment-received`. */
      event: Id,
      /** Which one of them, such as the number of an invoice. */
      key: z.string().min(1).max(10_000),
      /** What it brings. Each step takes from it what its `output` names. */
      value: z.record(z.string(), z.unknown()).default({}),
    }),
    anyText: 'a key that cannot be saved is compared by its digest, and the value goes into the run as it came',
    answer: z.object({ heard: z.number() }),
    async handle({ runtime, request, caller, area, body: { event, key, value } }) {
      // The same name of another caller, or for another event, means something else
      const name = idempotencyKey(request)
      const eventId = name === undefined ? undefined : sha256(JSON.stringify([actorOf(caller), event, key, name]))
      const heard = await runtime.workflows.events.tell({ areaId: area, event, key, value: value as JsonObject, ...(eventId !== undefined && { eventId }), by: actorOf(caller) })
      if (heard > 0) runtime.recording?.tape.told({ event, key, value: value as JsonObject }, runtime.clock.now(), eventId)
      return { heard }
    },
  }),
]
