/**
 * What a chat knows of Specs by itself (CWK-1), for the line over its message box and for "@" in it: `coworkSpecs:*`.
 *
 * Every answer is for whoever asks: in a cloud workspace the person of the connection, on a computer the one who uses it. A
 * project that they cannot open is not in it, and nothing says that there is one. Who may switch the specs of a workspace on
 * and off is in the runner's channel table (`cloud-availability.ts`: its owner).
 */
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { NO_COWORK_SPECS, type CoworkSpecs, type CoworkSpecsFound, type CoworkSpecsHost } from '@nexgile/shared/specs/cowork-specs'
import type { RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { SpecsFinder } from '../../cloud/find-in-specs'
import { personBehind } from '../message-author'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.coworkSpecs.GET_STATUS,
  RPC_CHANNELS.coworkSpecs.SET_ENABLED,
  RPC_CHANNELS.coworkSpecs.FIND,
] as const

const idOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' && value.length <= 200 ? value : null)

export function registerCoworkSpecsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const sessions = deps.sessionManager
  let finder: { of: CoworkSpecsHost; it: SpecsFinder } | undefined
  const finderOf = (host: CoworkSpecsHost): SpecsFinder => {
    if (finder?.of !== host) {
      const it = new SpecsFinder(host)
      host.onChanged(() => it.forget())
      finder = { of: host, it }
    }
    return finder.it
  }

  const asked = (ctx: RequestContext, host: CoworkSpecsHost): string | undefined => host.self ?? personBehind(ctx.principal)

  async function known(ctx: RequestContext, host: CoworkSpecsHost, workspaceId: string, sessionId: string | null): Promise<CoworkSpecs> {
    const person = asked(ctx, host)
    if (!person || (sessionId && sessions.mayHaveCoworkSpecs?.(sessionId) === false)) return NO_COWORK_SPECS
    return host.specsOf(person, { workspaceId, folder: sessionId ? sessions.getSessionWorkingDirectory(sessionId) : undefined })
  }

  async function statusOf(ctx: RequestContext, workspaceId: string | null, sessionId: string | null): Promise<CoworkSpecs> {
    const host = sessions.coworkSpecsHost
    return host && workspaceId ? known(ctx, host, workspaceId, sessionId) : NO_COWORK_SPECS
  }

  server.handle(RPC_CHANNELS.coworkSpecs.GET_STATUS, async (ctx, workspaceId: unknown, sessionId: unknown): Promise<CoworkSpecs> =>
    statusOf(ctx, idOf(workspaceId) ?? ctx.workspaceId, idOf(sessionId)))

  server.handle(RPC_CHANNELS.coworkSpecs.SET_ENABLED, async (ctx, workspaceId: unknown, on: unknown, sessionId: unknown): Promise<CoworkSpecs> => {
    const id = idOf(workspaceId) ?? ctx.workspaceId
    if (typeof on !== 'boolean' || !id) throw new Error('Say whether the specs are on or off for the workspace.')
    sessions.coworkSpecsHost?.setOn(id, on)
    return statusOf(ctx, id, idOf(sessionId))
  })

  server.handle(RPC_CHANNELS.coworkSpecs.FIND, async (ctx, workspaceId: unknown, sessionId: unknown, words: unknown): Promise<CoworkSpecsFound[]> => {
    const host = sessions.coworkSpecsHost
    const id = idOf(workspaceId) ?? ctx.workspaceId
    if (!host || !id || typeof words !== 'string') return []
    const specs = await known(ctx, host, id, idOf(sessionId))
    const person = asked(ctx, host)
    return specs.state === 'on' && person ? finderOf(host).find(person, specs.projects, words.slice(0, 200)) : []
  })
}
