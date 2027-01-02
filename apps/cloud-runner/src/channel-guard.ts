/**
 * The runner's channel guard (RUN-10 step 4): every call is checked against the cloud channel table
 * (`@nexgile/shared/protocol/cloud-availability`) before its handler runs. Deny by default:
 *
 * 1. no principal → `AUTH_FAILED`;
 * 2. a channel whose entry is not `runner` + `available` (or has no entry, or is a push) →
 *    `NOT_OFFERED_IN_CLOUD`, even when core registers a handler for it;
 * 3. a platform principal (`platform:<service>`, RUN-01) outside its service's `channels` in PLT-15's
 *    `PLATFORM_SERVICES` → `NOT_OFFERED_IN_CLOUD`; its permission is the service's entry, not a role. One that acts for
 *    somebody who has one chat and nothing else (`actingFor.chat`, SHW-4) may call only what `one-chat.ts` lists, for that
 *    chat → else `NOT_OFFERED_IN_CLOUD`, or `FORBIDDEN_ROLE` for another chat; and what is listed there only such a caller may call;
 * 4. a person on a `callers: 'platform'` channel → `NOT_OFFERED_IN_CLOUD`;
 * 5. a person whose role is below the entry's `minRole` (viewer < editor < owner) → `FORBIDDEN_ROLE`;
 * 6. a person without a right that the call needs (CTL-3, `callNeeds`; their token names the rights of somebody who does not have
 *    them all) → `FORBIDDEN_ROLE` too.
 *
 * The checks wrap each handler as it is registered, so a channel without a handler on the runner
 * (`window:openWorkspace`) still answers `CHANNEL_NOT_FOUND`. `authorizeRequest` (for `WsRpcServer`)
 * adds what must run before the handler lookup: platform callers outside their service, and any handler
 * registered on the server without going through the guard. This absorbs RUN-01's interim
 * platform-caller guard; `canReceivePush` sends a platform caller only its service's pushes and a person
 * no `callers: 'platform'` push.
 *
 * `overrides` replace core's handler for a channel (the override gets core's handler, to wrap it or
 * to ignore it); `unusedOverrides()` names any override whose channel core never registered.
 *
 * Each refusal is logged once per client and channel (`rpc.refused`: channel, code, `principal.sub`,
 * never the arguments); the guard remembers at most `maxRefusalsLogged` pairs (oldest dropped), so a
 * client cannot grow it without bound.
 */
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { CodedError, type ErrorCode, type PushTarget } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS, cloudChannel, roleAtLeast, type CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'
import { callNeeds, missingRights } from '@nexgile/shared/protocol/cloud-rights'
import { oneChatRefusal } from '@nexgile/shared/protocol/one-chat'
import { PLATFORM_SERVICES, platformServiceEntry, type PlatformServiceEntry } from '@nexgile/platform-client/internal'
import { logEvent } from './log.ts'

export type ChannelTable = Readonly<Record<string, CloudChannelEntry>>

/** Replaces core's handler for one channel. It receives core's handler, to call it or not. */
export type ChannelOverride = (core: HandlerFn) => HandlerFn

export interface ChannelGuardOptions {
  /** PLT-15's map; tests pass another. */
  services?: Record<string, PlatformServiceEntry>
  /** Client and channel pairs remembered for the once-only refusal log. */
  maxRefusalsLogged?: number
  /** MCH-1: what an allowed call waits for before its handler runs (`volume-hold.ts`); null when it runs at once. */
  waitsFor?: (ctx: RequestContext) => Promise<void> | null
  /** MCH-2: puts the calls about a thread on a machine of its own on their way there. The checks here ran before. */
  route?: (channel: string, here: HandlerFn) => HandlerFn
  /** MCH-2: hears what a handler sends to the pages, besides them. */
  onPush?: (channel: string, target: PushTarget, args: unknown[]) => void
  /** Somebody answers what an agent here asked them, from outside the workspace. */
  onAnswer?: () => void
}

export const MAX_REFUSALS_LOGGED = 10_000

/** MCH-2: calls that come several times in a second while threads work on machines of their own. Only a refused one is logged. */
const OFTEN: ReadonlySet<string> = new Set(['machine:thread', 'machine:home'])

const ANSWERS: ReadonlySet<string> = new Set(['allWork:answer', 'threads:answerWait', 'threads:answerOutsideAsk', 'sharedChats:answer'])

/** A channel name as it goes into a log line: an unknown name a client sent is cut. */
const forLog = (channel: string) => (channel.length > 128 ? `${channel.slice(0, 128)}…` : channel)

