/**
 * The connector for the systems of the catalogue (CNX-3). The package names an action and its version; the description of the system says the
 * request, the pages, the refusals and the right. The settings of the area say with which account, and what of it all is allowed.
 *
 * It goes the same way over HTTP as every other connector, so the sign-in, the line in front of the system, the repeats of a read and the end of a
 * call that is not known are the same for forty systems. A system that needs more has a function in the catalogue (`code`), which gets no
 * secret and asks through here. (docs/agents/ready-connections.md)
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ask, BadInput, nextPage, type PageAsk, recordOf, requestOf, valueAt, withCodes } from '@nexgile/agent-connectors/calls'
import { missingRights, rightsIn } from '@nexgile/agent-connectors/rights'
import { type AppFunctions, type AppPrepares, FIELD_READERS, type FieldReaders, FUNCTIONS, type FunctionParts, type KindName, PREPARES, type RecordKind } from '@nexgile/agent-connectors/run'
import { type ActionDescription, type AppAnswer, type AppDescription, type AppRequest, isList, type Place, referencesIn, rightsOf } from '@nexgile/agent-connectors/schema'
import { APPS } from '@nexgile/agent-connectors/all'
import { ownIn, withOwn } from '@nexgile/agent-spec/apps'
import { AppActionCallSchema, AppReadCallSchema, type DataSchema, IdSchema, KeySentAsSchema, type ObjectData, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { Turns } from '../../clock/index.ts'
import { type AppEntry, type AskedForStart, type AskForStart, type ConnectionTest, DAY_USED_UP, type FoundWrite, type Json, type JsonObject, type TestAsked, type ToolCall, type ToolConnector, type ToolOutcome } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { valueIn } from '../http/answer.ts'
import { checked, type HttpRequest } from '../http/request.ts'
import { HttpWay, type HttpWayOptions, type OpenSystem } from '../http/way.ts'
import { outputSchemaOf } from '../output.ts'
import { entriesIn, entryIn, meantBy, outputFrom, type Reading, refusedBehind, type Run, versionIn } from './answer.ts'
import { boundProblem } from './bounds.ts'
import { CompanyFields } from './fields.ts'
import { choiceProblem, entryFor, isWanted, startOf } from './happened.ts'
import { actionIn, type Apps, type OpenApp, openAppSchema } from './settings.ts'
import { testApp } from './test.ts'
import { uuidOf, valuesOf } from './values.ts'

/** A list that never ends would keep a run for nothing. */
const MOST_PAGES = 1_000
const ACCOUNT_MS = 30_000
/** For all pages of what has happened since the last time, and the most of it that is read at once. */
const HAPPENED_MS = 120_000
const MOST_HAPPENED = 1_000
/** Where nobody can ask for a shorter time, all of it is read. */
const MOST_WITHOUT_UNTIL = 10_000

/** What a list needs of a description: an action has it, and so has a start. */
type Listing = Reading & Pick<ActionDescription, 'request' | 'answer'>
/** What goes into the requests of one call. */
interface Given {
  input: JsonObject
  run: Run
  /** What the function in `prepare` has made of the input. */
  made?: JsonObject
}

/** `app`: the system that the package means. The gateway puts it in, from the connection of the package. */
const ReadOperationSchema = z.strictObject({ ...AppReadCallSchema.shape, app: IdSchema })
const WriteOperationSchema = z.strictObject({ ...AppActionCallSchema.shape, app: IdSchema, key_sent_as: KeySentAsSchema.optional() })
type Operation = z.infer<typeof ReadOperationSchema> | z.infer<typeof WriteOperationSchema>

export interface AppConnectorOptions extends HttpWayOptions {
  /** Without it, the catalogue. */
  apps?: Apps
  functions?: AppFunctions
  prepares?: AppPrepares
  fieldReaders?: FieldReaders
  /** Hears when a system takes no more calls today, and when it does again. */
  dayLimits?: DayLimitsHeard
}
export interface DayLimitsHeard {
  usedUp(areaId: string, connection: string, system: string): Promise<void>
  works(areaId: string, connection: string): Promise<void>
}

/** Whose account a connection has, and what it may do. */
export type AppAccount =
  | { ok: true; /** As the system calls the account. */ name: string; id: string; /** Its rights in the words of the service. Null: the system does not say what it may do. */ granted: string | null }
  | { ok: false; code: string; message: string }

/** What a system says about itself, or why nobody knows it. */
export type Found<T> = { ok: true; found: T } | { ok: false; code: string; message: string }

