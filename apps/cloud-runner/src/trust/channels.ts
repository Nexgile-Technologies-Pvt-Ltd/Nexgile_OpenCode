/**
 * The trust channels of the runner (RUN-05 steps 3 and 4), behind RUN-10's guard (role, platform callers):
 * - `cloud-workspace:get-trust-summary` (viewer): `(path) => TrustSummary`;
 * - `cloud-workspace:trust-repository` (owner, D11): `(path, headSha) => TrustSummary`;
 * - `cloud-workspace:untrust-repository` (editor): `(path) => TrustSummary`;
 * - overrides of core's `trust:add` and `trust:remove` (owner): the same checks, record and events as the two above,
 *   with the HEAD checked out now for `trust:add` (the Settings screen shows no summary), answering core's
 *   `{ success, folders }`; and of `trust:refusal` (viewer): why a folder can never be trusted here, so that the app
 *   offers no button for it, or (to a page that asks for it) the repository around the folder, whose trust it shares.
 *   `trust:list` and `trust:check` stay core's (viewer).
 *
 * Until the runner has its trust service (dev mode without a platform has no connected repository), every path is
 * refused with `NOT_OFFERED_IN_CLOUD`.
 */
import type { RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { listTrustedFolders } from '@nexgile/shared/config'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { ChannelOverride } from '../channel-guard.ts'
import { REFUSED_PATH, type TrustPrincipal, type TrustService } from './service.ts'

let service: TrustService | null = null

export function setTrustService(next: TrustService | null): void {
  service = next
}

export function trustService(): TrustService | null {
  return service
}

function current(): TrustService {
  if (!service) throw new CodedError('NOT_OFFERED_IN_CLOUD', REFUSED_PATH)
  return service
}

function principalOf(ctx: RequestContext): TrustPrincipal {
  const sub = ctx.principal?.sub
  // The guard refuses a call without a principal before this runs
  if (!sub) throw new CodedError('AUTH_FAILED', 'A trust change needs a signed-in caller')
  return { sub }
}

export function registerTrustHandlers(server: RpcServer): void {
  const ch = RPC_CHANNELS.cloudWorkspace
  server.handle(ch.GET_TRUST_SUMMARY, (_ctx, path: unknown) => current().summary(path))
  server.handle(ch.TRUST_REPOSITORY, (ctx, path: unknown, headSha: unknown) => current().trust(principalOf(ctx), path, headSha))
  server.handle(ch.UNTRUST_REPOSITORY, (ctx, path: unknown) => current().untrust(principalOf(ctx), path))
}

/** `trust:add` and `trust:remove` in the cloud: core's handlers are never called. */
export function trustOverrides(): Record<string, ChannelOverride> {
  return {
    [RPC_CHANNELS.trust.ADD]: () => async (ctx, path: unknown) => {
      await current().trust(principalOf(ctx), path, undefined, { currentHead: true })
      return { success: true, folders: listTrustedFolders() }
    },
    [RPC_CHANNELS.trust.REMOVE]: () => async (ctx, path: unknown) => {
      await current().untrust(principalOf(ctx), path)
      return { success: true, folders: listTrustedFolders() }
    },
    // A page from before `repository` shows whatever it is answered, so it gets words only
    [RPC_CHANNELS.trust.REFUSAL]: () => async (_ctx, path: unknown, ask?: { repository?: boolean }) =>
      service ? (ask?.repository ? service.repositoryAround(path) : null) ?? service.refusal(path) : REFUSED_PATH,
  }
}
