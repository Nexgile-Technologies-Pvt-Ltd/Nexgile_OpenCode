/**
 * The addresses of an area for the people who look after them (FLW-2, #2063): what arrived, the secret with its Renew, "Take again" and "Send an example".
 * How a sender signs and which value comes from where is a setting of the area, `eventAddresses.<name>`. docs/agents/event-addresses.md is the page.
 */
import { randomBytes } from 'node:crypto'
import type { AgentPackage, ObjectData } from '@nexgile/agent-spec/schema'
import { choicesOfStart, choicesToSee, type ChoicesToSee, type ConnectionChoices } from '../connection-choices/index.ts'
import type { Clock, ContentChecks, Json, JsonObject } from '../contracts/index.ts'
import { CannotDecrypt, type RuntimeKeys } from '../record/case-keys.ts'
import { addAreaEvent } from '../record/index.ts'
import { openSecret, sealSecret, SecretUnreadable } from '../secrets/index.ts'
import {
  type AreaActor, type AreaTx, countEventArrivals, endOldEventSecret, type EventArrivalToSee, type EventCounts, type EventOutcome, type EventSecretRow, forgetHiddenValues, getEventArrival, getEventMessage, holdArea, holdEventAddresses, holdSettings,
  listEventAddresses, listEventArrivals, listEventSecrets, listEventSecretTimes, listReleasesInUse, nextEventSecret, putEventSecret, type Store, type TriggerRow,
} from '../store/index.ts'
import { addressPartOf, followAreaAddress, isOwn, whyNotByEvent } from '../triggers/rows.ts'
import { type AddressDoor, addressOf, type EventAnswer, type EventResultOfOne, type NamedSecretOf } from './door.ts'
import { exampleOf, isBareSecret, type Message, needsCertificate, secretOfForm, wrongSecret } from './forms.ts'
import { isOwnAddress, keyOfAddress, placeOfAddress } from './key.ts'
import { type KeptMessage, messageOf, openMessage } from './kept.ts'
import { type MadeUpMessage, madeUpMessage } from './example.ts'
import { type AddressProblem, type EventLook, lookAtMessage, problemsOfChoice, problemsOfSetting } from './look.ts'
import { readMessage, typeOfText } from './message.ts'
import { readPlace } from './place.ts'
import { type EventAddress, type EventAddresses, MOST_KEEP_DAYS, OLD_SECRET_MS, type Sign } from './setting.ts'

/** Of one address, that hold at the same time. */
const MOST_SECRETS = 10
const DAY_MS = 24 * 3_600_000

export interface AddressDeskOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  releases: { load(areaId: string, releaseDigest: string): Promise<AgentPackage | null> }
  door: Pick<AddressDoor, 'take' | 'again'>
  content: ContentChecks
  keys: RuntimeKeys
  /** Whether the settings file names a secret for the events of a start. */
  hasSecretInFile(areaId: string, trigger: string): boolean
  /** As the door has it. */
  namedSecret?: NamedSecretOf
  /** What the area has several of under one name (TOL-2). Left out: nothing. */
  choices?(areaId: string): ConnectionChoices
}

/** `off`: the area says nothing about it, so it takes only what its package says. `no_secret`: it refuses everything until it has one. `gone`: no active release has its workflow any more. */
export type AddressState = 'on' | 'no_secret' | 'gone'

export interface SecretToSee extends Omit<EventSecretRow, 'ciphertext' | 'keyId'> {
  /** The last event that was right came with this one. */
  isUsed: boolean
}

