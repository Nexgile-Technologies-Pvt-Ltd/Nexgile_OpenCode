/**
 * The look back at chats as a host runs it (WIS-6): the model that is asked, where proposals go to, and the look at every chat that ended where a workspace has it
 * on for all. The desktop app has it always; a cloud workspace while `cloud.look_back` is on and the organisation did not switch it off.
 */
import { NO_ANSWER_WITHIN_LIMIT } from '@nexgile/shared/agent'
import { getLlmConnection, getWorkspaceByNameOrId, getWorkspaces, isFolderTrusted } from '@nexgile/shared/config'
import { loadProjectById } from '@nexgile/shared/projects'
import { readThreadsIndex } from '@nexgile/shared/threads/storage'
import type { ISessionManager } from '../handlers/session-manager-interface'
import { createCompletionModels, type CompletionModels } from '../services/code-completion/models'
import { lookingBackAgent } from '../services/code-completion/agent-name'
import { sessionRuntimeHooks } from '../sessions/session-manager/runtime'
import { connectionPricing } from '../threads/attempts'
import { LookBack, OnlyThoughtError, type LookBackHost } from './look-back'
import { isLookBackOn } from './recorder'

const MINUTE_MS = 60_000
/** A chat is over when nobody went on with it for so long. */
export const QUIET_MS = 5 * MINUTE_MS
/** A program that starts has other work first. */
const FIRST_MS = 3 * MINUTE_MS
const EVERY_MS = 60 * MINUTE_MS
/** A chat that ended longer ago is looked back at when somebody opens it. */
const DUE_DAYS = 3
const MOST_AT_ONCE = 20

export interface LookBackService {
  look: LookBack
  isOn(): boolean
  workspace(workspaceId: string): { id: string; rootPath: string } | null
  /** Looks back at the chats that ended since, where a workspace has it on for all. */
  sweep(): Promise<void>
  stop(): Promise<void>
}

type Sessions = Pick<ISessionManager, 'onSessionComplete' | 'chatToLookAt' | 'chatsOfWorkspace'>

