/**
 * What people ask about their own data (GRD-2, #2180, docs/agents/requests-of-people.md): who notes a request, says how they know who asks, decides about what
 * was found, and answers. Who asks lies encrypted, and is gone when the request is over.
 */
import { REQUEST_ANSWERS, REQUEST_KINDS, REQUEST_LAWS, REQUEST_WHYS } from '@nexgile/agent-spec/content-rules'
import { type About, BY_HAND, duesOf, heardBy, latestOf, MOST_TEXTS, needsProof, type RequestRefusal, RequestRefused, sendBy, type ShownAsk, type ShownFind, type ShownRequest, todayIn } from '@nexgile/agent-runtime/person-requests'
import { ASK_STATES, CAME_BY, FIND_PLACES, FIND_STATES, LETTER_ASKS, MARK_KINDS, PROVEN_HOW, talkersOfRuns } from '@nexgile/agent-runtime/store'
import { notedAs } from '@nexgile/agent-spec/own-data'
import { z } from 'zod'
import { whoHears } from '../http/downloads.ts'
import { HttpError } from '../http/errors.ts'
import { cursorOf, Day, Id, Name, Search, Time, UuidCursor } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { WORDS, wordsForAll } from '../runs/others-data.ts'
import type { Caller } from '../http/caller.ts'
import type { Runtime } from '../runtime.ts'
import { fileView, InFile } from '../runs/letter-file.ts'
import { askerOf } from './knowledge-bases.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const FEATURE = 'organization_rules'
const LIMIT = 50
const FINDS = 100
const READERS = { kind: 'roles', roles: ['operator', 'auditor'] } as const
const CHANGERS = { kind: 'roles', roles: ['operator'], people: true } as const

const What = z.enum(REQUEST_KINDS)
const Law = z.enum(REQUEST_LAWS)
const Place = z.enum(FIND_PLACES)
const NUMBER = z.coerce.number().int().min(1).max(1_000_000_000)
const params = z.object({ area: z.string(), request: NUMBER })
/** The version that the person had before them. */
const version = z.number().int().min(1).max(1_000_000_000)
/** A text of one line, without signs that nobody sees. */
const Line = z.string().trim().min(1, 'is empty').max(200, 'is longer than 200 characters').regex(/^[^\p{Cc}\p{Cs}]*$/u, 'has signs in it that nobody can see')
const Texts = z.array(Line).max(MOST_TEXTS, `has more than ${MOST_TEXTS} entries`)
/** `2027-01-31~12`: the last request of a page. */
const After = z.string().regex(/^\d{4}-\d{2}-\d{2}~\d{1,10}$/, 'is not one that a list has given').transform((text) => ({ day: text.slice(0, 10), number: Number(text.slice(11)) }))
const FindAfter = z.string().max(300).transform((text, ctx) => {
  const at = text.indexOf('~')
  const place = Place.safeParse(text.slice(0, at))
  const id = Id.safeParse(text.slice(at + 1))
  if (!place.success || !id.success) {
    ctx.addIssue({ code: 'custom', message: 'is not one that a list has given' })
    return z.NEVER
  }
  return { place: place.data, id: id.data }
})

const DueOfLaw = z.object({
  /** Null: no law names a time, and this is a goal of our own. */
  law: Law.nullable(),
  /** Where the law says it. */
  place: z.string().nullable(),
  due: Day,
  /** The last day of the longer time. Null: there is none. */
  more: Day.nullable(),
})
const Days = {
  /** By when the person has to get an answer: the earliest day of the laws, or the longer time. */
  due: Day,
  /** The last working day up to then. Where only weekends are known, holidays are not left out. */
  send: Day,
  /** By when the person has to hear that the request has come. Null: none of the laws asks for it. */
  heard: Day.nullable(),
  /** Until when it can be put off once, when the person hears why. Null: it cannot, or it was. */
  latest: Day.nullable(),
  /** What each law says, the earliest day first. Empty once it is answered. */
  dues: z.array(DueOfLaw),
}
const Request = {
  number: z.number().int(),
  what: What,
  laws: z.array(Law),
  came: Day,
  by: z.enum(CAME_BY),
  /** Null: the request is over, and nobody can read any more who asked. */
  who: z.object({ name: z.string(), contact: z.string().nullable(), texts: z.array(z.string()) }).nullable(),
  ...Days,
  wasDue: Day.nullable(),
  isLate: z.boolean(),
  /** For this kind of request somebody has to say how they know who asks, before anything is looked for. */
  needsProof: z.boolean(),
  proof: z.object({ how: z.enum(PROVEN_HOW), at: Time }).nullable(),
  /** `answered`: the person has an answer, and something is still to be deleted. */
  state: z.enum(['open', 'answered', 'over']),
  /** What the program does now. Null: nothing. */
  work: z.enum(['look', 'delete']).nullable(),
  /** When it tries again what did not go. */
  after: Time.nullable(),
  answer: z.enum(REQUEST_ANSWERS).nullable(),
  why: z.enum(REQUEST_WHYS).nullable(),
  words: z.string().nullable(),
  answered: Day.nullable(),
  /** When nothing of it was open any more. */
  done: Day.nullable(),
  version: z.number().int(),
  notedBy: ChangedBy,
  notedAt: Time,
}
const requestOf = ({ places: _, notedBy, ...rest }: ShownRequest, names: ReadonlyMap<string, string>) => ({ ...rest, notedBy: { id: notedBy, name: names.get(notedBy) ?? null } })