export interface AddressToSee {
  /** The start, as in `runs`: `refunds.refund.order-returned`. */
  id: string
  /** Of its setting: `eventAddresses.<name>`. */
  name: string
  title: string | null
  /** The area has made it. The others come with a package. */
  isOwn: boolean
  /** What the area says about it. Null: it is as its package says. */
  value: EventAddress | null
  /** How the package lets a sender show who it is. Null: the area has made the address, or no active release has it. */
  proof: 'signature' | 'access_key' | null
  package: string
  workflow: string
  workflowTitle: string | null
  packageTitle: string | null
  version: string | null
  state: AddressState
  /** A value that every run of the workflow needs, and that nobody takes out of the message, for example since a new release. So every event is refused. */
  lacks: string | null
  /** A connection of which the area has several and that neither this address nor the area says: every event is refused. */
  lacksChoice: string | null
  secret: { /** Who makes it. */ madeBy: 'here' | 'there' | 'none'; /** The newest first. */ all: SecretToSee[]; /** The settings file names one too. */ inFile: boolean; /** The secret of the area that it uses in place of one of its own. */ named: string | null }
  /** Of the last 24 hours. */
  came: number
  failed: number
  last: EventCounts['last']
}

export interface WorkflowForEvents {
  package: string
  packageTitle: string
  version: string
  workflow: string
  title: string
  description: string | null
  input: ObjectData
  /** What an address of it can say, where the area has several connections under one name. */
  connections: ChoicesToSee[]
  whyNot: 'needs_person' | null
}

/** A message as people see it: what the area hides is hidden. */
export interface MessageToSee {
  /** The reader may not see values: in place of each one stands what kind it is, "text" or "number". It is enough to say which value goes where. */
  isShape: boolean
  type: string | null
  size: number
  headers: Record<string, string>
  /** What stood in it, as JSON. Null: nobody could read it, and then `text` has what came. */
  body: Json
  text: string | null
  /** The rules of the area hide something in it. */
  isHidden: boolean
}
/** Why there is no message to see. */
export type NoMessage = 'not_kept' | 'over' | 'no_key'
export interface ArrivalToSee {
  arrival: EventArrivalToSee
  message: MessageToSee | null
  whyNoMessage: NoMessage | null
  /** It can be read once more. */
  canAgain: boolean
  /** So many days a message of its address is kept. */
  keepDays: number
}

export type AddressActor = { kind: 'person' | 'access_key'; id: string }
const nameOfActor = ({ kind, id }: AddressActor): string => (kind === 'person' ? id : `key:${id}`)
export type SecretChange =
  | { kind: 'done'; /** It is said once. Null: whoever entered it knows it. */ secret: string | null; address: AddressToSee }
  | { kind: 'not_there' | 'no_secret_here' | 'made_there' | 'named' | 'too_many' | 'too_short' | 'too_long' | 'same' }

interface ActivePackage {
  pkg: AgentPackage | null
  version: string
}

export class AddressDesk {
  constructor(private readonly options: AddressDeskOptions) {}

  /** All of the area. */
  async list(areaId: string, id?: string): Promise<AddressToSee[]> {
    const { store, clock, hasSecretInFile } = this.options
    const now = clock.now()
    const { rows, secrets, counts } = await store.inArea(areaId, async (tx) => {
      const rows = await listEventAddresses(tx, id)
      return { rows, secrets: await listEventSecretTimes(tx, now), counts: await countEventArrivals(tx, rows.map((row) => row.id), new Date(now.getTime() - DAY_MS)) }
    }, 'event_addresses.list')
    const packages = await this.packages(areaId)
    return rows.map((row) => toSee(row, packages.get(row.package), secrets.filter(({ triggerId }) => triggerId === row.id), counts.get(row.id)!, hasSecretInFile(areaId, row.id), this.options.choices?.(areaId)))
  }

  async one(areaId: string, id: string): Promise<AddressToSee | null> {
    return (await this.list(areaId, id))[0] ?? null
  }

  async workflows(areaId: string, only?: string): Promise<WorkflowForEvents[]> {
    const all = [...(await this.packages(areaId, only))].flatMap(([name, { pkg, version }]) =>
      Object.values(pkg?.workflows ?? {}).filter(({ id }) => whyNotByEvent(pkg!, id) !== 'no_such_workflow').map((workflow): WorkflowForEvents => ({
        package: name, packageTitle: pkg!.manifest.title, version, workflow: workflow.id, title: workflow.title, description: workflow.description ?? null, input: workflow.input,
        connections: choicesToSee(choicesOfStart(this.options.choices?.(areaId) ?? {}, pkg!, { part: 'workflows', id: workflow.id }), 'area'),
        whyNot: whyNotByEvent(pkg!, workflow.id) as WorkflowForEvents['whyNot'],
      })),
    )
    return all.toSorted((a, b) => a.title.localeCompare(b.title) || a.package.localeCompare(b.package))
  }

