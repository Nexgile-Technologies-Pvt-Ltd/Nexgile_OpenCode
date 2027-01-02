/**
 * Where the events come in whose address the area has set up (FLW-2, #2063). Nothing of a message is believed before its sender has shown who it is.
 * Then the area says which events are taken and what of them the run gets. Every event gets the same checks, limits and record as a run that somebody
 * starts by hand, because it goes the same way (`Starts`), and every answer is a line that people can read.
 */
import type { Clock, Json } from '../contracts/index.ts'
import type { HidesInName, HoldsNotKept } from '../content-checks/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { openSecret, SecretUnreadable } from '../secrets/index.ts'
import { addEventArrival, addEventMessage, type AreaTx, countEventArrival, type EventArrivalRow, type EventMessageRow, type EventOutcome, getTrigger, listEventSecrets, madeSaveable, sha256, type Store, type TriggerRow } from '../store/index.ts'
import { addressPartOf, isOwn, nameInFile } from '../triggers/rows.ts'
import { type NotProvenWord, RefusedEvents } from '../triggers/event-door.ts'
import type { StartRefusal, StartRefused, StartResult } from '../triggers/types.ts'
import type { Starts } from '../triggers/starts.ts'
import { challengeIn, eventsIn, type FoundEvent, isBareSecret, isTaken, type Message, proofOf, questionOf } from './forms.ts'
import { choicesOfEvent, inputOf, placeOfField } from './input.ts'
import { headersToKeep, type KeptMessage, messageOf, sealMessage } from './kept.ts'
import { type NotRead, readMessage } from './message.ts'
import { PerMinute } from './per-minute.ts'
import { DEFAULT_PER_MINUTE, type EventAddress, MOST_KEEP_DAYS, type Sign } from './setting.ts'

/** Whoever does not show who they are is heard so often in a minute. One who does is heard all the same. */
export const MOST_WRONG_PER_MINUTE = 20
/** So many messages that were not proven are kept in an hour, for the one who looks why. Anybody can send them. */
const MOST_WRONG_KEPT = 30
const LONGEST_WRONG = 16 * 1024
/** The parts of one message that are worked on at the same time. */
const AT_ONCE = 5
const MOST_PARTS = 1_000

/** What came to an address, with all of its headers. */
export interface Arrived {
  areaId: string
  /** `refunds.refund.order-returned` */
  trigger: string
  message: Message
  headers: Iterable<[string, string]>
  /** The access key of the area that came with it, for a start whose package asks for one. Rejects when it is none. */
  accessKey?(): Promise<{ id: string } | null>
  /** Somebody of the area sends an example, or has a message read once more. Null: the other system. */
  by?: string
  isExample?: boolean
  /** An example for an address that asks for a certificate or for an access key, which nobody here has. */
  needsNoProof?: boolean
}

export interface EventResultOfOne {
  outcome: EventOutcome
  status: number
  /** The line that says it. Null: it is counted in one that is there. */
  arrivalId: string | null
  event: string | null
  runId: string | null
  /** `EventArrivalRow.cameAs` */
  cameAs?: number
  why: string | null
  place: string | null
  field: string | null
  message: string | null
  refused: StartRefused | null
  /** The run is written down, and begins when this budget has something free. */
  waitsFor?: Extract<StartResult, { kind: 'started' }>['waitsFor']
}

/** What the other system is told. */
export type EventAnswer =
  /** It asked something, and gets this text back. */
  | { kind: 'question'; text: string; status: 200 }
  | { kind: 'taken'; form: Sign['form']; status: number; events: EventResultOfOne[] }
  | { kind: 'not_proven' }
  | { kind: 'too_many'; seconds: number }

export type NamedSecretOf = (areaId: string, trigger: string, secret: string) => Promise<string[]>