export interface AppConnector extends ToolConnector {
  /** What has happened since a time, for a start of the kind `app`. It changes nothing. */
  happened(ask: AskForStart, signal?: AbortSignal): Promise<AskedForStart>
  /** The kinds of records whose fields the company has made its own, and the fields of one, as the account of the connection sees them. It changes nothing. */
  kinds(areaId: string, connection: string, forPerson: string | null, signal?: AbortSignal): Promise<Found<KindName[]>>
  fields(areaId: string, connection: string, forPerson: string | null, kind: string, signal?: AbortSignal): Promise<Found<RecordKind>>
  /** Asks the system whose account this is, and changes nothing. */
  account(areaId: string, connection: string, forPerson: string | null, signal?: AbortSignal, withinMs?: number): Promise<AppAccount>
  /** The same for the page of an administrator, question by question. */
  tested(asked: TestAsked): Promise<{ test: ConnectionTest; account: AppAccount }>
  test: ToolConnector['test'] & {}
}

type System = OpenSystem<OpenApp>
interface Answered {
  value: Json | undefined
  headers: Headers
  at: Date
  notes: string[]
}

export function createAppConnector({ apps = APPS, functions = FUNCTIONS, prepares = PREPARES, fieldReaders = FIELD_READERS, dayLimits, ...options }: AppConnectorOptions): AppConnector {
  const way = new HttpWay(openAppSchema(apps), options)
  const now = options.now ?? (() => new Date())
  const company = new CompanyFields(fieldReaders, now)

  /** One call from its settings to its outcome. Whoever minds the limits of a day hears of one that is used up, and of the first call that works again. */
  async function through(kind: 'read' | 'write', call: Parameters<typeof way.run>[1], work: (system: System) => Promise<ToolOutcome>, signal?: AbortSignal): Promise<ToolOutcome> {
    let app: AppDescription | null = null
    const outcome = await way.run(kind, call, (system) => {
      app = system.settings.app
      return work(system)
    }, signal)
    const { name } = (app ?? {}) as Partial<AppDescription>
    if (name === undefined || !dayLimits) return outcome
    if (outcome.kind === 'done') await dayLimits.works(call.areaId, call.connection)
    // one that was not sent is told already
    else if (outcome.kind === 'refused' && outcome.code === DAY_USED_UP) await dayLimits.usedUp(call.areaId, call.connection, name)
    return outcome
  }

  /** One request as the description writes it, to its answer. A refusal behind a good status is a failure here. */
  function asked(system: System, request: AppRequest, given: Given, answer: AppAnswer | undefined, { page = {}, isRead, hasKey = false }: { page?: PageAsk; isRead: boolean; hasKey?: boolean }): Promise<Answered> {
    const { at, path, query, headers, body, method } = madeOf(() => requestOf(system.settings.app, request, { ...given, settings: system.settings.fields }, page), isRead ? 'read' : 'write')
    const base = system.settings.addresses[at]!
    const search = new URLSearchParams(query).toString()
    return sent(system, { method, url: checked(`${base}${path}${search === '' ? '' : `?${search}`}`, base), headers: headersOf(headers), body }, given.run, answer, { isRead, hasKey })
  }

  function sent(system: System, request: HttpRequest, run: Run, answer: AppAnswer | undefined, { isRead, hasKey }: { isRead: boolean; hasKey: boolean }): Promise<Answered> {
    return system.ask(request, async (response, at, secrets) => {
      const { value, notes } = await valueIn(response, system.name)
      const refused = refusedBehind(value, answer?.says_no, run, { system: system.name, headers: response.headers, at, secrets })
      if (refused) throw refused
      return { value, notes: response.status === 202 && !isRead ? ['The system has taken the order and does the work later.', ...notes] : notes, headers: response.headers, at }
    }, { hasKey, ...(isRead && { isRead }), means: (answer) => meantBy(answer, system.settings.app.refusals) })
  }

  /** The entries of a list, page by page, until there are enough of them. */
  async function listed(system: System, action: Listing, given: Given, most: number): Promise<{ entries: Json[]; at: Date; notes: string[]; more: boolean }> {
    const { answer = {} } = action
    const { next, size } = answer
    // one more than is wanted says whether there are more
    const each = size ? Math.min(size.most, most + 1) : null
    const sizeAsk = size ? ask(size.as, each, size.in) : {}
    const turns = new Turns(system.signal)
    const seen = new Set<string>()
    const all: Json[] = []
    const notes = new Set<string>()
    const pages = Math.min(MOST_PAGES, next && 'pages' in next && next.pages !== undefined ? next.pages : MOST_PAGES)
    let first: Date | null = null
    let at: PageAsk | { link: string } = {}
    for (let page = 1; ; page++) {
      const got: Answered = await ('link' in at
        ? sent(system, { method: 'GET', url: linkIn(system, action.request!, at.link), headers: headersOf({ accept: 'application/json', ...system.settings.app.headers }), body: null }, given.run, answer, { isRead: true, hasKey: false })
        : asked(system, action.request!, given, answer, { page: both(sizeAsk, at), isRead: true }))
      first ??= got.at
      for (const note of got.notes) notes.add(note)
      const { entries, count } = entriesIn(got.value, answer, action, given.run, system.name)
      all.push(...entries)
      await turns.rest()
      const then = nextPage(next, { answer: got.value, link: got.headers.get('link'), page, count, had: all.length, size: each })
      if (all.length > most || then === null) return { entries: all.slice(0, most), at: first, notes: [...notes], more: all.length > most }
      const name = JSON.stringify(then)
      if (seen.has(name)) throw new CallFailure('unusable', 'bad_answer', `${system.name} gives the same page of the list again and again.`)
      seen.add(name)
      if (page === pages) return { entries: all, at: first, notes: [...notes, pages === MOST_PAGES ? `Only the first ${pages} pages of the list were read.` : `${system.name} gives no more than the first ${all.length} entries of a list. Look for less at once to see the others.`], more: true }
      at = then
    }
  }

  /** What a function of the catalogue gets beside its way to ask. */
  function partsFor(system: System, call: Asker, { input, run }: Given, own: ObjectData['properties'], notes: Set<string>): Omit<FunctionParts, 'ask'> {
    return { input, run, now, own: Object.keys(own), note: (words) => void notes.add(words), fields: (kind, names) => company.of(system.settings.app, call, kind, readsOnly(system, { input: {}, run: {} }), names) }
  }
  /** Asks the system and changes nothing. */
  const readsOnly = (system: System, given: Given): FunctionParts['ask'] => async (request, values = given.input) => {
    if (!['GET', 'HEAD', 'POST'].includes(request.method)) throw new WrongFunction(`A function of ${system.settings.app.name} that only reads sends a "${request.method}".`)
    const { value, headers } = await asked(system, request, { ...given, input: values }, undefined, { isRead: true })
    return { value, version: headers.get('etag') }
  }

  /** What the function in `prepare` makes of the input, before anything leaves that changes something. */
  async function preparedFor(system: System, call: Asker, name: string | undefined, given: Given, own: ObjectData['properties'], kind: 'read' | 'write', notes: Set<string>): Promise<Given> {
    if (name === undefined) return given
    const { app } = system.settings
    const make = Object.hasOwn(prepares, app.id) && Object.hasOwn(prepares[app.id]!, name) ? prepares[app.id]![name]! : null
    if (!make) throw new CallFailure('not_sent', 'no_action', `This version of the Runtime has no function "${name}" for ${app.name}.`)
    try {
      return { ...given, made: await make({ ...partsFor(system, call, given, own, notes), ask: readsOnly(system, given) }) }
    } catch (error) {
      if (error instanceof BadInput) throw badOf(kind)(error.message)
      const failure = error instanceof TypeError ? new CallFailure('unusable', 'bad_answer', `The answer of ${system.name} is not what "${name}" of the catalogue expects.`) : error
      throw kind === 'write' ? beforeChange(failure) : failure
    }
  }

  /**
   * The entries with the company's fields that the package wants. One that no entry has may be empty, and some systems leave out what is empty. Or
   * nobody has it here, or the account may not see it. Then it stays missing and a note says so: whoever decides must not take it for empty.
   */
  async function withOwnFields(system: System, call: Asker, { own_fields: about }: ActionDescription, input: JsonObject, own: ObjectData['properties'], entries: Json[]): Promise<{ entries: Json[]; notes: string[] }> {
    const group = about?.output
    const inside = (entry: Json) => (entry as JsonObject)[group!] as JsonObject
    const missing = group === undefined ? [] : Object.keys(own).filter((name) => entries.some((entry) => !Object.hasOwn(inside(entry), name)))
    if (missing.length === 0) return { entries, notes: [] }
    const { app } = system.settings
    const kind = 'kind' in about!.of ? about!.of.kind : String(input[about!.of.field])
    let there: Set<string>
    try {
      const { fields } = await company.of(app, call, kind, readsOnly(system, { input: {}, run: {} }), missing)
      there = new Set(fields.map(({ name }) => name))
    } catch (error) {
      // the answer is there, and counts without this
      if (!(error instanceof CallFailure || error instanceof BadInput || error instanceof TypeError)) throw error
      return { entries, notes: [`${leftOut(missing)}, and nobody can say now whether ${missing.length === 1 ? 'it is' : 'they are'} empty: ${app.name} did not tell which fields there are.`] }
    }
    const [empty, away] = [missing.filter((name) => there.has(name)), missing.filter((name) => !there.has(name))]
    const nothing = Object.fromEntries(empty.map((name) => [name, null]))
    return {
      entries: empty.length === 0 ? entries : entries.map((entry) => ({ ...(entry as JsonObject), [group!]: { ...nothing, ...inside(entry) } })),
      notes: away.length === 0 ? [] : [`${leftOut(away)}: ${app.name} has no such field here, or the account of the connection may not see it. This does not mean that it is empty.`],
    }
  }

  /** What the description has a function for. */
  async function byFunction(system: System, call: Asker, action: ActionDescription, given: Given, own: ObjectData['properties'], kind: 'read' | 'write', hasKey: boolean): Promise<Answered> {
    const { app } = system.settings
    const named = Object.hasOwn(functions, app.id) && Object.hasOwn(functions[app.id]!, action.code!) ? functions[app.id]![action.code!]! : null
    if (!named) throw new CallFailure('not_sent', 'no_action', `This version of the Runtime has no function "${action.code}" for ${app.name}.`)
    const said = new Set<string>()
    let last: Answered | null = null
    /** Whether something that changes has left, and whether the system has said yes to it. */
    let hasBegun = false
    let isChanged = false
    try {
      const value = await named({
        ...partsFor(system, call, given, own, said),
        async ask(request, values = given.input) {
          const isRead = request.method === 'GET' || request.method === 'HEAD'
          if (kind === 'read' && !isRead && request.method !== 'POST') throw new WrongFunction(`The function "${action.code}" of ${app.name} changes something, and this is a read.`)
          const changes = kind === 'write' && !isRead
          hasBegun ||= changes
          last = await asked(system, request, { ...given, input: values }, action.answer, { isRead: !changes, hasKey })
          isChanged ||= changes
          return { value: last.value, version: last.headers.get('etag') }
        },
      })
      const { at = now(), headers = new Headers(), notes = [] } = (last ?? {}) as Partial<Answered>
      return { value, at, headers, notes: [...said, ...notes] }
    } catch (error) {
      if (error instanceof BadInput && !hasBegun) throw badOf(kind)(error.message)
      // it did not find in an answer what has to be there
      const failure = error instanceof TypeError ? new CallFailure('unusable', 'bad_answer', `The answer of ${system.name} is not what "${action.code}" of the catalogue expects.`) : error
      if (kind === 'write' && !hasBegun) throw beforeChange(failure)
      // a part of the work is done, so a no to the next part is no no to the whole
      if (isChanged && failure instanceof CallFailure && failure.kind !== 'unusable') throw new CallFailure('not_known', failure.code, `A part of this was done, and then it went wrong. ${failure.message}`)
      throw failure
    }
  }

  /** A list that a function puts together from more than one answer. */
  async function listedByFunction(system: System, call: Asker, action: ActionDescription, given: Given, own: ObjectData['properties'], reading: Reading, most: number): ReturnType<typeof listed> {
    const { value, at, notes } = await byFunction(system, call, action, given, own, 'read', false)
    const { entries } = entriesIn(value, action.answer ?? {}, reading, given.run, system.name)
    return { entries: entries.slice(0, most), at, notes, more: entries.length > most }
  }

  /** What the system says when it is asked for work of ours. */
  async function lookedFor(system: System, call: Asker, { look }: ActionDescription, given: Given, own: ObjectData['properties']): Promise<Pick<Answered, 'value' | 'at' | 'notes'>> {
    const { request, code, answer } = look!
    if (request !== undefined) return asked(system, request, given, answer, { isRead: true })
    const { app } = system.settings
    const named = Object.hasOwn(functions, app.id) && Object.hasOwn(functions[app.id]!, code!) ? functions[app.id]![code!]! : null
    if (!named) throw new CallFailure('not_sent', 'no_action', `This version of the Runtime has no function "${code}" for ${app.name}.`)
    const notes = new Set<string>()
    const at = now()
    try {
      const value = await named({ ...partsFor(system, call, given, own, notes), ask: readsOnly(system, given) })
      return { value, at, notes: [...notes] }
    } catch (error) {
      // nobody knows, and that is no "it is not there"
      if (error instanceof BadInput) throw badOf('read')(error.message)
      throw error instanceof TypeError ? new CallFailure('unusable', 'bad_answer', `The answer of ${system.name} is not what "${code}" of the catalogue expects.`) : error
    }
  }

  async function run(kind: 'read' | 'write', call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> {
    const operation = operationOf(kind, call.operation)
    const wanted = outputSchemaOf(call.outputSchema)
    return through(kind, call, async (system) => {
      const { app, action, input } = await prepared(kind, operation, call, system)
      const hasKey = action.repeat === 'key' && call.key !== null
      const values = kind === 'read' ? {} : runOf(call)
      return telling(app, action, async () => {
        const { own, reading, shape } = openedFor(action, wanted)
        const early = new Set<string>()
        const given = await preparedFor(system, call, action.prepare, { input, run: values }, own, kind, early)
        if (isList(action)) {
          const most = ('limit' in operation && operation.limit) || PACKAGE_LIMITS.readRows
          const { entries, at, notes, more } = await (action.code === undefined ? listed(system, { ...reading, request: action.request, answer: action.answer }, given, most) : listedByFunction(system, call, action, given, own, reading, most))
          const whole = await withOwnFields(system, call, action, input, own, entries)
          const { output, notes: ofNumbers } = outputFrom(shape, whole.entries, system.name)
          return { kind: 'done', output, at: at.toISOString(), version: null, more, notes: [...early, ...notes, ...whole.notes, ...ofNumbers] }
        }
        const { value, headers, at, notes } = action.code === undefined ? await asked(system, action.request!, given, action.answer, { isRead: kind === 'read', hasKey }) : await byFunction(system, call, action, given, own, kind, hasKey)
        const said = { kind: 'done', at: at.toISOString(), version: versionIn(value, action.answer ?? {}, headers, values), more: false } as const
        // the system has said yes, and nothing about what it made
        if (kind === 'write' && value === undefined && needsAnswer(action.output)) return { ...said, output: null, notes: [...early, ...notes] }
        const whole = await withOwnFields(system, call, action, input, own, [entryIn(value, action.answer ?? {}, reading, values)])
        const { output, notes: ofNumbers } = outputFrom(shape, whole.entries[0]!, system.name)
        return { ...said, output, notes: [...early, ...notes, ...whole.notes, ...ofNumbers] }
      })
    }, signal)
  }

  /** What the account may not do, before the system says no. */
  async function lookAtRights({ settings, scope }: System, rights: readonly string[], connection: string): Promise<void> {
    const { app } = settings
    const granted = tellsRights(settings) ? await scope() : null
    const missing = granted === null ? [] : missingRights(app, rights, rightsIn(granted))
    if (missing.length > 0) throw new CallFailure('not_sent', 'right_missing', `The account of the connection "${connection}" may not do this in ${app.name}.${rightWords(app, missing)}`)
  }

  /** The action, what goes into it, and every reason not to send it. */
  async function prepared(kind: 'read' | 'write', operation: Operation, call: ToolCall, system: System): Promise<{ app: AppDescription; action: ActionDescription; input: JsonObject }> {
    const { app, allowed, only, fields } = system.settings
    const not = (code: string, message: string) => new CallFailure('not_sent', code, message)
    if (app.id !== operation.app) throw not('other_connection', `The connection "${call.connection}" leads to ${app.name} here, and the package needs "${operation.app}".`)
    const action = actionIn(app, operation, fields)
    if (!action) throw not('no_action', `This version of the Runtime does not know "${operation.action}" of ${app.name} in the version ${operation.version}.`)
    if (action.changes !== (kind === 'write')) throw not('bad_operation', `"${operation.action}" of ${app.name} ${action.changes ? 'changes something, and this is a read' : 'only reads, and this is an action'}.`)
    if (allowed.actions !== null && !allowed.actions.has(operation.action)) throw not('action_not_allowed', `The settings of the connection "${call.connection}" do not allow "${operation.action}".`)
    const input = valuesOf(operation, action, call.input, badOf(kind))
    const problem = boundProblem(action, (Object.hasOwn(only, operation.action) && only[operation.action]) || {}, input, call.connection)
    if (problem !== null) throw not('value_not_allowed', problem)
    await lookAtRights(system, rightsOf(action), call.connection)
    return { app, action, input: withCodes(action.codes, input) }
  }

  /** What the system says about its records. */
  async function aboutFields<T>(call: Asker, signal: AbortSignal | undefined, work: (system: System, ask: FunctionParts['ask']) => Promise<T>): Promise<Found<T>> {
    let found: { value: T } | null = null
    const outcome = await through('read', { ...call, timeoutMs: ACCOUNT_MS }, async (system) => {
      const { app } = system.settings
      if (!app.fields_of) throw new CallFailure('not_sent', 'no_fields', `The records of ${app.name} have the same fields in every company.`)
      const { right } = app.fields_of
      await lookAtRights(system, rightsOf({ right }), call.connection)
      return telling(app, { right }, async () => {
        try {
          found = { value: await work(system, readsOnly(system, { input: {}, run: {} })) }
        } catch (error) {
          if (error instanceof BadInput) throw new CallFailure('refused', 'not_found', error.message)
          if (error instanceof TypeError) throw new CallFailure('unusable', 'bad_answer', `The answer of ${system.name} is not what the catalogue expects.`)
          throw error
        }
        return { kind: 'done', output: null, at: now().toISOString(), version: null, more: false, notes: [] }
      })
    }, signal)
    return outcome.kind === 'done' ? { ok: true, found: found!.value } : { ok: false, code: outcome.code, message: outcome.message }
  }

  return {
    kind: 'app',
    read: (call, signal) => run('read', call, signal),
    write: (call, signal) => run('write', call, signal),

    /** Only when the change carries the version, and both name the same record in the same words. */
    isSameRecord(read, write) {
      const [asks, changes] = [ReadOperationSchema.safeParse(read.operation), WriteOperationSchema.safeParse(write.operation)]
      if (!asks.success || !changes.success || asks.data.app !== changes.data.app) return false
      const app = Object.hasOwn(apps, asks.data.app) ? apps[asks.data.app]! : null
      const [from, to] = [asks.data, changes.data].map((one) => (app ? actionIn(app, one) : null))
      if (!from || !to || !referencesIn(to.request).some(([root, name]) => root === 'run' && name === 'version')) return false
      try {
        const [record, changed] = [recordOf(from, valuesOf(asks.data, from, read.input, badOf('read'))), recordOf(to, valuesOf(changes.data, to, write.input, badOf('write')))]
        return record !== null && record === changed
      } catch (error) {
        // one that cannot be made is told by the call itself
        if (error instanceof CallFailure) return false
        throw error
      }
    },

    async findWrite(call, signal): Promise<FoundWrite | null> {
      const operation = operationOf('write', call.operation)
      const wanted = outputSchemaOf(call.outputSchema)
      let found: { times: number } | null = null
      const outcome = await through('read', call, async (system) => {
        const nothing: Extract<ToolOutcome, { kind: 'done' }> = { kind: 'done', output: null, at: now().toISOString(), version: null, more: false, notes: [] }
        const { app, fields } = system.settings
        const action = app.id === operation.app ? actionIn(app, operation, fields) : null
        // only a mark of ours tells our work from the same work of somebody else
        if (!action?.look || call.attemptId === null) return nothing
        const input = withCodes(action.codes, valuesOf(operation, action, call.input, badOf('read')))
        const values = runOf(call)
        const { answer, mark } = action.look
        const { own, reading, shape } = openedFor(action, wanted)
        const { value, notes, at } = await lookedFor(system, call, action, { input, run: values }, own)
        const { entries } = answer.list === undefined && !Array.isArray(value) ? { entries: valueAt(value, answer.value ?? [], values) === undefined ? [] : [entryIn(value, answer, reading, values)] } : entriesIn(value, answer, reading, values, system.name, (one) => mark === undefined || isOurs(one, mark, values))
        found = { times: entries.length }
        if (entries.length === 0) return nothing
        const whole = await withOwnFields(system, call, action, input, own, entries.slice(0, 1))
        const { output, notes: ofNumbers } = outputFrom(shape, whole.entries[0]!, system.name)
        return { ...nothing, output, at: at.toISOString(), notes: [...notes, ...whole.notes, ...ofNumbers] }
      }, signal)
      if (outcome.kind === 'refused' && outcome.code === 'not_found') return { kind: 'not_found' }
      if (outcome.kind !== 'done') return { kind: 'not_known', code: outcome.code, message: outcome.message }
      const { times } = (found ?? {}) as { times?: number }
      if (times === undefined) return null
      return times === 0 ? { kind: 'not_found' } : { kind: 'found', times, output: outcome.output, notes: outcome.notes }
    },

    async happened({ areaId, connection, since, until, chosen, ...named }, signal): Promise<AskedForStart> {
      let found: Extract<AskedForStart, { ok: true }> | null = null
      const outcome = await through('read', { areaId, connection, forPerson: null, timeoutMs: HAPPENED_MS }, async (system) => {
        const { app } = system.settings
        const start = startOf(system.settings, { connection, ...named })
        const problem = choiceProblem(system.settings, { connection, start: named.start, chosen })
        if (problem !== null) throw new CallFailure('not_sent', 'value_not_allowed', problem)
        await lookAtRights(system, rightsOf(start), connection)
        return telling(app, start, async () => {
          const { request, answer, prepare, open_end: isOpen = false } = start.ask
          const run: Run = { since: atSecond(since), until: atSecond(until, 1) }
          const given = await preparedFor(system, { areaId, connection, forPerson: null }, prepare, { input: withCodes(start.codes, chosen), run }, {}, 'read', new Set())
          const listing: Listing = { request, answer: { ...answer, fields: answer.fields ?? start.fields }, output: { type: 'array', items: start.output }, codes: start.codes }
          const hasUntil = (prepare !== undefined && !isOpen) || referencesIn(request).some(([root, name]) => root === 'run' && name === 'until')
          const { entries, at, more } = await listed(system, listing, given, hasUntil ? MOST_HAPPENED : MOST_WITHOUT_UNTIL)
          const read = entries.map((entry) => entryFor(start, entry, system.name))
          const whole = read.filter((one) => one !== null)
          const wanted = whole.filter(({ output }) => isWanted(system.settings, { start, name: named.start, chosen }, output))
          found = { ok: true, system: app.name, entries: wanted.sort(inOrder), more, hasUntil, unread: read.length - whole.length }
          return { kind: 'done', output: null, at: at.toISOString(), version: null, more, notes: [] }
        })
      }, signal)
      if (outcome.kind !== 'done') return { ok: false, code: outcome.code, message: outcome.message }
      return found!
    },

    kinds: (areaId, connection, forPerson, signal) => aboutFields({ areaId, connection, forPerson }, signal, (system, ask) => company.kinds(system.settings.app, ask)),
    fields: (areaId, connection, forPerson, kind, signal) => aboutFields({ areaId, connection, forPerson }, signal, (system, ask) => company.of(system.settings.app, { areaId, connection, forPerson }, kind, ask, 'anew')),

    async account(areaId, connection, forPerson, signal, withinMs = ACCOUNT_MS): Promise<AppAccount> {
      const outcome = await way.run('read', { areaId, connection, forPerson, timeoutMs: withinMs }, async (system) => {
        const { app } = system.settings
        const { value, at } = await asked(system, app.account.request, { input: {}, run: {} }, undefined, { isRead: true })
        const [name, id] = [valueAt(value, app.account.name), valueAt(value, app.account.id)]
        if (id === undefined || id === null || typeof id === 'object') throw new CallFailure('unusable', 'bad_answer', `${system.name} does not say whose account this is.`)
        const granted = tellsRights(system.settings) ? await system.scope() : null
        return { kind: 'done', output: { name: (typeof name === 'string' && name !== '' ? name : String(id)).slice(0, MOST_SIGNS_OF_NAME), id: String(id).slice(0, MOST_SIGNS_OF_NAME), granted }, at: at.toISOString(), version: null, more: false, notes: [] }
      }, signal)
      return outcome.kind === 'done' ? { ok: true, ...(outcome.output as { name: string; id: string; granted: string | null }) } : { ok: false, code: outcome.code, message: outcome.message }
    },
    tested: (one) => testApp({ apps, functions, ...options }, one),
    test: async (one) => (await testApp({ apps, functions, ...options }, one)).test,
  }
}

type Asker = Pick<ToolCall, 'areaId' | 'connection' | 'forPerson'>

/** An action with the company's fields that the package names in its output. It gets no others. */
function openedFor(action: ActionDescription, wanted: DataSchema | null): { own: ObjectData['properties']; reading: Reading; shape: { there: DataSchema; wanted: DataSchema | null } } {
  const { output, codes, own_fields } = action
  const own = ownIn(wanted, own_fields?.output) ?? {}
  return { own, reading: { output, codes, own_fields, own }, shape: { there: withOwn(output, own_fields?.output, own), wanted } }
}

const leftOut = (names: readonly string[]): string => `The field${names.length === 1 ? '' : 's'} ${names.map((name) => `"${name}"`).join(', ')} ${names.length === 1 ? 'is' : 'are'} left out`

/** A question before a change that went wrong: whatever came of it, nothing was changed. */
function beforeChange(failure: unknown): unknown {
  if (!(failure instanceof CallFailure) || (failure.kind !== 'not_known' && failure.kind !== 'unusable')) return failure
  return new CallFailure('not_sent', failure.code, `Nothing was changed. Before the change, something was asked, and that went wrong. ${failure.message}`, failure.mayPass, failure.waitMs)
}

/** Whether an entry has our mark, alone or among others. */
const isOurs = (entry: Json, mark: Place, run: Run): boolean => [valueAt(entry, mark, run)].flat().some((found) => found === run.attempt || found === run.uuid)

/** It is kept and shown on pages, and another system says what it is. */
const MOST_SIGNS_OF_NAME = 200

/** A mistake in a function of the catalogue. */
class WrongFunction extends Error {}

function operationOf(kind: 'read' | 'write', operation: JsonObject): Operation {
  const result = (kind === 'read' ? ReadOperationSchema : WriteOperationSchema).safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no ${kind} of a ready connection: ${result.error.issues[0]!.path.join('.')} ${result.error.issues[0]!.message}`)
  return result.data
}

/** A request that cannot be made from this input says which field it is. */
function madeOf<T>(make: () => T, kind: 'read' | 'write'): T {
  try {
    return make()
  } catch (error) {
    if (error instanceof BadInput) throw badOf(kind)(error.message)
    throw error
  }
}

/** Nothing has left. A system that was only to be read is as unchanged as after a no. */
const badOf = (kind: 'read' | 'write') => (message: string) => new CallFailure(kind === 'read' ? 'refused' : 'not_sent', 'bad_input', message)

function runOf({ key, attemptId, expectVersion }: Pick<ToolCall, 'key' | 'attemptId' | 'expectVersion'>): Run {
  // without one of ours, each call is one of its own
  const own = key ?? attemptId ?? randomUUID()
  return { key: own, uuid: uuidOf(own), uuid4: uuidOf(own, 4), attempt: attemptId ?? own, version: expectVersion }
}

const needsAnswer = (output: DataSchema): boolean => output.type === 'object' && (output.required?.length ?? 0) > 0

/** Whether the service that gave the access says what it may do. Of a key, nobody does. */
function tellsRights({ app, sign_in }: OpenApp): boolean {
  if (typeof sign_in !== 'object') return false
  // what came with a consent is kept beside its tokens
  if ('person' in sign_in || 'area' in sign_in) return true
  return 'oauth' in sign_in && app.sign_in.program?.told_in !== 'nowhere'
}

/** Which right is missing, and where somebody gives it. */
function rightWords(app: AppDescription, rights: readonly string[]): string {
  const names = rights.map((right) => `"${app.rights[right]?.title.en ?? right}" (${right})`)
  return `${names.length === 0 ? '' : ` It needs the ${names.length === 1 ? 'right' : 'rights'} ${names.join(' and ')}.`} An administrator of ${app.name} gives it here: ${app.rights_page}`
}

/** When the system says that the account may not do this, the person who reads it has to know which right to ask for. */
async function telling<T>(app: AppDescription, action: { right: string | string[] }, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof CallFailure) || error.code !== 'not_allowed') throw error
    throw new CallFailure(error.kind, error.code, `${error.message}${rightWords(app, rightsOf(action))}`, error.mayPass, error.waitMs)
  }
}

/** As it happened. */
const inOrder = (a: AppEntry, b: AppEntry): number => a.at.getTime() - b.at.getTime() || (a.name < b.name ? -1 : 1)

/** Systems take a time without parts of a second. `more`: to the end of this second. */
const atSecond = (time: Date, more = 0): string => new Date((Math.floor(time.getTime() / 1000) + more) * 1000).toISOString().replace('.000Z', 'Z')

const both = (a: PageAsk, b: PageAsk): PageAsk => ({ ...((a.query ?? b.query) && { query: { ...a.query, ...b.query } }), ...((a.body ?? b.body) && { body: { ...a.body, ...b.body } }) })

const headersOf = (own: Record<string, string>): Headers => new Headers({ 'user-agent': 'Nexgile-Agents', ...own })

/** The next page as the system names it: a full address or a path, and never one at another host. */
function linkIn({ settings: { hosts }, name }: System, { at = 'api' }: AppRequest, link: string): string {
  const { url, real } = hosts[at]!
  const path = link.startsWith('/') && !link.startsWith('//') ? link : link.startsWith(`${real}/`) ? link.slice(real.length) : null
  const full = path === null ? link : url + path
  try {
    if (URL.canParse(full)) return checked(full, url)
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
  }
  throw new CallFailure('refused', 'redirected', `${name} says that the next page of the list is at another address, which does not belong to it. It was not called.`)
}