const Find = z.object({
  place: Place,
  id: z.string(),
  /** Null: it is a document that this person may not see. Somebody with the role `owner` has to decide about it. */
  what: z.object({
    kind: z.enum(['case', 'memory', 'proposal', 'kept', 'entry', 'document', 'question', 'channel', 'message', 'line']),
    /** What it is called: the key of a case, the title of a document, the name of a value. Null: a memory has none. */
    name: z.string().nullable(),
    package: z.string().nullable(),
    /** The workflow or the agent, or the knowledge base. */
    of: z.string().nullable(),
    /** For the address of its page: the memory, the value, the knowledge base, the address for events, or the list of starts. */
    id: z.string().nullable(),
    /** Of a message: its line in what arrived at the address. */
    arrival: z.string().nullable(),
    /** Of a list of starts: its line. */
    line: z.number().int().nullable(),
    /** Since when it is there, or when it was used last. */
    at: Time.nullable(),
    /** A run of the case is not over. */
    isOpen: z.boolean(),
    /** Of a memory: it is about this person. Else one of its entries names them. */
    isAbout: z.boolean(),
    /** Of a case: in what it stands, such as `event`, `message` or `scan`. */
    where: z.array(z.string()),
  }).nullable(),
  owner: z.string().nullable(),
  state: z.enum(FIND_STATES),
  /** Why it is not deleted yet: `open`, a run is not over; `held`, it has to stay for a legal case; `away`, the place did not answer; `outside`, a service outside still has it. `record`: its name stands in the record, which nobody can change. */
  why: z.enum(['open', 'held', 'away', 'outside', 'record']).nullable(),
  tries: z.number().int(),
  by: ChangedBy.nullable(),
  changedAt: Time,
})
function whatOf(about: About): NonNullable<z.input<typeof Find>['what']> {
  const none = { name: null, package: null, of: null, id: null, arrival: null, line: null, at: null, isOpen: false, isAbout: false, where: [] }
  switch (about.in) {
    case 'case': return { ...none, kind: 'case', name: about.key, package: about.package, of: about.workflow, at: new Date(about.to), isOpen: about.openRuns > 0, where: about.where }
    case 'memory': return { ...none, kind: 'memory', package: about.package, of: about.agent, id: about.memory, at: new Date(about.at), isAbout: about.isSubject }
    case 'proposal': return { ...none, kind: 'proposal', package: about.package, of: about.agent, id: about.memory, at: new Date(about.at) }
    case 'kept': return { ...none, kind: 'kept', name: about.name, package: about.package, of: about.workflow, at: new Date(about.at) }
    case 'entry': return { ...none, kind: 'entry', name: about.name, package: about.package, of: about.workflow, id: about.kept }
    case 'document': return { ...none, kind: 'document', name: about.title || about.name, of: about.baseTitle, id: about.base }
    case 'question': return { ...none, kind: 'question', name: about.question, of: about.baseTitle, id: about.base }
    case 'channel': return { ...none, kind: 'channel', name: about.name, of: about.kind, at: new Date(about.at) }
    case 'message': return { ...none, kind: 'message', name: about.address, id: about.address, arrival: about.arrival, at: new Date(about.at) }
    case 'line': return { ...none, kind: 'line', name: about.name, package: about.package, of: about.workflow, id: about.list, line: about.line, at: new Date(about.at) }
  }
}
const findOf = ({ about, by, changedAt, ...rest }: ShownFind, names: ReadonlyMap<string, string>) => ({ ...rest, what: about && whatOf(about), by: by === null ? null : { id: by, name: names.get(by) ?? null }, changedAt })

