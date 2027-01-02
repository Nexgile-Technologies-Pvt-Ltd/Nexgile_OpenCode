/**
 * Who stands at the door `api` (DOR-2): a person, by a token of theirs or signed in, or a token of the organisation. A person who signed in with a
 * program of ours on their own computer stands at the door `cli` (CLI-2). Other AI tools, which sign in the same way, have the tools at `/mcp`.
 *
 * A service token belongs to nobody, and work in a workspace has the rights of a person. So an administrator names the workspaces that the
 * token may use, all of them at once, among those that they work in themselves: its threads work for that person, only there, and only
 * as long as that person may work there. Each thread says that a token of the organisation started it.
 */
import type { OrgTx } from '@nexgile/db'
import { FIRST_PARTY_CLIENT_ID, mayThere, placeIn, TERMINAL_PROGRAM_FLAG, type WorkspaceRole } from '@nexgile/platform-client'
import { standingOfRow, type Standing } from '../../../authz/own-roles.ts'
import { ApiError } from '../../../http/errors.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import type { DoorCaller } from '../service.ts'

export interface NamedWorkspace {
  id: string
  name: string
  /** The person who named it may work in it now. */
  works: boolean
}

export interface TokenWorkspaces {
  workspaces: NamedWorkspace[]
  namedBy: { userId: string; name: string | null } | null
  namedAt: Date | null
}

export async function workspacesOfToken(tx: OrgTx, tokenId: string): Promise<TokenWorkspaces> {
  const rows = await tx.named('cowork.token_workspaces')<{ id: string; name: string; isOpen: boolean; place: WorkspaceRole | null; who: Standing | null; userId: string; by: string | null; at: Date }>`
    -- who named them, what they may do and where they work is the same for all of them, and a token may have hundreds
    with people as materialized (
      select u.id, u.display_name, u.disabled_at is null and u.deleted_at is null as is_active,
        (select jsonb_object_agg(a.workspace_id, a.role) from workspace_access a where a.org_id = ${tx.orgId} and a.user_id = u.id) as places
      from users u where u.id in (select named_by from api_token_workspaces where org_id = ${tx.orgId} and token_id = ${tokenId})),
    namers as materialized (
      select m.user_id, m.ends_at, ${standingOfRow(tx)} as standing from memberships m
      where m.org_id = ${tx.orgId} and m.user_id in (select named_by from api_token_workspaces where org_id = ${tx.orgId} and token_id = ${tokenId}))
    select w.id, w.name, n.named_by as "userId", u.display_name as by, n.named_at as at, u.places->>w.id::text as place, m.standing as who,
      (w.kind = 'interactive' and w.state not in ('deleted', 'deleting') and w.desired_state <> 'deleted' and u.is_active
        and (m.ends_at is null or m.ends_at > now())) as "isOpen"
    from api_token_workspaces n
      join workspaces w on w.id = n.workspace_id and w.org_id = n.org_id
      join people u on u.id = n.named_by
      left join namers m on m.user_id = n.named_by
    where n.org_id = ${tx.orgId} and n.token_id = ${tokenId} order by lower(w.name), w.id`
  const [first] = rows
  return {
    workspaces: rows.map(({ id, name, isOpen, place, who }) => ({ id, name, works: isOpen && mayThere(placeIn(place, who), 'cowork.threads.start') })),
    namedBy: first ? { userId: first.userId, name: first.by } : null,
    namedAt: first ? new Date(first.at) : null,
  }
}

const tokenName = async (tx: OrgTx, tokenId: string): Promise<string | undefined> =>
  (await tx.named('cowork.token_name')<{ name: string }>`select name from api_tokens where org_id = ${tx.orgId} and id = ${tokenId}`)[0]?.name

/** Null: a service token without a workspace: nobody named one, or who named them may not work there any more. Such a token sees no thread. */
export async function apiCaller({ db, flags }: Pick<AppDeps, 'db' | 'flags'>, ctx: RequestContext, orgId: string): Promise<DoorCaller | null> {
  const { principal } = ctx
  const request = { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent') }
  if (principal.kind === 'user') return { orgId, userId: principal.userId, door: 'api', request }
  if (principal.kind === 'oauth' && principal.clientId === FIRST_PARTY_CLIENT_ID) {
    const { userId } = principal
    if (!flags.isEnabled(TERMINAL_PROGRAM_FLAG, { orgId, userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: TERMINAL_PROGRAM_FLAG } })
    return { orgId, userId, door: 'cli', request }
  }
  if (principal.kind !== 'api_token') throw new ApiError('unauthenticated')
  const { tokenId, tokenKind, userId } = principal
  return db.withOrg(
    orgId,
    async (tx): Promise<DoorCaller | null> => {
      const fromName = await tokenName(tx, tokenId)
      const token = { orgId, door: 'api' as const, tokenId, ...(fromName ? { fromName } : {}), request }
      if (tokenKind === 'personal') return { ...token, userId }
      const { namedBy, workspaces } = await workspacesOfToken(tx, tokenId)
      const itsOwn = workspaces.filter(({ works }) => works).map(({ id }) => id)
      return namedBy && itsOwn.length > 0 ? { ...token, userId: namedBy.userId, isService: true, workspaces: itsOwn } : null
    },
    { name: 'cowork.threads.caller' },
  )
}

export const nothingNamed = (): ApiError =>
  new ApiError('forbidden', 'This service token has no workspace to work in: an administrator who works there names it, under Settings, API tokens.', { details: { reason: 'no_workspaces_named' } })
