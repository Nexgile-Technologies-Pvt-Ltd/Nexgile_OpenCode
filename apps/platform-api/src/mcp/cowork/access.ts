/**
 * Who may use the tools for threads of Cowork at `/mcp` (DOR-3), and where (docs/cloud/threads-from-other-tools.md).
 *
 * - The tools are there for a caller with `cowork:read` or `cowork:write` (a personal API token: `threads:read`, `threads:write`), in those
 *   organisations of theirs in which `cloud.start_outside` is on. Nexgile's own agents have none of them: their tokens never hold these
 *   scopes, and `isOurs` (scopes.ts) refuses them besides.
 * - What somebody may do there is decided where every door asks (cowork/threads/service.ts); before that, the organisation has its say as for
 *   every other call: membership, suspension, single sign-on, and what the scopes and the role allow (`decide`).
 * - A thread that is not there and one that is somebody else's are answered with the same words.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { decide, defaultResourceGrants } from '../../authz/authorize.ts'
import { needsNewWorkspace, START_OUTSIDE_FLAG, type DoorCaller } from '../../cowork/threads/service.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { historyClientNameOf } from '../actor.ts'
import { addressRefusedWords, McpToolFailure } from '../errors.ts'
import type { McpOrganisation, McpStore } from '../store.ts'
import type { McpToolContext, McpToolDeps } from '../tools/define.ts'
import { noteScope } from '../tools/lookup.ts'
import { NO_ORGANISATION, THREADS_OFF } from './scopes.ts'

/** What the endpoint knows of a caller of these tools, once for a request. */
export interface CoworkCaller {
  /** Those of the person in which the switch is on. Empty: the tools are not listed, and a call says `without`. */
  organisations: readonly McpOrganisation[]
  /** Why there is none, in words for the tool. */
  without: string
  /** The thread in which the call was made, as its workspace says (`INSIDE_THREAD_HEADER`); absent: outside of any. */
  insideThread?: string
  /** Gives the caller's place among the requests at once to the others for as long as `wait` takes. */
  standAside: <T>(wait: () => Promise<T>) => Promise<T>
}

/** The organisations of the person in which other tools may start work, and why there is none. `onlyOrgId`: the one of a personal API token. */
export async function organisationsWithThreads({ flags }: Pick<AppDeps, 'flags'>, store: Pick<McpStore, 'organisations'>, userId: string, onlyOrgId: string | null = null): Promise<Pick<CoworkCaller, 'organisations' | 'without'>> {
  // nobody has them while the switch is on for nobody, so nothing is read then
  if (!flags.isOpenForAnybody(START_OUTSIDE_FLAG)) return { organisations: [], without: THREADS_OFF }
  const all = await store.organisations(userId, SPECS_MCP_LIMITS.organisations, onlyOrgId)
  return { organisations: all.filter(({ id }) => flags.isEnabled(START_OUTSIDE_FLAG, { orgId: id, userId })), without: all.length === 0 ? NO_ORGANISATION : THREADS_OFF }
}

/** The organisation that the call names, or all of them. */
export function named(ctx: McpToolContext, slug: string | undefined): readonly McpOrganisation[] {
  const all = ctx.codeThreads?.organisations ?? []
  if (slug === undefined) return all
  const one = all.filter((org) => org.slug === slug)
  if (one.length > 0) return one
  throw new McpToolFailure('not_found', `Threads can not be started from here in an organisation "${slug}". They can in: ${all.map((org) => org.slug).join(', ')}.`)
}

/** Why an organisation refuses the call, in words that say what to do. */
export class OrganisationRefuses extends McpToolFailure {}

/**
 * The organisation's own say, then the caller as the doors know one. `read`: seeing workspaces and threads. `write`: starting, writing and
 * stopping, which needs a role that may work in Cowork.
 */
