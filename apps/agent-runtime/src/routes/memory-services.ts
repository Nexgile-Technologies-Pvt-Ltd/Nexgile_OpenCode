/**
 * Where the memory of an area is kept (MEM-3, #2083): in this database, or in a memory service of another company. Whoever looks after the memory sees
 * it, and an administrator connects a service. While an area moves from one to another there are two of them (REM-1, #2165). The way back, and the way
 * to stop a move, is a change of the setting `memoryServices.<service>` to "nothing", with a reason too.
 */
import type { Join as ToolJoin } from '@nexgile/agent-runtime/agent-memory'
import { namedPlace } from '@nexgile/agent-runtime/secrets'
import { CALLS_TO_DO_WITHOUT } from '@nexgile/agent-spec/memory-service'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { KeyGiven, PlaceNow, ServiceConnected, ServiceTried } from '../memory-services.ts'
import { settingRefusal } from './area-settings.ts'
import { aboutOf, FEATURE, Memory, READERS } from './memory-shared.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const LIMIT = 50
const CHANGES = { kind: 'roles', roles: ['administrator'], people: true } as const
const Reason = reason('says nothing: write why, for the record')
const ServiceName = z.string().regex(/^[a-z0-9]{1,40}$/, 'is not the name of a memory service')
const params = z.object({ area: z.string(), service: ServiceName })
const Place = z.string().trim().min(1, 'is empty').max(1_000)
const Key = z.union([z.strictObject({ value: z.string().max(20_000) }), z.strictObject({ vault: Place }), z.strictObject({ aws: Place }), z.strictObject({ azure: Place }), z.strictObject({ google: Place }), namedPlace], {
  error: 'is { value } with the key itself, its place in a key service ({ vault }, { aws }, { azure } or { google }), or { named } with the name of a secret of the area',
})
const Entry = z.strictObject({ memory: Id, number: z.int().min(1).max(1_000_000_000) })

/** The number of the newest change of the setting. Null: there was none, or the service was taken away. */
const Replaces = z.int().min(1).max(2_147_483_647).nullable()

const SignIn = z.enum(['machine', 'workload', 'key'])
/** What a service asks for beside its address, such as the region. */
const PlaceFields = z.object({ region: z.string(), memory: z.string(), store: z.string(), project: z.string(), engine: z.string(), tenant: z.string(), client: z.string(), header: z.string() }).partial()
const Promises = z.object({
  /** Whose memory it is, forgetting each entry when its time is over, and finding in the whole area: who does it. `here`: the service does not, so the Runtime does. */
  owner: z.enum(['there', 'here']), ends: z.enum(['there', 'here']), area: z.enum(['there', 'here']),
  /** After so many seconds a new entry is found, as the company says. Null: at once. */
  foundAfter: z.number().nullable(),
  /** What the service calls the part that would write facts of its own out of a talk. The Runtime leaves it off. Null: it has none, or nobody here knows it. */
  ownFacts: z.string().nullable(),
})
const Talks = z.object({
  /** `on`: they go there, and what others add to them there comes back. `leaving`: the service deletes those that stood there. */
  state: z.enum(['on', 'leaving']),
  since: Time,
  /** `there`: every message of so many is there. `waiting`: something of them is on its way. `deleting`: the service is to delete them. */
  counts: z.object({ there: z.number(), waiting: z.number(), deleting: z.number() }),
  /** Since when it takes none, and what it says. Null: it takes them. */
  away: z.object({ since: Time, why: z.string() }).nullable(),
})

const Calls = z.array(z.enum(CALLS_TO_DO_WITHOUT))