export interface AddressDoorOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  starts: Pick<Starts, 'startByEvent' | 'refuseEvent'>
  keys: RuntimeKeys
  hidesInName: HidesInName
  holdsNotKept: HoldsNotKept
  /** The secrets that the settings file names for the events of a start. */
  secretsOf(areaId: string, trigger: string): ReadonlyArray<() => Promise<readonly string[]>>
  /** A named secret of the area, and the one before as long as it goes on. Without it, no address can use one. */
  namedSecret?: NamedSecretOf
  /** The largest message of an address that names no limit, in bytes: where the area takes files, an event may bring some. */
  mostOf(areaId: string): number
}

/** Of a start of a package about which the area says nothing: it is as its file says. */
const AS_PACKAGE: EventAddress = { sign: { form: 'standard' } }
/** What holds for the events of a start now. Null: the area has taken the address away. `takesKey`: they come with an access key of the area. */
export function addressOf(row: Pick<TriggerRow, 'id' | 'settings' | 'byArea'>): { address: EventAddress; takesKey: boolean } | null {
  const own = addressPartOf(row)
  if (own) return { address: own, takesKey: false }
  return isOwn(row) ? null : { address: AS_PACKAGE, takesKey: row.settings.proof === 'access_key' }
}

/** Of a secret of the settings file there is no number. */
interface Known {
  value: string
  number: number | null
}

const STATUS: Record<StartRefusal, number> = {
  no_such_workflow: 404, not_started_this_way: 409, not_open: 403, case_taken: 409, say_which: 422, release_revoked: 409, release_unusable: 409, no_connection: 409, input_wrong: 422, no_case_key: 422, case_key_hidden: 422,
  content_refused: 422, header_wrong: 422, no_json: 400, choice_wrong: 422, other_choice: 409, other_input: 409, busy: 503, files_wait: 503, budget_over: 429, tries_wrong: 422, runtime_full: 503, only_thanks: 202,
}
/** The sender comes again with the same event, and then it may go. */
const isForLater = (status: number): boolean => status === 429 || status === 503
/** Those whose documents ask for exactly 200, or read what stands in the answer. */
const okOf = (form: Sign['form']): number => (['gitlab', 'jira', 'shopify', 'slack', 'salesforce'].includes(form) ? 200 : 202)

const NOT_READ: Record<NotRead, string> = {
  empty: 'The message has no body.', not_json: 'The body of the message is not JSON.', not_xml: 'The body of the message is not XML that can be read here.',
  not_text: 'The body of the message is not text in the character set that it names.', other_type: 'This address takes JSON, the fields of a form (application/x-www-form-urlencoded) and XML.',
}

/** What a message brings along until all of its lines are written: it is kept once, with the first of them. */
interface Keeping {
  id: string
  row: EventMessageRow | null
  isWritten: boolean
}

export class AddressDoor {
  private readonly right: PerMinute
  private readonly wrong: PerMinute
  private readonly wrongKept: PerMinute
  /** The lines of this minute that count more of the same. */
  private readonly counted = new Map<string, { id: string; times: number; minute: number }>()
  private readonly refused: RefusedEvents

  constructor(private readonly options: AddressDoorOptions) {
    this.refused = new RefusedEvents(options)
    this.right = new PerMinute(options.clock)
    this.wrong = new PerMinute(options.clock)
    this.wrongKept = new PerMinute(options.clock, 60)
  }

