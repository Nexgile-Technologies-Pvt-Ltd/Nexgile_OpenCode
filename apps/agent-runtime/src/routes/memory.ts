/** What agents remember from one case for the next one (docs/agents/memory.md): who looks into it, puts an entry right and deletes one. */
import { MOST_TEXT, type MemoryDeed } from '@nexgile/agent-runtime/agent-memory'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, reason, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const LIMIT = 50
/** Without half of a character and the sign 0, which PostgreSQL does not take. */
const Text = z.string().trim().min(1, 'is empty').max(MOST_TEXT, `is longer than ${MOST_TEXT} characters`).regex(/^[^\0\p{Cs}]*$/u, 'has signs in it that nobody can see')

const Memory = {
  id: z.string(),
  package: z.string(),
  agent: z.string(),
  /** The field of the input, and its value. `hidden`: the area hides it. `long`: only a digest of it is kept. Null: one memory for all cases of the area. */
  about: z.object({ field: z.string(), is: z.enum(['plain', 'hidden', 'long']), value: z.string().nullable() }).nullable(),
}
const aboutOf = (about: { field: string; is: 'plain' | 'hidden' | 'long'; value?: string } | null) => about && { field: about.field, is: about.is, value: about.value ?? null }

const params = z.object({ area: z.string(), memory: Id })
const entryParams = params.extend({ number: z.string().regex(/^[1-9]\d{0,8}$/, 'is not the number of an entry') })
const READERS = { kind: 'roles', roles: ['operator', 'auditor'] } as const
const CHANGERS = { kind: 'roles', roles: ['operator'], people: true } as const
/** The version that the person had before them. */
const version = z.number().int().min(1).max(1_000_000_000)
const Reason = reason('says nothing: write why, for the record')

function assertDone(deed: MemoryDeed): void {
  if (deed === 'gone') throw new HttpError('not_found', 'This is not remembered any more.')
  if (deed === 'changed') throw new HttpError('conflict', 'This entry has changed meanwhile. Read it again.', { reason: 'changed' })
}

export const memoryRoutes = [
  route({
    id: 'memory.list',
    method: 'GET',
    path: '/api/v1/areas/:area/memory',
    who: READERS,
    summary: 'What agents remember, the memory that changed last first, 50 at a time. Without those of tries.',
    query: z.object({ /** Words of an entry, or whom it is about, such as the number of a customer. */ search: Search.optional(), package: Id.optional(), agent: Id.optional(), after: Cursor.optional() }),
    answer: z.object({
      memories: z.array(z.object({ ...Memory, entries: z.number(), changedAt: Time })),
      next: z.string().nullable(),
      /** The agents of this area that remember something. */
      agents: z.array(z.object({ package: z.string(), agent: z.string() })),
    }),
    async handle({ runtime, area, query: { search, package: name, agent, after } }) {
      const { memories, agents } = await runtime.memory.list(area, { text: search ?? null, package: name ?? null, agent: agent ?? null, after: after ? { changedAt: after.at, id: after.id } : null, limit: LIMIT })
      const page = memories.slice(0, LIMIT)
      const last = page.at(-1)
      return { memories: page.map(({ about, ...rest }) => ({ ...rest, about: aboutOf(about) })), next: last && memories.length > LIMIT ? cursorOf(last.changedAt, last.id) : null, agents }
    },
  }),
  route({
    id: 'memory.get',
    method: 'GET',
    path: '/api/v1/areas/:area/memory/:memory',
    who: READERS,
    summary: 'What an agent remembers about one subject: each entry, the newest first, with what stood there before.',
    params,
    answer: z.object({
      ...Memory,
      entries: z.array(z.object({
        number: z.number(),
        /** The newest first. `run`: the agent wrote it in this run. `by`: a person corrected it. */
        versions: z.array(z.object({ version: z.number(), text: z.string(), at: Time, until: Time, run: z.string().nullable(), by: ChangedBy.nullable(), reason: z.string().nullable() })),
      })),
    }),
    async handle({ runtime, area, params: { memory: id } }) {
      const found = await runtime.memory.get(area, id)
      if (!found) throw new HttpError('not_found', 'This is not remembered any more.')
      const { memory, entries } = found
      const names = await namesIn(runtime, area, entries.flatMap(({ versions }) => versions.flatMap(({ person }) => person ?? [])))
      return {
        ...memory,
        about: aboutOf(memory.about),
        entries: entries.map(({ number, versions }) => ({
          number,
          versions: versions.map(({ version: of, text, at, until, runId, person, reason: why }) => ({ version: of, text, at, until, run: runId, by: person === null ? null : { id: person, name: names.get(person) ?? null }, reason: why })),
        })),
      }
    },
  }),
  route({
    id: 'memory.correct',
    method: 'PUT',
    path: '/api/v1/areas/:area/memory/:memory/entries/:number',
    who: CHANGERS,
    summary: 'Puts an entry right. What stood there before stays in its history. Refused (`conflict`): `changed`, when it is another version by now, and `hidden`, when the text holds a value that the area hides.',
    params: entryParams,
    body: z.strictObject({ version, text: Text, reason: Reason }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { memory: id, number }, body }) {
      const actor = personOf(caller)
      const deed = await runtime.memory.correct(area, id, { number: Number(number), version: body.version }, body, actor)
      if (deed === 'hidden') throw new HttpError('conflict', 'The text holds a value that this area hides, such as the number of a card. Such values are never remembered. Write it without them.', { reason: 'hidden' })
      if (deed === 'empty') throw new HttpError('bad_request', 'The request is not right.', { fields: [{ field: 'text', message: 'holds nothing that somebody can see' }] })
      assertDone(deed)
      runtime.log.info('memory_corrected', { area, memory: id, entry: number, by: actor.id })
    },
  }),
  route({
    id: 'memory.delete_entry',
    method: 'POST',
    path: '/api/v1/areas/:area/memory/:memory/entries/:number/delete',
    who: CHANGERS,
    summary: 'Deletes an entry with everything that stood in it before.',
    params: entryParams,
    body: z.strictObject({ version, reason: Reason }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { memory: id, number }, body }) {
      const actor = personOf(caller)
      assertDone(await runtime.memory.delete(area, id, { number: Number(number), version: body.version }, body.reason, actor))
      runtime.log.info('memory_entry_deleted', { area, memory: id, entry: number, by: actor.id })
    },
  }),
  route({
    id: 'memory.delete',
    method: 'POST',
    path: '/api/v1/areas/:area/memory/:memory/delete',
    who: CHANGERS,
    summary: 'Deletes everything that this agent remembers about this subject.',
    params,
    body: z.strictObject({ reason: Reason }),
    answer: null,
    async handle({ runtime, area, caller, params: { memory: id }, body }) {
      const actor = personOf(caller)
      assertDone(await runtime.memory.deleteAll(area, id, body.reason, actor))
      runtime.log.info('memory_deleted', { area, memory: id, by: actor.id })
    },
  }),
]