/** What goes into the fields of a tool: JSON with words in braces, such as `{ "user_id": "{owner}", "content": "{text}" }`. */
const Give = z.record(z.string().max(200), z.unknown())
const Where = z.string().max(300)
const Joined = { /** The name of the tool. */ tool: z.string().max(200), /** Of the tool as it was looked at. With another one nothing goes there. */ digest: z.string().max(100), give: Give }
/** Which tool of an MCP server does which call. The Runtime needs the first three, and does something else instead of the others. */
const Join = z.strictObject({
  write: z.strictObject(Joined),
  /** Where its answer has the entries: names of fields with dots between them. `next`: what leads to the next page. `none`: what it says instead of an empty list. `from`: the number of its first page. What is left out is found out when it is tried. */
  list: z.strictObject({ ...Joined, entries: Where.optional(), id: Where.optional(), text: Where.optional(), next: Where.optional(), none: Where.optional(), from: z.int().min(0).max(1).optional() }),
  delete: z.strictObject(Joined),
  change: z.strictObject(Joined).optional(),
  read: z.strictObject({ ...Joined, text: Where.optional() }).optional(),
  find: z.strictObject({ ...Joined, entries: Where.optional(), id: Where.optional(), text: Where.optional(), likeness: Where.optional() }).optional(),
  forget: z.strictObject(Joined).optional(),
})
const Words = z.array(z.string())
const Tried = z.object({
  at: Time,
  /** What is wrong, such as `key`, `away` or `wrong`. Null: it does what it should. */
  problem: z.string().nullable(),
  message: z.string().nullable(),
  /** Each thing that was looked at, for a service of the company's own: `missing` is a call that it does not have, and `not_looked` one that nobody could look at, because something before it was wrong. */
  lines: z.array(z.object({ id: z.string(), is: z.enum(['ok', 'wrong', 'missing', 'not_looked']), problem: z.string().nullable() })).nullable(),
  slowestMs: z.number().nullable(),
  /** After so long a question found the made-up entry. Null: longer than the trial, or nobody has looked. */
  foundAfterMs: z.number().nullable(),
})

const Service = z.object({
  id: z.string(),
  title: z.string(),
  address: z.string().nullable(),
  place: PlaceFields,
  /** `machine` and `workload`: as what the Runtime is in the cloud, without a key. Null: the setting does not hold, so nobody can say it. */
  signIn: SignIn.nullable(),
  promises: Promises.nullable(),
  /** The calls that the service does not have. An administrator has said that this is fine, and the Runtime does without them. */
  without: Calls,
  /** How the tools of an MCP server are joined. Null: it is no such server, or the setting does not hold. */
  join: Join.nullable(),
  /** The last trial of it. Null: nobody has tried it since this version of the Runtime. */
  tried: Tried.nullable(),
  /** `moving`: the entries go there, and agents read from where they did before. `used`: agents get what stands there. `leaving`: no agent reads there any more, and the service deletes everything of this area. */
  state: z.enum(['moving', 'used', 'leaving']),
  since: Time,
  /** `there`: the service has shown the entry with our text. `waiting`: on its way there. `kept`: the rules of the area keep it here. `changed`: somebody has changed or deleted it in the service. `deleting`: it is to go there; while the service is left, everything that stands there or can stand there. */
  counts: z.object({ there: z.number(), waiting: z.number(), kept: z.number(), changed: z.number(), deleting: z.number() }),
  /** `elsewhere`: in the key service of the company. `none`: the Runtime signs in without one. `named`: a secret of the area, whose name `secret` is. */
  key: z.enum(['kept', 'missing', 'elsewhere', 'none', 'named']),
  secret: z.string().nullable(),
  keyGivenAt: Time.nullable(),
  /** Since when it does not answer or does not take the key, and what it says. Null: it answers. */
  away: z.object({ since: Time, why: z.string() }).nullable(),
  /** Who has said yes, or has brought the entries back. */
  change: z.object({ number: z.number(), by: ChangedBy, /** The second administrator, where the settings file asks for one. */ approvedBy: ChangedBy.nullable(), at: Time, reason: z.string() }).nullable(),
  /** The setting does not hold: nobody has saved it here, pages may set nothing any more, or the settings file or the rules of the organisation do not allow the service any more. Then no text leaves, and agents read from the database. */
  isBroken: z.boolean(),
  /** The conversations of the area, where they are kept there too. Null: they are not. */
  talks: Talks.nullable(),
})
type Shown = z.input<typeof Service>
const triedOf = ({ at, problem, message, lines, slowestMs, foundAfterMs }: ServiceTried): z.input<typeof Tried> => ({ at, problem, message, lines, slowestMs, foundAfterMs })
function serviceOf({ row, service: id, counts, left, change, talks, ...one }: PlaceNow, names: ReadonlyMap<string, string>): Shown {
  const person = (who: string) => ({ id: who, name: names.get(who) ?? null })
  const { title, address, place, signIn, promises, without, join, key, secret, keyGivenAt, isBroken } = one
  return {
    id, title, address, place, signIn, promises, without: [...without], join: join as Shown['join'], key, secret, keyGivenAt, isBroken,
    tried: row.tried && row.triedAt && triedOf({ ...row.tried, at: row.triedAt }),
    state: row.state as Shown['state'],
    since: row.leavingAt ?? row.usedAt ?? row.beganAt,
    counts: { there: counts.there + counts.doubt, waiting: counts.waits, kept: counts.stays, changed: counts.differs + counts.missing, deleting: row.state === 'leaving' ? left : counts.goes },
    away: row.awaySince && { since: row.awaySince, why: row.awayWhy ?? '' },
    talks: talks && row.talks && {
      state: row.talks,
      since: row.talksSince!,
      counts: { there: talks.there, waiting: talks.waits, deleting: talks.goes },
      away: row.talksAwaySince && { since: row.talksAwaySince, why: row.talksAwayWhy ?? '' },
    },
    change: change && { number: change.number, by: person(change.by), approvedBy: change.approvedBy === null ? null : person(change.approvedBy), at: change.at, reason: change.reason },
  }
}