  /** That of an address. Null: no active release has it. */
  async workflow(areaId: string, { package: name, workflow }: Pick<AddressToSee, 'package' | 'workflow'>): Promise<WorkflowForEvents | null> {
    return (await this.workflows(areaId, name)).find((one) => one.workflow === workflow) ?? null
  }

  // --- The setting --------------------------------------------------------------------------------------------------------------------------

  /** What would come of this value, and of a message with it. Its values are as they came: `hide` is for whoever shows them. */
  async look(areaId: string, name: string, value: EventAddress, message?: { arrivalId: string } | { text: string }): Promise<{ problems: AddressProblem[]; events: EventLook[] | null; noMessage: NoMessage | 'not_there' | 'not_read' | null }> {
    const place = placeOfAddress(name)
    const pkg = (await this.packages(areaId, place.package)).get(place.package)?.pkg ?? null
    const problems = problemsOfSetting(pkg, name, value, this.options.choices?.(areaId))
    const isUsable = pkg !== null && !problems.some(({ path }) => path.length === 0)
    if (!message || !isUsable) return { problems, events: null, noMessage: null }
    if ('text' in message) {
      const read = readMessage(typeOfText(message.text), Buffer.from(message.text))
      return read.ok ? { problems, noMessage: null, events: lookAtMessage(pkg, name, value, null, read.body) } : { problems, events: null, noMessage: 'not_read' }
    }
    const found = await this.kept(areaId, place.id, message.arrivalId)
    if (typeof found === 'string') return { problems, events: null, noMessage: found }
    const body = bodyOf(found.kept)
    if (body === undefined) return { problems, events: null, noMessage: 'not_read' }
    const events = lookAtMessage(pkg, name, value, messageOf(found.kept), body)
    return { problems, noMessage: null, events: events.length > 1 ? events.slice(found.arrival.part - 1, found.arrival.part) : events }
  }

  /** What somebody can send to try this value. Null: no active release has its workflow. */
  async madeUp(areaId: string, name: string, value: EventAddress): Promise<MadeUpMessage | null> {
    const { package: from } = placeOfAddress(name)
    const pkg = (await this.packages(areaId, from)).get(from)?.pkg
    return pkg ? madeUpMessage(pkg, name, value) : null
  }

  /** What stands in the way of a setting, for whoever saves it. */
  async problems(areaId: string, name: string, value: EventAddress): Promise<AddressProblem[]> {
    const { package: from } = placeOfAddress(name)
    return problemsOfSetting((await this.packages(areaId, from)).get(from)?.pkg ?? null, name, value, this.options.choices?.(areaId))
  }