  /** Null: there is no such address. Rejects with `SecretUnreadable` when a key is away: the sender comes again later. */
  async take(arrived: Arrived): Promise<EventAnswer | null> {
    const { areaId, trigger, message } = arrived
    const { store, clock } = this.options
    const now = clock.now()
    const found = await store.inArea(areaId, async (tx) => {
      const row = await getTrigger(tx, trigger)
      const held = row?.kind === 'event' ? addressOf(row) : null
      return row && held ? { row, ...held, secrets: held.takesKey ? [] : await listEventSecrets(tx, trigger, now) } : null
    }, 'events.look')
    if (!found) return null
    const { row, address, takesKey } = found
    const { sign } = address
    const question = questionOf(sign, message.query)
    if (question !== null) {
      await this.count(arrived, { outcome: 'hello', why: 'question', status: 200 }, now)
      return { kind: 'question', text: question, status: 200 }
    }
    // only these name their secret or their time in the body. Of every other nobody reads it before the proof
    const early = sign.form === 'graph' || sign.form === 'salesforce' || (sign.form === 'hmac' && sign.time?.startsWith('body') === true) ? readMessage(message.headerOf('content-type'), message.bytes) : null
    const key = arrived.needsNoProof ? null : await this.keyOf(arrived, address, takesKey)
    if (typeof key === 'string') return this.notProven(arrived, row, key, now)
    const secrets = arrived.needsNoProof || key ? [] : await this.secretsFor(areaId, trigger, address, found.secrets)
    const proof = arrived.needsNoProof || key ? { ok: true as const, secret: null } : proofOf(sign, message, secrets.map(({ value }) => value), now, early?.ok ? early.body : null)
    if (!proof.ok) return this.notProven(arrived, row, proof.why, now)

    const secret = proof.secret === null ? null : secrets[proof.secret]!.number
    const most = address.most?.perMinute ?? DEFAULT_PER_MINUTE
    const full = arrived.by === undefined ? this.right.take(`${areaId} ${trigger}`, most) : null
    if (full) {
      await this.count(arrived, { outcome: 'too_many', why: 'per_minute', status: 429, secret }, now)
      return { kind: 'too_many', seconds: full.seconds }
    }
    const { byteLength: size } = message.bytes
    const about = { secret, by: arrived.by ?? null, isExample: arrived.isExample ?? false, againOf: null }
    const headers = headersToKeep(arrived.headers, sign)
    const type = message.headerOf('content-type')
    const mostBytes = address.most?.kilobytes === undefined ? this.options.mostOf(areaId) : address.most.kilobytes * 1024
    if (size > mostBytes) {
      const result = await this.notRead(arrived, 413, 'too_large', `This address takes at most ${Math.floor(mostBytes / 1024)} KB, and the message has ${Math.ceil(size / 1024)}.`)
      return { kind: 'taken', form: sign.form, status: 413, events: [await this.write(arrived, null, { ...result, ...about, part: 1, eventId: null }, now)] }
    }
    const read = early ?? readMessage(type, message.bytes)
    const from = key ? { accessKey: key.id } : {}
    if (!read.ok) {
      const keeping = await this.keep(areaId, address, size, { headers, type, text: textIn(message.bytes), ...from }, now)
      const result = await this.notRead(arrived, read.why === 'other_type' ? 415 : 400, read.why, NOT_READ[read.why])
      return { kind: 'taken', form: sign.form, status: result.status, events: [await this.write(arrived, keeping, { ...result, ...about, part: 1, eventId: null }, now)] }
    }
    const events = eventsIn(sign, read.body, message, address)
    const keeping = await this.keep(areaId, address, size, { headers, type, body: withoutSecrets(sign, read.body, events), ...from }, now)
    const results = await this.each({ ...arrived, accessKey: async () => key }, row, events, message, keeping, about, now)
    const challenge = challengeIn(sign, read.body)
    if (challenge !== null) return { kind: 'question', text: challenge, status: 200 }
    return { kind: 'taken', form: sign.form, status: statusOf(sign.form, results), events: results }
  }