export function startLookBack({ sessions, changed, wrote, log, models = createCompletionModels({ nameOf: lookingBackAgent }), now }: {
  sessions: Sessions
  changed: LookBackHost['changed']
  wrote?: LookBackHost['wrote']
  log?: LookBackHost['log']
  models?: CompletionModels
  now?: () => number
}): LookBackService {
  const services = () => sessionRuntimeHooks.lookBack?.services?.()
  const look: LookBack = new LookBack({
    chat: async id => await sessions.chatToLookAt?.(id) ?? null,
    chats: id => sessions.chatsOfWorkspace?.(id) ?? [],
    thread: ({ id, workspace, projectId }) => {
      const project = projectId ? loadProjectById(workspace.rootPath, projectId) : null
      const thread = project && readThreadsIndex(workspace.rootPath, project.config.slug).threads.find(({ sessionId }) => sessionId === id)
      return thread ? { checksUsd: (thread.runSteps?.checkSpentUsd ?? 0) + (thread.runSteps?.asideSpentUsd ?? 0), isMerged: thread.pr?.state === 'merged' } : null
    },
    place: ({ workspace, projectId, folder }) => {
      const project = projectId ? loadProjectById(workspace.rootPath, projectId) : null
      // A thread works in a copy of its own that goes with it: what stays belongs into the folder of the workstream
      const works = project ? project.config.workingDirectory : folder
      const here = services()
      return {
        workspaceRoot: workspace.rootPath,
        ...(project ? { project: project.config.slug } : {}),
        ...(works && works !== 'none' && isFolderTrusted(works) ? { folder: works } : {}),
        ...(here ? { services: here } : {}),
        hasEnvironments: sessionRuntimeHooks.lookBack?.hasEnvironments?.() ?? false,
      }
    },
    services,
    model: () => {
      const model = models.pick({ chosen: null })
      if (!model) return null
      const connection = getLlmConnection(model.connection)
      const prices = sessionRuntimeHooks.lookBack?.pricesOf?.(model.connection, model.model) ?? (connection && connectionPricing(connection, model.model))
      return {
        prices: prices ?? null,
        ask: ({ system, ...question }) => models.ask({ ...question, systemPrompt: system, model }).catch((error: unknown) => {
          throw error instanceof Error && error.message.includes(NO_ANSWER_WITHIN_LIMIT) ? new OnlyThoughtError(error.message) : error
        }),
      }
    },
    changed,
    acted: act => sessionRuntimeHooks.lookBack?.acted?.(act),
    ...(wrote ? { wrote } : {}),
    ...(log ? { log } : {}),
    ...(now ? { now } : {}),
  })
  const at = () => now?.() ?? Date.now()
  const may = (person: string) => sessionRuntimeHooks.lookBack?.may(person) ?? true

  /** For whom a chat is looked back at by itself: whoever wrote last, while they may still work here, else who turned it on. */
  const payerOf = async (sessionId: string, turnedOn: string | null): Promise<string | null | undefined> => {
    const chat = await sessions.chatToLookAt?.(sessionId)
    const last = chat?.messages.findLast(({ role, author }) => role === 'user' && author)?.author?.id
    if (last && may(last)) return last
    return turnedOn === null || may(turnedOn) ? turnedOn : undefined
  }
  const lookAtOne = async (workspace: { id: string; rootPath: string }, sessionId: string): Promise<void> => {
    const forAll = isLookBackOn() ? look.forAll(workspace) : null
    const chat = forAll && sessions.chatsOfWorkspace?.(workspace.id).find(({ id }) => id === sessionId)
    if (!forAll || !chat || chat.isHidden || chat.isWorking || at() - chat.lastMessageAt < QUIET_MS || !look.isDue(chat)) return
    const payer = await payerOf(sessionId, forAll.person)
    if (payer !== undefined) await look.make(workspace.id, sessionId, { id: null, isOwner: false }, { payer })
  }
  const quietly = (what: Promise<void>): Promise<void> => what.catch(error => log?.({ result: 'not_looked', error: error instanceof Error ? error.name : 'unknown' }))

  const sweep = async () => {
    if (!isLookBackOn()) return
    for (const { id, rootPath } of getWorkspaces()) {
      await quietly((async () => {
        if (!look.forAll({ id, rootPath })) return
        const due = (sessions.chatsOfWorkspace?.(id) ?? []).filter(chat => at() - chat.lastMessageAt < DUE_DAYS * 86_400_000 && !chat.isHidden && look.isDue(chat)).slice(0, MOST_AT_ONCE)
        for (const chat of due) {
          await lookAtOne({ id, rootPath }, chat.id)
          await look.idle()
        }
      })())
    }
  }

  const quiet = new Map<string, ReturnType<typeof setTimeout>>()
  const off = sessions.onSessionComplete(({ sessionId, workspaceId, refused }) => {
    if (refused || !isLookBackOn()) return
    clearTimeout(quiet.get(sessionId))
    const timer = setTimeout(() => {
      quiet.delete(sessionId)
      const workspace = getWorkspaceByNameOrId(workspaceId)
      if (workspace) void quietly(lookAtOne(workspace, sessionId))
    }, QUIET_MS + 1_000)
    timer.unref?.()
    quiet.set(sessionId, timer)
  })
  let timer: ReturnType<typeof setTimeout>
  const again = (ms: number) => {
    timer = setTimeout(() => void sweep().finally(() => again(EVERY_MS)), ms)
    timer.unref?.()
  }
  again(FIRST_MS)

  return {
    look,
    isOn: isLookBackOn,
    workspace: id => {
      const found = getWorkspaceByNameOrId(id)
      return found ? { id: found.id, rootPath: found.rootPath } : null
    },
    sweep,
    stop: async () => {
      off()
      clearTimeout(timer)
      for (const one of quiet.values()) clearTimeout(one)
      quiet.clear()
      await look.stop()
      models.stop()
    },
  }
}
