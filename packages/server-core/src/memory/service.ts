/**
 * The look through the notes of a memory as a host runs it (WIS-7): which memories there are, the model that is asked, the weekly look, and which notes a chat
 * worked with. The desktop has it always; a cloud workspace while `cloud.memory_tidy` is on (`memoryTidy` of the runtime hooks).
 */
import { withoutKeys } from '@nexgile/shared/chat-moves/record'
import { getWorkspaceByNameOrId, getWorkspaces } from '@nexgile/shared/config'
import { accountPlace, setMemoryTidyOn, workstreamPlace, type MemoryPlace, type TidyScope } from '@nexgile/shared/memory/tidy'
import { loadProjectById, loadWorkspaceProjects } from '@nexgile/shared/projects'
import type { ISessionManager } from '../handlers/session-manager-interface'
import { createCompletionModels, type CompletionModels } from '../services/code-completion/models'
import { tidyingAgent } from '../services/code-completion/agent-name'
import { sessionRuntimeHooks } from '../sessions/session-manager/runtime'
import { MemoryTidy } from './tidy'

const HOUR_MS = 3_600_000
/** A program that starts has other work first. */
const FIRST_MS = 5 * 60_000

export interface MemoryTidyService {
  tidy: MemoryTidy
  isOn(): boolean
  /** Null: there is no such memory. */
  place(workspaceId: string | null, scope: TidyScope): MemoryPlace | null
  weekly(): Promise<void>
  stop(): Promise<void>
}

type Sessions = Pick<ISessionManager, 'onSessionComplete' | 'getSession'>

const WRITES = /(?:^|__)(?:update_user_preferences|project_memory_append)$/

/** What a chat said and did in its last turn: its words, and what its tools were asked for. A note that it only wrote or read was not used. */
export function lastTurnOf(messages: readonly { role: string; content: string; toolName?: string; toolInput?: Record<string, unknown> }[]): { said: string; hasWritten: boolean } {
  const turn = messages.slice(messages.findLastIndex(({ role }) => role === 'user') + 1)
  const asked = turn.flatMap(({ toolName = '', toolInput }) => (toolInput ? [{ toolName, input: JSON.stringify(toolInput) }] : []))
  const words = turn.flatMap(({ role, content }) => (role === 'assistant' ? [content] : []))
  return {
    said: [...asked.flatMap(({ toolName, input }) => (WRITES.test(toolName) || input.includes('MEMORY.md') ? [] : [input])), ...words].filter(Boolean).join('\n'),
    hasWritten: asked.some(({ toolName }) => WRITES.test(toolName)),
  }
}

export function startMemoryTidy({ sessions, changed, log, models = createCompletionModels({ nameOf: tidyingAgent }) }: {
  sessions: Sessions
  changed(place: MemoryPlace): void
  log?: (fields: Record<string, unknown>) => void
  models?: CompletionModels
}): MemoryTidyService {
  const isOn = () => sessionRuntimeHooks.memoryTidy?.isOn() ?? true
  const tidy = new MemoryTidy({
    model: () => {
      const model = models.pick({ chosen: null })
      return model && (({ system, ...question }) => models.ask({ ...question, systemPrompt: system, model, thinks: true }))
    },
    clean: withoutKeys,
    may: person => sessionRuntimeHooks.memoryTidy?.may(person) ?? true,
    changed,
    ...(log ? { log } : {}),
  })
  setMemoryTidyOn(isOn)

  const place = (workspaceId: string | null, scope: TidyScope): MemoryPlace | null => {
    if (scope === 'account') return { ...accountPlace(), ...(workspaceId ? { workspaceId } : {}) }
    const root = workspaceId ? getWorkspaceByNameOrId(workspaceId)?.rootPath : undefined
    const project = root && loadProjectById(root, scope.projectId)
    return root && project ? { ...workstreamPlace(root, project), workspaceId: workspaceId! } : null
  }
  const weekly = async () => {
    if (!isOn()) return
    const places = getWorkspaces().flatMap(({ id, rootPath }) => loadWorkspaceProjects(rootPath).map(project => ({ ...workstreamPlace(rootPath, project), workspaceId: id })))
    await tidy.weekly([accountPlace(), ...places])
  }

  const off = sessions.onSessionComplete(({ sessionId, workspaceId, reason, refused }) => {
    if (refused || reason === 'error' || !isOn()) return
    void (async () => {
      const session = await sessions.getSession(sessionId)
      if (!session) return
      const { said, hasWritten } = lastTurnOf(session.messages)
      const chat = session.name ?? ''
      for (const one of [place(workspaceId, 'account'), session.projectId ? place(workspaceId, { projectId: session.projectId }) : null]) if (one) tidy.used(one, said, { chat, hasWritten })
    })().catch(error => log?.({ result: 'use_not_noted', error: error instanceof Error ? error.name : 'unknown' }))
  })
  let timer: ReturnType<typeof setTimeout>
  const again = (ms: number) => {
    timer = setTimeout(() => void weekly().catch(() => {}).finally(() => again(HOUR_MS)), ms)
    timer.unref?.()
  }
  again(FIRST_MS)

  return {
    tidy, isOn, place, weekly,
    stop: async () => {
      off()
      clearTimeout(timer)
      setMemoryTidyOn(null)
      await tidy.stop()
      models.stop()
    },
  }
}
