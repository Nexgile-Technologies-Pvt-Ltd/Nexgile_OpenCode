/**
 * The connector for the systems of the catalogue (CNX-3). The package names an action and its version; the description of the system says the
 * request, the pages, the refusals and the right. The settings of the area say with which account, and what of it all is allowed.
 *
 * It goes the same way over HTTP as every other connector, so the sign-in, the line in front of the system, the repeats of a read and the end of a
 * call that is not known are the same for forty systems. A system that needs more has a function in the catalogue (`code`), which gets no
 * secret and asks through here. (docs/agents/ready-connections.md)
 */
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ask, asksFirstOf, BadInput, nextPage, type PageAsk, recordOf, requestOf, seeEachOther, thingsDone, valueAt, whoGetsIt, withCodes, withMade } from '@nexgile/agent-connectors/calls'
import { missingRights, ofProgram, rightsFor, rightsIn, rightsNeeded, rightsThereOf } from '@nexgile/agent-connectors/rights'
import { ANSWERED, type AnsweredParts, type AnsweredThere, type AppAnswered, type AppCameBack, type AppAppointments, APPOINTMENTS, type AppFile, type AppFunctions, type AppPrepares, type AppShows, type AskedAnswer, type AskHow, CAME_BACK, type CameBackThere, ChangedThere, type Choice, CHOICE_READERS, type ChoiceReaders, FIELD_READERS, type FieldReaders, type FileThere, type FunctionParts, FUNCTIONS, isNotThere, type KindName, MOST_SHOWN, NotAllowed, NotDone, PLACE_READERS, type PlaceReaders, type PrepareParts, PREPARES, type RecordKind, SHOWS } from '@nexgile/agent-connectors/run'
import { type ActionDescription, type AppAnswer, type AppDescription, type AppRequest, isList, leavesRecord, type Place, referencesIn, rightsOf, type StartDescription } from '@nexgile/agent-connectors/schema'
import { APPS } from '@nexgile/agent-connectors/all'
import { isProgram, unsaidFor } from '@nexgile/agent-connectors/settings'
import { ownIn, withOwn } from '@nexgile/agent-spec/apps'
import { startOf as textStart } from '@nexgile/agent-spec/cut'
import { AppActionCallSchema, AppReadCallSchema, type DataSchema, durationMs, IdSchema, KeySentAsSchema, type ObjectData, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { Turns } from '../../clock/index.ts'
import { type AnsweredSince, type AppEntry, type AppointmentTimes, type AskedForStart, type AskForStart, type CameAlong, type CameBackThen, type ConnectionTest, DAY_USED_UP, type DoneThere, type FoundWrite, isBusy, type Json, type JsonObject, type LeavesRecord, type OwnWrite, type ShownBefore, type TestAsked, TOO_MANY_CALLS, type ToolCall, type ToolConnector, type ToolOutcome, type Turn } from '../../contracts/index.ts'
import { filePlaces } from '../../files/in-input.ts'
import { USUAL_MOST_OF_AN_AREA } from '../../files/rules.ts'
import { lengthOf } from '../../interpreter/index.ts'
import { SecretUnreadable } from '../../secrets/index.ts'
import { arriving } from '../coming-files.ts'
import { CallFailure } from '../failure.ts'
import { failureIn, isPage, noIn, ofItsKind, type Meant, type Means, valueIn, xmlValueIn } from '../http/answer.ts'
import { nameIn } from '../http/file.ts'
import { FileBody } from '../http/file-body.ts'
import { checked, type HttpRequest } from '../http/request.ts'
import type { SharedPace } from '../http/paces.ts'
import { envelopeOf, soapHeaders, type SoapMessage } from '../http/soap.ts'
import { HttpWay, type HttpWayOptions, type OpenSystem } from '../http/way.ts'
import { bytesOf } from '../json.ts'
import { TokenRefused } from '../token-service.ts'
import { outputSchemaOf } from '../output.ts'
import { asRefusal, entriesIn, entryIn, meantBy, outputFrom, personalIn, type Reading, refusedBehind, type Run, versionIn } from './answer.ts'
import { bodyOf, type FilesOfCall } from './body.ts'
import { boundProblem, mayLieWithin } from './bounds.ts'
import { beforeChangeOf, type Gone, isOther, mayBeMerged, MOST_MERGED, type Named, namedIn, notedMerged, refusedMerged, shownMerged, withLeft } from './merged.ts'
import { answerFor, type Answered, appFileOf, beforeChange, byFunction, inTurn, NoRightHelps, otherAnswer, refusedBefore, saidByQuestion, TOOK_TOO_LONG, turnWith, WrongFunction, nameOfCame, typeOfCame } from './by-function.ts'
import { LEAST_OWN_BYTES, MARK_OF_SECRET } from './events.ts'
import { CompanyFields } from './fields.ts'
import { choiceProblem, entryFor, isWanted, startOf } from './happened.ts'
import { actionIn, type Apps, inNameOf, type OpenApp, openAppSchema, otherWays, placed } from './settings.ts'
import { testApp } from './test.ts'
import { isGiven, uuidOf, valuesOf } from './values.ts'

/** A list that never ends would keep a run for nothing. */
const MOST_PAGES = 1_000
/** Codes that say nothing about the record: the first call is not done yet, there were too many of them, the sign-in has ended. As the statuses that they mean. */
const LATER: ReadonlyArray<Meant['as']> = [401, 423, 425, 429, DAY_USED_UP]
const ACCOUNT_MS = 30_000
const ACCOUNT_KEPT_MS = 60 * 60_000
/** The token of a system for its changes lives as long as the session over there, which nobody tells. After this, a new one is asked for. */
const TOKEN_KEPT_MS = 10 * 60_000
/** What a start may keep from look to look (`remembers`), as JSON. */
const MOST_REMEMBERED = 1_000_000
/** For all pages of what has happened since the last time, and the most of it that is read at once. */
const HAPPENED_MS = 120_000
const MOST_HAPPENED = 1_000
/** One is ours, and more than one is a question for a person already. */
const MOST_FOUND = 100
/** Where nobody can ask for a shorter time, all of it is read. */
const MOST_WITHOUT_UNTIL = 10_000
/** A function may need a request for each entry. With more of them, it is asked for a shorter time. */
const MOST_BY_FUNCTION = 200
/** Connections and starts whose systems have been asked to tell what is new by themselves. */
const MOST_RENEWED = 5_000
/** One that said no is asked for it again after this. */
const RENEW_AGAIN_MS = 10 * 60_000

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
  shows?: AppShows
  answered?: AppAnswered
  cameBack?: AppCameBack
  appointments?: AppAppointments
  places?: PlaceReaders
  fieldReaders?: FieldReaders
  choiceReaders?: ChoiceReaders
  /** Hears when a system takes no more calls today, and when it does again. */
  dayLimits?: DayLimitsHeard
  /** The time zone of an area, for what an agent reads. Null: there is no such area. */
  zoneOf?(areaId: string): Promise<string | null>
  /** For a system that a function tells where its events go: our address for those of a connection, and the secret that is only for them. Null: nobody has given one. */
  eventsOf?(areaId: string, connection: string): Promise<{ address: string; secret: string } | null>
  /** Hears each answer of a system before anybody makes something of it, for the check that holds a system against what its description expects. */
  hears?(heard: HeardAnswer): void
}
/** One answer of a system, and to which request of the description. */
export interface HeardAnswer {
  /** `GET /tasks/{task}`, as the description writes it. With "@upload" behind the method for another address than the one of the interface. */
  line: string
  status: number
  /** Undefined: it was empty, or a file. */
  value: unknown
}
export interface DayLimitsHeard {
  usedUp(areaId: string, connection: string, system: string): Promise<void>
  works(areaId: string, connection: string): Promise<void>
}

/** Whose account a connection has, and what it may do. */
export type AppAccount =
  | { ok: true; /** As the system calls the account. */ name: string; id: string; /** Its rights in the words of the service. Null: the system does not say what it may do. */ granted: string | null; /** Of a service account: the people on its list for whom there is no access. */ without?: string[]; /** With which of its rights it does not get into the mailboxes in `without`. */ withoutRights?: string[] }
  | { ok: false; code: string; message: string }

/** What a system says about itself, or why nobody knows it. */
export type Found<T> = { ok: true; found: T } | { ok: false; code: string; message: string }

/** Asks the system and changes nothing. */
type AsksOnly = (request: AppRequest, values?: JsonObject, how?: AskHow) => Promise<AskedAnswer>

export interface ReadsAs {
  ask: AsksOnly
  /** Throws a `CallFailure` when the settings hold the action to other values than these. */
  mayRead(input: JsonObject): void
}

export interface AccountAsk {
  withinMs?: number
  /** With a service account, also whether it works for each one on its list. */
  asksForEach?: boolean
}

export interface AppConnector extends ToolConnector {
  /** What has happened since a time, for a start of the kind `app`. It changes no data, and asks a system that tells what is new only for a time to go on with it. */
  happened(ask: AskForStart, signal?: AbortSignal): Promise<AskedForStart>
  /** The kinds of records whose fields the company has made its own, and the fields of one, as the account of the connection sees them. It changes nothing. */
  kinds(areaId: string, connection: string, forPerson: string | null, signal?: AbortSignal): Promise<Found<KindName[]>>
  fields(areaId: string, connection: string, forPerson: string | null, kind: string, signal?: AbortSignal): Promise<Found<RecordKind>>
  /**
   * What the company has set up there and an input names, such as the states of a project. `of`: a name in `choices` of the description. `within`: which
   * other ones it is of. It changes nothing, and nothing of it is kept.
   */
  choices(areaId: string, connection: string, forPerson: string | null, asked: { of: string; within: Readonly<Record<string, string>> }, signal?: AbortSignal): Promise<Found<Choice[]>>
  /**
   * Reads something as the action `action` would, in pieces that whoever asks puts together (STP-7), with everything that the settings say about this action: whether it is
   * allowed, and to what it is held. `input`: what it is about, for the right that it needs. Rejects with what `work` rejects with.
   */
  reads(by: Pick<ToolCall, 'areaId' | 'connection' | 'forPerson'>, action: string, input: JsonObject, work: (asks: ReadsAs) => Promise<void>, signal?: AbortSignal): Promise<{ ok: true } | { ok: false; code: string; message: string }>
  /** Asks the system whose account this is, and changes nothing. */
  account(areaId: string, connection: string, forPerson: string | null, signal?: AbortSignal, more?: AccountAsk): Promise<AppAccount>
  /** The same for the page of an administrator, question by question. */
  tested(asked: TestAsked): Promise<{ test: ConnectionTest; account: AppAccount }>
  test: ToolConnector['test'] & {}
}

