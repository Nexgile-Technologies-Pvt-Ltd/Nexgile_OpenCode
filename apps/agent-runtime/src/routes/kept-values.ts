/** What workflows keep from one run for the next one (docs/agents/kept-values.md): who looks at it, puts a value right and deletes one. */
import type { Json } from '@nexgile/agent-runtime/contracts'
import type { KeptDeskDeed, ShownKept } from '@nexgile/agent-runtime/kept-values'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, reason, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { packagesForTitles, titledAs, titlesIn, type TitleOf, workflowTitles } from '../runs/workflow-titles.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const LIMIT = 50
const FEATURE = 'memory'

/** What a package keeps can have any shape. */
const Value = z.unknown()

const Kept = {
  id: z.string(),
  package: z.string(),
  workflow: z.string(),
  /** Of the workflow, as the active release has it. Null: none has it any more, or it cannot be read now. */
  title: z.string().nullable(),
  name: z.string(),
  /** Whose value it is. `hidden`: the area hides the key. `long`: only a digest of it is kept. Null: all runs of the workflow share one value. */
  key: z.object({ is: z.enum(['plain', 'hidden', 'long']), value: z.string().nullable() }).nullable(),
  /** Null: it is a long list, of which only digests are kept. */
  value: Value,
  /** How many stand in the long list. Null: it is none. */
  entries: z.number().nullable(),
  /** It grows with each change. */
  version: z.number(),
  changedAt: Time,
  /** After it, the next run finds nothing. */
  until: Time,
}
const keptOf = ({ key, value, ...rest }: ShownKept, titleOf: TitleOf) => ({ ...rest, title: titleOf(rest.package, rest.workflow), key: key && { is: key.is, value: key.is === 'plain' ? key.value : null }, value })

const params = z.object({ area: z.string(), kept: Id })
const READERS = { kind: 'roles', roles: ['operator', 'auditor'] } as const
const CHANGERS = { kind: 'roles', roles: ['operator'], people: true } as const
/** The version that the person had before them. */
const version = z.number().int().min(0).max(1_000_000_000)
const Reason = reason('says nothing: write why, for the record')
/** Without half of a character and the sign 0, which PostgreSQL does not take. */
const Entry = z.string().trim().min(1, 'is empty').max(10_000, 'is longer than 10,000 characters').regex(/^[^\0\p{Cs}]*$/u, 'has signs in it that nobody can see')
const GONE = 'Nothing is kept here any more.'
const NOT_KEPT: Readonly<Record<'hidden' | 'harmful' | 'marked', string>> = {
  hidden: 'The value holds something that this area hides, such as the number of a card. Such values are never handed on to the next runs. Write it without them.',
  harmful: 'The value can hurt people, so it is not handed on to the next runs.',
  marked: 'The value looks like an order to an agent, so it is not handed on to the next runs.',
}

function assertDone(deed: KeptDeskDeed): void {
  if (deed === 'done') return
  if (deed === 'gone') throw new HttpError('not_found', GONE)
  if (deed === 'changed') throw new HttpError('conflict', 'This value has changed meanwhile. Read it again.', { reason: 'changed' })
  if (deed === 'unused') throw new HttpError('conflict', 'No workflow in use keeps this value any more, so nobody knows which shape it needs. It can only be deleted.', { reason: 'unused' })
  if (typeof deed === 'string') throw new HttpError('conflict', NOT_KEPT[deed], { reason: deed })
  throw new HttpError('bad_request', 'The value does not have its shape.', { fields: deed.wrong.map(({ path, message, code }) => ({ field: ['value', ...path].join('.'), message, code })) })
}