  /** One line is read once more with the settings of now. A run that began already does not begin twice, because the event has the same id. */
  async again({ areaId, row, arrival, kept, by }: { areaId: string; row: TriggerRow; arrival: Pick<EventArrivalRow, 'id' | 'part' | 'at' | 'messageId'>; kept: KeptMessage; by: string }): Promise<EventResultOfOne | 'not_proven'> {
    const now = this.options.clock.now()
    const { address, takesKey } = addressOf(row)!
    const { sign } = address
    const message = messageOf(kept)
    const arrived: Arrived = { areaId, trigger: row.id, message, headers: Object.entries(kept.headers), by, accessKey: async () => (takesKey && kept.accessKey !== undefined ? { id: kept.accessKey } : null) }
    const keeping: Keeping = { id: arrival.messageId!, row: null, isWritten: true }
    let secret: number | null = null
    let { body } = kept
    if (body === undefined) {
      const isProven = takesKey && kept.accessKey !== undefined
      const secrets = takesKey ? [] : await this.secretsFor(areaId, row.id, address, await this.options.store.inArea(areaId, (tx) => listEventSecrets(tx, row.id, now), 'events.look'))
      // by the clock of then: that it waited here makes nothing old
      const proof = isProven ? { ok: true as const, secret: null } : takesKey || isBareSecret(sign) ? { ok: false as const, why: 'wrong_key' as const } : proofOf(sign, message, secrets.map(({ value }) => value), arrival.at, null)
      const about = { secret: null, by, isExample: false, againOf: arrival.id, part: arrival.part, eventId: null }
      if (!proof.ok) {
        await this.write(arrived, keeping, { ...refusal(401, proof.why, null), outcome: 'not_proven', ...about }, now)
        return 'not_proven'
      }
      secret = proof.secret === null ? null : secrets[proof.secret]!.number
      const read = readMessage(kept.type, message.bytes)
      if (!read.ok) return this.write(arrived, keeping, { ...(await this.notRead(arrived, read.why === 'other_type' ? 415 : 400, read.why, NOT_READ[read.why])), ...about, secret }, now)
      ;({ body } = read)
    }
    const all = eventsIn(sign, body, message, address)
    const event = all[arrival.part - 1] ?? all[0]
    if (!event) return this.write(arrived, keeping, { ...hello('empty'), secret, by, isExample: false, againOf: arrival.id, part: arrival.part, eventId: null }, now)
    return this.one(arrived, row, event, message, keeping, { secret, by, isExample: false, againOf: arrival.id, part: arrival.part }, now)
  }

  // --- One event ----------------------------------------------------------------------------------------------------------------------------

  private async each(arrived: Arrived, row: TriggerRow, events: readonly FoundEvent[], message: Message, keeping: Keeping, about: About, now: Date): Promise<EventResultOfOne[]> {
    const { form } = addressOf(row)!.address.sign
    if (events.length === 0) return [await this.write(arrived, keeping, { ...hello('empty', okOf(form)), ...about, part: 1, eventId: null }, now)]
    if (events.length > MOST_PARTS) return [await this.write(arrived, keeping, { ...refusal(422, 'too_many_events', `One message can bring ${MOST_PARTS} events, and this one has ${events.length}.`), ...about, part: 1, eventId: null }, now)]
    // the first one writes the message down, and the others name it
    const results = [await this.one(arrived, row, events[0]!, message, keeping, { ...about, part: 1 }, now)]
    for (let at = 1; at < events.length; at += AT_ONCE) {
      results.push(...await Promise.all(events.slice(at, at + AT_ONCE).map((event, index) => this.one(arrived, row, event, message, keeping, { ...about, part: at + index + 1 }, now))))
    }
    return results
  }

