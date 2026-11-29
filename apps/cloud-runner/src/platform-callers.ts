/**
 * What a platform service may do on the runner (RUN-01 step 5, "Platform callers"), from PLT-15's
 * `PLATFORM_SERVICES` (imported, never copied):
 * - a platform principal (`kind: 'platform'`, `platform:<service>`) may call only its service's
 *   `channels` (anything else answers `NOT_OFFERED_IN_CLOUD`) and receives only its `pushes`;
 * - a person may not call a channel that only platform services call. Until RUN-10's channel table
 *   marks those with `callers: 'platform'`, every channel listed in `PLATFORM_SERVICES` counts as one.
 * Every platform call is logged with the service, channel and `act.sub`, never its arguments.
 *
 * The checks run in `WsRpcServer` before any handler (`authorizeRequest`, `canReceivePush`), so a
 * handler registered any way is covered. RUN-10's guard reads the same map.
 */
import type { Principal, RequestContext } from '@nexgile/server-core/transport'
import { CodedError } from '@nexgile/shared/protocol'
import { PLATFORM_SERVICES, platformServiceEntry, type PlatformServiceEntry } from '@nexgile/platform-client/internal'
import { logEvent } from './log.ts'

/** Channels only platform services call (every channel of every `PLATFORM_SERVICES` entry, until RUN-10). */
export function platformOnlyChannels(services: Record<string, PlatformServiceEntry> = PLATFORM_SERVICES): Set<string> {
  const out = new Set<string>()
  for (const entry of Object.values(services)) for (const channel of entry.channels) out.add(channel)
  return out
}

export function serviceOf(principal: Principal): string {
  return principal.sub.startsWith('platform:') ? principal.sub.slice('platform:'.length) : ''
}

export function createPlatformCallerGuard(services: Record<string, PlatformServiceEntry> = PLATFORM_SERVICES) {
  const platformOnly = platformOnlyChannels(services)
  const entryOf = (service: string): PlatformServiceEntry | undefined =>
    services === PLATFORM_SERVICES
      ? platformServiceEntry(service)
      : (Object.prototype.hasOwnProperty.call(services, service) ? services[service] : undefined)

  /** `WsRpcServer.authorizeRequest`: throws `NOT_OFFERED_IN_CLOUD` for a call outside the caller's channels. */
  function authorizeRequest(ctx: RequestContext, channel: string): void {
    const principal = ctx.principal
    if (!principal) return
    if (principal.kind === 'platform') {
      const service = serviceOf(principal)
      const allowed = entryOf(service)?.channels.includes(channel) ?? false
      logEvent('runner.platform_request', { service, channel, actingFor: principal.actingFor?.sub ?? null, result: allowed ? 'allowed' : 'refused' }, allowed ? 'info' : 'warn')
      if (!allowed) throw new CodedError('NOT_OFFERED_IN_CLOUD', `${channel} is not offered to the ${service} service`)
      return
    }
    if (platformOnly.has(channel)) {
      throw new CodedError('NOT_OFFERED_IN_CLOUD', `${channel} is only for platform services`)
    }
  }

  /** `WsRpcServer.canReceivePush`: a platform caller receives only its service's pushes. */
  function canReceivePush(principal: Principal | undefined, channel: string): boolean {
    if (!principal || principal.kind !== 'platform') return true
    return entryOf(serviceOf(principal))?.pushes.includes(channel) ?? false
  }

  return { authorizeRequest, canReceivePush }
}