type System = OpenSystem<OpenApp>
/** An action, and what goes into it with the signs of the system. */
interface Prepared {
  /** With the sign-in for this call. */
  system: System
  app: AppDescription
  action: ActionDescription
  input: JsonObject
  /** What this call needs, by the names that they have for whoever signs in. */
  needs: readonly string[]
}
/** What a call can need: an action, a start, or the question which fields there are. */
type Needing = Pick<ActionDescription, 'right' | 'right_with'> & Partial<Pick<ActionDescription, 'input' | 'person_only' | 'right_too'>>
/** What has a function in place of one request: an action, the look for one, or the question of a start. */
interface OfFunction extends Pick<Prepared, 'system' | 'app'> {
  action: Pick<ActionDescription, 'code' | 'answer'>
}
interface Sending {
  isRead: boolean
  hasKey?: boolean
  page?: PageAsk
  files?: FilesOfCall
  how?: AskHow
  /** The name of the address that it goes to: each of them counts its calls for itself. */
  part?: string
  /** It goes to a place that keeps files for the system. */
  isStore?: boolean
  /** What a bad status means, for whoever has to hear of it too. */
  means?: Means
  /** See `HeardAnswer`. */
  line?: string
  /** For a file that the function hands on as it came. */
  into?: Pick<ToolCall, 'takeFile' | 'mostOfAFile'>
}

/** With what the system counts the calls to an address. A made-up copy or a proxy of the company counts for itself. */
function togetherOf({ app, addresses }: OpenApp, part: string): SharedPace | null {
  const at = app.pace?.together?.findIndex((one) => one.at.includes(part)) ?? -1
  if (at === -1) return null
  const { at: [first], every, per_hour: perHour } = app.pace!.together![at]!
  const of = `${app.id}/${at} ${new URL(addresses[first!]!).host}`
  return every === undefined ? { of, perHour: perHour! } : { of, everyMs: durationMs(every)! }
}