export async function enter(deps: McpToolDeps, ctx: McpToolContext, org: McpOrganisation, need: 'read' | 'write'): Promise<DoorCaller> {
  const action = need === 'read' ? 'workspace.list' : 'cowork.threads.start'
  const decision = await deps.app.db.withOrg(org.id, (tx) => decide(tx, ctx.principal, action, { orgId: org.id }, defaultResourceGrants, { ssoEnforcementOff: deps.app.config.sso.enforcementOff, addresses: deps.app.addressLists }), { userId: ctx.principal.userId, name: 'mcp.cowork.enter' })
  // from another address than the organisation listed (CTL-4)
  if (!decision.allow && decision.address) throw new OrganisationRefuses(...addressRefusedWords(org.slug, decision.address))
  if (!decision.allow) throw refused(decision.reason, org.slug)
  await deps.app.rights.beforeShowing({ orgId: org.id, userId: ctx.principal.userId })
  const { principal, meta } = ctx
  const fromName = historyClientNameOf(principal)
  return {
    orgId: org.id,
    userId: principal.userId,
    door: 'mcp',
    ...(principal.kind === 'api_token' ? { tokenId: principal.tokenId } : {}),
    ...(fromName ? { fromName } : {}),
    request: { requestId: meta.requestId ?? null, ip: meta.ip ?? null, userAgent: meta.userAgent ?? null },
  }
}

export function refused(reason: string, slug: string): OrganisationRefuses {
  switch (reason) {
    case 'suspended':
      return new OrganisationRefuses('forbidden', `The organisation ${slug} is suspended.`, { reason: 'org_suspended', organisation: slug })
    case 'own_key':
      return new OrganisationRefuses('forbidden', `The data of ${slug} lies under a key of its own that cannot be used at the moment. Only an owner or admin of the organisation can change that.`, { reason: 'own_key_refused', organisation: slug })
    case 'sso_required':
      return new OrganisationRefuses('forbidden', `${slug} requires signing in through its single sign-on provider: sign this app in again through it.`, { reason: 'sso_required', organisation: slug })
    case 'not_member':
      return new OrganisationRefuses('not_found', `You are no longer a member of ${slug}.`)
    default:
      return new OrganisationRefuses('forbidden', `The person's role in ${slug} does not allow this. An owner or admin of the organisation can change it. Tell them, and do not try again.`)
  }
}

export const noThread = (): McpToolFailure =>
  new McpToolFailure('not_found', 'This thread was not found, or the person cannot open it. Only threads that were started from outside Cowork are here: get_code_thread without thread lists them.')

/** Where the call acts, for the record: the thread by its id, never by its title. */
export function noteThread(ctx: McpToolContext, org: Pick<McpOrganisation, 'id'>, threadId?: string): void {
  noteScope(ctx, org)
  if (threadId) ctx.scope.threadId = threadId
}

/** The arguments of the tools that have another name at the doors. */
const OWN_NAMES: Readonly<Record<string, string>> = { workspaceId: 'workspace' }

/** What the doors refuse, as an error of a tool: with their words, which say what to do and name nothing that is not the person's to see. */
export function asToolFailure(err: unknown): unknown {
  if (!(err instanceof ApiError)) return err
  const details = (err.details && typeof err.details === 'object' && !Array.isArray(err.details) ? err.details : {}) as Record<string, unknown>
  const more = Object.keys(details).length > 0 ? details : undefined
  switch (err.code) {
    case 'not_found':
    case 'gone':
      return err.message === 'This thread was not found.' ? noThread() : new McpToolFailure('not_found', err.message)
    case 'feature_disabled':
      return new McpToolFailure('feature_disabled', details.flag === START_OUTSIDE_FLAG ? THREADS_OFF : needsNewWorkspace(err) ? err.message : 'This is turned off for now in the organisation: nothing was started.', more)
    case 'quota_exceeded':
      return new McpToolFailure('limit_reached', `${err.message} Tell the person, and do not try again before that changes.`, more)
    case 'rate_limited':
      return new McpToolFailure('rate_limited', err.message, more)
    case 'conflict':
      // a thread that asks for something that no words can answer
      if (details.reason === 'no_question' && details.needs !== undefined) return new McpToolFailure('needs_person', err.message, more)
      return new McpToolFailure(details.reason === 'too_deep' ? 'limit_reached' : 'conflict', err.message, more)
    case 'validation_failed': {
      const issues = Array.isArray(err.details) ? (err.details as Array<{ path?: unknown; message?: unknown }>) : []
      const said = issues.map(({ path, message }) => `${OWN_NAMES[String(path)] ?? String(path)} ${String(message)}`)
      return new McpToolFailure('invalid_input', said.length > 0 ? `The arguments are not valid: ${said.join('; ')}.` : err.message, said.length > 0 ? { issues: said } : undefined)
    }
    default:
      // what else is refused has its code in the tools' list (errors.ts), or is one of the platform that a person reads in words
      if (err.status === 402 || err.status === 409 || err.status === 422) return new McpToolFailure('conflict', err.message, { reason: err.code, ...details })
      return err
  }
}
