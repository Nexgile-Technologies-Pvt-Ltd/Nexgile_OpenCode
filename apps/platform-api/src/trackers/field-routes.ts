/**
 * The routes by which a person sees what a project there wants of the tickets that they are about to make
 * (`SPECS_TICKET_FIELDS_ROUTES`, new-fields.ts). The tracker is asked at that moment, with the token that may write: what is
 * mandatory changes there without a word to Nexgile. Nothing is written, there or here; what the person says comes with the
 * request that makes the tickets.
 */
import type { SPECS_TICKET_FIELDS_ROUTES, TicketField } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { specResource, traceProject } from '../specs/http.ts'
import { itemResource, readItem, requireItem } from '../specs/work-items/records.ts'
import { levelTypesOf, takesTickets } from './levels/make.ts'
import { typesUsed, wrongChoice } from './levels/rules.ts'
import { levelsOf } from './levels/store.ts'
import { asked, rememberedOf, type Remembered } from './new-fields.ts'
import { connectionProblem } from './read.ts'
import { targetsOf, typesOf } from './send/make.ts'
import { openWriter, TRACKER_SENDING_FLAG } from './send/send.ts'
import { trackersOf, type TrackerRow } from './store.ts'
import { sendingEnabled } from './sync/routes.ts'
import { wordsOf } from './sync/store.ts'

/** Each asks the tracker, a few times; a person changes the types and the project while they look. */
const LOOKS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** A person waits for these calls. */
const CALL_TIMEOUT_MS = 25_000

const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
const notSending = () => conflict('not_sending', 'No tickets are made in this project of the tracker at the moment.')

export function ticketFieldHandlers(deps: AppDeps): Handlers<typeof SPECS_TICKET_FIELDS_ROUTES> {
  const requireOn = (orgId: string) => {
    if (!sendingEnabled(deps, orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: TRACKER_SENDING_FLAG } })
  }

  async function fieldsOf(orgId: string, tracker: TrackerRow, types: readonly string[], { values, wants }: Remembered): Promise<TicketField[]> {
    const byType = await (async () => {
      try {
        const writer = await openWriter(deps.knowledgeConnections, orgId, tracker, AbortSignal.timeout(CALL_TIMEOUT_MS))
        const out: Parameters<typeof asked>[0][number][] = []
        for (const typeId of types) out.push({ typeId, fields: await writer.wants(tracker.externalId, typeId, Object.hasOwn(wants, typeId) ? wants[typeId] : []) })
        return out
      } catch (err) {
        const problem = connectionProblem(err)
        if (problem) throw conflict(problem.code, problem.message)
        throw err
      }
    })()
    // nobody is asked for the id of an account: those that the tickets of the copy are assigned to are offered
    const open = byType.some(({ fields }) => fields.some((f) => f.kind === 'person' && f.options.length === 0))
    const people = open ? (await deps.db.withOrg(orgId, (tx) => wordsOf(tx, tracker, []), { name: 'trackers.fields_people' })).people.map((p) => ({ id: p.accountId, name: p.name })) : []
    return asked(
      byType.map(({ typeId, fields }) => ({ typeId, fields: fields.map((f) => (f.kind !== 'person' || f.options.length > 0 ? f : people.length > 0 ? { ...f, options: people } : { ...f, kind: 'other' as const })) })),
      values,
    )
  }

  return {
    'specs.workItems.planTicketFields': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: LOOKS,
      audit: null,
      async handle(ctx, { params: { orgId, specId }, query }) {
        requireOn(orgId)
        const chosen = { epic: query.epic ?? null, story: query.story ?? null, task: query.task ?? null }
        const of = async (tx: OrgTx) => {
          const [spec] = await tx.named('trackers.fields.spec')<{ projectId: string }>`select project_id as "projectId" from specs where org_id = ${tx.orgId} and id = ${specId} and deleted_at is null`
          if (!spec) throw new ApiError('not_found')
          traceProject(ctx, spec.projectId)
          const tracker = (await trackersOf(tx, spec.projectId)).find((t) => t.id === query.trackerId)
          if (!tracker || !(await takesTickets(tx, tracker))) throw notSending()
          const options = await levelTypesOf(tx, tracker)
          const wrong = wrongChoice(options, chosen)
          if (wrong) throw new ApiError('validation_failed', undefined, { details: [wrong] })
          // the texts of the tickets are not needed, so neither is the address of the plan
          const here = await levelsOf(tx, tracker, specId, { scope: false, now: new Date(deps.now()), planUrl: () => '' })
          return { tracker, types: here ? typesUsed(here, chosen, options) : [], remembered: await rememberedOf(tx, tracker.id) }
        }
        const { tracker, types, remembered } = await deps.db.withOrg(orgId, of, { name: 'trackers.plan_fields' })
        return { fields: await fieldsOf(orgId, tracker, types, remembered) }
      },
    },

    'specs.workItems.ticketFields': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: itemResource, transaction: 'authz-only' },
      rateLimit: LOOKS,
      audit: null,
      async handle(ctx, { params: { orgId, key }, query: { trackerId, typeId } }) {
        requireOn(orgId)
        const of = async (tx: OrgTx) => {
          const { id, projectId } = await requireItem(tx, key)
          traceProject(ctx, projectId)
          const item = await readItem(tx, id)
          const tracker = item && (await targetsOf(tx, item)).find((t) => t.id === trackerId)
          if (!tracker) throw notSending()
          if (!typesOf(tracker).some((t) => t.id === typeId)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'typeId', message: 'must be a type of the project there' }] })
          return { tracker, remembered: await rememberedOf(tx, tracker.id) }
        }
        const { tracker, remembered } = await deps.db.withOrg(orgId, of, { name: 'trackers.item_fields' })
        return { fields: await fieldsOf(orgId, tracker, [typeId], remembered) }
      },
    },
  }
}