  /** Brings what the settings of the area say to the door, as `ScheduleDesk.follow` does for the clock. `keepsSecrets`: the part of the area rests, and its addresses come again as they were. */
  async follow(areaId: string, wanted: EventAddresses, { number, leave = [], keepsSecrets = false }: { number: number; leave?: readonly string[]; keepsSecrets?: boolean }): Promise<number | null> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const place = await holdSettings(tx)
      if (!place) return 0
      if (place.next !== number + 1) return null
      const rows = (await holdEventAddresses(tx, 'all')).filter(({ byArea }) => byArea !== null)
      const now = clock.now()
      let changed = 0
      for (const row of rows) if (!Object.hasOwn(wanted, keyOfAddress(row.id)) && !leave.includes(keyOfAddress(row.id))) changed += Number(await followAreaAddress(tx, row, null, now, { keepsSecrets }))
      for (const [name, value] of Object.entries(wanted)) changed += Number(await followAreaAddress(tx, placeOfAddress(name), value, now))
      return changed
    }, 'event_addresses.follow')
  }

  // --- The secret ---------------------------------------------------------------------------------------------------------------------------

  /** A new secret. `value`: one that the other system has made. The one of before holds too for a day, or `endsOld` from now on not any more. */
  async putSecret(areaId: string, id: string, by: AddressActor, { value, endsOld = false }: { value?: string; endsOld?: boolean } = {}): Promise<SecretChange> {
    const { store, clock, keys } = this.options
    const now = clock.now()
    const done = await store.inArea(areaId, async (tx): Promise<{ secret: string | null } | Exclude<SecretChange['kind'], 'done'>> => {
      // the area first, as whoever brings its settings here does: otherwise the two wait for each other
      await holdArea(tx)
      const [row] = await holdEventAddresses(tx, { id })
      const held = row && !(row.goneAt && !row.byArea) ? addressOf(row) : null
      if (!held) return 'not_there'
      const { sign } = held.address
      const madeBy = secretOfForm(sign)
      if (madeBy === 'none' || held.takesKey) return 'no_secret_here'
      if (held.address.secret) return 'named'
      if (value === undefined && madeBy === 'there') return 'made_there'
      const wrong = value === undefined ? null : wrongSecret(value, sign)
      if (wrong) return wrong
      const all = await listEventSecrets(tx, id, now)
      if (all.length >= MOST_SECRETS && !endsOld) return 'too_many'
      const secret = value ?? newSecret(sign)
      // whoever enters the same one again would end it in a day
      if (value !== undefined && all.some((one) => one.goodUntil === null && this.opened(areaId, id, one) === value)) return 'same'
      const number = await nextEventSecret(tx, id)
      await putEventSecret(tx, id, { number, madeHere: value === undefined, madeAt: now, madeBy: nameOfActor(by), ...sealSecret(keys, ['event_secret', areaId, id, String(number)], secret) }, { oldUntil: endsOld ? now : new Date(now.getTime() + OLD_SECRET_MS) })
      if (endsOld) await endOldEventSecret(tx, id, now)
      await this.note(tx, 'event_address.secret_made', by, { address: id, number, madeHere: value === undefined, endsOld })
      return { secret: value === undefined ? secret : null }
    }, 'event_addresses.secret')
    if (typeof done === 'string') return { kind: done }
    return { kind: 'done', secret: done.secret, address: (await this.one(areaId, id))! }
  }

  /** The secret of its own that holds, for whoever makes a named one out of it. Null: there is none, or no address with this name. */
  async ownSecret(areaId: string, name: string): Promise<{ value: string; by: string; at: Date } | null> {
    const address = (await this.list(areaId)).find((one) => one.name === name)
    if (!address) return null
    const [newest] = await this.options.store.inArea(areaId, (tx) => listEventSecrets(tx, address.id, this.options.clock.now()), 'event_addresses.own_secret')
    return newest && newest.goodUntil === null ? { value: this.opened(areaId, address.id, newest), by: newest.madeBy, at: newest.madeAt } : null
  }

  /** Only the newest secret holds from now on. */
  async endOldSecrets(areaId: string, id: string, by: AddressActor): Promise<AddressToSee | null> {
    const { store, clock } = this.options
    const isThere = await store.inArea(areaId, async (tx) => {
      // the area first, as whoever brings its settings here does: otherwise the two wait for each other
      await holdArea(tx)
      const [row] = await holdEventAddresses(tx, { id })
      if (!row) return false
      if (await endOldEventSecret(tx, id, clock.now())) await this.note(tx, 'event_address.old_secret_ended', by, { address: id })
      return true
    }, 'event_addresses.secret')
    return isThere ? this.one(areaId, id) : null
  }

  // --- What arrived -------------------------------------------------------------------------------------------------------------------------

  /** Null: there is no such address. */
  arrivals(areaId: string, id: string, page: { outcomes?: readonly EventOutcome[]; find?: string; after?: { at: Date; id: string }; limit?: number }): Promise<EventArrivalToSee[] | null> {
    return this.options.store.inArea(areaId, async (tx) => ((await listEventAddresses(tx, id)).length === 0 ? null : listEventArrivals(tx, id, page)), 'event_addresses.arrivals')
  }

  /** One line with its message. `seesValues`: whoever may not sees only what kind each one is. */
  async arrival(areaId: string, id: string, arrivalId: string, { seesValues }: { seesValues: boolean }): Promise<ArrivalToSee | null> {
    const found = await this.kept(areaId, id, arrivalId)
    if (found === 'not_there') return null
    if (typeof found === 'string') {
      const arrival = (await this.options.store.inArea(areaId, (tx) => getEventArrival(tx, id, arrivalId), 'event_addresses.arrival'))!
      return { arrival, message: null, whyNoMessage: found, canAgain: false, keepDays: this.daysOf(arrival.triggerId === id ? await this.rowOf(areaId, id) : null) }
    }
    const { arrival, kept, row } = found
    const held = addressOf(row)
    const canAgain = held !== null && row.goneAt === null && (kept.body !== undefined || kept.accessKey !== undefined || !(held.takesKey || isBareSecret(held.address.sign)))
    return { arrival, message: seesValues ? await this.shown(areaId, arrival, kept) : shapeOf(arrival, kept), whyNoMessage: null, canAgain, keepDays: this.daysOf(row) }
  }

  /** The values of an event as people may see them. */
  async hide<T extends Json>(areaId: string, about: string, value: T): Promise<{ value: T; isHidden: boolean }> {
    const { content, store } = this.options
    const caseId = `event ${about}`
    const checked = await content.check({ areaId, caseId, place: 'input', value, onlyHere: true })
    // it is shown and forgotten: these signs are no signs of a case
    if (checked.found.length > 0) await store.inArea(areaId, (tx) => forgetHiddenValues(tx, caseId), 'event_addresses.forget')
    return { value: checked.value as Json as T, isHidden: checked.found.length > 0 }
  }

  /** The message of a line is read once more, with the settings of now. */
  async again(areaId: string, id: string, arrivalId: string, by: AddressActor): Promise<EventResultOfOne | 'not_there' | 'not_proven' | NoMessage> {
    const found = await this.kept(areaId, id, arrivalId)
    if (typeof found === 'string') return found
    const { row, arrival, kept } = found
    if (addressOf(row) === null) return 'not_there'
    const result = await this.options.door.again({ areaId, row, arrival, kept, by: nameOfActor(by) })
    const done = typeof result === 'string' ? { outcome: result } : { outcome: result.outcome, ...(result.runId !== null && { run: result.runId }) }
    await this.options.store.inArea(areaId, (tx) => this.note(tx, 'event_address.taken_again', by, { address: id, arrival: arrivalId, ...done }), 'event_addresses.note')
    return result
  }

  /** A message as the other system would send it, signed with the secret of now, through the same door. `id`: the same one twice is the same event. */
  async example(areaId: string, id: string, by: AddressActor, { event, body, contentType, id: eventId }: { event: string; body: string; contentType: string; id: string }): Promise<EventAnswer | 'not_there' | 'no_secret'> {
    const { store, clock, door } = this.options
    const now = clock.now()
    const [row, secrets] = await store.inArea(areaId, async (tx) => [(await listEventAddresses(tx, id))[0], await listEventSecrets(tx, id, now)] as const, 'event_addresses.example')
    const held = row && addressOf(row)
    if (!held) return 'not_there'
    const { address: { sign, event: nameAt, id: idAt }, takesKey } = held
    const places = [[nameAt, event], [idAt, eventId]].flatMap(([at, value]) => {
      const place = at === undefined ? null : readPlace(at)
      return place?.of === 'headers' ? [[place.name, value!] as const] : []
    })
    const example = { event, body, contentType, id: eventId, headers: { ...Object.fromEntries(places), ...(takesKey && { 'webhook-id': eventId }) } }
    const needsNoProof = takesKey || needsCertificate(sign)
    let message: Message
    let headers: Record<string, string>
    if (needsNoProof) {
      headers = { ...example.headers, 'content-type': contentType }
      message = { headerOf: (name) => headers[name.toLowerCase()] ?? null, query: {}, bytes: Buffer.from(body), certificate: null }
    } else {
      const newest = secrets.find(({ goodUntil }) => goodUntil === null)
      const { secret } = held.address
      const value = secret ? await this.namedOne(areaId, id, secret.named) : newest ? this.opened(areaId, id, newest) : null
      if (value === null) return 'no_secret'
      const sent = exampleOf(sign, value, example, now)!
      ;({ headers } = sent)
      message = { headerOf: (name) => headers[name.toLowerCase()] ?? null, query: sent.query, bytes: Buffer.from(sent.body), certificate: null }
    }
    const answer = await door.take({ areaId, trigger: id, message, headers: Object.entries(headers), by: nameOfActor(by), isExample: true, needsNoProof })
    if (answer === null) return 'not_there'
    const first = answer.kind === 'taken' ? answer.events[0] : undefined
    await store.inArea(areaId, (tx) => this.note(tx, 'event_address.example_sent', by, { address: id, outcome: first?.outcome ?? answer.kind, ...(first?.runId != null && { run: first.runId }) }), 'event_addresses.note')
    return answer
  }

  // ------------------------------------------------------------------------------------------------------------------------------------------

  /** Null: nobody can read it, and the operators have heard why. */
  private async namedOne(areaId: string, id: string, secret: string): Promise<string | null> {
    try {
      return (await this.options.namedSecret?.(areaId, id, secret))?.[0] ?? null
    } catch (error) {
      if (error instanceof SecretUnreadable) return null
      throw error
    }
  }

  private opened(areaId: string, id: string, { number, ciphertext, keyId }: EventSecretRow): string {
    return openSecret(this.options.keys, ['event_secret', areaId, id, String(number)], { ciphertext, keyId })
  }

  private async kept(areaId: string, id: string, arrivalId: string): Promise<{ row: TriggerRow; arrival: EventArrivalToSee; kept: KeptMessage } | 'not_there' | NoMessage> {
    const { store, keys } = this.options
    const found = await store.inArea(areaId, async (tx) => {
      const [row] = await listEventAddresses(tx, id)
      const arrival = row ? await getEventArrival(tx, id, arrivalId) : null
      return row && arrival ? { row, arrival, message: arrival.messageId === null ? null : await getEventMessage(tx, arrival.messageId) } : null
    }, 'event_addresses.arrival')
    if (!found) return 'not_there'
    const { row, arrival, message } = found
    if (!message) return this.isOver(row, arrival) ? 'over' : 'not_kept'
    try {
      return { row, arrival, kept: openMessage(keys, areaId, message) }
    } catch (error) {
      if (error instanceof SecretUnreadable || error instanceof CannotDecrypt) return 'no_key'
      throw error
    }
  }

  private rowOf = async (areaId: string, id: string): Promise<TriggerRow | null> => (await this.options.store.inArea(areaId, (tx) => listEventAddresses(tx, id), 'event_addresses.arrival'))[0] ?? null
  private daysOf = (row: TriggerRow | null): number => (row && addressPartOf(row)?.keepDays) ?? MOST_KEEP_DAYS

  private isOver(row: TriggerRow, arrival: EventArrivalToSee): boolean {
    const days = this.daysOf(row)
    return days > 0 && this.options.clock.now().getTime() - arrival.at.getTime() >= days * DAY_MS
  }

  private async shown(areaId: string, { messageId, size }: EventArrivalToSee, { headers, type, body, text }: KeptMessage): Promise<MessageToSee> {
    const { value, isHidden } = await this.hide<Json>(areaId, messageId!, [headers, body ?? null, text ?? null])
    const [shownHeaders, shownBody, shownText] = value as [Record<string, string>, Json, string | null]
    return { isShape: false, type, size: size ?? 0, headers: shownHeaders, body: shownBody, text: shownText, isHidden }
  }

  private async note(tx: AreaTx, type: string, actor: AreaActor, details: JsonObject): Promise<void> {
    await addAreaEvent(tx, this.options.clock, { type, v: 1, actor, details })
  }

  private async packages(areaId: string, only?: string): Promise<Map<string, ActivePackage>> {
    const { store, releases } = this.options
    const active = (await store.inArea(areaId, listReleasesInUse, 'event_addresses.packages')).filter((one) => one.isActive && (only === undefined || one.package === only))
    return new Map(await Promise.all(active.map(async ({ package: name, version, digest }): Promise<[string, ActivePackage]> => [name, { pkg: await releases.load(areaId, digest), version }])))
  }
}