const CODES: Readonly<Record<RequestRefusal, ConstructorParameters<typeof HttpError>[0]>> = {
  not_there: 'not_found', bad_day: 'bad_request', too_short: 'bad_request', needs_why: 'bad_request', not_yours: 'forbidden', changed: 'conflict', over: 'conflict', not_proven: 'conflict', no_proof_needed: 'conflict', not_looked: 'conflict', undecided: 'conflict',
  not_gone: 'conflict', stays: 'conflict', by_hand: 'conflict', was_deleted: 'conflict', not_longer: 'conflict', not_for_this: 'conflict', ask_over: 'conflict',
}
const FIELDS: Partial<Record<RequestRefusal, string>> = { bad_day: 'came', too_short: 'texts', needs_why: 'why' }
/** Says why something was not done. */
async function asked<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (err) {
    if (!(err instanceof RequestRefused)) throw err
    const field = FIELDS[err.code]
    throw new HttpError(CODES[err.code], err.message, { reason: err.code, ...(field && { fields: [{ field, message: err.message }] }) })
  }
}
const NOT_THERE = 'There is no such request in this area.'

const Ask = {
  id: z.uuid(),
  /** What somebody may have asked in the middle of a letter. `died`: nothing, and it says that somebody has died. `person`: that a person answers, and no program. */
  asks: z.enum(LETTER_ASKS),
  /** As what it is noted: whoever wants no advertising wants their data not to be used for it. Null for `died`, which is noted with `said_no.add`, and for `person`. */
  what: What.nullable(),
  /** The sentence. Null: this caller may not read what stands there (`words`), or the data of its case is deleted. */
  sentence: z.string().nullable(),
  /** Who has written it, where the letter says so and the area does not hide it. */
  name: z.string().nullable(),
  contact: z.string().nullable(),
  words: z.enum(WORDS),
  /** Whose conversation it is, or with whose own access it was read, when this caller may not read it: they can be asked. */
  person: ChangedBy.nullable(),
  came: Day,
  /** The moment of it: the list is in this order. */
  cameAt: Time,
  by: z.enum(CAME_BY),
  file: InFile,
  /** Of `died`: by what the company may know them, as it stands in the letter. `isWriter`: from there the letter came. Empty too when this caller may not read it. */
  marks: z.array(z.object({ kind: z.enum(MARK_KINDS), is: z.string(), isWriter: z.boolean() })),
  /** By when whoever wrote it needs an answer, by the laws of the newest request. Null: somebody has decided about it, or it asks for nothing. */
  due: Day.nullable(),
  isLate: z.boolean(),
  run: z.object({ id: z.string(), package: z.string(), workflow: z.string() }),
  /** `noted`, of `person`: a person has answered. */
  state: z.enum(ASK_STATES),
  /** The number of the request. */
  request: z.number().int().nullable(),
  /** Of `died`: its number in `said_no.list`. */
  saidNo: z.number().int().nullable(),
  decidedBy: ChangedBy.nullable(),
  decidedAt: Time.nullable(),
}
/** What somebody has said to an agent, or what was read with their own access, is for them alone: here stands only that there is something. */
async function asksOf(runtime: Runtime, area: string, caller: Caller, asks: readonly ShownAsk[]) {
  const runs = asks.map(({ runId }) => runId)
  const [words, talkers] = [await wordsForAll(runtime, area, runs, caller), await runtime.store.inArea(area, (tx) => talkersOfRuns(tx, runs), 'person_asks.talkers')]
  const whose = ({ runId, forPerson }: ShownAsk): string | null => (words.get(runId) === 'others_data' ? (talkers.get(runId) ?? forPerson) : null)
  const names = await namesIn(runtime, area, asks.flatMap((one) => [whose(one), one.decidedBy].flatMap((id) => id ?? [])))
  const personOfId = (id: string | null) => (id === null ? null : { id, name: names.get(id) ?? null })
  return asks.map((one) => {
    const { id, what, said, came, cameAt, by, file, due, isLate, runId, package: pkg, workflow, state, request, saidNo, decidedBy, decidedAt } = one
    const may = words.get(runId)!
    const { sentence = null, name = null, contact = null, marks = [] } = (may === 'shown' && said) || {}
    return { id, asks: what, what: what === 'died' || what === 'person' ? null : notedAs(what), sentence, name, contact, marks, words: may, file: fileView(file, may), person: personOfId(whose(one)), came, cameAt, by, due, isLate, run: { id: runId, package: pkg, workflow }, state, request, saidNo, decidedBy: personOfId(decidedBy), decidedAt }
  })
}
const ASKS = '/api/v1/areas/:area/person-asks'
const askParams = z.object({ area: z.string(), ask: z.uuid() })
const NO_ASK = 'There is no such sentence in this area.'
const ALL = '/api/v1/areas/:area/person-requests'
const ONE = `${ALL}/:request`
const REFUSED = '`error.reason` says why it was refused, such as `changed`: somebody else was faster.'