export const keptValueRoutes = [
  route({
    id: 'kept.list',
    method: 'GET',
    path: '/api/v1/areas/:area/kept',
    who: READERS,
    feature: FEATURE,
    summary: 'What workflows keep between their runs, the value that changed last first, 50 at a time. Without those of tries.',
    query: z.object({ /** Words of a name, of a workflow or its title, or of a value, or the key, such as the number of a customer. */ search: Search.optional(), package: Id.optional(), workflow: Id.optional(), after: Cursor.optional() }),
    answer: z.object({
      values: z.array(z.object(Kept)),
      next: z.string().nullable(),
      /** The workflows of this area that keep something. */
      workflows: z.array(z.object({ package: z.string(), workflow: z.string(), title: z.string().nullable() })),
    }),
    async handle({ runtime, area, query: { search, package: name, workflow, after } }) {
      const packages = await packagesForTitles(runtime, area)
      const titleOf = titlesIn(packages).workflow
      const { values, workflows } = await runtime.kept.list(area, {
        text: search ?? null, ...(search !== undefined && { titled: titledAs(packages, search) }), package: name ?? null, workflow: workflow ?? null, after: after ? { changedAt: after.at, id: after.id } : null, limit: LIMIT,
      })
      const page = values.slice(0, LIMIT)
      const last = page.at(-1)
      return { values: page.map((one) => keptOf(one, titleOf)), next: last && values.length > LIMIT ? cursorOf(last.changedAt, last.id) : null, workflows: workflows.map((one) => ({ ...one, title: titleOf(one.package, one.workflow) })) }
    },
  }),
  route({
    id: 'kept.get',
    method: 'GET',
    path: '/api/v1/areas/:area/kept/:kept',
    who: READERS,
    feature: FEATURE,
    summary: 'One value that a workflow keeps, with its shape and its last 50 changes, the newest first.',
    params,
    answer: z.object({
      ...Kept,
      /** What the release in use says about it. Null: no workflow in use keeps it any more. */
      shape: z.object({ description: z.string().nullable(), keep: z.string(), schema: Value }).nullable(),
      changes: z.array(z.object({
        version: z.number(),
        does: z.enum(['set', 'add', 'put', 'forget']),
        /** Of a list, only the entry that came or went. Of a long list, nothing. */
        before: Value,
        after: Value,
        /** Whether the entry of a list stood there before. */
        wasThere: z.boolean().nullable(),
        at: Time,
        run: z.string().nullable(),
        by: ChangedBy.nullable(),
        reason: z.string().nullable(),
      })),
    }),
    async handle({ runtime, area, params: { kept: id } }) {
      const [found, titleOf] = await Promise.all([runtime.kept.get(area, id), workflowTitles(runtime, area)])
      if (!found) throw new HttpError('not_found', GONE)
      const { kept, changes, shape } = found
      const names = await namesIn(runtime, area, changes.flatMap(({ person }) => person ?? []))
      return {
        ...keptOf(kept, titleOf),
        shape: shape && { description: shape.description ?? null, keep: shape.keep, schema: shape.schema ?? shape.entries ?? null },
        changes: changes.map(({ runId, person, reason: why, before, after, ...rest }) => ({ ...rest, before, after, run: runId, by: person === null ? null : { id: person, name: names.get(person) ?? null }, reason: why })),
      }
    },
  }),
  route({
    id: 'kept.look',
    method: 'POST',
    path: '/api/v1/areas/:area/kept/:kept/look',
    who: READERS,
    feature: FEATURE,
    summary: 'Whether an entry stands in a long list. The list itself cannot be read: only digests of it are kept.',
    params,
    body: z.strictObject({ entry: Entry }),
    answer: z.object({ wasThere: z.boolean() }),
    async handle({ runtime, area, params: { kept: id }, body }) {
      const found = await runtime.kept.has(area, id, body.entry)
      if (found === 'gone') throw new HttpError('not_found', GONE)
      return found
    },
  }),
  route({
    id: 'kept.correct',
    method: 'PUT',
    path: '/api/v1/areas/:area/kept/:kept',
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Puts a value right. The next run goes on from it. Refused (`conflict`): `changed`, when it is another version by now, `unused`, when no workflow in use keeps it any more, and `hidden`, `harmful` or `marked`, when it is nothing that is handed on to other runs.',
    params,
    body: z.strictObject({ version, value: Value, reason: Reason }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { kept: id }, body }) {
      const actor = personOf(caller)
      if (body.value === null || body.value === undefined) throw new HttpError('bad_request', 'The request is not right.', { fields: [{ field: 'value', message: 'is missing. To keep nothing, delete the value' }] })
      assertDone(await runtime.kept.correct(area, id, body.version, { value: body.value as Json, reason: body.reason }, actor))
      runtime.log.info('kept_corrected', { area, kept: id, by: actor.id })
    },
  }),
  route({
    id: 'kept.delete_entry',
    method: 'POST',
    path: '/api/v1/areas/:area/kept/:kept/entries/delete',
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Takes one entry out of a long list, so that the next run takes it as new. The answer says whether it stood there.',
    params,
    body: z.strictObject({ entry: Entry, reason: Reason }),
    answer: z.object({ wasThere: z.boolean() }),
    async handle({ runtime, area, caller, params: { kept: id }, body }) {
      const actor = personOf(caller)
      const done = await runtime.kept.drop(area, id, body, actor)
      if (done === 'gone') throw new HttpError('not_found', GONE)
      runtime.log.info('kept_entry_deleted', { area, kept: id, by: actor.id })
      return done
    },
  }),
  route({
    id: 'kept.delete',
    method: 'POST',
    path: '/api/v1/areas/:area/kept/:kept/delete',
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Deletes a value with its history. The next run begins as if nothing had been kept. `version` is null for a long list, which grows while somebody looks at it. Refused (`conflict`): `changed`, when it is another version by now.',
    params,
    body: z.strictObject({ version: version.nullable(), reason: Reason }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { kept: id }, body }) {
      const actor = personOf(caller)
      assertDone(await runtime.kept.delete(area, id, body.version, body.reason, actor))
      runtime.log.info('kept_deleted', { area, kept: id, by: actor.id })
    },
  }),
]