/** Of something that has the name of a customer, nobody can say in a setting where it stands. */
const NAME = /^@?[A-Za-z_$][\w$.:-]{0,99}(?:@odata\.[\w.]+)?$/
/** The names in a value, and of each value only what kind it is. */
export function kindsIn(value: Json): Json {
  if (value === null) return null
  if (Array.isArray(value)) return value.map(kindsIn)
  if (typeof value !== 'object') return typeof value === 'string' ? 'text' : typeof value === 'number' ? 'number' : 'true or false'
  return Object.fromEntries(Object.entries(value).map(([name, one], index) => [NAME.test(name) ? name : `… ${index + 1}`, kindsIn(one)]))
}
const shapeOf = ({ size }: EventArrivalToSee, kept: KeptMessage): MessageToSee => ({
  isShape: true, type: kept.type, size: size ?? 0, headers: kindsIn(kept.headers) as Record<string, string>, body: kindsIn(bodyOf(kept) ?? null), text: null, isHidden: false,
})

/** What a message says, also when nobody could prove it. Undefined: it cannot be read. */
export function bodyOf(kept: KeptMessage): Json | undefined {
  if (kept.body !== undefined) return kept.body
  const read = readMessage(kept.type, Buffer.from(kept.text ?? '', 'utf8'))
  return read.ok ? read.body : undefined
}

