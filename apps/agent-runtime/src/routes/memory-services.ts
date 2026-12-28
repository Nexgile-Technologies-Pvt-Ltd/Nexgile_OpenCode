/**
 * Where the memory of an area is kept (MEM-3, #2083): in this database, or in a memory service of another company. Whoever looks after the memory sees
 * it, and an administrator connects a service. The way back is a change of the setting `memoryServices.<service>` to "nothing", with a reason too.
 */
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { KeyGiven, ServiceConnected } from '../memory-services.ts'
import { settingRefusal } from './area-settings.ts'
import { aboutOf, FEATURE, Memory, READERS } from './memory-shared.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const LIMIT = 50
const CHANGES = { kind: 'roles', roles: ['administrator'], people: true } as const
const Reason = reason('says nothing: write why, for the record')
const params = z.object({ area: z.string(), service: z.string().regex(/^[a-z0-9]{1,40}$/, 'is not the name of a memory service') })
const Place = z.string().trim().min(1, 'is empty').max(1_000)
const Key = z.union([z.strictObject({ value: z.string().max(20_000) }), z.strictObject({ vault: Place }), z.strictObject({ aws: Place }), z.strictObject({ azure: Place })], {
  error: 'is { value } with the key itself, or its place in a key service: { vault }, { aws } or { azure }',
})
const Entry = z.strictObject({ memory: Id, number: z.int().min(1).max(1_000_000_000) })

const notGood = ({ field, problem, message }: Extract<ServiceConnected, { kind: 'not_good' }>): HttpError => new HttpError('bad_request', `The memory service cannot be used so. ${message}`, { reason: problem, fields: [{ field, message }] })
const NO_SERVICE = 'This area has no memory service of another company.'

/** `<number>~<id>`: the last entry of a page. */
const After = z.string().max(300).regex(/^[1-9]\d{0,8}~.+$/, 'is not one that a list has given').transform((text) => ({ number: Number(text.slice(0, text.indexOf('~'))), memory: text.slice(text.indexOf('~') + 1) }))

