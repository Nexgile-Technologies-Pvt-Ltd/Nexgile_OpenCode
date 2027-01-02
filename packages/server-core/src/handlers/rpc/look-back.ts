/** The look back at a chat that ended (WIS-6, docs/cloud/look-back.md), the proposals of a workstream together, and a look back at every chat. */
import { loadProjectById, loadWorkspaceProjects } from '@nexgile/shared/projects'
import { LOOK_BACK_LIMITS, LOOK_BACK_TARGETS, type LookBackTarget } from '@nexgile/shared/look-back/types'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { isTheirWorkspace } from '@nexgile/shared/protocol/cloud-rights'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { LookBackPerson } from '../../look-back/look-back'
import { startLookBack, type LookBackService } from '../../look-back/service'
import { lookAtWords } from '../../message-rules/words'
import type { Principal } from '../../transport/types'
import type { HandlerDeps } from '../handler-deps'
import { authorOf } from '../message-author'

const C = RPC_CHANNELS.lookBack
export const HANDLED_CHANNELS = [C.GET, C.MAKE, C.ANSWER, C.UNDO, C.GET_WORKSTREAM, C.GET_STATE, C.SET] as const

let running: LookBackService | null = null
/** At the end of the program: no question to a model goes on. */
export const stopLookBack = async (): Promise<void> => running?.stop()

export function registerLookBackHandlers(server: RpcServer, deps: Pick<HandlerDeps, 'sessionManager' | 'platform'>, start: typeof startLookBack = startLookBack): LookBackService {
  const service: LookBackService = start({
    sessions: deps.sessionManager,
    changed: (workspaceId, sessionId) => pushTyped(server, C.CHANGED, { to: 'workspace', workspaceId }, workspaceId, sessionId ?? null),
    wrote: (workspaceId, target) => {
      const workspace = target === 'workstream' ? service.workspace(workspaceId) : null
      if (workspace) pushTyped(server, RPC_CHANNELS.projects.CHANGED, { to: 'workspace', workspaceId }, workspaceId, loadWorkspaceProjects(workspace.rootPath))
    },
    log: fields => deps.platform.logger.info('look back', fields),
  })
  running = service
  const { look } = service

  const personOf = (principal: Principal | undefined): LookBackPerson => {
    const author = authorOf(principal)
    return { id: author?.id ?? null, isOwner: principal?.kind !== 'person' || isTheirWorkspace(principal) }
  }
  const workspaceOf = (workspaceId: unknown) => {
    const workspace = typeof workspaceId === 'string' ? service.workspace(workspaceId) : null
    if (!workspace) throw new Error('There is no such workspace.')
    return workspace
  }
  const chatOf = (sessionId: unknown): string => {
    if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 200) throw new Error('There is no such chat.')
    return sessionId
  }
  const targetOf = (target: unknown): LookBackTarget => {
    if (!(LOOK_BACK_TARGETS as readonly unknown[]).includes(target)) throw new Error('This proposal goes to no place that is known.')
    return target as LookBackTarget
  }
  const mustBeOn = () => {
    if (!service.isOn()) throw new Error('The look back is switched off here.')
  }
  const found = <T>(view: T | null): T => {
    if (view === null) throw new Error('There is no such chat.')
    return view
  }

  server.handle(C.GET, async (ctx, workspaceId: string, sessionId: string) => (service.isOn() ? await look.view(workspaceOf(workspaceId).id, chatOf(sessionId), personOf(ctx.principal)) : null))
  server.handle(C.MAKE, async (ctx, workspaceId: string, sessionId: string, options?: { language?: unknown; isAgain?: unknown } | null) => {
    mustBeOn()
    const { language, isAgain } = options ?? {}
    if (language !== undefined && language !== null && !(typeof language === 'string' && /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(language))) throw new Error('This is no language.')
    return found(await look.make(workspaceOf(workspaceId).id, chatOf(sessionId), personOf(ctx.principal), { ...(language ? { language: language as string } : {}), isAgain: isAgain === true }))
  })
  server.handle(C.ANSWER, async (ctx, workspaceId: string, sessionId: string, target: LookBackTarget, proposalId: string, answer: 'take' | 'no', typed?: string | null) => {
    mustBeOn()
    const { id } = workspaceOf(workspaceId)
    // Over the line `undefined` arrives as null
    const words = typed ?? undefined
    if (typeof proposalId !== 'string' || (answer !== 'take' && answer !== 'no')) throw new Error('Invalid answer about a proposal')
    if (words !== undefined && (typeof words !== 'string' || words.length > LOOK_BACK_LIMITS.proposalChars)) throw new Error(`A proposal has at most ${LOOK_BACK_LIMITS.proposalChars} characters.`)
    const person = personOf(ctx.principal)
    // CTL-13: a model reads what a person takes over
    const text = words === undefined || answer === 'no' ? undefined : (await lookAtWords([words], { chat: chatOf(sessionId), ...(person.id ? { work: [`person:${person.id}`] } : {}) })).texts[0]
    return found(await look.answer(id, chatOf(sessionId), proposalId, { answer, target: targetOf(target), ...(text === undefined ? {} : { text }) }, person))
  })
  server.handle(C.UNDO, async (ctx, workspaceId: string, target: LookBackTarget, decisionId: string) => {
    mustBeOn()
    if (typeof decisionId !== 'string') throw new Error('Invalid change')
    look.undo(workspaceOf(workspaceId), decisionId, targetOf(target), personOf(ctx.principal))
  })
  server.handle(C.GET_WORKSTREAM, async (ctx, workspaceId: string, projectId: string) => {
    if (!service.isOn()) return null
    const workspace = workspaceOf(workspaceId)
    const project = typeof projectId === 'string' ? loadProjectById(workspace.rootPath, projectId) : null
    if (!project) throw new Error('There is no such workstream.')
    return look.workstream(workspace, { id: project.config.id, slug: project.config.slug }, personOf(ctx.principal))
  })
  server.handle(C.GET_STATE, async (ctx, workspaceId: string) => (service.isOn() ? look.state(workspaceOf(workspaceId), personOf(ctx.principal)) : null))
  server.handle(C.SET, async (ctx, workspaceId: string, isForAll: boolean) => {
    mustBeOn()
    if (typeof isForAll !== 'boolean') throw new Error('Invalid setting for the look back')
    return look.setForAll(workspaceOf(workspaceId), isForAll, personOf(ctx.principal))
  })
  return service
}