/** Standard Webhooks and those that use its libraries want this form. For everybody else it is a text without signs that a form or a header would change. */
const newSecret = (sign: Sign): string => (sign.form === 'standard' ? `whsec_${randomBytes(32).toString('base64')}` : randomBytes(32).toString('base64url'))
function toSee(row: TriggerRow, active: ActivePackage | undefined, secrets: ReadonlyArray<Omit<EventSecretRow, 'ciphertext' | 'keyId'>>, { last, came, failed, lastSecret }: EventCounts, inFile: boolean, choices: ConnectionChoices = {}): AddressToSee {
  const value = addressPartOf(row)
  const pkg = active?.pkg
  const workflow = pkg && Object.hasOwn(pkg.workflows, row.workflow) ? pkg.workflows[row.workflow]! : null
  const proof = isOwnAddress(keyOfAddress(row.id)) || row.goneAt ? null : row.settings.proof === 'access_key' ? 'access_key' : 'signature'
  const madeBy = value ? secretOfForm(value.sign) : proof === 'access_key' ? 'none' : 'here'
  const title = value?.title ?? (typeof row.settings.title === 'string' ? row.settings.title : null)
  const input = value?.input
  const named = value?.secret?.named ?? null
  return {
    lacks: (input && workflow?.input.required?.find((name) => !Object.hasOwn(input, name))) ?? null,
    lacksChoice: (pkg && workflow && problemsOfChoice(pkg, value ?? {}, row, choices).map(({ path }) => String(path[1]))[0]) ?? null,
    id: row.id, name: keyOfAddress(row.id), title, isOwn: isOwn(row), value, proof, package: row.package, workflow: row.workflow,
    workflowTitle: workflow?.title ?? null, packageTitle: pkg?.manifest.title ?? null, version: active?.version ?? null,
    state: row.goneAt ? 'gone' : madeBy !== 'none' && named === null && secrets.length === 0 && !inFile ? 'no_secret' : 'on',
    secret: { madeBy, inFile, named, all: secrets.map(({ number, madeHere, madeAt, madeBy, goodUntil }) => ({ number, madeHere, madeAt, madeBy, goodUntil, isUsed: number === lastSecret })) },
    came, failed, last,
  }
}