export const memoryServiceRoutes = [
  route({
    id: 'memory.service',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-service',
    who: READERS,
    feature: FEATURE,
    summary: 'Where the memory of the area is kept: in the database of the Runtime, or in a service of another company, who has said yes to that and why, and how far the entries are on their way.',
    answer: z.object({
      /** Entries that agents may read. The database has all of them in any case. */
      entries: z.number(),
      /** Null: the memory is in the database of the Runtime alone. */
      service: z.object({
        id: z.string(),
        title: z.string(),
        address: z.string().nullable(),
        /** `moving`: the entries go there, and agents read from the database. `used`: agents get what stands there. `leaving`: agents read from the database again, and the service deletes everything of this area. */
        state: z.enum(['moving', 'used', 'leaving']),
        since: Time,
        /** `there`: the service has shown the entry with our text. `waiting`: on its way there. `kept`: the rules of the area keep it here. `changed`: somebody has changed or deleted it in the service. `deleting`: it is to go there; while the service is left, everything that stands there or can stand there. */
        counts: z.object({ there: z.number(), waiting: z.number(), kept: z.number(), changed: z.number(), deleting: z.number() }),
        /** `elsewhere`: in the key service of the company. */
        key: z.enum(['kept', 'missing', 'elsewhere']),
        keyGivenAt: Time.nullable(),
        /** Since when it does not answer or does not take the key, and what it says. Null: it answers. */
        away: z.object({ since: Time, why: z.string() }).nullable(),
        /** Who has said yes, or has brought the entries back. */
        change: z.object({ by: ChangedBy, /** The second administrator, where the settings file asks for one. */ approvedBy: ChangedBy.nullable(), at: Time, reason: z.string() }).nullable(),
        /** The setting does not hold: nobody has saved it here, or pages may set nothing any more. Then no text leaves, and agents read from the database. */
        isBroken: z.boolean(),
      }).nullable(),
      /** The one that the area had last. `left`: so many entries may stand there still, and somebody has said that nobody asks any more. */
      last: z.object({ title: z.string(), overAt: Time, deleted: z.number(), left: z.number().nullable() }).nullable(),
      /** The services that can be connected. `change`: the number of the newest change of the setting, which the next one names. */
      offers: z.array(z.object({ id: z.string(), title: z.string(), address: z.string(), keyAt: z.string(), change: z.number().nullable() })),
      /** A change that waits for a second administrator. */
      waits: z.object({ by: ChangedBy }).nullable(),
      /** Whether pages change settings in this area at all (the part `settings`). */
      canChange: z.boolean(),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area }) {
      const { row, here, counts, left, keyGivenAt, title, address, key, change, isBroken, waits, offers } = await runtime.memoryServicePages.get(area)
      const names = await namesIn(runtime, area, [change?.by, change?.approvedBy, waits?.by].filter((one) => one != null))
      const person = (id: string) => ({ id, name: names.get(id) ?? null })
      const isNow = row !== null && row.state !== 'over'
      return {
        entries: here,
        service: !isNow ? null : {
          id: row.kind, title: title ?? row.kind, address, isBroken, keyGivenAt,
          state: row.state as 'moving' | 'used' | 'leaving',
          since: row.leavingAt ?? row.usedAt ?? row.beganAt,
          counts: { there: counts!.there + counts!.doubt, waiting: counts!.waits, kept: counts!.stays, changed: counts!.differs + counts!.missing, deleting: row.state === 'leaving' ? left : counts!.goes },
          key: key!,
          away: row.awaySince && { since: row.awaySince, why: row.awayWhy ?? '' },
          change: change && { by: person(change.by), approvedBy: change.approvedBy === null ? null : person(change.approvedBy), at: change.at, reason: change.reason },
        },
        last: row?.state === 'over' ? { title: title ?? row.kind, overAt: row.overAt!, deleted: row.deleted, left: row.givenUp } : null,
        offers: offers.map(({ service, ...offer }) => ({ id: service, ...offer })),
        waits: waits && { by: person(waits.by) },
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
    summary: 'Tries a memory service of another company with a made-up entry, and then brings the memory of the area there. Refused (`bad_request`) with what is wrong, such as `key`, `away` or `changes`, when it does not do what it should. It is a change of the setting `memoryServices.<service>`, with its reason in the record.',
    params,
    body: z.strictObject({
      address: z.string().trim().min(1, 'is empty').max(2_000),
      key: Key,
      /** An administrator says yes to it. */
      textsLeaveTheNetwork: z.literal(true, { error: 'has to be true: what agents remember goes to another company, and an administrator says yes to that' }),
      /** The number of the newest change of the setting. Null: there was none, or the service was taken away. */
      replaces: z.int().min(1).max(2_147_483_647).nullable(),
      reason: Reason,
    }),
    errors: ['conflict', 'unavailable'],
    /** `waits`: another administrator has to agree first, and then somebody gives the key. */
    answer: z.object({ state: z.enum(['connected', 'waits']) }),
    async handle({ runtime, area, caller, params: { service }, body: { address, key, replaces, reason: why } }) {
      if (!hasFeature(runtime.settings, area, 'settings')) throw new HttpError('conflict', 'In this area nobody changes settings on a page: the part "settings" is off.', { reason: 'only_in_file' })
      const by = personOf(caller).id
      const answer = await runtime.memoryServicePages.connect(area, { service, address, key: key as KeyGiven, replaces, reason: why, by })
      if (answer === null) throw new HttpError('not_found', 'The Runtime knows no such memory service.')
      if (answer.kind === 'not_good') throw notGood(answer)
      if (answer.kind === 'refused') throw settingRefusal(answer)
      runtime.log.info('memory_service_connected', { area, service, by, waits: answer.kind === 'waits' })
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
    body: z.strictObject({ value: z.string().max(20_000) }),
    errors: ['conflict', 'unavailable'],
    answer: null,
    async handle({ runtime, area, caller, body: { value } }) {
      const by = personOf(caller).id
      const answer = await runtime.memoryServicePages.giveKey(area, value, by)
      if (answer.kind === 'no_service') throw new HttpError('not_found', NO_SERVICE)
      if (answer.kind === 'elsewhere') throw new HttpError('conflict', 'The key of this memory service lies in the key service of the company. Change it there.', { reason: 'elsewhere' })
      if (answer.kind === 'not_good') throw notGood(answer)
      runtime.log.info('memory_service_key_given', { area, by })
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
    body: z.strictObject({ reason: Reason }),
    errors: ['conflict'],
    answer: z.object({ /** So many entries may stand there still. */ left: z.number() }),
    async handle({ runtime, area, caller, body }) {
      const actor = personOf(caller)
      const answer = await runtime.memoryServices.desk.giveUp(area, body.reason, actor)
      if (!answer) throw new HttpError('conflict', 'No memory service is deleting anything of this area now. Bring the entries back first.', { reason: 'not_leaving' })
      runtime.log.warn('memory_service_given_up', { area, left: answer.left, by: actor.id })
      return answer
    },
  }),
]