export function createAppConnector({ apps = APPS, functions = FUNCTIONS, prepares = PREPARES, shows = SHOWS, answered = ANSWERED, cameBack = CAME_BACK, appointments = APPOINTMENTS, places = PLACE_READERS, fieldReaders = FIELD_READERS, choiceReaders = CHOICE_READERS, dayLimits, eventsOf, zoneOf, hears, ...options }: AppConnectorOptions): AppConnector {
  const way = new HttpWay(openAppSchema(apps), options, ({ app: { id }, ...own }) => [id, own])
  const now = options.now ?? (() => new Date())
  const company = new CompanyFields(fieldReaders, now)
  const accounts = new Map<string, { id: string; until: number }>()

  /** One call from its settings to its outcome. Whoever minds the limits of a day hears of one that is used up, and of the first call that works again. */
  /** The calls in which only one kind of calls was used up for the day. The operators are told of the whole system, and whoever needs this kind hears it from the call. */
  const ofItsKindOnly = new WeakSet<System>()
  async function through(kind: 'read' | 'write', call: Parameters<typeof way.run>[1], work: (system: System) => Promise<ToolOutcome>, signal?: AbortSignal): Promise<ToolOutcome> {
    let app: AppDescription | null = null
    const opened: { system?: System } = {}
    const outcome = await way.run(kind, call, (system) => {
      app = system.settings.app
      opened.system = system
      return work(system)
    }, signal)
    const { name } = (app ?? {}) as Partial<AppDescription>
    if (name === undefined || !dayLimits) return outcome
    if (outcome.kind === 'done') await dayLimits.works(call.areaId, call.connection)
    // one that was not sent is told already
    else if (outcome.kind === 'refused' && outcome.code === DAY_USED_UP && !ofItsKindOnly.has(opened.system!)) await dayLimits.usedUp(call.areaId, call.connection, name)
    return outcome
  }

  /** The systems of the calls that run, each with its sign-in at the interfaces that take a token of their own. */
  const elsewhere = new WeakMap<System, Map<string, System>>()
  /** The same system with the token that this address takes. */
  function signedInAt(system: System, at: string): System {
    const { app, own_tokens: tokens = {}, addresses } = system.settings
    if (!Object.hasOwn(tokens, at)) return system
    const signIn = tokens[at]!
    if (signIn === null) throw new CallFailure('not_sent', 'not_with_this_sign_in', `The connection signs in as a program with a secret, and ${app.name} does not take that for this. It works with ${otherWays(app, at)}.`)
    if (!Object.hasOwn(addresses, at)) {
      const missing = unsaidFor(app, at, system.settings.fields).map((field) => app.settings![field]!.title.en)
      throw new CallFailure('not_sent', 'setting_missing', `The settings of the connection do not say everything that this needs: ${missing.map((title) => `"${title}"`).join(' and ')}. An administrator fills it in.`)
    }
    const known = elsewhere.get(system) ?? new Map<string, System>()
    elsewhere.set(system, known)
    let there = known.get(at)
    if (!there) known.set(at, (there = system.as({ ...system.settings, sign_in: signIn })))
    return there
  }

  /** One request as the description writes it, to its answer. A refusal behind a good status is a failure here. */
  async function asked(main: System, request: AppRequest, given: Given, answer: AppAnswer | undefined, sending: Sending): Promise<Answered> {
    const { page = {}, isRead, files, how = {} } = sending
    const system = signedInAt(main, request.at ?? 'api')
    const kind = isRead ? 'read' : 'write'
    const { at, path, query, search = new URLSearchParams(query).toString(), headers, body, method } = madeOf(() => requestOf(system.settings.app, request, { ...given, settings: system.settings.fields }, page), kind)
    const base = system.settings.addresses[at]!
    // the link to a file, or to the place for one, holds the right to it, and whoever keeps the files is told nothing of our sign-in
    const isStore = system.settings.app.stores?.includes(at) === true
    if (isStore && (how.link === undefined || !(method === 'GET' || ((method === 'PUT' || method === 'POST') && how.bytes !== undefined)))) throw new WrongFunction(`A function of ${system.name} asks the store "${at}" for something else than the file behind a link, or the place for one.`)
    const url = how.link === undefined ? checked(`${base}${path}${search === '' ? '' : `?${search}`}`, base) : linkIn(system, request, how.link, 'what comes next')
    const isSoap = typeof body === 'object' && body !== null && 'soap' in body
    const soap: SoapMessage | null = isSoap ? { version: '1.1', header: '', body: body.soap, session: { space: body.space, at: body.session } } : null
    const ready = how.bytes ? { body: goingOut(how.bytes.data), type: how.bytes.type } : isSoap ? { body: envelopeOf(soap!), type: null } : bodyOf(body, files, badOf(kind))
    // some systems give the bytes of a file only to a request that names their word for it
    const namesType = Object.keys(request.headers ?? {}).some((name) => name.toLowerCase() === 'accept')
    const all = headersOf({ ...headers, ...(ready.type !== null && { 'content-type': ready.type }), ...(soap && soapHeaders({ version: '1.1' })), ...(how.asFile !== undefined && !namesType && { accept: '*/*' }), ...(how.ifVersion !== undefined && { 'if-match': how.ifVersion }) })
    const send = (more: Record<string, string> = {}, means?: Means) => sent(system, { method, url, headers: headersOf({ ...Object.fromEntries(all), ...more }), body: ready.body, ...(soap && { soap }) }, given.run, answer, { ...sending, part: at, isStore, line: lineOf(request, given.input), ...(means && { means }) })
    const { change_token: token } = system.settings.app
    return token === undefined || isStore || method === 'GET' || method === 'HEAD' ? send() : withToken(system, base, token, send)
  }

  /** The tokens without which a system takes no change, as the headers that go with it: by whose they are, and where they hold. */
  const tokens = new Map<string, { headers: Record<string, string>; until: number }>()
  /** A change with the token of the system. One that holds no longer is a clear no to the change, so it goes once more with a new one. */
  async function withToken(system: System, base: string, { header, ask, again }: NonNullable<AppDescription['change_token']>, send: (headers: Record<string, string>, means: Means) => Promise<Answered>): Promise<Answered> {
    const { app, fields } = system.settings
    const { refusals } = app
    const { headers: always } = requestOf(app, { method: 'GET', path: '/' }, { input: {}, run: {}, settings: fields })
    const key = JSON.stringify([system.signedInAs, base])
    const fresh = async (): Promise<Record<string, string>> => {
      const { headers } = await sent(system, { method: 'GET', url: `${base}/`, headers: headersOf({ ...always, [header]: ask }), body: null }, {}, undefined, { isRead: true }).catch((error: unknown) => { throw beforeChange(error) })
      const [token, cookies] = [headers.get(header), headers.getSetCookie().map((one) => one.split(';', 1)[0]!.trim()).filter((one) => !one.endsWith('='))]
      // a service can go without this guard, and then it gives none
      const given = { ...(token !== null && { [header]: token }), ...(cookies.length > 0 && { cookie: cookies.join('; ') }) }
      for (const [one, { until }] of tokens) if (now().getTime() >= until) tokens.delete(one)
      tokens.set(key, { headers: given, until: now().getTime() + TOKEN_KEPT_MS })
      return given
    }
    const known = tokens.get(key)
    for (let [headers, isNew] = known && now().getTime() < known.until ? [known.headers, false] : [await fresh(), true]; ; [headers, isNew] = [await fresh(), true]) {
      for (const [name, value] of Object.entries(headers)) for (const one of name === 'cookie' ? value.split('; ').map((each) => each.slice(each.indexOf('=') + 1)) : [value]) system.hide(one)
      let isOver = false
      try {
        return await send(headers, (body, status, said, at) => {
          isOver = status === 403 && said.get(header)?.trim().toLowerCase() === again.toLowerCase()
          return meantBy(body, status, refusals, { isChange: true, headers: said, now: at })
        })
      } catch (error) {
        if (!isOver) throw error
        tokens.delete(key)
        if (isNew) throw new CallFailure('refused', 'server_refused', `${system.name} does not take the token (${header}) that it gave a moment ago, so nothing was changed. Often something in front of the system drops its cookies, or sends the change to another server than the question.`)
      }
    }
  }

  function sent(system: System, request: HttpRequest, run: Run, answer: AppAnswer | undefined, { isRead, hasKey = false, how = {}, isStore = false, means, part, line, into }: Sending): Promise<Answered> {
    const { refusals } = system.settings.app
    const heard = (status: number, value: unknown) => void (line !== undefined && hears?.({ line, status, value }))
    const isChange = !isRead && how.prepares !== true && (how.costs === true || (request.method !== 'GET' && request.method !== 'HEAD'))
    const take = async (response: Response, at: Date, secrets: readonly string[]): Promise<Answered> => {
      const { status, headers } = response
      const said = { status, headers, at }
      const isAnswer = status < 400
      // where the file lies is all that such an answer says, and a store that took the bytes says it in words of its own, such as "OK - 14"
      if (isMoved(status) || (isStore && isAnswer && how.bytes && !/json/i.test(headers.get('content-type') ?? ''))) {
        await response.body?.cancel()
        heard(status, undefined)
        return { ...said, value: undefined, notes: [], file: null }
      }
      // a function that takes "there is one already" does not mean "ask again later", which some systems say with the same status and another code
      if (!isAnswer && how.takes?.includes(status)) {
        let meant: Meant['as'] = null
        let isWanted = true
        const failure = await failureIn(response.clone() as Response, system.name, at, secrets, (body) => {
          const found = meantBy(body, status, refusals, { isChange, headers, now: at })
          meant = found.as
          isWanted = how.only?.some((one) => found.codes?.includes(one)) ?? true
          return found
        })
        if (failure && (!isWanted || (meant !== status && LATER.includes(meant)))) throw failure
      }
      if (how.asFile !== undefined && isAnswer) {
        heard(status, undefined)
        return { ...said, value: undefined, notes: [], file: await fileIn(response, how.asFile, system.name, how.goesOn, into) }
      }
      // where a file is not there, whoever keeps the files says it with a page for people, and the stores of the large clouds with XML
      if (how.asFile !== undefined && (isPage(headers) || (isStore && !isAnswer))) {
        await response.body?.cancel()
        heard(status, undefined)
        return { ...said, value: undefined, notes: [], file: null }
      }
      const { value, notes } = request.soap || how.asXml ? await xmlValueIn(response, { schema: null, system: system.name, secrets, namespaces: undefined, isSoap: request.soap !== undefined }) : !isAnswer && how.takes?.includes(status) ? await noIn(response, system.name, secrets) : await valueIn(response, system.name)
      heard(status, value)
      const refused = isAnswer ? refusedBehind(value, answer?.says_no ?? refusals?.says_no, run, { system: system.name, headers, at, secrets, refusals, isChange }) : null
      if (refused) throw refused
      return { ...said, value, notes: status === 202 && isChange ? ['The system has taken the order and does the work later.', ...notes] : notes, file: null }
    }
    const hasOwnDay = part !== undefined && system.settings.app.pace?.own_day?.includes(part) === true
    const hasOwnLimit = part !== undefined && system.settings.app.pace?.own_limit?.includes(part) === true
    const together = part === undefined ? null : togetherOf(system.settings, part)
    return system.ask(request, take, {
      ...(part !== undefined && { part }), ...(hasOwnDay && { hasOwnDay }), ...(hasOwnLimit && { hasOwnLimit }), hasKey, ...(isRead && { isRead }), ...(how.spaced && { spaced: how.spaced }), ...(together && { together }), ...(how.mayRepeat && { mayRepeat: true }), ...(how.prepares && { prepares: true }), ...(how.takes && { takesStatus: how.takes }),
      ...(isStore && { withoutSignIn: true }), ...(how.within !== undefined && { signal: AbortSignal.timeout(how.within) }), ...(how.takes?.some(isMoved) && { takesRedirects: true as const }),
      means: (body, status, headers, now) => {
        heard(status, body)
        return means ? means(body, status, headers, now) : meantBy(request.soap ? asRefusal(body, refusals) : body, status, refusals, { isChange, headers, now })
      },
    }).catch((error: unknown) => {
      if (!hasOwnDay || !(error instanceof CallFailure) || error.code !== DAY_USED_UP) throw error
      ofItsKindOnly.add(system)
      throw ofItsKind(error)
    })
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
        ? sent(system, { method: 'GET', url: linkIn(system, action.request!, at.link), headers: headersOf({ accept: 'application/json', ...system.settings.app.headers }), body: null }, given.run, answer, { part: action.request!.at ?? 'api', isRead: true, line: lineOf(action.request!, given.input) })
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
  function partsFor(system: System, call: Asker, { input, run }: Given, own: ObjectData['properties'], notes: Set<string>): Omit<PrepareParts, 'ask'> {
    return { input, run, settings: system.settings.fields, now, ...(zoneOf && { zone: () => zoneOf(call.areaId) }), isProgram: isProgram(system.settings.way), own: Object.keys(own), note: (words) => void notes.add(words), fields: (kind, names) => company.of(system.settings.app, call, kind, { ask: readsOnly(system, { input: {}, run: {} }), settings: system.settings.fields }, names), me: () => numberOf(system) }
  }
  /** Whose account it is, for a function that asks again and again what this account has done. */
  async function numberOf(system: System): Promise<string> {
    const [name, at] = [system.signedInAs, now().getTime()]
    const known = accounts.get(name)
    if (known && at < known.until) return known.id
    const { id } = await whose(system)
    for (const [one, { until }] of accounts) if (at >= until) accounts.delete(one)
    accounts.set(name, { id, until: at + ACCOUNT_KEPT_MS })
    return id
  }
  /** Asks the system and changes nothing. */
  const readsOnly = (system: System, given: Given): AsksOnly => async (request, values = given.input, how = {}) => {
    if (!['GET', 'HEAD', 'POST'].includes(request.method)) throw new WrongFunction(`A function of ${system.settings.app.name} that only reads sends a "${request.method}".`)
    return answerFor(await asked(system, request, { ...given, input: values }, undefined, { isRead: true, how }))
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
      if (error instanceof ChangedThere || error instanceof NotAllowed) throw refusedBefore(error)
      const failure = otherAnswer(error, `The answer of ${system.name} is not what "${name}" of the catalogue expects.`) ?? saidByQuestion(error)
      throw kind === 'write' ? beforeChange(failure) : failure
    }
  }

  /** What would come of a change, in the words of the function in `shows`. It asks and changes nothing. */
  async function shownBy(system: System, call: Asker & Pick<ToolCall, 'files' | 'memory'>, name: string, given: Given, own: ObjectData['properties'], kind: 'read' | 'write', notes: Set<string>): Promise<ShownBefore> {
    const { app } = system.settings
    const show = Object.hasOwn(shows, app.id) && Object.hasOwn(shows[app.id]!, name) ? shows[app.id]![name]! : null
    if (!show) throw new CallFailure('not_sent', 'no_action', `This version of the Runtime has no function "${name}" for ${app.name}.`)
    try {
      const shown = await show({ ...partsFor(system, call, given, own, notes), ask: readsOnly(system, given), file: (id) => appFileOf(call.files, id, system.signal, badOf(kind)), known: (kind === 'write' && call.memory?.known) || null })
      if (JSON.stringify(shown).length > MOST_SHOWN) throw new BadInput('That is more than a person can look at before they say yes. Do it in parts.')
      return shown
    } catch (error) {
      if (error instanceof BadInput) throw badOf(kind)(error.message)
      if (error instanceof ChangedThere || error instanceof NotAllowed) throw refusedBefore(error)
      throw otherAnswer(error, `The answer of ${system.name} is not what "${name}" of the catalogue expects.`) ?? saidByQuestion(error)
    }
  }

  /** What the description says about the action itself, such as that it answers a customer, or takes a time in a calendar. */
  function writeOf(asked: JsonObject): ActionDescription | null {
    const { success, data } = WriteOperationSchema.safeParse(asked)
    return success && Object.hasOwn(apps, data.app) ? (actionIn(apps[data.app]!, data) ?? null) : null
  }

  /** The newest one of this action has `marked`. In a package with an older one every sign stays, so there it matters most. */
  function canMark(asked: JsonObject): boolean {
    const { success, data } = WriteOperationSchema.safeParse(asked)
    const actions = success && Object.hasOwn(apps, data.app) ? apps[data.app]!.actions : {}
    return success && Object.hasOwn(actions, data.action) && Object.hasOwn(actions[data.action]!.input.properties, 'marked')
  }

  /** What the description says about an action that sends something, when its system can say later that it did not arrive. */
  function actionOf(asked: JsonObject): ActionDescription | null {
    const { success, data } = WriteOperationSchema.safeParse(asked)
    return success && Object.hasOwn(apps, data.app) ? actionIn(apps[data.app]!, data) : null
  }

  /** The input of an action in the fields of its system: a package has names of its own for them. Null: it does not fit any more. */
  function fieldsOf({ operation: asked, input, person }: Pick<ToolCall, 'operation' | 'input' | 'person'>): JsonObject | null {
    const { success, data } = WriteOperationSchema.safeParse(asked)
    const action = success && Object.hasOwn(apps, data.app) ? actionIn(apps[data.app]!, data) : null
    try {
      return action ? valuesOf(data!, action, { input, ...(person && { person }) }, badOf('write')) : null
    } catch (error) {
      if (error instanceof CallFailure) return null
      throw error
    }
  }

  /** Where an area can say to which domains something goes, there stands who gets it. */
  const whoGets = (bounds: ActionDescription['bounds'] = {}, input: JsonObject): Json[] => Object.entries(bounds).flatMap(([name, { of }]) => (of === 'mail_domains' && input[name] !== undefined ? [input[name]] : []))

  /** Who else has written to the customer, in the words of the function in `answered`. */
  const answeredBy = (system: System, call: Asker, name: string, given: Given, own: ObjectData['properties'], asked: Pick<AnsweredParts, 'since' | 'ours'>, notes: Set<string>): Promise<AnsweredThere> =>
    askedAfterwards(system, given, name, answered, (look) => look({ ...partsFor(system, call, given, own, notes), ...asked, ask: readsOnly(system, given) }))

  /** A function that looks at what has become of something. It asks and changes nothing. */
  async function askedAfterwards<F, T>(system: System, given: Given, name: string, all: Readonly<Record<string, Readonly<Record<string, F>>>>, call: (look: F) => Promise<T>): Promise<T> {
    const { app } = system.settings
    const look = Object.hasOwn(all, app.id) && Object.hasOwn(all[app.id]!, name) ? all[app.id]![name]! : null
    if (!look) throw new CallFailure('not_sent', 'no_action', `This version of the Runtime has no function "${name}" for ${app.name}.`)
    try {
      return await call(look)
    } catch (error) {
      if (error instanceof BadInput) throw badOf('read')(error.message)
      if (error instanceof ChangedThere || error instanceof NotAllowed) throw refusedBefore(error)
      throw otherAnswer(error, `The answer of ${system.name} is not what "${name}" of the catalogue expects.`) ?? saidByQuestion(error)
    }
  }

  /**
   * The entries with the company's fields that the package wants. One that no entry has may be empty, and some systems leave out what is empty. Or
   * nobody has it here, or the account may not see it. Then it stays missing and a note says so: whoever decides must not take it for empty.
   * `seen`: a function has seen in the answer itself which fields there are, so nobody is asked.
   */
  async function withOwnFields(system: System, call: Asker, { own_fields: about }: ActionDescription, input: JsonObject, own: ObjectData['properties'], entries: Json[], seen: readonly string[] | null = null): Promise<{ entries: Json[]; notes: string[] }> {
    const group = about?.output
    const inside = (entry: Json) => (entry as JsonObject)[group!] as JsonObject
    const missing = group === undefined ? [] : Object.keys(own).filter((name) => entries.some((entry) => !Object.hasOwn(inside(entry), name)))
    if (missing.length === 0) return { entries, notes: [] }
    const { app } = system.settings
    const kind = 'kind' in about!.of ? about!.of.kind : String(input[about!.of.field])
    let there: Set<string>
    try {
      there = new Set(seen ?? (await company.of(app, call, kind, { ask: readsOnly(system, { input: {}, run: {} }), settings: system.settings.fields }, missing)).fields.map(({ name }) => name))
    } catch (error) {
      // the answer is there, and counts without this
      if (!(error instanceof CallFailure || error instanceof BadInput || otherAnswer(error, ''))) throw error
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
  async function doneByFunction({ system, app, action }: OfFunction, call: Asker & Pick<ToolCall, 'files' | 'memory' | 'takeFile' | 'mostOfAFile'>, given: Given, own: ObjectData['properties'], kind: 'read' | 'write', hasKey: boolean, limit: number, more: Pick<FunctionParts, 'told' | 'agreed' | 'isAgreed' | 'remembered' | 'aiWords' | 'below'> & { held?: Turn | null } = {}): ReturnType<typeof byFunction> {
    const named = Object.hasOwn(functions, app.id) && Object.hasOwn(functions[app.id]!, action.code!) ? functions[app.id]![action.code!]! : null
    if (!named) throw new CallFailure('not_sent', 'no_action', `This version of the Runtime has no function "${action.code}" for ${app.name}.`)
    const notes = new Set<string>()
    const done = await byFunction({
      ...partsFor(system, call, given, own, notes), ...more, kind, what: app.name, named, action, limit, call, signal: system.signal, ...(options.pause && { pause: options.pause }),
      ask: (request, values, how, isRead) => asked(system, request, { ...given, input: values }, action.answer, { isRead, hasKey, files: call.files, how, into: call }),
    })
    return { ...done, notes: [...notes, ...done.notes] }
  }

  /** All its entries at once. One more than is wanted says that there are more. */
  async function listedByFunction(work: OfFunction, call: Parameters<typeof doneByFunction>[1], given: Given, { own, reading }: Pick<ReturnType<typeof openedFor>, 'own' | 'reading'>, most: number, known: Pick<FunctionParts, 'remembered'> = {}): Promise<{ entries: Json[]; at: Date; notes: string[]; more: boolean; files: CameAlong[]; fields: readonly string[] | null; remember?: JsonObject }> {
    const { value, at, notes, files } = await doneByFunction(work, call, given, own, 'read', false, most, known)
    const { entries } = entriesIn(value, work.action.answer ?? {}, reading, given.run, work.system.name)
    // one whose entries cost a request each can give fewer than were wanted, and says so itself
    const { more: isCut, fields, remember } = (value ?? {}) as { more?: Json; fields?: Json; remember?: JsonObject }
    // what is kept has to go with exactly these entries, or some would never be told
    if (known.remembered !== undefined && (remember === undefined || entries.length > most || JSON.stringify(remember).length > MOST_REMEMBERED)) throw new CallFailure('unusable', 'bad_answer', `The function "${work.action.code}" does not say what the next look has to know.`)
    return { entries: entries.slice(0, most), at, notes, more: isCut === true || entries.length > most, files, fields: Array.isArray(fields) ? fields.map(String) : null, ...(known.remembered !== undefined && { remember: remember! }) }
  }

  /** What the system says when it is asked for work of ours. */
  async function lookedFor(system: System, call: ToolCall, { look }: ActionDescription, given: Given, own: ObjectData['properties']): Promise<Pick<Answered, 'value' | 'at' | 'notes'>> {
    const { request, code, answer } = look!
    if (request !== undefined) return asked(system, request, given, answer, { isRead: true })
    return doneByFunction({ system, app: system.settings.app, action: { code, answer } }, call, given, own, 'read', false, MOST_FOUND)
  }

  /**
   * What we know of the fields can be a day old, and a no can come from that: somebody has hidden one, or added a choice. Then it is done once more
   * with the fields of now. A change too, because a clear no means that nothing was changed.
   */
  async function withNewFields(call: Asker, once: () => Promise<ToolOutcome>): Promise<ToolOutcome> {
    const outcome = await once()
    if (!(outcome.kind === 'refused' || outcome.kind === 'not_sent') || !['bad_input', 'server_refused'].includes(outcome.code)) return outcome
    return company.forgetOld(call) ? once() : outcome
  }

  async function run(kind: 'read' | 'write', call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> {
    const operation = operationOf(kind, call.operation)
    const wanted = outputSchemaOf(call.outputSchema)
    const gone: Gone[] = []
    // one more was found, and the read has to be done once more with the one that is left
    let isStale = false
    const goOn = (one: Gone | null): void => {
      if (one === null || gone.length >= MOST_MERGED) return
      gone.push(one)
      isStale = true
    }
    const once = (): Promise<ToolOutcome> => withNewFields(call, () => through(kind, call, async (opened): Promise<ToolOutcome> => {
      const work = await prepared(kind, operation, call, opened, gone)
      isStale = false
      const { system, app, action, input, needs } = work
      const hasKey = action.repeat === 'key' && call.key !== null
      const values = kind === 'read' ? {} : runOf(call)
      const named = namedIn(app, action, input)
      const below = kind === 'write' && action.below !== undefined ? call.below : undefined
      if (kind === 'write' && app.merged?.stays) {
        const other = await leftOf(work, call, beforeChangeOf(named, action, call.expectVersion !== null && action.holds_version !== true)).catch((error: unknown) => { throw beforeChange(error) })
        if (other) throw refusedMerged(other, app.name)
      }
      /** The system says no to a number. That can be why, and it says so nowhere else. */
      const orMerged = async (error: unknown): Promise<never> => {
        const other = mayBeMerged(error) ? await leftOf(work, call, named).catch(() => null) : null
        if (other && kind === 'write') throw refusedMerged(other, app.name)
        goOn(other)
        throw error
      }
      return telling(system, { needs }, async (): Promise<ToolOutcome> => {
        const how = openedFor(action, wanted)
        const { own, reading, shape } = how
        const early = new Set<string>()
        for (const one of gone) early.add(notedMerged(one, app.name))
        // a function looks at the version and then changes the record. Another change of ours would fit in between, so each has its turn and sees what the one before has done
        const record = kind === 'write' && action.holds_version && call.expectVersion !== null ? recordOf(action, input) : null
        const held = record === null ? null : await turnWith(call.memory, `${app.name} record ${record}`, system.signal)
        return inTurn(held, async (): Promise<ToolOutcome> => {
          const given = await preparedFor(system, call, action.prepare, { input, run: values }, own, kind, early)
          if (action.code === undefined && held?.isOurs() === false) throw new CallFailure('not_sent', TOO_MANY_CALLS, TOOK_TOO_LONG)
          if (isList(action)) {
            const most = ('limit' in operation && operation.limit) || PACKAGE_LIMITS.readRows
            const { entries, at, notes, more, files, fields } = action.code === undefined ? { ...(await listed(system, { ...reading, request: action.request, answer: action.answer }, given, most)), files: [], fields: null } : await listedByFunction(work, call, given, how, most)
            // what belonged to the other one belongs to the one that is left now, and the system only says that there is nothing
            if (kind === 'read' && entries.length === 0) goOn(await leftOf(work, call, named))
            const whole = await withOwnFields(system, call, action, input, own, entries, fields)
            const { output, notes: ofNumbers } = outputFrom(shape, whole.entries, system.name)
            return { kind: 'done', output, at: at.toISOString(), version: null, more, notes: [...early, ...notes, ...whole.notes, ...ofNumbers], ...leavesOf(system, action), ...personalIn(action), ...(files.length > 0 && { files }) }
          }
          // nobody was asked, so nobody has said what it is: it is made here in the same way
          const agreed = kind === 'write' && action.shows !== undefined && action.code !== undefined ? (call.agreed ?? (await shownBy(system, call, action.shows, given, own, 'write', early).catch((error: unknown) => { throw beforeChange(error) }))) : undefined
          const { value, headers, at, notes, files } = action.code === undefined ? { ...(await asked(system, action.request!, given, action.answer, { isRead: kind === 'read', hasKey, files: call.files })), files: [] } : await doneByFunction(work, call, given, own, kind, hasKey, 1, { ...(agreed && { agreed, ...(call.agreed !== undefined && { isAgreed: true }) }), ...(call.aiWords && { aiWords: true }), ...(below !== undefined && { below }), held })
          if (kind === 'read') goOn(shownMerged(app, action, input, value))
          const said = { kind: 'done', at: at.toISOString(), version: versionIn(value, action.answer ?? {}, headers, values), more: false, ...leavesOf(system, action), ...personalIn(action), ...(files.length > 0 && { files }) } as const
          // the system has said yes, and nothing about what it made
          const withThings = (answer: Json | undefined) => {
            const things = kind === 'write' ? thingsDone(app, operation.action, input, answer) : []
            return things.length > 0 && { things }
          }
          if (kind === 'write' && value === undefined && needsAnswer(action.output)) return { ...said, output: null, notes: [...early, ...notes], ...withThings(undefined) }
          const whole = await withOwnFields(system, call, action, input, own, [entryIn(value, action.answer ?? {}, reading, values)])
          const { output, notes: ofNumbers } = outputFrom(shape, whole.entries[0]!, system.name)
          return { ...said, output, notes: [...early, ...notes, ...whole.notes, ...ofNumbers], ...withThings(whole.entries[0]) }
        })
      }).catch(orMerged)
    }, signal))
    let outcome = await once()
    while (isStale) outcome = await once()
    return gone.length === 0 || outcome.kind === 'done' ? outcome : { ...outcome, message: `${gone.map((one) => notedMerged(one, apps[operation.app]?.name ?? operation.app)).join(' ')} ${outcome.message}` }
  }

  /** The first of these numbers that was merged into another record, with the one that is left. Null: none, or nobody here may know. */
  async function leftOf({ system, app }: Pick<Prepared, 'system' | 'app'>, call: ToolCall, named: readonly Named[]): Promise<Gone | null> {
    for (const one of named) {
      let value: Json | undefined
      try {
        ;({ value } = await doneByFunction({ system, app, action: { code: app.merged!.code } }, call, { input: { kind: one.kind, record: one.record }, run: {} }, {}, 'read', false, 1))
      } catch (error) {
        // what is wrong with the number says the call itself
        if (error instanceof CallFailure && error.kind === 'refused' && !error.mayPass) continue
        throw error
      }
      const { into } = (value ?? {}) as { into?: Json }
      if (isOther(one.record, into)) return { ...one, into }
    }
    return null
  }

  /**
   * What came of it when a system was last asked to tell by itself what is new for a start, and until when that holds. A program that begins anew asks
   * again.
   */
  const renewals = new Map<string, { until: number; why: string | null }>()
  /**
   * Asks the system to go on telling by itself, when its time has come. Undefined: nothing had to be asked. A no is only told: what is new is found
   * by asking all the same. After a no it is left alone for a while, because some systems look first whether our address answers.
   */
  async function renewed({ system, app, start: { event }, given, asker }: Omit<OfFunction, 'action'> & { start: StartDescription; given: Given; asker: Asker }, name: string, isWanted: boolean): Promise<string | null | undefined> {
    const { renew } = event ?? {}
    const { fields } = system.settings
    if (!renew || (renew.request && referencesIn(renew.request).some(([root, field]) => root === 'settings' && !Object.hasOwn(fields, field!)))) return undefined
    const told = renew.code === undefined ? undefined : await toldOf(asker)
    if (told === null || typeof told === 'string') return told ?? undefined
    const key = JSON.stringify([asker.areaId, asker.connection, name, given.input, fields, told?.address])
    const at = now().getTime()
    const known = renewals.get(key)
    if (known && at < known.until && !isWanted) return known.why ?? undefined
    let why: string | null = null
    try {
      if (renew.request) await asked(system, renew.request, { input: given.input, run: {} }, undefined, { isRead: true })
      else await doneByFunction({ system, app, action: { code: renew.code } }, asker, { input: given.input, run: {} }, {}, 'write', false, MOST_FOUND, told && { told })
    } catch (error) {
      if (!(error instanceof CallFailure)) throw error
      // whatever a system repeats of what it got, the secret of the events is for nobody to read
      why = told ? error.message.replaceAll(told.secret, '…') : error.message
    }
    renewals.delete(key)
    renewals.set(key, { until: at + (why === null ? lengthOf(renew.every) : Math.min(lengthOf(renew.every), RENEW_AGAIN_MS)), why })
    if (renewals.size > MOST_RENEWED) renewals.delete(renewals.keys().next().value!)
    return why
  }
  /**
   * Where a system has to send the events of a connection, and the secret that each has to bring. Null: nobody has given one, so it is not asked for
   * events. A text: why it cannot be asked. The address says with a few signs which secret goes with it: a system never tells the secret again, and by
   * the address we see whether it still has the one before.
   */
  async function toldOf({ areaId, connection }: Asker): Promise<{ address: string; secret: string } | string | null> {
    try {
      const events = (await eventsOf?.(areaId, connection)) ?? null
      if (events === null) return null
      if (Buffer.byteLength(events.secret, 'utf8') < LEAST_OWN_BYTES) return 'The secret for its events has fewer than 24 bytes, and could be guessed. Give the connection a longer one.'
      return { ...events, address: `${events.address}?${MARK_OF_SECRET}=${createHash('sha256').update(events.secret).digest('hex').slice(0, 8)}` }
    } catch (error) {
      if (error instanceof SecretUnreadable) return 'The secret for its events cannot be read now.'
      throw error
    }
  }

  /** What the account may not do, before the system says no. */
  async function lookAtRights({ settings, scope }: System, rights: readonly string[], connection: string): Promise<void> {
    const granted = tellsRights(settings) ? await scope() : null
    const missing = granted === null ? [] : missingRights(settings.app, rights, rightsIn(granted))
    if (missing.length > 0) throw new CallFailure('not_sent', 'right_missing', `The account of the connection "${connection}" may not do this in ${settings.app.name}.${rightWords(settings, missing)}`)
  }

  /** Of these fields, the ones whose value lies in something that the settings of the area name. Asked anew each time, because over there anything can be moved. */
  async function lyingIn(system: System, open: ReturnType<typeof mayLieWithin>, kind: 'read' | 'write', hasBegun: boolean): Promise<Set<string>> {
    const { app, fields } = system.settings
    const found = new Set<string>()
    for (const { field, name, value, allowed } of open) {
      const above = Object.hasOwn(places, app.id) && Object.hasOwn(places[app.id]!, name) ? places[app.id]![name]! : null
      if (!above) throw new CallFailure('not_sent', 'no_action', `This version of the Runtime has no function "${name}" for ${app.name}.`)
      try {
        if ((await above(value, { ask: readsOnly(system, { input: {}, run: {} }), settings: fields })).some((one) => allowed.includes(one))) found.add(field)
      } catch (error) {
        // an earlier try was let through, and what it was about may be gone by its own doing
        if (error instanceof Error && isNotThere(error)) hasBegun && found.add(field)
        else throw kind === 'write' ? beforeChange(saidByQuestion(error)) : saidByQuestion(error)
      }
    }
    return found
  }

  /** The action, what goes into it, and every reason not to send it. */
  async function prepared(kind: 'read' | 'write', operation: Operation, call: ToolCall, system: System, left: readonly Gone[] = []): Promise<Prepared> {
    const { app, allowed, only, fields } = system.settings
    const not = (code: string, message: string) => new CallFailure('not_sent', code, message)
    if (app.id !== operation.app) throw not('other_connection', `The connection "${call.connection}" leads to ${app.name} here, and the package needs "${operation.app}".`)
    const action = actionIn(app, operation, fields)
    if (!action) throw not('no_action', `This version of the Runtime does not know "${operation.action}" of ${app.name} in the version ${operation.version}.`)
    if (action.changes !== (kind === 'write')) throw not('bad_operation', `"${operation.action}" of ${app.name} ${action.changes ? 'changes something, and this is a read' : 'only reads, and this is an action'}.`)
    if (allowed.actions !== null && !allowed.actions.has(operation.action)) throw not('action_not_allowed', `The settings of the connection "${call.connection}" do not allow "${operation.action}".`)
    // with the record that is left in place of one that was merged: it has to lie within the same bounds
    const input = left.reduce(withLeft, valuesOf(operation, action, call, badOf(kind)))
    const allows = (Object.hasOwn(only, operation.action) && only[operation.action]) || {}
    // whatever else is wrong with the input is said before anything is asked
    const open = mayLieWithin(action, allows, input)
    const problem = boundProblem(action, allows, input, call.connection, new Set(open.map(({ field }) => field))) ?? boundProblem(action, allows, input, call.connection, await lyingIn(system, open, kind, call.memory?.known != null))
    if (problem !== null) throw not('value_not_allowed', problem)
    const own = await inName(system, action, input, call.connection)
    await lookAtRights(own.system, own.needs, call.connection)
    return { system: own.system, app, action, input: withCodes(action.codes, own.input), needs: own.needs }
  }

  /** Who has signed in, in the words of the system. */
  async function whose(system: System): Promise<{ name: string; id: string; at: Date; granted: string | null }> {
    const { app, way: signsIn } = system.settings
    const { account, sign_in: ways, name: ofSystem } = app
    const { value, at } = await asked(system, account.request, { input: {}, run: {} }, undefined, { isRead: true, ...(account.as_xml && { how: { asXml: true } }) })
    const said = (['name', 'id'] as const).map((part) => (account[part] === undefined ? undefined : valueAt(value, account[part])) ?? (account.or && valueAt(value, account.or[part])))
    const isThere = said[1] !== undefined && said[1] !== null
    if (ways.none && isThere) return { name: ofSystem, id: NOBODY, at, granted: null }
    // some systems tell nobody whose account it is: an answer proves that the one of the settings is let in
    const [name, id] = account.is_setting !== undefined && isThere ? Array<Json>(2).fill(system.settings.fields[account.is_setting]!) : said
    if (id === undefined || id === null || typeof id === 'object') throw new CallFailure('unusable', 'bad_answer', ways.none ? `This is no answer of ${ofSystem}.` : `${system.name} does not say whose account this is.`)
    return { name: textStart(typeof name === 'string' && name !== '' ? name : String(id), MOST_SIGNS_OF_NAME), id: textStart(String(id), MOST_SIGNS_OF_NAME), at, granted: signsIn === 'key' ? toldOfKey(app, value ?? null) : null }
  }

  /**
   * In whose name this happens, and what it needs. The settings hold it to a list, whatever a service account or a program may do over there. An
   * account of a person or of the area is that one and no other beside those of the list, so nobody believes that something was done in another name.
   */
  async function inName(system: System, one: Needing, input: JsonObject, connection: string): Promise<{ system: System; input: JsonObject; needs: string[] }> {
    const { app, way, acts_for: people = [] } = system.settings
    const field = app.sign_in.service_account?.person ?? app.acts_for?.field
    if (field === undefined || (app.acts_for && !Object.hasOwn(one.input?.properties ?? {}, field))) return { system, input, needs: neededFor(system, one, input, connection) }
    const { [field]: given, ...others } = input
    const wanted = typeof given === 'string' && given !== '' ? given : null
    const isWanted = (other: string) => other.toLowerCase() === wanted?.toLowerCase()
    const no = (message: string) => new CallFailure('not_sent', 'value_not_allowed', message)
    // a program has no mailbox where people work in theirs, and everywhere else it is an account of its own
    const hasOwn = way !== 'service_account' && !(app.acts_for && isProgram(way))
    const named = wanted === null && !hasOwn ? people[0] : people.find(isWanted)
    if (named !== undefined) {
      const own = { ...input, [field]: named }
      const needs = neededFor(system, one, own, connection)
      const too = one.right_too === undefined ? [] : rightsThereOf(app, rightsOf({ right: one.right_too }), rightsNeeded(app, system.settings.allowed))
      return { system: way === 'service_account' ? system.as(inNameOf(system.settings, named, [...needs, ...too])) : system, input: own, needs }
    }
    if (way === 'service_account') throw no(`The settings of the connection "${connection}" do not allow work in this name ("${field}"). An administrator writes down for whom its service account works.`)
    if (!hasOwn && people.length === 0) throw no(`The connection "${connection}" signs in as a program, which has no mailbox of its own, and its settings name none. An administrator writes down in which ones it may work ("acts_for").`)
    if (wanted !== null && (!hasOwn || !isWanted((await whose(system)).name))) {
      if (app.acts_for) throw no(`The settings of the connection "${connection}" do not allow work in this mailbox ("${field}"). An administrator writes down in which ones it may work ("acts_for").`)
      throw no(`The connection "${connection}" works with one account, and "${field}" names another one. Only a service account works in several names.`)
    }
    // the own mailbox needs no name, and nothing more than the right for it
    const own = app.acts_for ? others : input
    return { system, input: own, needs: neededFor(system, one, own, connection) }
  }

  /** The rights for this call, by the names that they have for whoever signs in. Some things only a person can do, whatever an administrator allows. */
  function neededFor(system: System, one: Needing, input: JsonObject, connection: string): string[] {
    const { app, way } = system.settings
    const needs = rightsFor(one, input)
    // said before the first request leaves, so that nothing is done by half
    for (const [at, { rights_begin: begin }] of Object.entries(app.own_tokens ?? {})) if (needs.some((right) => right.startsWith(begin))) signedInAt(system, at)
    if (!isProgram(way)) return needs
    const names = needs.map((right) => ofProgram(app, right))
    if (!names.includes(null) && !one.person_only) return names as string[]
    // one of its fields can lead to where a program may go
    const other = one.person_only ? undefined : Object.entries(one.right_with ?? {}).find(([field, right]) => !Object.hasOwn(input, field) && rightsOf({ right }).every((name) => ofProgram(app, name) !== null))
    const title = other && (one.input?.properties[other[0]]?.title ?? other[0])
    throw new CallFailure('not_sent', 'person_needed', `${app.name} lets only a person do this, and the connection "${connection}" signs in as a program.${title === undefined ? '' : ` It works with a value for "${title}".`} It also works with a connection that has the account of a person or of the area.`)
  }

  /** Into which of the mailboxes in the settings the account does not get, for one kind of thing that the area allows there. */
  async function closedTo(system: System, people: readonly string[]): Promise<Pick<Extract<AppAccount, { ok: true }>, 'without' | 'withoutRights'>> {
    const { app, allowed } = system.settings
    const { field, looks } = app.acts_for!
    const allowsThis = rightsNeeded(app, allowed, { hasMailboxes: true })
    const wanted = looks.filter(({ right }) => missingRights(app, [right], allowsThis).length === 0)
    /** The right with which it is closed. Null: with none of them. */
    const closedWith = async (person: string): Promise<string | null> => {
      for (const { request, right } of wanted) {
        try {
          await asked(system, request, { input: { [field]: person }, run: {} }, undefined, { isRead: true })
        } catch (error) {
          if (!(error instanceof CallFailure) || error.kind !== 'refused' || !['not_allowed', 'not_found'].includes(error.code)) throw error
          return isProgram(system.settings.way) ? (ofProgram(app, right) ?? right) : right
        }
      }
      return null
    }
    // the line in front of the system says how many go at once
    const all = await Promise.all(people.map(closedWith))
    const without = people.filter((_, index) => all[index] !== null)
    return without.length === 0 ? {} : { without, withoutRights: [...new Set(all.filter((right) => right !== null))] }
  }

  /** What a service account may do for the first one on its list, right by right, because its service only says no to all of them together. */
  async function accountOfService(system: System, asksForEach: boolean): Promise<Omit<Extract<AppAccount, { ok: true }>, 'ok'>> {
    const { settings } = system
    const [first = '', ...others] = settings.acts_for!
    const rights = rightsNeeded(settings.app, settings.allowed)
    /** True: there is an access. False: it lacks this right. */
    const may = async (person: string, right: string): Promise<boolean> => {
      try {
        await system.as(inNameOf(settings, person, [right])).scope()
        return true
      } catch (error) {
        if (error instanceof TokenRefused && error.word === LACKS_RIGHT) return false
        throw error
      }
    }
    // without an action nothing is needed, and the key can be wrong all the same
    const given = await Promise.all((rights.length > 0 ? rights : Object.keys(settings.app.rights).slice(0, 1)).map(async (right) => ((await may(first, right)) ? [right] : []))).then((all) => all.flat())
    const [right] = given
    const without: string[] = []
    if (asksForEach && right !== undefined) {
      for (const person of others.slice(0, MOST_ASKED_FOR)) {
        await may(person, right).catch((error: unknown) => {
          if (!(error instanceof TokenRefused)) throw error
          without.push(person)
        })
      }
    }
    return { name: first, id: first, granted: given.join(' '), ...(without.length > 0 && { without }) }
  }

  /** What the system says about its records. */
  async function aboutIt<T>(call: Asker, signal: AbortSignal | undefined, needing: (app: AppDescription) => Pick<Needing, 'right'>, work: (system: System, ask: PrepareParts['ask']) => Promise<T>): Promise<Found<T>> {
    let found: { value: T } | null = null
    const outcome = await through('read', { ...call, timeoutMs: ACCOUNT_MS }, async (opened) => {
      const { right } = needing(opened.settings.app)
      const { system, needs } = await inName(opened, { right }, {}, call.connection)
      await lookAtRights(system, needs, call.connection)
      return telling(system, { needs }, async () => {
        try {
          found = { value: await work(system, readsOnly(system, { input: {}, run: {} })) }
        } catch (error) {
          if (error instanceof NotAllowed) throw refusedBefore(error)
          if (error instanceof BadInput) throw new CallFailure('refused', 'not_found', error.message)
          if (error instanceof NotDone) throw new CallFailure('refused', 'server_refused', error.message)
          throw otherAnswer(error, `The answer of ${system.name} is not what the catalogue expects.`) ?? error
        }
        return { kind: 'done', output: null, at: now().toISOString(), version: null, more: false, notes: [] }
      })
    }, signal)
    return outcome.kind === 'done' ? { ok: true, found: found!.value } : { ok: false, code: outcome.code, message: outcome.message }
  }

  const aboutFields = <T>(call: Asker, signal: AbortSignal | undefined, work: (system: System, ask: PrepareParts['ask']) => Promise<T>): Promise<Found<T>> =>
    aboutIt(call, signal, ({ fields_of: about, name }) => {
      if (!about) throw new CallFailure('not_sent', 'no_fields', `The records of ${name} have the same fields in every company.`)
      return about
    }, work)
  const toChoose = (call: Asker, { of, within }: { of: string; within: Readonly<Record<string, string>> }, signal?: AbortSignal): Promise<Found<Choice[]>> =>
    aboutIt(call, signal, ({ id, name, choices = {} }) => {
      const about = Object.hasOwn(choices, of) ? choices[of]! : null
      if (!about || !Object.hasOwn(choiceReaders, id) || !Object.hasOwn(choiceReaders[id]!, of)) throw new CallFailure('not_sent', 'no_action', `This version of the Runtime cannot ask ${name} what there is for "${of}".`)
      const lacking = Object.entries(about.within ?? {}).find(([other, how]) => how === 'needed' && (within[other] ?? '').trim() === '')
      if (lacking) throw new CallFailure('not_sent', 'bad_input', `Say first for "${choices[lacking[0]]?.title.en ?? lacking[0]}": each has others of these.`)
      return about
    }, async ({ settings: { app, fields } }, ask) => {
      const known = Object.fromEntries(Object.entries(within).filter(([other]) => Object.hasOwn(app.choices![of]!.within ?? {}, other)))
      const all = await choiceReaders[app.id]![of]!({ ask, settings: fields, within: known })
      if (!Array.isArray(all) || all.some(({ value, title }) => typeof value !== 'string' || typeof title !== 'string')) throw new TypeError('That is no list of names.')
      // a system can have one without a name
      return all.filter(({ value }) => value.trim() !== '')
    })

  /** The files that stand in a field of the action with `format: file`. */
  function filesOf({ operation, input, person }: Pick<ToolCall, 'operation' | 'input' | 'person'>, isMeant: (action: ActionDescription, field: string | number | undefined) => boolean = () => true): string[] {
    const named = [ReadOperationSchema, WriteOperationSchema].map((schema) => schema.safeParse(operation)).find(({ success }) => success)?.data
    const app = named && Object.hasOwn(apps, named.app) ? apps[named.app]! : null
    const action = named && app ? actionIn(app, named) : null
    if (!named || !action) return []
    try {
      return filePlaces(action.input, valuesOf(named, action, { input, person }, badOf('read'))).filter(({ path: [field] }) => isMeant(action, field)).map(({ id }) => String(id))
    } catch (error) {
      // an input that cannot be sent is told by the call itself
      if (error instanceof CallFailure) return []
      throw error
    }
  }

  /** What the description says about the values of a change. Null: it asks nobody, or its input cannot be sent: the call itself tells that, and nobody says yes to it. */
  const lookAt = <Of>({ operation, input, person }: Pick<ToolCall, 'operation' | 'input' | 'person'>, look: (action: ActionDescription, values: Readonly<Record<string, unknown>>) => Of): Of | null => {
    const { success, data } = WriteOperationSchema.safeParse(operation)
    const action = success && Object.hasOwn(apps, data.app) ? actionIn(apps[data.app]!, data) : null
    if (!success || !action?.asks_first) return null
    try {
      return look(action, valuesOf(data, action, { input, person }, badOf('write')))
    } catch (error) {
      if (error instanceof CallFailure) return null
      throw error
    }
  }

  return {
    kind: 'app',
    read: (call, signal) => run('read', call, signal),
    write: (call, signal) => run('write', call, signal),

    opens: (call) => filesOf(call),
    /** Those that the system gets by itself. */
    linksTo: (call) => filesOf(call, ({ fetches = [] }, field) => fetches.includes(String(field))),

    asksFirst: (call) => lookAt(call, asksFirstOf) ?? [],
    getsIt(call) {
      const action = actionOf(call.operation)
      const input = action?.bounds && fieldsOf(call)
      return input ? whoGetsIt(action, input) : null
    },

    seeEachOther: (call) => ({ addresses: lookAt(call, seeEachOther) ?? [], ours: [] }),

    shows(call, signal) {
      const operation = operationOf('write', call.operation) as z.infer<typeof WriteOperationSchema>
      const name = Object.hasOwn(apps, operation.app) ? actionIn(apps[operation.app]!, operation)?.shows : undefined
      if (name === undefined) return null
      return withNewFields(call, () => through('read', call, async (opened) => {
        const { system, action, input, needs } = await prepared('write', operation, call, opened)
        return telling(system, { needs }, async () => {
          const notes = new Set<string>()
          const { own } = openedFor(action, outputSchemaOf(call.outputSchema))
          const shown = await shownBy(system, call, name, { input, run: runOf(call) }, own, 'read', notes)
          return { kind: 'done', output: shown as unknown as JsonObject, at: now().toISOString(), version: null, more: false, notes: [...notes] }
        })
      }, signal))
    },

    marks: { isFor: canMark },

    appointment: {
      isFor: (asked) => writeOf(asked)?.appointment !== undefined,
      look(call, { ours }, signal) {
        const operation = operationOf('write', call.operation) as z.infer<typeof WriteOperationSchema>
        const name = writeOf(operation)!.appointment!
        return withNewFields(call, () => through('read', call, async (opened) => {
          const { system, action, input, needs } = await prepared('write', operation, call, opened)
          return telling(system, { needs }, async () => {
            const notes = new Set<string>()
            const { own } = openedFor(action, outputSchemaOf(call.outputSchema))
            const given = { input, run: runOf(call) }
            const written = async () => (await ours()).map((one) => ({ ...byUs(one), input: fieldsOf(one) ?? one.input }))
            const times: AppointmentTimes | null = await askedAfterwards(system, given, name, appointments, (look) => look({ ...partsFor(system, call, given, own, notes), ours: written, ask: readsOnly(system, given) }))
            return { kind: 'done', output: times as unknown as JsonObject | null, at: now().toISOString(), version: null, more: false, notes: [...notes] }
          })
        }, signal))
      },
    },

    answered: {
      isFor: (asked) => writeOf(asked)?.answered !== undefined,
      since(call, { since, ours }, signal) {
        const operation = operationOf('write', call.operation) as z.infer<typeof WriteOperationSchema>
        const about = writeOf(operation)!.answered!
        return withNewFields(call, () => through('read', call, async (opened) => {
          const { system, action, input, needs } = await prepared('write', operation, call, opened)
          return telling(system, { needs }, async () => {
            const notes = new Set<string>()
            const { own } = openedFor(action, outputSchemaOf(call.outputSchema))
            const look = (written: AnsweredParts['ours']): Promise<AnsweredThere> => answeredBy(system, call, about.code, { input, run: runOf(call) }, own, { since, ours: written }, notes)
            let there = await look([])
            if (there.answers.length > 0) {
              // all of it was written for the same person, because it is the same work
              const written = (await ours()).map((one) => ({ ...byUs(one), input: fieldsOf({ ...one, ...(call.person && { person: call.person }) }) ?? one.input }))
              if (written.length > 0) there = await look(written)
            }
            const output: AnsweredSince = { ...there, shownBy: about.shown_by }
            return { kind: 'done', output: output as unknown as JsonObject, at: now().toISOString(), version: null, more: false, notes: [...notes] }
          })
        }, signal))
      },
    },

    emailOf(call) {
      const { below, bounds } = actionOf(call.operation) ?? {}
      const input = below === undefined ? null : fieldsOf(call)
      return input && { text: String(input[below!] ?? ''), to: whoGets(bounds, input) }
    },

    cameBack: {
      letterOf(call) {
        const { came_back: about, bounds } = actionOf(call.operation) ?? {}
        const input = about && fieldsOf(call)
        if (!input) return null
        return {
          // without the names of fields it is the connection as a whole
          place: JSON.stringify([call.operation.app!, about.code, ...(about.same ?? []).map((name) => input[name] ?? null)]), to: whoGets(bounds, input),
        }
      },
      look(call, { since, sent }, signal) {
        const operation = operationOf('write', call.operation) as z.infer<typeof WriteOperationSchema>
        const { code } = actionOf(operation)!.came_back!
        return withNewFields(call, () => through('read', call, async (opened) => {
          const { system, action, input, needs } = await prepared('write', operation, call, opened)
          return telling(system, { needs }, async () => {
            const notes = new Set<string>()
            const { own } = openedFor(action, outputSchemaOf(call.outputSchema))
            const given = { input, run: runOf(call) }
            const back = await askedAfterwards(system, given, code, cameBack, (look): Promise<CameBackThere[]> => look({ ...partsFor(system, call, given, own, notes), since, sent: sent.map((one) => ({ ...byUs(one), input: fieldsOf(one) ?? {} })), ask: readsOnly(system, given) }))
            const output: CameBackThen[] = back.map(({ attempt, ...one }) => ({ attemptId: attempt, ...one }))
            return { kind: 'done', output: { back: output as unknown as Json }, at: now().toISOString(), version: null, more: false, notes: [...notes] }
          })
        }, signal))
      },
    },

    /** Only when the change carries the version, and both name the same record in the same words. */
    isSameRecord(read, write) {
      const [asks, changes] = [ReadOperationSchema.safeParse(read.operation), WriteOperationSchema.safeParse(write.operation)]
      if (!asks.success || !changes.success || asks.data.app !== changes.data.app) return false
      const app = Object.hasOwn(apps, asks.data.app) ? apps[asks.data.app]! : null
      const [from, to] = [asks.data, changes.data].map((one) => (app ? actionIn(app, one) : null))
      if (!from || !to || !(to.holds_version || referencesIn(to.request).some(([root, name]) => root === 'run' && name === 'version'))) return false
      try {
        const [record, changed] = [recordOf(from, valuesOf(asks.data, from, read, badOf('read'))), recordOf(to, valuesOf(changes.data, to, write, badOf('write')))]
        return record !== null && record === changed
      } catch (error) {
        // one that cannot be made is told by the call itself
        if (error instanceof CallFailure) return false
        throw error
      }
    },

    leavesNoTrace(asked, input) {
      const { success, data } = WriteOperationSchema.safeParse(asked)
      const action = success && Object.hasOwn(apps, data.app) ? actionIn(apps[data.app]!, data) : null
      if (!success || !action?.unseen) return false
      return action.unseen === true || !action.unseen.without.some((field) => isGiven(data, action, input, field))
    },

    async findWrite(call, signal): Promise<FoundWrite | null> {
      const operation = operationOf('write', call.operation)
      const wanted = outputSchemaOf(call.outputSchema)
      let found: { times: number; goesOn: boolean; things?: readonly DoneThere[] } | null = null
      const outcome = await withNewFields(call, () => through('read', call, async (opened) => {
        const nothing: Extract<ToolOutcome, { kind: 'done' }> = { kind: 'done', output: null, at: now().toISOString(), version: null, more: false, notes: [] }
        const { app, fields } = opened.settings
        const action = app.id === operation.app ? actionIn(app, operation, fields) : null
        // only a mark of ours tells our work from the same work of somebody else
        if (!action?.look || call.attemptId === null) return nothing
        const { system, input: given } = await inName(opened, action, valuesOf(operation, action, call, badOf('read')), call.connection)
        const input = withCodes(action.codes, given)
        const values = runOf(call)
        const { answer, mark } = action.look
        const { own, reading, shape } = openedFor(action, wanted)
        const { value, notes, at } = await lookedFor(system, call, action, { input, run: values }, own)
        const { entries } = answer.list === undefined && !Array.isArray(value) ? { entries: valueAt(value, answer.value ?? [], values) === undefined ? [] : [entryIn(value, answer, reading, values)] } : entriesIn(value, answer, reading, values, system.name, (one) => mark === undefined || isOurs(one, mark, values))
        found = { times: entries.length, goesOn: valueAt(value, ['goesOn'], values) === true }
        if (entries.length === 0) return nothing
        const whole = await withOwnFields(system, call, action, input, own, entries.slice(0, 1))
        const { output, notes: ofNumbers } = outputFrom(shape, whole.entries[0]!, system.name)
        found.things = thingsDone(app, operation.action, input, whole.entries[0])
        return { ...nothing, output, at: at.toISOString(), notes: [...notes, ...whole.notes, ...ofNumbers] }
      }, signal))
      if (outcome.kind === 'refused' && outcome.code === 'not_found') return { kind: 'not_found' }
      if (outcome.kind !== 'done') {
        const { kind, code, message } = outcome
        // The mark says it for sure, so what went wrong here is no proof for anybody: no answer, too many calls, or a function that says itself that
        // nobody can tell. A clear no of the system is one about us: then the check of the package is all there is
        const isAboutUs = kind === 'refused' && code !== 'bad_input' && !isBusy(code)
        // it works in steps and has written down how far it came: a quote without its lines looks like a quote to everybody else
        const mayBeAPart = (call.memory?.known ?? null) !== null
        return { kind: 'not_known', code, message, ...(!isAboutUs && { cannotTell: true as const, ...(mayBeAPart && { mayBeAPart: true as const }) }) }
      }
      const { times, goesOn, things = [] } = (found ?? {}) as { times?: number; goesOn?: boolean; things?: readonly DoneThere[] }
      if (times === undefined) return null
      return times === 0 ? { kind: 'not_found', ...(goesOn && { goesOn }) } : { kind: 'found', times, output: outcome.output, notes: outcome.notes, ...(things.length > 0 && { things }) }
    },

    async happened({ areaId, connection, since, until, chosen, renew = false, remembered = null, ...named }, signal): Promise<AskedForStart> {
      let found: Extract<AskedForStart, { ok: true }> | null = null
      const asker = { areaId, connection, forPerson: null, timeoutMs: HAPPENED_MS }
      const outcome = await withNewFields(asker, () => through('read', asker, async (opened) => {
        const { app } = opened.settings
        const start = startOf(opened.settings, { connection, ...named })
        const problem = choiceProblem(opened.settings, { connection, start: named.start, chosen })
        if (problem !== null) throw new CallFailure('not_sent', 'value_not_allowed', problem)
        const { system, input, needs } = await inName(opened, start, chosen, connection)
        await lookAtRights(system, needs, connection)
        return telling(system, { needs, more: start.about?.en }, async () => {
          const { request, code, answer = {}, prepare, open_end: isOpen = false } = start.ask
          const run: Run = { since: atSecond(since), until: atSecond(until, 1) }
          const given = await preparedFor(system, asker, prepare, { input: withCodes(start.codes, input), run }, {}, 'read', new Set())
          const listing: Listing = { request, answer: { ...answer, fields: withMade(answer.fields ?? start.fields, given.made ?? {}) }, output: { type: 'array', items: start.output }, codes: start.codes }
          const hasUntil = !isOpen && (prepare !== undefined || code !== undefined || referencesIn(request).some(([root, name]) => root === 'run' && name === 'until'))
          const { entries, at, more, remember }: Awaited<ReturnType<typeof listed>> & { remember?: JsonObject } = code === undefined
            ? await listed(system, listing, given, hasUntil ? MOST_HAPPENED : MOST_WITHOUT_UNTIL)
            : await listedByFunction({ system, app, action: { code, answer: listing.answer } }, asker, given, { own: {}, reading: listing }, hasUntil ? MOST_BY_FUNCTION : MOST_WITHOUT_UNTIL, start.ask.remembers ? { remembered } : {})
          const read = entries.map((entry) => entryFor(app, named.start, start, entry, system.name))
          const whole = read.filter((one) => one !== null)
          const wanted = whole.filter(({ output }) => isWanted(system.settings, { start, name: named.start, chosen }, output))
          const toldByItself = await renewed({ system, app, start, given, asker }, named.start, renew)
          found = { ok: true, system: app.name, entries: start.ask.remembers ? wanted : wanted.sort(inOrder), more, hasUntil, unread: read.length - whole.length, ...(start.ask.whole_minutes && { wholeMinutes: true }), ...(start.ask.behind && { behindMs: lengthOf(start.ask.behind) }), ...(toldByItself !== undefined && { toldByItself }), ...(remember !== undefined && { remember }) }
          return { kind: 'done', output: null, at: at.toISOString(), version: null, more, notes: [] }
        })
      }, signal))
      if (outcome.kind !== 'done') return { ok: false, code: outcome.code, message: outcome.message }
      return found!
    },

    kinds: (areaId, connection, forPerson, signal) => aboutFields({ areaId, connection, forPerson }, signal, (system, ask) => company.kinds(system.settings.app, { ask, settings: system.settings.fields })),
    fields: (areaId, connection, forPerson, kind, signal) => aboutFields({ areaId, connection, forPerson }, signal, (system, ask) => company.of(system.settings.app, { areaId, connection, forPerson }, kind, { ask, settings: system.settings.fields }, 'anew')),

    choices: (areaId, connection, forPerson, asked, signal) => toChoose({ areaId, connection, forPerson }, asked, signal),

    async reads(by, name, input, work, signal) {
      const outcome = await through('read', { ...by, timeoutMs: ACCOUNT_MS }, async (opened) => {
        const { app, allowed, only } = opened.settings
        const action = Object.hasOwn(app.actions, name) ? app.actions[name]! : null
        if (action === null || action.changes) throw new CallFailure('not_sent', 'no_action', `This version of the Runtime does not know "${name}" of ${app.name}.`)
        if (allowed.actions !== null && !allowed.actions.has(name)) throw new CallFailure('not_sent', 'action_not_allowed', `The settings of the connection "${by.connection}" do not allow "${name}".`)
        const { system, needs } = await inName(opened, action, input, by.connection)
        await lookAtRights(system, needs, by.connection)
        const mayRead = (values: JsonObject): void => {
          const problem = boundProblem(action, (Object.hasOwn(only, name) && only[name]) || {}, values, by.connection)
          if (problem !== null) throw new CallFailure('not_sent', 'value_not_allowed', problem)
        }
        await telling(system, { needs }, () => work({ ask: readsOnly(system, { input: {}, run: {} }), mayRead }))
        return { kind: 'done', output: null, at: now().toISOString(), version: null, more: false, notes: [] }
      }, signal)
      return outcome.kind === 'done' ? { ok: true } : { ok: false, code: outcome.code, message: outcome.message }
    },

    async account(areaId, connection, forPerson, signal, { withinMs = ACCOUNT_MS, asksForEach = false } = {}): Promise<AppAccount> {
      const outcome = await way.run('read', { areaId, connection, forPerson, timeoutMs: withinMs, isNeeded: true }, async (system) => {
        const done = { kind: 'done', at: now().toISOString(), version: null, more: false, notes: [] as string[] } as const
        const { app, sign_in, way: signsIn, acts_for = [] } = system.settings
        if (signsIn === 'service_account') return { ...done, output: await telling(system.as(inNameOf(system.settings, acts_for[0]!, [])), { needs: [] }, () => accountOfService(system, asksForEach)) }
        const isItself = isProgram(signsIn) && app.account.of_program === 'itself'
        // that it gets an access is all that a program can show
        if (isItself) await system.scope()
        const { client_id = '', signed } = isItself ? (sign_in as { oauth: { client_id: string; signed?: { subject?: string } } }).oauth : {}
        // a statement of the program can name the account as which it works
        const itself = signed?.subject ?? client_id
        const { name, id, at, granted } = isItself ? { name: itself, id: itself, at: now(), granted: null } : await whose(system)
        if (app.account.also) await asked(system, app.account.also, { input: {}, run: {} }, undefined, { isRead: true })
        // that an administrator over there has agreed to the other interface too shows only when it is asked for. One that does not take this way to sign in is
        // no reason to say that nothing works: each of its actions says so, and the test of the connection names them
        const needed = rightsNeeded(app, system.settings.allowed)
        const isTaken = (other: string) => system.settings.own_tokens?.[other] !== null
        for (const [other, { rights_begin: begin }] of Object.entries(app.own_tokens ?? {})) if (isTaken(other) && needed.some((right) => right.startsWith(begin))) await signedInAt(system, other).scope()
        const closed = asksForEach && app.acts_for ? await closedTo(system, acts_for.slice(0, MOST_ASKED_FOR)) : {}
        return { ...done, output: { name, id, granted: tellsRights(system.settings) ? await system.scope() : granted, ...closed }, at: at.toISOString() }
      }, signal)
      return outcome.kind === 'done' ? { ok: true, ...(outcome.output as Omit<Extract<AppAccount, { ok: true }>, 'ok'>) } : { ok: false, code: outcome.code, message: outcome.message }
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

/** Whether an entry has our mark, alone or among others. */
const isOurs = (entry: Json, mark: Place, run: Run): boolean => [valueAt(entry, mark, run)].flat().some((found) => found === run.attempt || found === run.uuid)

/** In place of the number of an account, for a system that knows none. */
export const NOBODY = 'nobody'
/** It is kept and shown on pages, and another system says what it is. */
const MOST_SIGNS_OF_NAME = 200

/** What a service says when an administrator has not entered the right for its service account. */
const LACKS_RIGHT = 'unauthorized_client'
/** A test asks for so many on the list of a service account. */
const MOST_ASKED_FOR = 100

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
/** What was written over there before, for a function of the catalogue. */
const byUs = (one: OwnWrite): AnsweredParts['ours'][number] => ({ attempt: one.attemptId ?? '', uuid: runOf({ ...one, expectVersion: null }).uuid ?? '', at: one.at, input: one.input, output: one.output })

/** What the terms of the system say about keeping this answer. */
function leavesOf({ settings: { app } }: OpenSystem<OpenApp>, action: ActionDescription): { leaves?: LeavesRecord } {
  const leaves = leavesRecord(app, action)
  return leaves ? { leaves: { system: app.name, ...leaves } } : {}
}
const needsAnswer = (output: DataSchema): boolean => output.type === 'object' && (output.required?.length ?? 0) > 0

/** The rights of a key, where the system tells them with the account. */
function toldOfKey({ sign_in: { key } }: AppDescription, answer: Json): string | null {
  if (typeof key?.rights !== 'object') return null
  const told = valueAt(answer, key.rights.told_at)
  return Array.isArray(told) ? told.filter((one) => typeof one === 'string').join(' ') : null
}

/** Whether the service that gave the access says what it may do. A key does so only when it is asked for the account. */
function tellsRights({ app, sign_in, way }: OpenApp): boolean {
  if (typeof sign_in !== 'object' || way === 'service_account') return false
  // what came with a consent is kept beside its tokens
  if ('person' in sign_in || 'area' in sign_in) return true
  return 'oauth' in sign_in && (sign_in.oauth.signed ? app.sign_in.certificate : app.sign_in.program)?.told_in !== 'nowhere'
}

/** Which right is missing, and where somebody gives it. */
function rightWords({ app, way }: OpenApp, rights: readonly string[]): string {
  const rightOf = (name: string) => app.rights[name] ?? Object.values(app.rights).find(({ of_program }) => of_program === name)
  const names = rights.map((right) => `"${rightOf(right)?.title.en ?? right}" (${right})`)
  const letIn = [...new Set(rights.flatMap((right) => rightOf(right)?.by_vendor ?? []))]
  const page = way === 'service_account' ? app.sign_in.service_account!.page : app.rights_page
  return `${names.length === 0 ? '' : ` It needs the ${names.length === 1 ? 'right' : 'rights'} ${names.join(' and ')}.`} An administrator of ${app.name} gives it here: ${page}${letIn.length === 0 ? '' : `. ${app.name} has to let your app in before that: ${letIn.join(' and ')}`}`
}

/** When the system says that the account may not do this, the person who reads it has to know which right to ask for. */
async function telling<T>({ settings }: System, { needs, more }: { needs: readonly string[]; more?: string | undefined }, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (settings.way === 'service_account' && error instanceof TokenRefused) throw ofServiceAccount(settings, error, needs)
    if (!(error instanceof CallFailure) || error.code !== 'not_allowed' || error instanceof NoRightHelps) throw error
    throw new CallFailure(error.kind, error.code, `${error.message}${more ? ` ${more}` : ''}${rightWords(settings, needs)}`, error.mayPass, error.waitMs)
  }
}

/** No sign-in helps a service account: its key, its rights or the list of people are what somebody has to look at. */
function ofServiceAccount(settings: OpenApp, { word, code }: TokenRefused, rights: readonly string[]): CallFailure {
  const { sign_in } = settings as { sign_in: { oauth: { signed: { subject: string } } } }
  const person = sign_in.oauth.signed.subject
  if (word === LACKS_RIGHT) return new CallFailure('not_sent', 'right_missing', `The service account of this connection may not do this in ${settings.app.name}.${rightWords(settings, rights)}`)
  return new CallFailure('not_sent', code, `${settings.app.name} gives the service account of this connection no access in the name of "${person}"${word === null ? '' : ` (${word})`}. ${word === 'invalid_grant' ? 'There may be no such person or mailbox any more, or its key was taken back.' : 'An administrator can see there whether it was turned off.'}`)
}

/** As it happened. */
const inOrder = (a: AppEntry, b: AppEntry): number => a.at.getTime() - b.at.getTime() || (a.name < b.name ? -1 : 1)

/** Systems take a time without parts of a second. `more`: to the end of this second. */
const atSecond = (time: Date, more = 0): string => new Date((Math.floor(time.getTime() / 1000) + more) * 1000).toISOString().replace('.000Z', 'Z')

/** See `HeardAnswer`. Everything of a system with GraphQL goes to one address, so the first thing that is asked for stands behind it. */
function lineOf({ method, at = 'api', path, body }: AppRequest, input: JsonObject): string {
  const text = [(body as JsonObject | undefined)?.query, input.query].find((one) => typeof one === 'string' && one.includes('{') && !one.startsWith('${'))
  const field = typeof text === 'string' ? /\{\s*(?:\w+\s*:\s*)?(\w+)/.exec(text)?.[1] : undefined
  return `${method}${at === 'api' ? '' : ` @${at}`} ${path.replaceAll('${', '{')}${/graphql/i.test(path) && field !== undefined ? ` ${field}` : ''}`
}

const both = (a: PageAsk, b: PageAsk): PageAsk => ({ ...((a.query ?? b.query) && { query: { ...a.query, ...b.query } }), ...((a.body ?? b.body) && { body: { ...a.body, ...b.body } }) })

const isMoved = (status: number): boolean => status >= 300 && status < 400

const headersOf = (own: Record<string, string>): Headers => new Headers({ 'user-agent': 'Nexgile-Agents', ...own })

/** An address as the system names it: a full one or a path, and never one at another host. */
function linkIn({ settings: { hosts, made_up }, name }: System, { at = 'api' }: AppRequest, link: string, what = 'the next page of the list'): string {
  const { url, real } = hosts[at]!
  // a store with many hosts: https://*.example.com. Some systems also name the one without anything before it
  if (real.startsWith('https://*.')) {
    // the made-up copy names its own hosts, with the one of the system as the first part of the path
    const said = made_up !== undefined && link.startsWith(`${made_up}/`) ? `https://${link.slice(made_up.length + 1)}` : link
    const to = URL.canParse(said) ? new URL(said) : null
    if (to && to.origin.startsWith('https://') && to.port === '' && to.username === '' && to.password === '' && to.hash === '' && `.${to.hostname}`.endsWith(real.slice('https://*'.length))) return placed(to.href, made_up)
    throw elsewhere(name, what)
  }
  const path = link.startsWith('/') && !link.startsWith('//') ? link : link.startsWith(`${real}/`) ? link.slice(real.length) : null
  const full = path === null ? link : url + path
  try {
    if (URL.canParse(full)) return checked(full, url)
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
  }
  throw elsewhere(name, what)
}
const elsewhere = (name: string, what: string): CallFailure => new CallFailure('refused', 'redirected', `${name} says that ${what} is at another address, which does not belong to it. It was not called.`)

/** What a function sends as it is. A file in it is read while it leaves. */
function goingOut(data: NonNullable<AskHow['bytes']>['data']): Uint8Array | FileBody {
  if (data instanceof Uint8Array) return data
  const pieces = Array.isArray(data) ? (data as ReadonlyArray<Uint8Array | AppFile>) : [data as AppFile]
  return new FileBody(pieces.map((one) => (one instanceof Uint8Array ? one : { file: one, as: 'bytes' })))
}

/** An answer that is a file, whatever stands in it. One that the function only hands on goes into the case part by part when it is large. */
async function fileIn({ headers, body }: Response, most: number, system: string, goesOn: AskHow['goesOn'], { takeFile, mostOfAFile = USUAL_MOST_OF_AN_AREA }: Pick<ToolCall, 'takeFile' | 'mostOfAFile'> = {}): Promise<FileThere> {
  const said = { name: nameIn(headers.get('content-disposition')), type: headers.get('content-type')?.split(';')[0]!.trim() || null }
  if (!goesOn) return { ...said, bytes: await bytesOf(body, { maxBytes: most, system }) }
  const { name, type = said.type } = goesOn({ ...said, headerOf: (one) => headers.get(one) })
  const length = headers.has('content-encoding') ? null : headers.get('content-length')
  const arrived = body && (await arriving({ name: nameOfCame(name), mediaType: typeOfCame(name, type), size: length === null ? null : Number(length), bytes: body as unknown as AsyncIterable<Uint8Array> }, { most: Math.min(most, mostOfAFile), system, ...(takeFile && { takeFile }) }))
  if (!arrived) return { name, type, bytes: new Uint8Array(), size: 0 }
  return { name, type, size: arrived.size, ...('taken' in arrived.file ? { bytes: new Uint8Array(), taken: arrived.file.taken } : { bytes: arrived.file.bytes }) }
}