  private async one(arrived: Arrived, row: TriggerRow, event: FoundEvent, message: Message, keeping: Keeping, about: About & { part: number }, now: Date): Promise<EventResultOfOne> {
    const { areaId, trigger } = arrived
    const { address, takesKey } = addressOf(row)!
    const ok = okOf(address.sign.form)
    const named = await this.nameOf(areaId, event)
    const write = (result: Result) => this.write(arrived, keeping, { ...result, ...about, ...named }, now)
    if (event.isHello) return write(hello(challengeIn(address.sign, event.body) === null ? null : 'question', ok))
    if (!isTaken(address.take, event.names)) return write({ ...hello(null, ok), outcome: 'not_wanted' })
    // a system that gives its events no id sends the same message again when it got no answer
    const key = takesKey ? ((await arrived.accessKey?.()) ?? null) : null
    // whoever comes with an access key and gives no id has only the key of the case, as its package says
    const id = event.id ?? (takesKey ? null : `sha256:${sha256(JSON.stringify([event.names, event.body]))}`)
    let isSame = false
    const lineId = Bun.randomUUIDv7()
    const result: StartResult = await this.options.starts.startByEvent({
      areaId, trigger, id, accessKey: key?.id ?? null, input: null,
      makesInput: (shape) => inputOf(address.input, event, message, shape),
      ...(address.connections && { connections: choicesOfEvent(address.connections, event, message) }),
      // a signature says nothing about the headers that a connection passes on
      ...(key && { headers: new Headers([...arrived.headers]) }),
      ...(address.case === 'each_event' && { ownCase: `${nameInFile(row).slice(1)} ${id}` }),
      onSameEvent: () => void (isSame = true),
      ...(about.againOf !== null && { evenThanks: true }),
      alsoWrite: (tx, runId) => this.put(tx, trigger, keeping, lineOf(lineId, { ...hello(null, ok), outcome: 'started', runId, ...about, ...named }, keeping, now)),
    })
    if (result.kind === 'refused' && result.reason === 'only_thanks') return write({ ...hello('only_thanks', ok), outcome: 'not_wanted' })
    if (result.kind === 'refused') return write(refusedStart(result, address))
    const { runId, isNew, waitsFor, cameAs } = result
    if (isNew) {
      keeping.isWritten = true
      return { outcome: 'started', status: ok, arrivalId: lineId, event: named.event, runId, why: null, place: null, field: null, message: null, refused: null, ...(waitsFor && { waitsFor }) }
    }
    return write({ ...hello(null, ok), outcome: isSame ? 'again' : 'joined', runId, ...(cameAs !== undefined && { cameAs }) })
  }

  /** What people without the right to see values see in the list. */
  private async nameOf(areaId: string, { names, id }: FoundEvent): Promise<{ event: string | null; eventId: string | null }> {
    const [event = null] = names
    const shown = async (text: string | null, most: number): Promise<string | null> => (text === null || text === '' || (await this.options.hidesInName(areaId, text, null)) ? null : shortened(text, most))
    return { event: await shown(event, 200), eventId: await shown(id, 255) }
  }

  // --- Who sent it --------------------------------------------------------------------------------------------------------------------------

  private async secretsFor(areaId: string, trigger: string, { sign, secret }: EventAddress, stored: ReadonlyArray<{ number: number; ciphertext: Uint8Array; keyId: string }>): Promise<Known[]> {
    if (sign.form === 'certificate' || (sign.form === 'salesforce' && sign.certificate)) return []
    const known = stored.map(({ number, ciphertext, keyId }): Known => ({ number, value: openSecret(this.options.keys, ['event_secret', areaId, trigger, String(number)], { ciphertext, keyId }) }))
    const { namedSecret, secretsOf } = this.options
    const named = secret && namedSecret ? [() => namedSecret(areaId, trigger, secret.named)] : []
    for (const read of [...named, ...secretsOf(areaId, trigger)]) {
      try {
        known.push(...(await read()).map((value) => ({ number: null, value })))
      } catch (error) {
        // that it cannot be read, the operators know from whoever reads it. With another one that holds, the events go on
        if (!(error instanceof SecretUnreadable) || (error.code === 'away' && known.length === 0)) throw error
      }
    }
    return known
  }

  /** The access key with which an event came to a start that asks for one. A word: why it is not proven. Null: this address has another way. */
  private async keyOf(arrived: Arrived, address: EventAddress, takesKey: boolean): Promise<{ id: string } | 'needs_access_key' | 'needs_signature' | null> {
    if (takesKey) return (await arrived.accessKey?.()) ?? 'needs_access_key'
    // the area says nothing about it, so it is as before: an access key is none of its ways, and whoever sent it hears that
    return address === AS_PACKAGE && arrived.message.headerOf('webhook-signature') === null && (await arrived.accessKey?.()) ? 'needs_signature' : null
  }

