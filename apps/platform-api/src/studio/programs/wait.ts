/**
 * Waiting for something that takes minutes (OPN-1): the tests of a version, a person who approves. The request holds no connection of the
 * database meanwhile. Each look asks anew who is there and what they may see, so a token that ends, or a person who loses the project, gets
 * nothing that came after it.
 */
import type { OrgTx } from '@nexgile/db'
import { deniedError } from '../../authz/authorize.ts'
import type { Action } from '../../authz/actions.ts'
import { STUDIO_PROJECT } from '../../authz/studio-project.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'

/** The first looks come quickly, for tests of seconds, and the later ones every two seconds. */
const LOOKS_MS = [250, 500, 1_000, 2_000]

export interface Wait<T> {
  ctx: RequestContext
  action: Action
  orgId: string
  projectId: string
  seconds: number
  /** What there is now. */
  look(tx: OrgTx): Promise<T>
  isOver(seen: T): boolean
}

/** Whether the token of this request still works: `authorize()` knows the person, and the token was read when the request came. */
async function requireToken(tx: OrgTx, { principal }: RequestContext, now: Date): Promise<void> {
  if (principal.kind !== 'api_token') return
  const [row] = await tx.named('studio.programs.token')<{ works: boolean }>`select revoked_at is null and expires_at > ${now} as works from api_tokens where org_id = ${tx.orgId} and id = ${principal.tokenId}`
  if (!row?.works) throw new ApiError('unauthenticated', 'This API token ended while the request waited. What it waits for goes on: ask again with another token.', { headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"' } })
}

/** Looks until it is over, or the time is. The last thing it saw. */
export async function waitFor<T>({ authorizer, now }: Pick<AppDeps, 'authorizer' | 'now'>, { ctx, action, orgId, projectId, seconds, look, isOver }: Wait<T>): Promise<T> {
  const end = performance.now() + seconds * 1000
  for (let turn = 0; ; turn++) {
    const seen = await authorizer.inOrg<T>(ctx.principal, action, { orgId, resource: { type: STUDIO_PROJECT, id: projectId, orgId } }, async ({ tx }) => {
      await requireToken(tx, ctx, new Date(now()))
      return look(tx)
    }, { name: `wait.${ctx.route.id}` })
    if (!seen.allowed) throw deniedError(seen.decision)
    const left = end - performance.now()
    // nobody hears the answer when the caller went away
    if (left <= 0 || isOver(seen.value) || ctx.signal.aborted) return seen.value
    await sleep(Math.min(LOOKS_MS[turn] ?? LOOKS_MS.at(-1)!, left), ctx.signal)
  }
}

/** Ends early when the caller went away. */
async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return
  const { promise, resolve } = Promise.withResolvers<void>()
  const end = () => resolve()
  const timer = setTimeout(end, ms)
  signal.addEventListener('abort', end, { once: true })
  await promise
  clearTimeout(timer)
  signal.removeEventListener('abort', end)
}
