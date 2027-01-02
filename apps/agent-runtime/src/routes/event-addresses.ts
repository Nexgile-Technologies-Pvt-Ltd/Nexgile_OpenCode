/**
 * The addresses to which other systems send events (FLW-2, #2063): how each system signs, its secret, what arrived and what came of it, and the buttons
 * Take again and Send an example. What an address says is a setting of the area, `eventAddresses.<name>`: `settings.set` changes it. The secret is not.
 * docs/agents/event-addresses.md is the page.
 */
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import {
  ADDRESS_KEY, addressSchema, type AddressToSee, DEFAULT_PER_MINUTE, type EventAddress, type EventLook, isOwnAddress, kindsIn, MOST_KEEP_DAYS, MOST_KILOBYTES, MOST_PER_MINUTE, problemsOfAddress, secretOfForm, SIGN_FORMS,
} from '@nexgile/agent-runtime/event-addresses'
import { SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { type AreaTx, EVENT_OUTCOMES, type EventArrivalToSee, type EventOutcome, getSettingProposal, pageOf, ROLES } from '@nexgile/agent-runtime/store'
import { LEAST_SECRET_BYTES } from '@nexgile/agent-runtime/triggers'
import { lookedFor } from '@nexgile/agent-spec/signs'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { actorOf, type Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { mostOfAnEvent } from '../http/event-size.ts'
import { byName, Cursor, cursorOf, Id, NamePlace, placeOfName, RunNames, runNames, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { maySeeValues, rolesOf } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'
import { readValue } from '../settings.ts'
import { Setting, settingsToSee } from './area-settings.ts'
import { FormChoices, withChoices } from './connection-choices.ts'
import { ChangedBy, namesIn } from './people.ts'
import { idempotencyKey } from './starts.ts'

const AREA = '/api/v1/areas/:area'
const PAGE = 200
/** Whoever has only a role that a package names sees none of them. */
const READS = { kind: 'roles', roles: ROLES } as const
const ACTS = { kind: 'roles', roles: ['operator', 'administrator'] } as const
const CHANGES = { kind: 'roles', roles: ['administrator'], people: true } as const

const Outcome = z.enum(EVENT_OUTCOMES)
const Secret = z.object({
  number: z.int(),
  /** False: the other system has made it, and somebody entered it. */
  madeHere: z.boolean(),
  madeAt: Time,
  madeBy: ChangedBy,
  /** Null: the one that holds. One of before holds too until then. */
  goodUntil: Time.nullable(),
  /** The last event that was right was signed with this one. */
  isUsed: z.boolean(),
})
const Address = z.object({
  /** The start, as in the lists of runs: `refunds.refund.order-returned`. */
  id: z.string(),
  /** `eventAddresses.<name>` is its setting. */
  name: z.string(),
  title: z.string().nullable(),
  /** The area has made it. The others come with a package, and the area can say how their events come. */
  isOwn: z.boolean(),
  /** The area says something about it. */
  isChanged: z.boolean(),
  /** For the other system. */
  address: z.string(),
  package: z.string(),
  packageTitle: z.string().nullable(),
  /** Of the active release. */
  version: z.string().nullable(),
  workflow: z.string(),
  workflowTitle: z.string().nullable(),
  /** How the other system shows who it is. `access_key`: with one of the area, as its package says. */
  form: z.enum([...SIGN_FORMS, 'access_key']),
  /** `no_secret`: it refuses every event until it has one. `gone`: no active release has its workflow any more. */
  state: z.enum(['on', 'no_secret', 'gone']),
  /** A value that every run needs and that nobody takes out of the message, for example since a new release. Every event is refused until somebody says where it stands. */
  lacks: z.string().nullable(),
  /** A name behind which the area has several connections, and nobody says which one is meant. Every event is refused until somebody does. */
  lacksChoice: z.string().nullable(),
  secret: z.object({
    /** `there`: the other system makes it, and somebody enters it here. `none`: this way needs none. */
    madeBy: z.enum(['here', 'there', 'none']),
    /** The newest first. Nobody can read one again. */
    all: z.array(Secret),
    /** The settings file names one too. */
    inFile: z.boolean(),
    /** The secret of the area that the address uses in place of one of its own, by its name. */
    named: z.string().nullable(),
  }),
  /** Of the last 24 hours. `failed`: refused, not proven, or more than it takes. */
  came: z.int(),
  failed: z.int(),
  last: z.object({ at: Time, outcome: Outcome, why: z.string().nullable() }).nullable(),
})

const Arrival = z.object({
  id: Id,
  at: Time,
  /** What happened, as the other system calls it, and its id. Null: it says none, or the rules of the area hide something in it. */
  event: z.string().nullable(),
  eventId: z.string().nullable(),
  /** A message can bring several events: which of them this is. */
  part: z.int(),
  /** `again`: the same event was here before. `joined`: another event, and its case has a run already. `not_wanted`: this address takes other events. `hello`: a question of the system, or news about the address itself. `not_proven`: nobody knows who sent it. `too_many`: more than the address takes in a minute. */
  outcome: Outcome,
  /** The reason, as a word: `wrong_signature`, `missing`, `input_wrong` and others. */
  why: z.string().nullable(),
  /** Where in the message, and for which value of the run. */
  place: z.string().nullable(),
  field: z.string().nullable(),
  /** What the other system was answered. */
  status: z.int(),
  /** So many of the same in this minute. */
  times: z.int(),
  /** The number of the secret with which it was signed. */
  secret: z.int().nullable(),
  /** Whoever had it read once more, or sent an example. Null: the other system. */
  by: ChangedBy.nullable(),
  isExample: z.boolean(),
  /** With `joined`: it says something else than the run has, and stands with that run now (`runs.came_again`), with this number. Null: nothing new. */
  cameAs: z.int().nullable(),
  /** The line that was read once more. */
  againOf: Id.nullable(),
  /** Its message is here still. */
  hasMessage: z.boolean(),
  run: z.object({ id: Id, state: z.enum(['queued', 'running', 'waiting', 'paused', 'done', 'failed', 'canceled', 'overdue']), startedAt: Time, ...RunNames }).nullable(),
})
const Result = Arrival.pick({ outcome: true, why: true, place: true, field: true, status: true, cameAs: true }).extend({ /** The line that says it. */ arrival: Id.nullable(), runId: Id.nullable(), /** For whoever pressed the button. */ message: z.string().nullable() })

type Who = (id: string) => z.input<typeof ChangedBy>
async function whoOf(runtime: Runtime, area: string, ids: ReadonlyArray<string | null>): Promise<Who> {
  const names = await namesIn(runtime, area, ids.filter((id) => id !== null && !id.startsWith('key:')) as string[])
  return (id) => ({ id, name: names.get(id) ?? null })
}

const makersOf = (all: readonly AddressToSee[]): string[] => all.flatMap(({ secret }) => secret.all.map(({ madeBy }) => madeBy))
function toSee({ settings }: Runtime, area: string, { value, proof, secret, ...address }: AddressToSee, who: Who): z.input<typeof Address> {
  const { origin, path } = settings.address
  return {
    ...address, isChanged: value !== null, address: `${origin}${path}/api/v1/events/${area}.${address.id}`, form: value?.sign.form ?? (proof === 'access_key' ? 'access_key' : 'standard'),
    secret: { ...secret, all: secret.all.map(({ madeBy, ...one }) => ({ ...one, madeBy: who(madeBy) })) },
  }
}
const lineToSee = ({ run, runId, messageId, by, ...line }: EventArrivalToSee, who: Who): z.input<typeof Arrival> => ({
  ...line, by: by === null ? null : who(by), hasMessage: messageId !== null, run: run && { id: runId!, state: run.state, startedAt: run.createdAt, ...runNames(run) },
})
const notThere = (): HttpError => new HttpError('not_found', 'There is no such address in this area.')
const noArrival = (): HttpError => new HttpError('not_found', 'There is no such event at this address.')

/** What the settings file says about new addresses: by its own words for one that it does not name. */
const OF_A_NEW_ONE = 'eventAddresses.a_a__aaaaaaaa'
function mayChange({ settings, settingsDesk }: Runtime, area: string, caller: Caller): boolean {
  return hasFeature(settings, area, 'settings') && caller.kind === 'person' && rolesOf(caller, area).has('administrator') && !settingsDesk.one(area, OF_A_NEW_ONE).isLocked
}
const mayAct = (caller: Caller, area: string): boolean => ACTS.roles.some((role) => rolesOf(caller, area).has(role))

const text = (word: string | null): string => lookedFor(word ?? '')
function fits({ title, workflowTitle, packageTitle, workflow, package: name, id }: AddressToSee, search: string): boolean {
  const all = [title, workflowTitle, packageTitle, workflow, name, id].map(text).join('\n')
  return lookedFor(search).split(/\s+/).every((word) => all.includes(word))
}
const nameToSort = ({ title, workflowTitle, workflow }: AddressToSee): string => title ?? workflowTitle ?? workflow

const params = z.object({ area: z.string(), /** As `event_addresses.list` has it. */ address: Id })
const oneArrival = params.extend({ arrival: Id })

/** Null: whoever may not see values gets only what kind each one is. */
async function shownLook(runtime: Runtime, area: string, events: EventLook[] | null, { seesValues, isWritten }: { seesValues: boolean; isWritten: boolean }): Promise<z.input<typeof Look>[] | null> {
  if (!events) return null
  const shown: z.input<typeof Look>[] = []
  for (const { names, id, input, caseKey, body, ...event } of events.slice(0, 10)) {
    const { value } = seesValues ? await runtime.eventAddresses.hide<Json>(area, crypto.randomUUID(), [names[0] ?? null, id, input, caseKey]) : { value: [names[0] ?? null, null, kindsIn(input), null] }
    const [name, shownId, shownInput, shownKey] = value as [string | null, string | null, JsonObject | null, string | null]
    shown.push({ ...event, event: name, eventId: shownId, input: shownInput, caseKey: shownKey, hasCase: caseKey !== null, body: isWritten ? body : null })
  }
  return shown
}
const Look = z.object({
  event: z.string().nullable(),
  eventId: z.string().nullable(),
  /** Not a word about something that happened: a question, or news about the address. */
  isHello: z.boolean(),
  /** The address takes this event. */
  isTaken: z.boolean(),
  /** What the run gets. Null: it gets nothing, because the event is not taken. */
  input: z.unknown(),
  /** Which of several connections the run works with, where the address says it for this event: `{ supplier: "south" }`. */
  connections: z.record(z.string(), z.string()).nullable(),
  problems: z.array(z.object({ field: z.string(), /** Where it stands in the message, or should. */ place: z.string().nullable(), code: z.string(), message: z.string() })),
  /** Of the case. Null: there is none, or the caller may not see values. */
  caseKey: z.string().nullable(),
  hasCase: z.boolean(),
  /** The event itself, in whose places the values stand, for a message that was written. Null for one that has arrived: `event_addresses.arrival` has it. */
  body: z.unknown(),
})

const OF_SECRET = {
  no_secret_here: ['conflict', 'Events come to this address without a secret of its own.'],
  made_there: ['bad_request', 'The other system makes this secret. Enter the one that it shows.'],
  named: ['conflict', 'This address uses a secret of the area. Renew that one under "Secrets", or give the address one of its own again.'],
  too_many: ['conflict', 'Ten secrets of this address hold at the same time. End the ones of before first.'],
  too_short: ['bad_request', `The secret could be guessed: it needs at least ${LEAST_SECRET_BYTES} bytes.`],
  too_long: ['bad_request', 'The secret is longer than 1,000 signs.'],
  same: ['conflict', 'This secret holds already.'],
} as const
const keyAway = (): HttpError => new HttpError('unavailable', 'A secret of this address or this message cannot be opened now, because a key of the Runtime is not here.', { reason: 'key_missing' })
const orKeyAway = (error: unknown): never => {
  if (error instanceof SecretUnreadable) throw keyAway()
  throw error
}
const NO_MESSAGE = {
  not_kept: 'The message of this event was not kept, so it cannot be read again.',
  over: 'The message of this event is not here any more: its days are over.',
  no_key: 'The message of this event is encrypted with a key that this Runtime does not have.',
} as const

export const eventAddressRoutes = [
  route({
    id: 'event_addresses.list',
    method: 'GET',
    path: `${AREA}/event-addresses`,
    feature: 'event_addresses',
    who: READS,
    summary: 'The addresses to which other systems send events, those of the packages and those that the area has made, by their titles: how each system signs, whether the address has a secret, and what came in the last 24 hours.',
    query: z.object({
      /** Words of the title, of the workflow, of the package or of the address. */
      search: Search.optional(),
      state: z.enum(['on', 'no_secret', 'gone']).optional(),
      /** `next` of the page before. */
      after: NamePlace.optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(50),
    }),
    answer: z.object({
      addresses: z.array(Address),
      next: z.string().nullable(),
      /** Of the whole area, whatever was looked for. */
      count: z.int(),
      noSecret: z.int(),
      /** You can change addresses and their secrets here, and make new ones. */
      mayChange: z.boolean(),
      /** You can have a message read once more, and send an example. */
      mayAct: z.boolean(),
    }),
    async handle({ runtime, area, caller, query: { search, state, after, limit } }) {
      const all = await runtime.eventAddresses.list(area)
      // it goes on behind the place of the last one that somebody has seen, also when that one is paused, is called something else or is gone since then
      const { page, last } = pageOf(byName(all, nameToSort, after).filter((one) => (state === undefined || one.state === state) && (search === undefined || fits(one, search))), limit)
      const who = await whoOf(runtime, area, makersOf(page))
      return {
        addresses: page.map((one) => toSee(runtime, area, one, who)), next: last ? placeOfName(last, nameToSort(last)) : null, count: all.length, noSecret: all.filter((one) => one.state === 'no_secret').length,
        mayChange: mayChange(runtime, area, caller), mayAct: mayAct(caller, area),
      }
    },
  }),
  route({
    id: 'event_addresses.choices',
    method: 'GET',
    path: `${AREA}/event-addresses/choices`,
    feature: 'event_addresses',
    who: { kind: 'roles', roles: ['administrator'] },
    summary: 'What a form for an address offers: the workflows of the active releases with their inputs, the ways in which systems sign, and the usual limits.',
    answer: z.object({
      workflows: z.array(z.object({
        package: z.string(), packageTitle: z.string(), version: z.string(), workflow: z.string(), title: z.string(), description: z.string().nullable(),
        /** As its file has it: docs/agents/package-format.md. */
        input: z.record(z.string(), z.unknown()),
        /** Where the area has several connections under one name: what the address can say, as `connections` of its value. */
        connections: z.array(FormChoices),
        /** Why no event can start it: it acts in the name of a person. Null: one can. */
        whyNot: z.enum(['needs_person']).nullable(),
      })),
      forms: z.array(z.object({ form: z.enum(SIGN_FORMS), /** Who makes its secret. */ secret: z.enum(['here', 'there', 'none']) })),
      /** The proxy hands on certificates, so an address can ask for one. */
      certificates: z.boolean(),
      limits: z.object({ kilobytes: z.int(), mostKilobytes: z.int(), perMinute: z.int(), mostPerMinute: z.int(), keepDays: z.int() }),
      /** A second administrator has to agree to a new one. */
      twoPeople: z.boolean(),
    }),
    async handle({ runtime, area, caller }) {
      const { settings, settingsDesk, files, eventAddresses } = runtime
      return {
        workflows: await withChoices(runtime, caller, area, await eventAddresses.workflows(area)),
        forms: SIGN_FORMS.map((form) => ({ form, secret: secretOfForm({ form } as EventAddress['sign']) })), certificates: settings.clientCertificateHeader !== null,
        limits: { kilobytes: Math.floor(mostOfAnEvent(files.isOn(area)) / 1024), mostKilobytes: MOST_KILOBYTES, perMinute: DEFAULT_PER_MINUTE, mostPerMinute: MOST_PER_MINUTE, keepDays: MOST_KEEP_DAYS },
        twoPeople: settingsDesk.one(area, OF_A_NEW_ONE).second !== 'never',
      }
    },
  }),
  route({
    id: 'event_addresses.look',
    method: 'POST',
    path: `${AREA}/event-addresses/look`,
    feature: 'event_addresses',
    who: { kind: 'roles', roles: ['administrator'] },
    summary: 'What would come of an address before somebody saves it: what is wrong, and what the run would get of a message, one that has arrived or one that somebody writes. It changes nothing and starts nothing.',
    body: z.strictObject({
      /** Of the setting: `refunds_refund_order-returned`, or a new one such as `refunds_refund__k3f9a2xy`. */
      name: z.string().max(220).regex(ADDRESS_KEY, 'is no name of an address'),
      /** As `settings.set` takes it. */
      value: z.unknown(),
      /** A line of what arrived at this address. */
      arrival: Id.optional(),
      /** The body of a message, as the other system sends it. */
      text: z.string().min(1).max(1024 * 1024).optional(),
    }).refine(({ arrival, text }) => arrival === undefined || text === undefined, { path: ['text'], message: 'stands beside "arrival": one of the two is enough' }),
    answer: z.object({
      /** What `settings.set` would refuse, by the place in the value. The words repeat no value. */
      problems: z.array(z.object({ field: z.string(), message: z.string() })),
      /** Null: no message was named, or it cannot be read now. */
      events: z.array(Look).nullable(),
      /** Why the message that was named is not here. */
      noMessage: z.enum(['not_there', 'not_kept', 'over', 'no_key', 'not_read']).nullable(),
    }),
    async handle({ runtime, area, caller, body: { name, value = null, arrival, text } }) {
      const say = (problems: ReadonlyArray<{ path: ReadonlyArray<string | number>; message: string }>) => problems.map(({ path, message }) => ({ field: path.join('.'), message }))
      const reading = readValue<EventAddress>(addressSchema, value as Json)
      const wrong = reading.ok ? problemsOfAddress(isOwnAddress(name), reading.value) : reading.problems
      if (!reading.ok || wrong.length > 0) return { problems: say(wrong), events: null, noMessage: null }
      const message = arrival !== undefined ? { arrivalId: arrival } : text !== undefined ? { text } : undefined
      const look = await runtime.eventAddresses.look(area, name, reading.value, message).catch(orKeyAway)
      return { problems: say(look.problems), events: await shownLook(runtime, area, look.events, { seesValues: arrival === undefined || maySeeValues(caller, area), isWritten: text !== undefined }), noMessage: look.noMessage }
    },
  }),
  route({
    id: 'event_addresses.get',
    method: 'GET',
    path: `${AREA}/event-addresses/:address`,
    feature: 'event_addresses',
    who: READS,
    summary: 'One address, and what the area says about it.',
    params,
    answer: z.object({
      address: Address,
      /** What the area says: how the system signs, which events are taken, and which value of the run comes out of which place. Null: it is as its package says. */
      value: z.record(z.string(), z.unknown()).nullable(),
      /** What the workflow of the address wants to know, as its file has it. Null: no active release has it. */
      input: z.record(z.string(), z.unknown()).nullable(),
      /** A message with which the address can be tried: every value of the run stands where the address looks for it. Null: no active release has its workflow. */
      example: z.object({ /** For a system that names it in a header. */ event: z.string(), contentType: z.enum(['application/json', 'text/xml']), body: z.string() }).nullable(),
      /** Its setting, as `settings.list` has it, for whoever can change it. Null for everybody else. */
      setting: Setting.nullable(),
      /** The change that waits for another administrator. Null: none does. */
      waits: z.object({ by: ChangedBy, at: Time, reason: z.string() }).nullable(),
      mayChange: z.boolean(),
      mayAct: z.boolean(),
      /** You see the values of the messages. Without it, you see what kind each one is. */
      maySeeValues: z.boolean(),
    }),
    async handle({ runtime, area, caller, params: { address: id } }) {
      const { areaSettings, settings, settingsDesk, eventAddresses, store } = runtime
      // another copy of the Runtime may have changed it a moment ago
      await areaSettings.look()
      const address = await eventAddresses.one(area, id)
      if (!address) throw notThere()
      const name = `eventAddresses.${address.name}`
      const [workflow, example, waits] = await Promise.all([eventAddresses.workflow(area, address), eventAddresses.madeUp(area, address.name, address.value ?? { sign: { form: 'standard' } }), store.inArea(area, (tx: AreaTx) => getSettingProposal(tx, { waitsFor: name }), 'event_addresses.proposal')])
      const who = await whoOf(runtime, area, [...makersOf([address]), waits?.by ?? null])
      const isForThem = hasFeature(settings, area, 'settings') && rolesOf(caller, area).has('administrator')
      return {
        address: toSee(runtime, area, address, who), value: address.value && { ...address.value }, input: workflow && { ...workflow.input }, example,
        setting: isForThem ? (await settingsToSee(runtime, area, [settingsDesk.one(area, name)]))[0]! : null, waits: waits && { by: who(waits.by), at: waits.at, reason: waits.reason },
        mayChange: mayChange(runtime, area, caller), mayAct: mayAct(caller, area), maySeeValues: maySeeValues(caller, area),
      }
    },
  }),
  route({
    id: 'event_addresses.make_secret',
    method: 'POST',
    path: `${AREA}/event-addresses/:address/secret`,
    feature: 'event_addresses',
    who: CHANGES,
    summary: 'A new secret for an address, made here or entered as the other system has made it. The answer has the one that was made here, and no later one does. The one of before holds for 24 hours more, so that no event is lost while the other system changes, unless `endsOld` says otherwise.',
    params,
    body: z.strictObject({
      /** The one that the other system has made. Without it, one is made here. */
      value: z.string().min(1).max(2_000).optional(),
      /** Those of before end at once, for example because somebody has seen one. */
      endsOld: z.boolean().optional(),
    }),
    status: 201,
    errors: ['conflict'],
    answer: z.object({ /** Null: it was entered, and whoever did it knows it. */ secret: z.string().nullable(), address: Address }),
    async handle({ runtime, area, caller, params: { address: id }, body }) {
      const done = await runtime.eventAddresses.putSecret(area, id, actorOf(caller), body).catch(orKeyAway)
      if (done.kind === 'not_there') throw notThere()
      if (done.kind !== 'done') {
        const [code, message] = OF_SECRET[done.kind]
        throw new HttpError(code, message, { reason: done.kind, ...(code === 'bad_request' && { fields: [{ field: 'value', message }] }) })
      }
      return { secret: done.secret, address: toSee(runtime, area, done.address, await whoOf(runtime, area, makersOf([done.address]))) }
    },
  }),
  route({
    id: 'event_addresses.end_old_secrets',
    method: 'POST',
    path: `${AREA}/event-addresses/:address/secret/end-old`,
    feature: 'event_addresses',
    who: CHANGES,
    summary: 'Only the newest secret of an address holds from now on. An event that is signed with one of before is refused.',
    params,
    answer: z.object({ address: Address }),
    async handle({ runtime, area, caller, params: { address: id } }) {
      const address = await runtime.eventAddresses.endOldSecrets(area, id, actorOf(caller))
      if (!address) throw notThere()
      return { address: toSee(runtime, area, address, await whoOf(runtime, area, makersOf([address]))) }
    },
  }),
  route({
    id: 'event_addresses.send_example',
    method: 'POST',
    path: `${AREA}/event-addresses/:address/example`,
    feature: 'event_addresses',
    who: ACTS,
    summary: 'Sends a message to the address as the other system would, signed with the secret of now. It goes the way of every other event, so it begins a run when the address takes it. With the header Idempotency-Key, the same event can be sent again.',
    params,
    body: z.strictObject({
      /** What happened, as the other system calls it: `order.returned`. */
      event: z.string().min(1).max(200),
      /** What the system would send. */
      body: z.string().min(1).max(1024 * 1024),
      contentType: z.enum(['application/json', 'application/x-www-form-urlencoded', 'text/xml']).default('application/json'),
    }),
    anyText: 'it is a message like one that comes from outside, and goes through the same checks',
    errors: ['conflict', 'too_many'],
    answer: z.object({ /** Null: the other system only asked something, and got its answer. */ results: z.array(Result) }),
    async handle({ runtime, area, caller, request, params: { address: id }, body }) {
      const answer = await runtime.eventAddresses.example(area, id, actorOf(caller), { ...body, id: idempotencyKey(request) ?? `example-${crypto.randomUUID()}` }).catch(orKeyAway)
      if (answer === 'not_there') throw notThere()
      if (answer === 'no_secret') throw new HttpError('conflict', 'This address has no secret yet, so nothing can be signed.', { reason: 'no_secret' })
      if (answer.kind === 'too_many') throw new HttpError('too_many', 'Too many examples came in this minute.', { reason: 'too_often', headers: { 'retry-after': String(answer.seconds) } })
      if (answer.kind === 'not_proven') throw new HttpError('conflict', 'The address refused its own example. Its secret was changed at this moment. Try again.', { reason: 'not_proven' })
      return { results: answer.kind === 'question' ? [] : answer.events.map(({ arrivalId, outcome, why, place, field, status, runId, cameAs = null, message }) => ({ arrival: arrivalId, outcome, why, place, field, status, runId, cameAs, message })) }
    },
  }),
  route({
    id: 'event_addresses.arrivals',
    method: 'GET',
    path: `${AREA}/event-addresses/:address/arrivals`,
    feature: 'event_addresses',
    who: READS,
    summary: 'What came to an address, the newest first: each event with what the other system was answered, the run that it began, and otherwise why there is none. Kept for 30 days.',
    params,
    query: z.object({
      /** `started`: those that began a run. `none`: those that began none although they should have. Or one outcome. */
      only: z.enum(['started', 'none', ...EVENT_OUTCOMES.filter((one) => one !== 'started')]).optional(),
      /** How the name or the id of the event begins, or the id of a run. */
      find: Search.optional(),
      /** `next` of the page before. */
      before: Cursor.optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(50),
    }),
    answer: z.object({ arrivals: z.array(Arrival), next: z.string().nullable() }),
    async handle({ runtime, area, params: { address: id }, query: { only, find, before, limit } }) {
      const outcomes: readonly EventOutcome[] | undefined = only === undefined ? undefined : only === 'none' ? ['refused', 'not_proven', 'too_many'] : [only]
      const rows = await runtime.eventAddresses.arrivals(area, id, { ...(outcomes && { outcomes }), ...(find !== undefined && { find }), ...(before && { after: before }), limit: limit + 1 })
      if (!rows) throw notThere()
      const page = rows.slice(0, limit)
      const who = await whoOf(runtime, area, page.map(({ by }) => by))
      const last = page.at(-1)
      return { arrivals: page.map((row) => lineToSee(row, who)), next: rows.length > limit && last ? cursorOf(last.at, last.id) : null }
    },
  }),
  route({
    id: 'event_addresses.arrival',
    method: 'GET',
    path: `${AREA}/event-addresses/:address/arrivals/:arrival`,
    feature: 'event_addresses',
    who: READS,
    summary: 'One event that came to an address, with its message as long as that is kept. What the rules of the area hide is hidden in it. Whoever may not see the values of cases gets the names in it, and of each value only what kind it is.',
    params: oneArrival,
    answer: z.object({
      arrival: Arrival,
      message: z.object({
        /** Only the names, and of each value what kind it is. */
        isShape: z.boolean(),
        type: z.string().nullable(),
        /** In bytes, as it came. */
        size: z.int(),
        /** Without what shows who sent it. */
        headers: z.record(z.string(), z.string()),
        /** What stood in it. Of a form and of XML, as the places of the address name it. Null: nobody could read it. */
        body: z.unknown(),
        /** As it came, when nobody could read or prove it. */
        text: z.string().nullable(),
        isHidden: z.boolean(),
      }).nullable(),
      whyNoMessage: z.enum(['not_kept', 'over', 'no_key']).nullable(),
      canAgain: z.boolean(),
      /** So many days a message of this address is kept. */
      keepDays: z.int(),
    }),
    async handle({ runtime, area, caller, params: { address: id, arrival: arrivalId } }) {
      const found = await runtime.eventAddresses.arrival(area, id, arrivalId, { seesValues: maySeeValues(caller, area) })
      if (!found) throw noArrival()
      const { arrival, ...more } = found
      return { arrival: lineToSee(arrival, await whoOf(runtime, area, [arrival.by])), ...more, canAgain: more.canAgain && mayAct(caller, area) }
    },
  }),
  route({
    id: 'event_addresses.take_again',
    method: 'POST',
    path: `${AREA}/event-addresses/:address/arrivals/:arrival/again`,
    feature: 'event_addresses',
    who: ACTS,
    summary: 'Reads the message of an event once more, with the settings of now. A run that began already does not begin twice. The event has to be proven still when it was not before.',
    params: oneArrival,
    errors: ['conflict'],
    answer: Result,
    async handle({ runtime, area, caller, params: { address: id, arrival: arrivalId } }) {
      const result = await runtime.eventAddresses.again(area, id, arrivalId, actorOf(caller)).catch(orKeyAway)
      if (result === 'not_there') throw noArrival()
      if (result === 'not_proven') throw new HttpError('conflict', 'The message still does not show who sent it, so nobody reads it.', { reason: 'not_proven' })
      if (typeof result === 'string') throw new HttpError('conflict', NO_MESSAGE[result], { reason: result })
      const { arrivalId: line, outcome, why, place, field, status, runId, cameAs = null, message } = result
      return { arrival: line, outcome, why, place, field, status, runId, cameAs, message }
    },
  }),
]