  private async notProven(arrived: Arrived, row: TriggerRow, why: NotProvenWord, now: Date): Promise<EventAnswer> {
    const { areaId, trigger, message: { bytes, headerOf }, by = null, isExample = false } = arrived
    const { address: { sign }, takesKey } = addressOf(row)!
    const key = `${areaId} ${trigger}`
    const full = by === null ? this.wrong.take(key, MOST_WRONG_PER_MINUTE) : null
    if (full) return { kind: 'too_many', seconds: full.seconds }
    await this.refused.tell(areaId, trigger, why, why === 'no_secret' ? 'It has no secret yet. An administrator makes one on the page of this address, or enters the one of the other system.' : undefined)
    if (this.wrongKept.take(key, MOST_WRONG_KEPT) !== null) {
      await this.count(arrived, { outcome: 'not_proven', why, status: 401 }, now)
      return { kind: 'not_proven' }
    }
    // a wrong key can be the right one with a sign too much, or the one of another address
    const text = takesKey || isBareSecret(sign) || bytes.byteLength > LONGEST_WRONG ? null : textIn(bytes)
    const keeping = text === null ? null : await this.keep(areaId, { keepDays: MOST_KEEP_DAYS }, bytes.byteLength, { headers: headersToKeep(arrived.headers, sign), type: headerOf('content-type'), text }, now)
    await this.write(arrived, keeping, { ...refusal(401, why, null), outcome: 'not_proven', secret: null, by, isExample, againOf: null, part: 1, eventId: null }, now)
    return { kind: 'not_proven' }
  }

  /** The operators hear of it as of every other start that was refused. */
  private async notRead({ areaId, trigger }: Arrived, status: number, why: string, message: string): Promise<Result> {
    return { ...refusal(status, why, message), refused: await this.options.starts.refuseEvent({ areaId, trigger }, 'no_json', message) }
  }

  // --- What is written down -----------------------------------------------------------------------------------------------------------------

  /** Not of an address that keeps none, and not with something in it that the rules of the area keep nowhere: then nobody can have it read once more. */
  private async keep(areaId: string, address: Pick<EventAddress, 'keepDays'>, size: number, kept: KeptMessage, now: Date): Promise<Keeping> {
    const id = Bun.randomUUIDv7()
    const isKept = address.keepDays !== 0 && !(await this.options.holdsNotKept(areaId, [kept.headers, kept.type ?? null, kept.body ?? null, kept.text ?? null]))
    return { id, isWritten: false, row: isKept ? { id, at: now, size, ...sealMessage(this.options.keys, areaId, id, kept) } : null }
  }

  private async write(arrived: Arrived, keeping: Keeping | null, line: Line, now: Date): Promise<EventResultOfOne> {
    const id = Bun.randomUUIDv7()
    await this.options.store.inArea(arrived.areaId, (tx) => this.put(tx, arrived.trigger, keeping, lineOf(id, line, keeping, now)), 'events.write')
    if (keeping) keeping.isWritten = true
    const { outcome, status, event = null, runId, cameAs, why, place, field, message, refused } = line
    return { outcome, status, arrivalId: id, event, runId, ...(cameAs !== undefined && { cameAs }), why, place, field, message, refused }
  }

  private async put(tx: AreaTx, trigger: string, keeping: Keeping | null, line: EventArrivalRow): Promise<void> {
    if (keeping?.row && !keeping.isWritten) await addEventMessage(tx, trigger, keeping.row)
    await addEventArrival(tx, trigger, line)
  }

  /** Many of the same kind are one line for each minute, that says how many. */
  private async count(arrived: Arrived, line: Pick<EventArrivalRow, 'outcome' | 'why' | 'status'> & { secret?: number | null }, now: Date): Promise<void> {
    const { areaId, trigger, by = null, isExample = false } = arrived
    const key = `${areaId} ${trigger} ${line.outcome} ${line.why}`
    const minute = Math.floor(now.getTime() / 60_000)
    const { store } = this.options
    const before = this.counted.get(key)
    if (before?.minute === minute) {
      before.times++
      // ten thousand in a minute are no ten thousand changes of a line
      if (before.times <= MOST_WRONG_PER_MINUTE || Number.isInteger(Math.log2(before.times))) await store.inArea(areaId, (tx) => countEventArrival(tx, before.id, { times: before.times, at: now }), 'events.count')
      return
    }
    for (const [other, one] of this.counted) if (one.minute < minute) this.counted.delete(other)
    const id = Bun.randomUUIDv7()
    this.counted.set(key, { id, times: 1, minute })
    await store.inArea(areaId, (tx) => addEventArrival(tx, trigger, { id, at: now, messageId: null, part: 1, event: null, eventId: null, place: null, field: null, times: 1, secret: line.secret ?? null, runId: null, cameAs: null, againOf: null, by, isExample, ...line }), 'events.write')
  }
}