export const personRequestRoutes = [
  route({
    id: 'person_requests.list',
    method: 'GET',
    path: ALL,
    who: READERS,
    feature: FEATURE,
    summary: 'What people have asked about their own data, what is due first in front, or of those that are over what was done last, 50 at a time.',
    query: z.object({ state: z.enum(['open', 'over']).default('open'), what: What.optional(), /** A name, an address or a part of it, or the number of a request. Only those that are open can be found by a name. */ search: Search.optional(), after: After.optional() }),
    answer: z.object({
      requests: z.array(z.object(Request)),
      next: z.string().nullable(),
      /** `late`: they wait for longer than their law allows. */
      counts: z.object({ open: z.number().int(), late: z.number().int(), over: z.number().int() }),
      /** The laws of the newest request: the next one is mostly of the same. */
      laws: z.array(Law),
      /** The day that it is in the area. */
      today: Day,
    }),
    async handle({ runtime, area, query: { state, what, search, after } }) {
      const { requests, counts, laws } = await runtime.personRequests.list(area, { state, what: what ?? null, text: search ?? null, after: after ?? null, limit: LIMIT })
      const page = requests.slice(0, LIMIT)
      const last = page.at(-1)
      const names = await namesIn(runtime, area, page.map(({ notedBy }) => notedBy))
      return { requests: page.map((one) => requestOf(one, names)), next: last && requests.length > LIMIT ? `${state === 'over' ? last.done! : last.due}~${last.number}` : null, counts, laws, today: todayIn(zoneOf(runtime, area), runtime.clock.now()) }
    },
  }),
  route({
    id: 'person_requests.days',
    method: 'GET',
    path: '/api/v1/areas/:area/person-request-days',
    who: READERS,
    feature: FEATURE,
    summary: 'By when such a request has to be answered, before somebody notes it: what each of these laws says, counted from the day it came.',
    query: z.object({ what: What, laws: z.string().max(200).default('').transform((text, ctx) => {
      const laws = z.array(Law).safeParse(text === '' ? [] : text.split(','))
      if (laws.success) return laws.data
      ctx.addIssue({ code: 'custom', message: 'is not a list of laws such as gdpr,ccpa' })
      return z.NEVER
    }), came: Day }),
    answer: z.object({ ...Days, needsProof: z.boolean() }),
    async handle({ runtime, area, query: { what, laws, came } }) {
      const timeZone = zoneOf(runtime, area)
      const dues = duesOf(laws, what, came, timeZone)
      return { due: dues[0]!.due, send: sendBy(dues[0]!.due, dues[0]!.law, timeZone), heard: heardBy(laws, what, came), latest: latestOf(dues), dues, needsProof: needsProof(what) }
    },
  }),
  route({
    id: 'person_requests.add',
    method: 'POST',
    path: ALL,
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Notes that a person has asked something about their data. The record gets the day, the kind and the laws, and no name. The same `key` twice is one request.',
    body: z.strictObject({
      key: z.uuid(), /** The sentence in a letter that is noted with it, of `person_asks.list`. */ ask: z.uuid().optional(), what: What, laws: z.array(Law).max(REQUEST_LAWS.length), /** The day on which it came, in the time zone of the area. */ came: Day, by: z.enum(CAME_BY),
      name: Name, /** Where the answer goes. */ contact: Line.max(300).nullable(), /** What is looked for: a name, an address, the number of a customer. */ texts: Texts,
    }),
    errors: ['bad_request', 'conflict'],
    status: 201,
    answer: z.object({ number: z.number().int() }),
    async handle({ runtime, area, caller, body: { name, contact, texts, ...rest } }) {
      const { number } = await asked(runtime.personRequests.add(area, { ...rest, who: { name, contact, texts } }, personOf(caller)))
      return { number }
    },
  }),
  route({
    id: 'person_requests.get',
    method: 'GET',
    path: ONE,
    who: READERS,
    feature: FEATURE,
    summary: 'One request, with how far each place is in which something of the person can be, and how much was found there.',
    params,
    answer: z.object({
      ...Request,
      /** Null: for this kind of request nothing is looked for. */
      places: z.object({
        looked: z.array(z.object({
          place: Place,
          /** `failed`: it did not answer, and the program tries again. */
          state: z.enum(['waits', 'looks', 'looked', 'failed']),
          at: Time.nullable(),
          /** Of cases: so many runs of so many were read. */
          seen: z.number().int().nullable(),
          of: z.number().int().nullable(),
          /** So many things there could not be opened: their key or their bytes are lost. */
          notRead: z.number().int(),
          /** How many of what was found there are in which state. */
          found: z.object({ found: z.number().int(), delete: z.number().int(), gone: z.number().int(), right: z.number().int(), stays: z.number().int(), not_them: z.number().int() }),
        })),
        /** Where a person has to look: `studio`, `copies` and one `connection:<name>` for each system that the area is connected with. */
        byHand: z.array(z.object({ place: z.string(), state: z.enum(BY_HAND), by: ChangedBy.nullable(), at: Time.nullable() })),
        /** Events in the record of the area with something of them. Nobody can change or delete these. Null: nobody has looked. */
        events: z.number().int().nullable(),
        /** People with an account here who are called so. Accounts are ended where people sign in. */
        accounts: z.number().int().nullable(),
      }).nullable(),
      mayChange: z.boolean(),
    }),
    async handle({ runtime, area, caller, params: { request: number } }) {
      const found = await runtime.personRequests.get(area, number)
      if (!found) throw new HttpError('not_found', NOT_THERE)
      const { request, counts } = found
      const { places } = request
      const names = await namesIn(runtime, area, [request.notedBy, ...(places?.byHand.flatMap(({ by }) => by ?? []) ?? [])])
      const time = (text: string | null) => (text === null ? null : new Date(text))
      return {
        ...requestOf(request, names), mayChange: caller.kind === 'person' && (caller.areas.get(area)?.has('operator') ?? false),
        places: places && {
          events: places.events, accounts: places.accounts,
          looked: FIND_PLACES.map((place) => {
            const { state, at, seen = null, of = null, notRead = 0 } = places.looked[place]
            const count = (is: string) => counts.find((one) => one.place === place && one.state === is)?.count ?? 0
            return { place, state, at: time(at), seen, of, notRead, found: { found: count('found'), delete: count('delete'), gone: count('gone'), right: count('right'), stays: count('stays'), not_them: count('not_them') } }
          }),
          byHand: places.byHand.map(({ place, state, by, at }) => ({ place, state, at: time(at), by: by === null ? null : { id: by, name: names.get(by) ?? null } })),
        },
      }
    },
  }),
  route({
    id: 'person_requests.finds',
    method: 'GET',
    path: `${ONE}/finds`,
    who: READERS,
    feature: FEATURE,
    summary: 'What was found of the person, 100 at a time, by its place.',
    params,
    query: z.object({ place: Place.optional(), state: z.enum(FIND_STATES).optional(), after: FindAfter.optional() }),
    answer: z.object({ finds: z.array(Find), next: z.string().nullable() }),
    async handle({ runtime, area, caller, params: { request: number }, query: { place, state, after } }) {
      const finds = await runtime.personRequests.finds(area, number, { place: place ?? null, state: state ?? null, after: after ?? null, limit: FINDS }, askerOf(caller, area))
      if (!finds) throw new HttpError('not_found', NOT_THERE)
      const page = finds.slice(0, FINDS)
      const last = page.at(-1)
      const names = await namesIn(runtime, area, page.flatMap(({ by }) => by ?? []))
      return { finds: page.map((one) => findOf(one, names)), next: last && finds.length > FINDS ? `${last.place}~${last.id}` : null }
    },
  }),
  route({
    id: 'person_requests.prove',
    method: 'POST',
    path: `${ONE}/proof`,
    who: CHANGERS,
    feature: FEATURE,
    summary: `Somebody stands up for it that it is this person who asks. From then on the program looks where something of them is. ${REFUSED}`,
    params,
    body: z.strictObject({ version, how: z.enum(PROVEN_HOW) }),
    errors: ['conflict'],
    answer: null,
    handle: async ({ runtime, area, caller, params: { request: number }, body }) => void (await asked(runtime.personRequests.prove(area, number, body, personOf(caller)))),
  }),
  route({
    id: 'person_requests.look',
    method: 'POST',
    path: `${ONE}/look`,
    who: CHANGERS,
    feature: FEATURE,
    summary: `Looks through every place once more, also for other texts. What somebody has decided stays. ${REFUSED}`,
    params,
    body: z.strictObject({ version, /** Null: for the same as before. */ texts: Texts.min(1, 'is empty').nullable() }),
    errors: ['bad_request', 'conflict'],
    answer: null,
    handle: async ({ runtime, area, caller, params: { request: number }, body }) => void (await asked(runtime.personRequests.lookAgain(area, number, body, personOf(caller)))),
  }),
  route({
    id: 'person_requests.decide',
    method: 'POST',
    path: `${ONE}/decisions`,
    who: CHANGERS,
    feature: FEATURE,
    summary: `Says what becomes of what was found: \`delete\`, \`right\` (it was corrected), \`stays\`, \`not_them\` (it is of somebody else), or \`found\` to take a decision back. What is deleted cannot come back. ${REFUSED}`,
    params,
    body: z.strictObject({ version, place: Place, /** Null: everything in this place that nobody has said anything about. */ ids: z.array(Id).min(1).max(1000).nullable(), as: z.enum(['delete', 'right', 'stays', 'not_them', 'found']) }),
    errors: ['conflict'],
    /** `left`: they are for whoever looks after their knowledge base. */
    answer: z.object({ decided: z.number().int(), left: z.number().int() }),
    handle: ({ runtime, area, caller, params: { request: number }, body }) => asked(runtime.personRequests.decide(area, number, body, askerOf(caller, area), personOf(caller))),
  }),
  route({
    id: 'person_requests.place',
    method: 'PUT',
    path: `${ONE}/places`,
    who: CHANGERS,
    feature: FEATURE,
    summary: `What a person has found, or done, in a place in which the program cannot look. ${REFUSED}`,
    params,
    body: z.strictObject({ version, place: Id, state: z.enum(BY_HAND) }),
    errors: ['conflict'],
    answer: null,
    handle: async ({ runtime, area, caller, params: { request: number }, body }) => void (await asked(runtime.personRequests.place(area, number, body, personOf(caller)))),
  }),
  route({
    id: 'person_requests.longer',
    method: 'POST',
    path: `${ONE}/longer`,
    who: CHANGERS,
    feature: FEATURE,
    summary: `Takes the longer time that the laws allow once: the person has to hear in the first time why. ${REFUSED}`,
    params,
    body: z.strictObject({ version }),
    errors: ['conflict'],
    answer: null,
    handle: async ({ runtime, area, caller, params: { request: number }, body }) => void (await asked(runtime.personRequests.longer(area, number, body, personOf(caller)))),
  }),
  route({
    id: 'person_requests.answer',
    method: 'POST',
    path: `${ONE}/answer`,
    who: CHANGERS,
    feature: FEATURE,
    summary: `The person has got their answer. "done" is refused as long as a place was not looked through, or something is undecided or not deleted. What waits is still deleted, and the request is over after it. ${REFUSED}`,
    params,
    body: z.strictObject({ version, answer: z.enum(REQUEST_ANSWERS), why: z.enum(REQUEST_WHYS).nullable(), /** For the record, which nobody can change: no name in it. */ words: z.string().trim().min(1).max(1000).regex(/^[^\0\p{Cs}]*$/u, 'has signs in it that nobody can see').nullable() }),
    errors: ['bad_request', 'conflict'],
    answer: z.object({ isOver: z.boolean() }),
    handle: ({ runtime, area, caller, params: { request: number }, body }) => asked(runtime.personRequests.answer(area, number, body, personOf(caller))),
  }),
  route({
    id: 'person_requests.copy',
    method: 'GET',
    path: `${ONE}/copy`,
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Everything that was found of the person, one JSON object on each line, without what somebody has called the data of another person. Read it before it goes out: a case can hold something of others, too.',
    params,
    errors: ['conflict'],
    answer: { own: 'A file with one JSON object on each line', type: 'application/jsonl' },
    async handle({ runtime, area, caller, params: { request: number } }) {
      const [asker, actor] = [askerOf(caller, area), personOf(caller)]
      // what is refused is refused before the file begins
      const found = await runtime.personRequests.get(area, number)
      if (!found) throw new HttpError('not_found', NOT_THERE)
      const lines = new TransformStream<Uint8Array, Uint8Array>()
      const writer = lines.writable.getWriter()
      const encoder = new TextEncoder()
      const told = whoHears()
      const begun = Promise.withResolvers<void>()
      const work = runtime.personRequests.copy(area, number, asker, actor, async (line) => {
        begun.resolve()
        await writer.write(encoder.encode(line))
      })
      work.then(() => writer.close(), (err: unknown) => (begun.reject(err), writer.abort(err))).catch(() => {})
      await asked(begun.promise)
      // from here on nobody can be told otherwise
      work.catch(told)
      return new Response(lines.readable, { headers: { 'content-type': 'application/jsonl; charset=utf-8', 'content-disposition': `attachment; filename="request-${area}-${number}.jsonl"` } })
    },
  }),
  route({
    id: 'person_asks.list',
    method: 'GET',
    path: ASKS,
    who: READERS,
    feature: FEATURE,
    summary: 'Sentences in letters, messages and forms with which somebody may have asked about their own data, or that say that somebody has died, or that want an answer from a person. A program has found them, and a person says whether it is so. The oldest letter in front, 50 at a time.',
    query: z.object({ state: z.enum(ASK_STATES).default('open'), after: UuidCursor.optional() }),
    answer: z.object({
      asks: z.array(z.object(Ask)),
      next: z.string().nullable(),
      /** So many wait for a person. */
      open: z.number().int(),
      today: Day,
    }),
    async handle({ runtime, area, caller, query: { state, after } }) {
      const { asks, open } = await runtime.personAsks.list(area, { state, after: after ?? null, limit: LIMIT })
      const page = asks.slice(0, LIMIT)
      const last = page.at(-1)
      return { asks: await asksOf(runtime, area, caller, page), next: last && asks.length > LIMIT ? cursorOf(last.cameAt, last.id) : null, open, today: todayIn(zoneOf(runtime, area), runtime.clock.now()) }
    },
  }),
  route({
    id: 'person_asks.get',
    method: 'GET',
    path: `${ASKS}/:ask`,
    who: READERS,
    feature: FEATURE,
    summary: 'One of these sentences.',
    params: askParams,
    answer: z.object(Ask),
    async handle({ runtime, area, caller, params: { ask } }) {
      const found = await runtime.personAsks.get(area, ask)
      if (!found) throw new HttpError('not_found', NO_ASK)
      return (await asksOf(runtime, area, caller, [found]))[0]!
    },
  }),
  route({
    id: 'person_asks.decide',
    method: 'PUT',
    path: `${ASKS}/:ask/state`,
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Says that nobody has asked anything there (`none`), or takes that back (`open`). Of a letter that wants a person, `noted` says that a person has answered. The record gets the kind and the day, and not the sentence. What is a request is noted with `person_requests.add`, and whoever has died with `said_no.add`.',
    params: askParams,
    body: z.strictObject({ state: z.enum(['none', 'open', 'noted']) }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { ask }, body: { state } }) {
      const what = await runtime.personAsks.decide(area, ask, state, personOf(caller))
      if (what === 'not_there') throw new HttpError('not_found', NO_ASK)
      if (what === 'noted') throw new HttpError('conflict', 'Somebody has noted it as a request already.', { reason: 'ask_over' })
      if (what === 'other') throw new HttpError('bad_request', 'Only a letter that wants a person is noted here. A request is noted with `person_requests.add`, and whoever has died with `said_no.add`.')
    },
  }),
]
const zoneOf = ({ settings }: { settings: { areas: ReadonlyArray<{ id: string; timeZone: string }> } }, area: string): string => settings.areas.find(({ id }) => id === area)!.timeZone
