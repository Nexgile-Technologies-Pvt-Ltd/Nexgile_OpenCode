/**
 * Where a caller of the API may start threads (CLI-2): their organisations, and in each the connected repository that the addresses of a folder name. So
 * the terminal finds by itself where `nexgile cloud run --here` belongs.
 *
 * An organisation has its say first, as for each of its routes: membership, suspension, single sign-on and its list of addresses. A repository is
 * told only to somebody who could start a thread in it (choose.ts), and who may read it at the Git host where the organisation goes by that (CTL-5); nobody
 * learns from the answer that one is there.
 */
import type { OrgTx } from '@nexgile/db'
import { COWORK_THREAD_API_LIMITS, type CoworkThreadPlace, TERMINAL_PROGRAM_FLAG } from '@nexgile/platform-client'
import { isSameRepository, repositoryAddress } from '@nexgile/shared/chat-moves/addresses'
import { decide, defaultResourceGrants } from '../../../authz/authorize.ts'
import { standingIn } from '../../../authz/own-roles.ts'
import { memberAllows } from '../../../authz/policy.ts'
import { runnableWorkspaces } from '../../../handoff/workspaces.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { OrgStore } from '../../../modules/orgs/store.ts'
import { isDoorClosed } from '../closed-doors.ts'
import { START_OUTSIDE_FLAG, type DoorCaller } from '../service.ts'

/** Of a name that many repositories have. */
const NAMESAKES_MOST = 200
const OWNER_AND_NAME = /^[^/:\\\s]+(?:\/[^/:\\\s]+)+$/

interface Row {
  id: string
  fullName: string
  defaultBranch: string | null
  cloneUrl: string | null
}

const lastPart = (remote: string): string | undefined => (OWNER_AND_NAME.test(remote) ? remote : repositoryAddress(remote)?.path)?.split('/').at(-1)?.toLowerCase()

/** The first of the addresses that names a repository in which the caller could start a thread. */
async function repositoryOf(tx: OrgTx, caller: DoorCaller, remotes: readonly string[]): Promise<CoworkThreadPlace['repository']> {
  const names = [...new Set(remotes.flatMap((remote) => lastPart(remote) ?? []))]
  if (names.length === 0) return null
  const rows = await tx.named('cowork.threads.place_repositories')<Row>`
    select id, full_name as "fullName", default_branch as "defaultBranch", clone_url as "cloneUrl" from repositories
    where org_id = ${tx.orgId} and removed_at is null and provider <> 'import' and lower(regexp_replace(full_name, '^.*/', '')) in ${tx.sql(names)}
    order by archived, full_name, id limit ${NAMESAKES_MOST}`
  const isMeant = (r: Row, remote: string) => (OWNER_AND_NAME.test(remote) ? r.fullName.toLowerCase() === remote.toLowerCase() : r.cloneUrl !== null && isSameRepository(remote, r.cloneUrl))
  const found = remotes.flatMap((remote) => rows.find((r) => isMeant(r, remote)) ?? [])
  if (found.length === 0) return null
  const who = await standingIn(tx, caller.userId)
  const mayMake = !caller.workspaces && who !== null && memberAllows(who, 'workspace.create')
  const held = mayMake ? [] : (await runnableWorkspaces(tx, caller.userId, found.map((r) => r.id))).filter((w) => !caller.workspaces || caller.workspaces.includes(w.id)).flatMap((w) => w.repositories)
  const one = found.find((r) => mayMake || held.includes(r.id))
  return one ? { id: one.id, fullName: one.fullName, defaultBranch: one.defaultBranch } : null
}

/** `callerIn`: who calls, for one organisation; null for a service token without a workspace. */
export async function placesOf(deps: AppDeps, ctx: RequestContext, remotes: readonly string[], callerIn: (orgId: string) => Promise<DoorCaller | null>): Promise<CoworkThreadPlace[]> {
  const { principal } = ctx
  const store = new OrgStore(deps.db, deps.now, deps.config.orgs, deps.auditSink)
  // a token knows its own organisation and no other one of its person
  const own = principal.kind === 'api_token' ? await store.orgOfToken(principal.orgId) : null
  const all = principal.kind === 'api_token' ? (own ? [{ orgId: own.id, slug: own.slug, name: own.name }] : []) : principal.kind === 'user' || principal.kind === 'oauth' ? await store.listForUser(principal.userId) : []
  const places: CoworkThreadPlace[] = []
  for (const { orgId, slug, name } of all.slice(0, COWORK_THREAD_API_LIMITS.places)) {
    const isOff = principal.kind === 'oauth' && !deps.flags.isEnabled(TERMINAL_PROGRAM_FLAG, { orgId, userId: principal.userId })
    const caller = isOff ? null : await callerIn(orgId)
    if (caller && remotes.length > 0) await deps.rights.beforeShowing({ orgId, userId: caller.userId })
    const place = await deps.db.withOrg(
      orgId,
      async (tx): Promise<CoworkThreadPlace | null> => {
        const at = { organisation: { id: orgId, slug, name }, repository: null }
        const decision = await decide(tx, principal, 'workspace.list', { orgId }, defaultResourceGrants, { ssoEnforcementOff: deps.config.sso.enforcementOff, addresses: deps.addressLists })
        if (!decision.allow) {
          if (decision.reason === 'suspended' || decision.reason === 'own_key' || decision.reason === 'sso_required' || decision.reason === 'address_refused') return { ...at, refused: decision.reason }
          return null
        }
        if (isOff || !deps.flags.isEnabled(START_OUTSIDE_FLAG, { orgId, ...(caller ? { userId: caller.userId } : {}) })) return { ...at, refused: 'off' }
        const who = caller && (await standingIn(tx, caller.userId))
        if (!caller || !who || !memberAllows(who, 'cowork.threads.start')) return { ...at, refused: 'rights' }
        if (await isDoorClosed(tx, caller.door)) return { ...at, refused: 'closed' }
        return { ...at, refused: null, repository: await deps.rights.shown(tx, caller.userId, () => repositoryOf(tx, caller, remotes)) }
      },
      { name: 'cowork.threads.place' },
    )
    if (place) places.push(place)
  }
  return places
}