type About = Pick<EventArrivalRow, 'secret' | 'by' | 'isExample' | 'againOf'>
interface Result {
  outcome: EventOutcome
  status: number
  why: string | null
  place: string | null
  field: string | null
  runId: string | null
  cameAs?: number
  /** For the other system. Nothing of what it sent stands in it. */
  message: string | null
  refused: StartRefused | null
}
type Line = Result & About & { part: number; event?: string | null; eventId: string | null }

const hello = (why: string | null, status = 202): Result => ({ outcome: 'hello', status, why, place: null, field: null, runId: null, message: null, refused: null })
const refusal = (status: number, why: string, message: string | null): Result => ({ outcome: 'refused', status, why, place: null, field: null, runId: null, message, refused: null })

/** Why the run did not begin, with the place in the message where the first thing is wrong. */
function refusedStart(refused: StartRefused, address: EventAddress): Result {
  const { reason, message, fields } = refused
  const status = STATUS[reason]
  const [first] = fields ?? []
  if (!first) return { ...refusal(status, reason, message), refused }
  const path = first.field === '' ? [] : first.field.split('.').map((step) => (/^\d+$/.test(step) ? Number(step) : step))
  const [field = null, name] = path
  // which connection it works with is no value of the run: the place is the one where the word stands that says it
  if (reason === 'choice_wrong' || reason === 'other_choice') return { ...refusal(status, reason, message), place: address.connections?.[String(name)]?.from ?? null, field: name === undefined ? null : String(name), refused }
  return { ...refusal(status, reason === 'input_wrong' ? (first.code ?? reason) : reason, message), place: placeOfField(address.input, path), field: field === null ? null : String(field), refused }
}

function lineOf(id: string, { outcome, status, why, place, field, runId, cameAs, secret, by, isExample, againOf, part, event = null, eventId }: Omit<Line, 'message' | 'refused'>, keeping: Keeping | null, now: Date): EventArrivalRow {
  const messageId = keeping && (keeping.row !== null || keeping.isWritten) ? keeping.id : null
  return { id, at: now, messageId, part, event, eventId, outcome, why: why && shortened(why, 60), place: place && shortened(place, 500), field: field && shortened(field, 200), status, times: 1, secret, runId, cameAs: cameAs ?? null, againOf, by, isExample }
}

/** The answer for a message with several events: that some of them have to come again counts most, then that at least one was taken. */
function statusOf(form: Sign['form'], results: readonly EventResultOfOne[]): number {
  const later = results.find(({ status }) => isForLater(status))
  if (later) return later.status
  return results.some(({ status }) => status < 300) ? okOf(form) : results[0]!.status
}

const shortened = (text: string, most: number): string => {
  const saved = madeSaveable(text)
  return saved.length <= most ? saved : `${saved.slice(0, most - 1).toWellFormed().replace(/\uFFFD$/, '')}…`
}

function textIn(bytes: Uint8Array): string {
  try {
    // with its mark at the beginning, if it has one: a signature is over every byte
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return new TextDecoder('latin1').decode(bytes)
  }
}

/** What is kept of the body: without the key that stands in it, for the systems that send one. */
function withoutSecrets(sign: Sign, body: Json, events: readonly FoundEvent[]): Json {
  if (sign.form === 'graph') return { value: events.map((event) => event.body) }
  if (sign.form !== 'salesforce') return body
  const [first] = events
  const { Notification: _, ...rest } = (first?.body ?? {}) as Record<string, Json>
  return { Envelope: { Body: { notifications: { ...rest, Notification: events.map((event) => (event.body as Record<string, Json>).Notification!) } } } }
}
