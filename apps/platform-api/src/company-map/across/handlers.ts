/**
 * ACR-3 (#2458): the record of the questions over several sources, for whoever looks at how an answer was worked out (schemas and routes: `@nexgile/platform-client` schemas/data-across.ts;
 * docs/cloud/questions-over-several-sources.md). Nothing is asked here: a chat asks through the runner (runner-routes.ts), and everything else through `askAcross`.
 *
 * A person sees what they asked, and whoever looks after the connections sees all. Who can come into the workspace of a question sees it too, as long as every source of it is open for them.
 * What is not theirs to know is answered like an id that nobody has.
 */
import type { OrgTx } from '@nexgile/db'
import { DATA_ACROSS_LIMITS, type DATA_ACROSS_ROUTES } from '@nexgile/platform-client'
import { AuthzRefusal, isServiceToken, memberIdOf } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { type DataEnv, dataEnv, isThere } from '../../data-connections/env.ts'
import { connectionsFor, pageOfQuestions } from '../../data-connections/store.ts'
import { beforeParts } from '../../data-connections/turns-store.ts'
import { beforeThese, questionView } from '../../data-connections/views.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { placeFor } from '../../modules/runners/access.ts'
import { decodeCursor, encodeCursor } from '../ask/handlers.ts'
import { acrossById, type AcrossRow, acrossView, type LooksAt, mayKnow, pageOfAcross } from './asked.ts'

type Routes = typeof DATA_ACROSS_ROUTES

const READS = { key: 'user', limit: 240, windowSeconds: 60 } as const
const notThere = () => new ApiError('not_found', 'There is no question with this id that you may see.')

export function acrossHandlers(deps: AppDeps, env: DataEnv = dataEnv(deps)): { [Id in keyof Routes]: HandlerDef<Routes[Id]> } {
  const inOrg = <T>(ctx: RequestContext, orgId: string, name: string, run: (tx: OrgTx, looksAt: LooksAt) => Promise<T>): Promise<T> => {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    const userId = isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal)
    const manages = memberAllows(ctx.org!.standing, 'data.manage')
    return deps.db.withOrg(orgId, async (tx) => {
      const open = (await connectionsFor(tx, { userId, manages })).filter((row) => isThere(env, orgId, row))
      return run(tx, { userId, manages, open: new Set(open.map(({ id }) => id)) })
    }, { name: `data_across.${name}`, ...(userId && { userId }) })
  }
  const questionOf = async (tx: OrgTx, id: string, looksAt: LooksAt): Promise<AcrossRow> => {
    const row = await acrossById(tx, id)
    if (!row || !mayKnow(row, looksAt)) throw notThere()
    // what somebody else asked is for those who are where it was asked, also when they only look on there
    const isTheirs = looksAt.manages || row.person.id === looksAt.userId
    if (!isTheirs && !(row.workspace !== null && looksAt.userId !== null && (await placeFor(tx, row.workspace.id, looksAt.userId)) !== null)) throw notThere()
    return row
  }
  const read = { authz: { action: 'data.ask', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: READS, audit: null } as const

  return {
    'data.across.ofWorkspace': {
      // whoever may be in the workspace, and may ask a database too
      authz: { action: 'workspace.connect', orgFrom: 'params.orgId', resource: ({ params }) => ({ type: 'workspace', id: params.workspaceId, orgId: params.orgId }), transaction: 'authz-only' },
      rateLimit: READS, audit: null,
      async handle(ctx, { params: { orgId, workspaceId }, query: { limit, cursor, sessionId } }) {
        if (!memberAllows(ctx.org!.standing, 'data.ask')) throw new AuthzRefusal('data.ask', 'role', 'forbidden', { target: { workspace_id: workspaceId } })
        const after = decodeCursor(cursor)
        return inOrg(ctx, orgId, 'of_workspace', async (tx, looksAt) => {
          const found = await pageOfAcross(tx, { workspaceId, limit: limit + 1, looksAt, ...(sessionId !== undefined && { sessionId }), ...(after && { after: { at: new Date(after.at), id: after.id } }) })
          const rows = found.slice(0, limit)
          const last = rows.at(-1)
          // one chat asks one thing after the other, so few of them run
          const before = new Map<string, Map<string, number>>()
          for (const { id, state } of rows) if (state === 'running') before.set(id, await beforeParts(tx, id))
          return { items: rows.map((row) => acrossView(row, looksAt, before.get(row.id))), nextCursor: found.length > limit && last ? encodeCursor(last.at, last.id) : null }
        })
      },
    },
    'data.across.get': {
      ...read,
      handle: (ctx, { params: { orgId, questionId } }) => inOrg(ctx, orgId, 'get', async (tx, looksAt) => {
        const row = await questionOf(tx, questionId, looksAt)
        return { question: acrossView(row, looksAt, row.state === 'running' ? await beforeParts(tx, questionId) : undefined) }
      }),
    },
    'data.across.sent': {
      ...read,
      handle: (ctx, { params: { orgId, questionId, part } }) => inOrg(ctx, orgId, 'sent', async (tx, looksAt) => {
        const { parts } = await questionOf(tx, questionId, looksAt)
        const record = parts.find(({ id }) => id === part)
        // of a source that is closed for them the plan says that there is a part, and nothing says what it was asked
        if (!record || !(looksAt.manages || looksAt.open.has(record.connectionId))) throw new ApiError('not_found', 'There is no such part of this question that you may see.')
        const rows = await pageOfQuestions(tx, { across: { id: questionId, part }, asker: looksAt, limit: DATA_ACROSS_LIMITS.questionsOfPart })
        const before = await beforeThese(tx, rows)
        return { items: rows.reverse().map((row) => questionView(row, looksAt, true, before)) }
      }),
    },
  }
}