export function serviceOf(principal: Principal): string {
  return principal.sub.startsWith('platform:') ? principal.sub.slice('platform:'.length) : ''
}

export interface ChannelGuard {
  /**
   * The server to register handlers on: each handler is checked first, and `overrides` (channel →
   * replacement for core's handler) are put in place of the handlers they name. Call once, with the
   * real server.
   */
  wrap(server: RpcServer, overrides?: Record<string, ChannelOverride>): GuardedRpcServer
  /** The checks of steps 1 to 6 for one call; throws a `CodedError`. */
  check(ctx: RequestContext, channel: string, args?: readonly unknown[]): void
  /** MCH-2: one call that comes on another way than a connection, with the same checks and the same handler. */
  call(ctx: RequestContext, channel: string, args: unknown[]): Promise<unknown>
  /** MCH-2: the handler alone, for the workspace of a thread itself: nobody's rights are checked. */
  handlerOf(channel: string): HandlerFn | undefined
  /** `WsRpcServerOptions.authorizeRequest`: runs before the handler lookup. */
  authorizeRequest(ctx: RequestContext, channel: string): void
  /** `WsRpcServerOptions.canReceivePush`. */
  canReceivePush(principal: Principal | undefined, channel: string): boolean
  /** Channels whose handler was registered through the guard. */
  registered(): ReadonlySet<string>
  /** Overrides whose channel was never registered. */
  unusedOverrides(): string[]
  /** Client and channel pairs remembered for the refusal log. */
  refusalLogSize(): number
}

export type GuardedRpcServer = RpcServer & { readonly guard: ChannelGuard }

