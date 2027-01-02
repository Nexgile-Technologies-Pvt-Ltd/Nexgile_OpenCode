/** What an operator has to repair beside the runs, such as a model that its vendor has taken away. One entry for each thing that is wrong. */
import { listTroubles, namesOfIds, NOT_REACHED, noteTrouble } from '@nexgile/agent-runtime/store'
import { SEVERITIES } from '@nexgile/agent-spec/content-rules'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { personOf } from './people.ts'

const MOST = 100
/** One of these, with a comma between two of them. */
export const severities = z.string().transform((text) => [...new Set(text.split(','))]).pipe(z.array(z.enum(SEVERITIES)))

export const troubleRoutes = [
  route({
    id: 'troubles.list',
    method: 'GET',
    path: '/api/v1/areas/:area/troubles',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: `What somebody has to repair in this area beside its runs, the newest first, ${MOST} at most. \`severity\`: only those as bad as one of these. \`order=worst\`: the worst first, and those of which nobody has said how bad they are last.`,
    query: z.object({
      withNoted: z.enum(['true', 'false']).optional(),
      severity: severities.optional(),
      order: z.enum(['newest', 'worst']).default('newest'),
    }),
    answer: z.object({
      troubles: z.array(
        z.object({
          id: Id,
          /** Such as `model.model_gone`. */
          code: z.string(),
          /** What it is about, by its names. */
          about: z.record(z.string(), z.string()),
          /** Of `mail.not_reached`: the name of whoever gets no email. It is looked up now, and stands in no entry. Null: they are not here any more, or it is about something else. */
          person: z.string().nullable(),
          message: z.string(),
          /** How bad it is. Null: nobody has said it. */
          severity: z.enum(SEVERITIES).nullable(),
          firstAt: Time,
          lastAt: Time,
          times: z.number(),
          notedBy: z.string().nullable(),
          notedAt: Time.nullable(),
        }),
      ),
      more: z.boolean(),
    }),
    handle: async ({ runtime, area, query }) => {
      const { troubles, names } = await runtime.store.inArea(area, async (tx) => {
        const troubles = await listTroubles(tx, { withNoted: query.withNoted === 'true', severities: query.severity, by: query.order === 'worst' ? 'severity' : 'time', limit: MOST + 1 })
        return { troubles, names: (await namesOfIds(tx, { people: [...new Set(troubles.flatMap(({ code, about }) => (code === NOT_REACHED ? (about.person ?? []) : [])))] })).people }
      }, 'troubles.list')
      return { troubles: troubles.slice(0, MOST).map((one) => ({ ...one, person: names[one.about.person ?? ''] ?? null })), more: troubles.length > MOST }
    },
  }),
  route({
    id: 'troubles.note',
    method: 'POST',
    path: '/api/v1/areas/:area/troubles/:trouble/note',
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: 'Says that a person has seen it. When it happens again, it is new again.',
    params: z.object({ area: z.string(), trouble: Id }),
    /** `times` as the list showed it: what happened again meanwhile stays new. */
    body: z.strictObject({ times: z.int().min(1) }),
    errors: ['conflict'],
    answer: null,
    handle: async ({ runtime, area, params, body, caller }) => {
      const { id: by } = personOf(caller)
      const isNoted = await runtime.store.inArea(area, (tx) => noteTrouble(tx, params.trouble, { by, at: runtime.clock.now(), times: body.times }), 'troubles.note')
      if (!isNoted) throw new HttpError('conflict', 'It has happened again, or somebody has seen it already. Read the list again.', { reason: 'changed_again' })
    },
  }),
]
