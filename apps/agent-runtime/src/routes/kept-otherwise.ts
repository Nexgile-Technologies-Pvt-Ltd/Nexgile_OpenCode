/** What the business systems of an area keep otherwise than it was sent, over all runs (docs/agents/kept-otherwise.md): for whoever can change a package, or the system. */
import { KNOWN_FOR_MS } from '@nexgile/agent-runtime/gateway'
import { endOtherwise, getActiveRelease, getRelease, listOtherwise, namesOfIds } from '@nexgile/agent-runtime/store'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { KeptField } from '../inbox/kept-otherwise.ts'
import { packageOf } from '../runs/packages.ts'
import { personOf } from './people.ts'

/** Each one is a field of an action, so there are few of them. */
const MOST = 500

const KeptLine = KeptField.extend({
  id: Id,
  package: z.string(),
  action: z.string(),
  /** The connection of the area whose system does so. */
  connection: z.string(),
  /**
   * `now`: agents and whoever says yes are told of it. `fits`: the package that is active lets in no more characters than the system keeps, so nothing is cut any more. `old`: it has not
   * shown for 90 days, and nobody is told. `over`: the system takes more, as it has shown itself or as a person has said (`overBy`).
   */
  state: z.enum(['now', 'fits', 'old', 'over']),
  /** What the package that is active calls the action and the field. Null: it does not say, it has them no more, or no release of it is active. */
  title: z.string().nullable(),
  fieldTitle: z.string().nullable(),
  /** So many characters that package lets into the field (`maxLength`). Null: it does not say, or the field holds no text. */
  most: z.int().nullable(),
  times: z.int(),
  firstAt: Time,
  lastAt: Time,
  lastRun: Id,
  /** The action of that run: `actions.get` says more about it. */
  lastAction: Id,
  /** Of `over`: since when. */
  overAt: Time.nullable(),
  overBy: z.string().nullable(),
})

function fieldIn(schema: DataSchema | undefined, path: readonly string[]): DataSchema | undefined {
  const [name, ...rest] = path
  if (name === undefined || schema === undefined) return schema
  return schema.type === 'object' && Object.hasOwn(schema.properties, name) ? fieldIn(schema.properties[name], rest) : undefined
}

export const keptOtherwiseRoutes = [
  route({
    id: 'kept_otherwise.list',
    method: 'GET',
    path: '/api/v1/areas/:area/kept-otherwise',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: `Which fields of which actions business systems keep otherwise than they were sent, such as a text that is cut after 40 characters: how often, since when, and what stands in the package. What still is so comes first, and the newest first in both: ${MOST} at most, and \`total\` says how many there are. No value of a case stands here.`,
    answer: z.object({ kept: z.array(KeptLine), total: z.int() }),
    async handle({ runtime, area }) {
      const { rows, total, digests, people } = await runtime.store.inArea(area, async (tx) => {
        const found = await listOtherwise(tx, MOST)
        const digests = new Map<string, string>()
        for (const name of new Set(found.rows.map((row) => row.package))) {
          const active = await getActiveRelease(tx, name)
          const release = active && (await getRelease(tx, active.releaseId))
          if (release) digests.set(name, release.digest)
        }
        return { ...found, digests, people: (await namesOfIds(tx, { people: [...new Set(found.rows.flatMap(({ overBy }) => overBy ?? []))] })).people }
      }, 'kept_otherwise.list')
      const packages = new Map(await Promise.all([...digests].map(async ([name, digest]) => [name, await packageOf(runtime, area, digest)] as const)))
      const since = runtime.clock.now().getTime() - KNOWN_FOR_MS
      return {
        kept: rows.map(({ lastAttempt, ...row }) => {
          const actions = packages.get(row.package)?.actions
          const action = actions && Object.hasOwn(actions, row.action) ? actions[row.action] : undefined
          const field = fieldIn(action?.input, row.field.split('.'))
          const most = field?.type === 'string' ? (field.maxLength ?? null) : null
          const state = row.overAt !== null ? 'over' : row.how === 'cut' && row.by !== null && most !== null && most <= row.by ? 'fits' : row.lastAt.getTime() < since ? 'old' : 'now'
          return { ...row, state, lastAction: lastAttempt, title: action?.title ?? null, fieldTitle: field?.title ?? null, most, overBy: row.overBy && (people[row.overBy] ?? row.overBy) } as const
        }),
        total,
      }
    },
  }),
  route({
    id: 'kept_otherwise.end',
    method: 'POST',
    path: '/api/v1/areas/:area/kept-otherwise/:id/end',
    who: { kind: 'roles', roles: ['operator', 'administrator'], people: true },
    summary: 'Says that the business system is put right: from now on no agent and nobody who says yes is told of it. When it happens again, it is there again.',
    params: z.object({ area: z.string(), id: Id }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, params, caller }) {
      const isOver = await runtime.store.inArea(area, (tx) => endOtherwise(tx, params.id, personOf(caller).id, runtime.clock.now()), 'kept_otherwise.end')
      if (!isOver) throw new HttpError('conflict', 'It is not there, or it is over already. Read the list again.', { reason: 'over' })
    },
  }),
]