export function createChannelGuard(table: ChannelTable = CLOUD_CHANNELS, options: ChannelGuardOptions = {}): ChannelGuard {
  let overrides: Record<string, ChannelOverride> = {}
  const services: Record<string, PlatformServiceEntry> = options.services ?? PLATFORM_SERVICES
  const maxLogged = options.maxRefusalsLogged ?? MAX_REFUSALS_LOGGED
  const registered = new Set<string>()
  const checkedHandlers = new Map<string, HandlerFn>()
  const ownHandlers = new Map<string, HandlerFn>()
  const usedOverrides = new Set<string>()
  const refusals = new Map<string, true>()
  let raw: RpcServer | undefined

  const serviceEntry = (service: string): PlatformServiceEntry | undefined =>
    services === PLATFORM_SERVICES
      ? platformServiceEntry(service)
      : (Object.prototype.hasOwnProperty.call(services, service) ? services[service] : undefined)

  function refuse(ctx: RequestContext, channel: string, code: ErrorCode, message: string): never {
    const key = `${ctx.clientId}\u0000${channel}`
    if (!refusals.has(key)) {
      refusals.set(key, true)
      if (refusals.size > maxLogged) refusals.delete(refusals.keys().next().value!)
      const principal = ctx.principal
      logEvent('rpc.refused', { channel: forLog(channel), code, sub: principal?.sub ?? null }, 'warn')
      if (principal?.kind === 'platform') {
        logEvent('runner.platform_request', { service: serviceOf(principal), channel: forLog(channel), actingFor: principal.actingFor?.sub ?? null, result: 'refused' }, 'warn')
      }
    }
    throw new CodedError(code, message)
  }

  /** Platform callers: only their service's channels. Logged on each allowed call (RUN-01). */
  function checkPlatform(ctx: RequestContext, principal: Principal, channel: string): void {
    const service = serviceOf(principal)
    if (!serviceEntry(service)?.channels.includes(channel)) {
      refuse(ctx, channel, 'NOT_OFFERED_IN_CLOUD', `${forLog(channel)} is not offered to the ${service.slice(0, 64)} service`)
    }
  }

  function check(ctx: RequestContext, channel: string, args?: readonly unknown[]): void {
    const principal = ctx.principal
    if (!principal) refuse(ctx, channel, 'AUTH_FAILED', `${channel} needs a signed-in caller`)
    const entry = cloudChannel(channel, table)
    if (!entry || entry.host !== 'runner' || entry.status !== 'available' || entry.kind !== 'invoke') {
      refuse(ctx, channel, 'NOT_OFFERED_IN_CLOUD', `${channel} is not offered in the cloud`)
    }
    if (principal.kind === 'platform') {
      checkPlatform(ctx, principal, channel)
      const held = oneChatRefusal(channel, args ?? [], principal.actingFor?.chat)
      if (held) refuse(ctx, channel, held === 'channel' ? 'NOT_OFFERED_IN_CLOUD' : 'FORBIDDEN_ROLE', `${channel} is not a call that somebody with one chat may make${held === 'chat' ? ' for another chat' : ''}`)
      if (!OFTEN.has(channel)) logEvent('runner.platform_request', { service: serviceOf(principal), channel, actingFor: principal.actingFor?.sub ?? null, result: 'allowed' })
      if (ANSWERS.has(channel) && principal.actingFor) options.onAnswer?.()
      return
    }
    if (entry.callers === 'platform') refuse(ctx, channel, 'NOT_OFFERED_IN_CLOUD', `${channel} is only for platform services`)
    // Fail closed on an entry without a role (the table's tests keep this from happening).
    if (!entry.minRole) refuse(ctx, channel, 'NOT_OFFERED_IN_CLOUD', `${channel} is not offered in the cloud`)
    if (!roleAtLeast(principal.role, entry.minRole)) {
      refuse(ctx, channel, 'FORBIDDEN_ROLE', `${channel} needs the ${entry.minRole} role in this workspace`)
    }
    const [missing] = principal.rights ? missingRights(callNeeds(channel, args, table), principal.rights) : []
    if (missing !== undefined) refuse(ctx, channel, 'FORBIDDEN_ROLE', `${channel} needs a right that this person does not have (${typeof missing === 'string' ? missing : missing.join(' or ')})`)
  }

  const guard: ChannelGuard = {
    wrap(server, replacements = {}) {
      if (raw) throw new Error('the channel guard wraps one server')
      raw = server
      overrides = replacements
      const guarded: GuardedRpcServer = {
        guard,
        handle(channel, fn) {
          const override = Object.prototype.hasOwnProperty.call(overrides, channel) ? overrides[channel] : undefined
          if (override) usedOverrides.add(channel)
          const own = override ? override(fn) : fn
          const handler = options.route?.(channel, own) ?? own
          registered.add(channel)
          const checked: HandlerFn = (ctx, ...args) => {
            check(ctx, channel, args)
            const waits = options.waitsFor?.(ctx)
            return waits ? waits.then(() => handler(ctx, ...args) as unknown) : handler(ctx, ...args) as unknown
          }
          checkedHandlers.set(channel, checked)
          ownHandlers.set(channel, own)
          server.handle(channel, checked)
        },
        push: (channel, target, ...args) => {
          options.onPush?.(channel, target, args)
          server.push(channel, target, ...args)
        },
        invokeClient: (clientId, channel, ...args) => server.invokeClient(clientId, channel, ...args),
        hasClientCapability: (clientId, capability) => server.hasClientCapability(clientId, capability),
        findClientsWithCapability: (capability, opts) => server.findClientsWithCapability(capability, opts),
        ...(server.updateClientWorkspace ? { updateClientWorkspace: (clientId: string, workspaceId: string) => server.updateClientWorkspace!(clientId, workspaceId) } : {}),
      }
      return guarded
    },
    check,
    async call(ctx, channel, args) {
      const handler = checkedHandlers.get(channel)
      if (!handler) throw new CodedError('CHANNEL_NOT_FOUND', `${forLog(channel)} is not here`)
      return await handler(ctx, ...args) as unknown
    },
    handlerOf: channel => ownHandlers.get(channel),
    authorizeRequest(ctx, channel) {
      const principal = ctx.principal
      if (principal?.kind === 'platform') checkPlatform(ctx, principal, channel)
      // A handler put on the server around the guard is refused: only checked handlers answer.
      if (!registered.has(channel) && (raw as { getHandler?: (c: string) => unknown } | undefined)?.getHandler?.(channel)) {
        refuse(ctx, channel, 'NOT_OFFERED_IN_CLOUD', `${forLog(channel)} is not offered in the cloud`)
      }
    },
    canReceivePush(principal, channel) {
      if (!principal) return true
      if (principal.kind === 'platform') return principal.actingFor?.chat === undefined && (serviceEntry(serviceOf(principal))?.pushes.includes(channel) ?? false)
      return cloudChannel(channel, table)?.callers !== 'platform'
    },
    registered: () => registered,
    unusedOverrides: () => Object.keys(overrides).filter(channel => !usedOverrides.has(channel)),
    refusalLogSize: () => refusals.size,
  }
  return guard
}

/** The issue's shape: a guard for `server` with `table`, returned as the server to register on. */
export function guardRpcServer(
  server: RpcServer,
  table: ChannelTable = CLOUD_CHANNELS,
  options: ChannelGuardOptions & { overrides?: Record<string, ChannelOverride> } = {},
): GuardedRpcServer {
  return createChannelGuard(table, options).wrap(server, options.overrides)
}