const onlyInFile = (): HttpError => new HttpError('conflict', 'In this area nobody changes settings on a page: the part "settings" is off.', { reason: 'only_in_file' })
/** Beside the field, what was looked at one by one and is not right, so that somebody sees everything at once: `check.<what>`, with the word `wrong`, `missing` or `not_looked`. */
const notGood = ({ field, problem, message, lines }: Extract<ServiceConnected, { kind: 'not_good' }>): HttpError =>
  new HttpError('bad_request', `The memory service cannot be used so. ${message}`, { reason: problem, fields: [{ field, message }, ...(lines ?? []).flatMap(({ id, is, problem: what }) => (is === 'ok' ? [] : [{ field: `check.${id}`, code: is, message: what ?? 'Nobody could look at it, because something before it is wrong.' }]))] })
const NO_SERVICE = 'This area has no memory service of another company.'

/** `<number>~<id>`: the last entry of a page. */
const After = z.string().max(300).regex(/^[1-9]\d{0,8}~.+$/, 'is not one that a list has given').transform((text) => ({ number: Number(text.slice(0, text.indexOf('~'))), memory: text.slice(text.indexOf('~') + 1) }))

export const memoryServiceRoutes = [
  route({
    id: 'memory.service',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-service',
    // whoever connects one sees where it is and how many entries it has, and none of them
    who: { kind: 'roles', roles: ['operator', 'auditor', 'administrator'] },
    feature: FEATURE,
    summary: 'Where the memory of the area is kept: in the database of the Runtime, or in a service of another company, who has said yes to that and why, and how far the entries are on their way.',
    answer: z.object({
      /** Entries that agents may read. The database has all of them in any case. */
      entries: z.number(),
      /** The one that agents read from. While there is none, the one that the entries go to first, or one that is left. Null: the memory is in the database of the Runtime alone. */
      service: Service.nullable(),
      /** The others that have something of the area: the one that it moves to while agents still read from the first, and those that delete. */
      others: z.array(Service),
      /** The one that the area had last. `left`: so many entries may stand there still, and somebody has said that nobody asks any more. */
      last: z.object({ title: z.string(), overAt: Time, deleted: z.number(), left: z.number().nullable() }).nullable(),
      /** The services that the Runtime knows. */
      offers: z.array(z.object({
        id: z.string(),
        title: z.string(),
        /** The company behind it. Null: it is one of your own company. */
        vendor: z.string().nullable(),
        /** Its public address. Null: it comes out of the fields, or everybody has another one (`needsAddress`). */
        address: z.string().nullable(),
        addressExample: z.string(),
        needsAddress: z.boolean(),
        /** What an administrator says beside the address. `onlyWith`: with these ways of signing in alone. `optionalWith`: with these ways nobody has to say it. */
        fields: z.array(z.object({ name: z.enum(['region', 'memory', 'store', 'project', 'engine', 'tenant', 'client', 'header']), example: z.string(), choices: z.array(z.string()), onlyWith: z.array(SignIn).nullable(), optionalWith: z.array(SignIn) })),
        /** The ways to sign in, the usual one first. */
        signIn: z.array(SignIn),
        /** Where people find the key, and how it looks when it is more than one word. Null: whoever runs the service has made it. */
        keyAt: z.string().nullable(),
        keyForm: z.enum(['aws', 'service_account']).nullable(),
        promises: Promises,
        /** It can lack some of its calls, when an administrator says that this is fine ("without"). */
        mayLack: z.boolean(),
        /** It is a server with tools, and an administrator joins them (`memory.service_tools`, and then "join"). */
        joins: z.boolean(),
        /** What of it can keep the conversations of the area too, and give back what others add to them there. Null: nothing, or nobody talks with an agent in this area. */
        talks: z.object({ title: z.string() }).nullable(),
        /** The number of the newest change of the setting, which the next one names. */
        change: z.number().nullable(),
        /** Why this area may not use it. Null: it may. */
        whyNot: z.string().nullable(),
        /** Who has said so: a version of the rules of the whole organisation, or whoever runs the Runtime, in the settings file. */
        forbiddenBy: z.enum(['organization', 'settings_file']).nullable(),
      })),
      /** A change that waits for a second administrator. */
      waits: z.object({ by: ChangedBy, service: z.string() }).nullable(),
      /** Somebody has stopped the area: nothing new goes to a service until the stop is lifted. What is to be deleted there still is. */
      isStopped: z.boolean(),
      /** Whether pages change settings in this area at all (the part `settings`). */
      canChange: z.boolean(),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area }) {
      const { here, now, others, last, waits, isStopped, offers } = await runtime.memoryServicePages.get(area)
      const names = await namesIn(runtime, area, [now, ...others].flatMap((one) => [one?.change?.by, one?.change?.approvedBy]).concat(waits?.by).filter((one) => one != null))
      return {
        entries: here,
        service: now && serviceOf(now, names),
        others: others.map((one) => serviceOf(one, names)),
        last,
        offers: offers.map(({ service, needsAddress = false, mayLack = false, joins = false, keyForm = null, fields, signIn, forbidden, ...offer }) => ({
          ...offer, id: service, whyNot: forbidden?.message ?? null, forbiddenBy: forbidden?.by ?? null, needsAddress, mayLack, joins, keyForm, signIn: [...signIn],
          fields: fields.map(({ name, example, choices = [], onlyWith = null, optionalWith = [] }) => ({ name, example, choices: [...choices], onlyWith: onlyWith && [...onlyWith], optionalWith: [...optionalWith] })),
        })),
        waits: waits && { by: { id: waits.by, name: names.get(waits.by) ?? null }, service: waits.service },
        isStopped,
        canChange: hasFeature(runtime.settings, area, 'settings'),
        timeZone: runtime.settings.areas.find(({ id }) => id === area)!.timeZone,
      }
    },
  }),
  route({
    id: 'memory.connect_service',
    method: 'PUT',
    path: '/api/v1/areas/:area/memory-service/:service',
    who: CHANGES,
    feature: FEATURE,
    summary: 'Tries a memory service of another company with a made-up entry, and then brings the memory of the area there. Refused (`bad_request`) with what is wrong, such as `key`, `away`, `changes`, or `wrong` and `lacks` for a service of your own company, when it does not do what it should. It is a change of the setting `memoryServices.<service>`, with its reason in the record.',
    params,
    body: z.strictObject({
      /** Left out: the public one of the service, or the one of its region. */
      address: z.string().trim().min(1, 'is empty').max(2_000).optional(),
      /** What the service asks for beside it (`offers.fields`), such as its region. */
      place: z.record(z.string().max(40), z.string().max(500)).optional(),
      /** Left out: the usual way of the service. `machine` and `workload` need no key. */
      signIn: SignIn.optional(),
      /** Where the sign-in of Azure is, for a cloud of its own. */
      signInAddress: z.string().trim().min(1, 'is empty').max(2_000).optional(),
      /** Left out where the Runtime signs in as what it is in the cloud, and where the service is connected already and keeps its key. */
      key: Key.optional(),
      /** The calls that a service of the company's own does not have (`offers.mayLack`). Whoever leaves one out is told what the Runtime does in its place, with `lacks`. */
      without: Calls.max(CALLS_TO_DO_WITHOUT.length).optional(),
      /** How the tools of an MCP server are joined (`offers.joins`). What it does not say about the answers is found out with two made-up entries, and saved with it. A field `join.<call>` of a refusal names what is wrong. */
      join: Join.optional(),
      /** An administrator says yes to it. */
      textsLeaveTheNetwork: z.literal(true, { error: 'has to be true: what agents remember leaves this network, and an administrator says yes to that' }),
      replaces: Replaces,
      /** The service that agents read from, as whoever connects another one has seen it (the `id` of the one that is `used`), because it deletes everything then. Null: the database of the Runtime. When it is another one now, the answer is `conflict` with `behind`. Left out: nobody looks. */
      instead: ServiceName.nullable().optional(),
      /** The conversations of the area are kept there too (`offers.talks`). Left out: as before, and not at the first time. */
      talks: z.boolean().optional(),
      reason: Reason,
    }),
    errors: ['conflict', 'unavailable'],
    /** `waits`: another administrator has to agree first, and then somebody gives the key. `foundAfterMs`: so long it took until a question found the made-up entry. Null: longer than the trial, or nobody has looked. */
    answer: z.object({ state: z.enum(['connected', 'waits']), foundAfterMs: z.number().nullable() }),
    async handle({ runtime, area, caller, params: { service }, body: { key, replaces, reason: why, textsLeaveTheNetwork: _yes, join, ...where } }) {
      if (!hasFeature(runtime.settings, area, 'settings')) throw onlyInFile()
      const by = personOf(caller).id
      const answer = await runtime.memoryServicePages.connect(area, { ...where, ...(join && { join: join as ToolJoin }), service, key: (key as KeyGiven | undefined) ?? null, replaces, reason: why, by })
      if (answer === null) throw new HttpError('not_found', 'The Runtime knows no such memory service.')
      if (answer.kind === 'not_good') throw notGood(answer)
      if (answer.kind === 'refused') throw settingRefusal(answer)
      runtime.log.info('memory_service_connected', { area, service, by, waits: answer.kind === 'waits' })
      return { state: answer.kind, foundAfterMs: answer.kind === 'connected' ? answer.foundAfterMs : null }
    },
  }),
  route({
    id: 'memory.service_tools',
    method: 'POST',
    path: '/api/v1/areas/:area/memory-service/:service/tools',
    who: CHANGES,
    feature: FEATURE,
    summary: 'Looks at the tools of an MCP server that is to keep the memory of the area, before anything is saved, and proposes which of them does which call of a memory service. Nothing is written there. What the server says about itself and its tools is shown as it is, and nobody has checked it.',
    params,
    body: z.strictObject({
      address: z.string().trim().min(1, 'is empty').max(2_000),
      /** `header`: the name of the header that has the key. Left out: `Authorization: Bearer`. */
      place: z.record(z.string().max(40), z.string().max(500)).optional(),
      /** Left out where the server is connected already and keeps its key. */
      key: Key.optional(),
    }),
    errors: ['conflict', 'unavailable'],
    answer: z.object({
      server: z.object({ name: z.string().nullable(), version: z.string().nullable() }),
      tools: z.array(z.object({
        name: z.string(), title: z.string().nullable(), description: z.string().nullable(), digest: z.string().nullable(),
        /** Why nobody can use it. Null: it can be used. */
        problem: z.string().nullable(),
        fields: z.array(z.object({ name: z.string(), description: z.string().nullable(), isRequired: z.boolean(), kinds: z.array(z.string()), /** Null: anything of its kind. */ choices: z.array(z.unknown()).nullable() })),
      })),
      proposal: z.object({ write: z.object(Joined), find: z.object(Joined), read: z.object(Joined), change: z.object(Joined), delete: z.object(Joined), list: z.object(Joined), forget: z.object(Joined) }).partial(),
      /** What can go into the fields of each call, such as `{text}` or `{owner}`. */
      words: z.object({ write: Words, find: Words, read: Words, change: Words, delete: Words, list: Words, forget: Words }),
    }),
    async handle({ runtime, area, caller, params: { service }, body: { key, ...where } }) {
      if (!hasFeature(runtime.settings, area, 'settings')) throw onlyInFile()
      const by = personOf(caller).id
      const answer = await runtime.memoryServicePages.tools(area, { ...where, service, key: (key as KeyGiven | undefined) ?? null, by })
      if (answer === null) throw new HttpError('not_found', 'This memory service has no tools to join.')
      if (answer.kind === 'not_good') throw notGood(answer)
      if (answer.kind === 'refused') throw settingRefusal(answer)
      runtime.log.info('memory_service_tools', { area, service, by, tools: answer.tools.length })
      const { server, tools, proposal, words } = answer
      return { server, tools, proposal, words }
    },
  }),
  route({
    id: 'memory.try_service',
    method: 'POST',
    path: '/api/v1/areas/:area/memory-service/:service/try',
    who: CHANGES,
    feature: FEATURE,
    summary: 'Tries the memory service of the area once more, with made-up entries alone, and says what came out. The page keeps it. Nothing of the area is changed, and entries go on as before.',
    params,
    body: z.strictObject({}),
    errors: ['unavailable'],
    answer: Tried,
    async handle({ runtime, area, caller, params: { service } }) {
      const tried = await runtime.memoryServicePages.tryAgain(area, service)
      if (tried === null) throw new HttpError('not_found', 'This area does not use this memory service.')
      runtime.log.info('memory_service_tried', { area, service, by: personOf(caller).id, problem: tried.problem })
      return triedOf(tried)
    },
  }),
  route({
    id: 'memory.service_talks',
    method: 'PUT',
    path: '/api/v1/areas/:area/memory-service/:service/talks',
    who: CHANGES,
    feature: FEATURE,
    summary: 'Says whether the conversations of the area are kept in this memory service too. Before the first one goes there, the Runtime tries it with a made-up conversation. When they are not to be kept there any more, the service deletes them, and here nothing changes. It is a change of the setting `memoryServices.<service>`, with its reason in the record.',
    params,
    body: z.strictObject({ isOn: z.boolean(), replaces: Replaces, reason: Reason }),
    errors: ['conflict', 'unavailable'],
    /** `waits`: another administrator has to agree first. */
    answer: z.object({ state: z.enum(['changed', 'waits']) }),
    async handle({ runtime, area, caller, params: { service }, body: { isOn, replaces, reason: why } }) {
      if (!hasFeature(runtime.settings, area, 'settings')) throw onlyInFile()
      const by = personOf(caller).id
      const answer = await runtime.memoryServicePages.keepTalks(area, service, { isOn, replaces, reason: why, by })
      if (answer === null) throw new HttpError('not_found', 'This area does not use this memory service.')
      if (answer.kind === 'not_good') throw notGood(answer)
      if (answer.kind === 'refused') throw settingRefusal(answer)
      runtime.log.info('memory_service_talks', { area, service, isOn, by, waits: answer.kind === 'waits' })
      return { state: answer.kind }
    },
  }),
  route({
    id: 'memory.give_service_key',
    method: 'PUT',
    path: '/api/v1/areas/:area/memory-service-key',
    who: CHANGES,
    feature: FEATURE,
    summary: 'Gives another key for the memory service of the area. It has to open the same account: a key with which the entries of the area cannot be seen is refused (`other_account`). No route gives a key out again.',
    body: z.strictObject({ value: z.string().max(20_000), /** Which one, while the area moves from one to another. Left out: the one that agents read from. */ service: ServiceName.optional(), /** For one that uses a secret of the area: why it gets its own key again. That is a change of its setting. */ reason: Reason.optional() }),
    errors: ['conflict', 'unavailable'],
    /** `waits`: another administrator has to agree first that it gets its own again. The key is given after that. */
    answer: z.object({ state: z.enum(['given', 'waits']) }),
    async handle({ runtime, area, caller, body: { value, service, reason: why } }) {
      const by = personOf(caller).id
      const answer = await runtime.memoryServicePages.giveKey(area, service ?? null, value, by, why ?? null)
      if (answer.kind === 'no_service') throw new HttpError('not_found', NO_SERVICE)
      if (answer.kind === 'named') throw new HttpError('conflict', `This memory service uses the secret "${answer.secret}" of the area. Renew that one, or say with "reason" why the service gets its own key again.`, { reason: 'named' })
      if (answer.kind === 'refused') throw settingRefusal(answer)
      if (answer.kind === 'elsewhere') throw new HttpError('conflict', 'The key of this memory service lies in the key service of the company. Change it there.', { reason: 'elsewhere' })
      if (answer.kind === 'not_good') throw notGood(answer)
      runtime.log.info('memory_service_key_given', { area, by })
      return { state: answer.kind }
    },
  }),
  route({
    id: 'memory.service_differences',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-service-differences',
    who: READERS,
    feature: FEATURE,
    summary: 'Entries that somebody has changed or deleted in the memory service of the area, and not here, 50 at a time. Agents do not get one that was deleted there, and of one that was changed they get the text that stands here.',
    query: z.object({ after: After.optional() }),
    answer: z.object({ entries: z.array(z.object({ ...Memory, number: z.number(), /** What stands here. */ text: z.string(), is: z.enum(['changed', 'deleted']) })), next: z.string().nullable() }),
    async handle({ runtime, area, query: { after } }) {
      const found = await runtime.memoryServices.desk.differences(area, after ?? null, LIMIT)
      const entries = found.slice(0, LIMIT)
      const last = entries.at(-1)
      return { entries: entries.map(({ about, ...entry }) => ({ ...entry, about: aboutOf(about) })), next: last && found.length > LIMIT ? `${last.number}~${last.id}` : null }
    },
  }),
  route({
    id: 'memory.settle_differences',
    method: 'POST',
    path: '/api/v1/areas/:area/memory-service-differences/settle',
    who: CHANGES,
    feature: FEATURE,
    summary: 'Says what holds where somebody has changed or deleted entries in the memory service. `write`: what stands here is written there once more. `delete`: they are deleted here too. What has to stay for a legal case stays.',
    body: z.strictObject({ entries: z.array(Entry).min(1).max(1_000), how: z.enum(['write', 'delete']), reason: Reason }),
    answer: z.object({ /** For so many it was done. The others were settled already. */ done: z.number(), /** How many have to stay for a legal case. */ held: z.number() }),
    async handle({ runtime, area, caller, body: { entries, how, reason: why } }) {
      const actor = personOf(caller)
      const answer = await runtime.memoryServices.desk.settle(area, entries, how, why, actor)
      runtime.log.info('memory_differences_settled', { area, how, entries: answer.done, by: actor.id })
      return answer
    },
  }),
  route({
    id: 'memory.give_up_service',
    method: 'POST',
    path: '/api/v1/areas/:area/memory-service-give-up',
    who: CHANGES,
    feature: FEATURE,
    summary: 'Ends the way back out of a memory service that does not delete, for example because its contract has ended. What stands there still is not asked for any more, and how much that is stays in the record.',
    body: z.strictObject({ reason: Reason, /** Which one. Left out: the only one that is left. */ service: ServiceName.optional() }),
    errors: ['conflict'],
    answer: z.object({ /** So many entries may stand there still. */ left: z.number(), /** And so many conversations. */ conversations: z.number() }),
    async handle({ runtime, area, caller, body }) {
      const actor = personOf(caller)
      const answer = await runtime.memoryServices.desk.giveUp(area, body.service ?? null, body.reason, actor)
      if (!answer) throw new HttpError('conflict', 'No memory service is deleting anything of this area now. Bring the entries back first.', { reason: 'not_leaving' })
      runtime.log.warn('memory_service_given_up', { area, left: answer.left, by: actor.id })
      return answer
    },
  }),
]
