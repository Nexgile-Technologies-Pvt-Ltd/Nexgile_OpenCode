/**
 * The model that suggestions ask (SHW-7): a small, fast one by default, only one that the organisation allows, by an agent without tools, files or history. An
 * agent takes a second to start, which nobody waits for between two words, so it stays for a while after its last question.
 */
import type { CodeCompletionSettings, CodeCompletionState } from '@nexgile/shared/protocol'
import { LLM_QUERY_CLEANUP_MS } from '@nexgile/shared/agent'
import { createBackendFromConnection, resolveSessionConnection } from '@nexgile/shared/agent/backend'
import { getActiveWorkspace, getLlmConnection, getUtilityModel, getWorkspaces, type LlmConnection } from '@nexgile/shared/config'
import { getModelShortName } from '@nexgile/shared/config/models'
import { modelPricesOf, priceBilledTokens } from '@nexgile/shared/config/profile-settings'
import { getRuntimeManagedSettings } from '@nexgile/shared/managed-settings/runtime'
import { isModelAllowed } from '@nexgile/shared/managed-settings/match'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { buildBackendHostRuntimeContext } from '../../sessions/session-manager/runtime'
import type { AgentInstance } from '../../sessions/session-manager/managed-session'
import { typingAgent } from './agent-name'

export type CompletionModel = NonNullable<CodeCompletionState['model']>

export interface CompletionAsk {
  model: CompletionModel
  /** Whose question it is: it counts in their use. Null: the person at this computer. */
  person: string | null
  systemPrompt: string
  prompt: string
  maxTokens: number
  signal: AbortSignal
  timeoutMs: number
  /** Nobody waits between two letters, and the answer is better when the model thinks first. What it thinks counts in `maxTokens`. */
  thinks?: true
}

export interface CompletionModels {
  /** The model that holds for these settings; null: there is none. */
  pick(settings: Pick<CodeCompletionSettings, 'chosen'>): CompletionModel | null
  ask(request: CompletionAsk): Promise<{ text: string; costUsd: number }>
  /** Ends the agents that wait for the next question. */
  stop(): void
}

const nameOf = (connection: LlmConnection, model: string): string => {
  const entry = connection.models?.find(one => (typeof one === 'string' ? one : one.id) === model)
  return (typeof entry === 'object' && entry.name) || getModelShortName(model)
}
const workspaceOf = () => getActiveWorkspace() ?? getWorkspaces()[0]

/** An agent waits this long for the next question, and never more than this many of them. */
const IDLE_MS = 3 * 60_000
const MOST_AGENTS = 2

interface Waiting {
  agent: Promise<AgentInstance>
  timer?: ReturnType<typeof setTimeout>
  /** Questions that it answers now. */
  asked: number
}

export function createCompletionModels(options: { idleMs?: number; nameOf?: (person: string | null) => string } = {}): CompletionModels {
  const waiting = new Map<string, Waiting>()

  const end = (key: string) => {
    const one = waiting.get(key)
    if (!one) return
    waiting.delete(key)
    clearTimeout(one.timer)
    one.agent.then(agent => agent.destroy(), () => {})
  }

  const agentFor = (key: string, { model, person }: CompletionAsk) => {
    const before = waiting.get(key)
    if (before) return before
    while (waiting.size >= MOST_AGENTS) {
      const free = [...waiting].find(([, one]) => one.asked === 0)?.[0] ?? waiting.keys().next().value!
      end(free)
    }
    const workspace = workspaceOf()
    if (!workspace) throw new Error('There is no workspace to ask a model from')
    const id = (options.nameOf ?? typingAgent)(person)
    const make = async () => {
      const agent = createBackendFromConnection(model.connection, {
        workspace,
        model: model.model,
        miniModel: model.model,
        session: { id, workspaceRootPath: workspace.rootPath, llmConnection: model.connection, createdAt: Date.now(), lastUsedAt: Date.now() },
        isHeadless: true,
      }, buildBackendHostRuntimeContext()) as AgentInstance
      try {
        await agent.postInit()
        return agent
      } catch (error) {
        agent.destroy()
        throw error
      }
    }
    const one: Waiting = { agent: make(), asked: 0 }
    one.agent.catch(() => end(key))
    waiting.set(key, one)
    return one
  }

  return {
    pick({ chosen }) {
      const managed = getRuntimeManagedSettings()
      const own = chosen && getLlmConnection(chosen.connection)
      if (own && isModelAllowed(managed, chosen.model)) return { connection: own.slug, model: chosen.model, name: nameOf(own, chosen.model) }
      // The one that somebody chose is gone or not allowed any more: the small one, as if nobody had chosen
      const workspace = workspaceOf()
      const connection = resolveSessionConnection(undefined, workspace && loadWorkspaceConfig(workspace.rootPath)?.defaults?.defaultLlmConnection)
      const model = connection && getUtilityModel(connection)
      return connection && model ? { connection: connection.slug, model, name: nameOf(connection, model) } : null
    },
    async ask(request) {
      const key = JSON.stringify([request.person, request.model.connection, request.model.model])
      const one = agentFor(key, request)
      clearTimeout(one.timer)
      one.asked++
      try {
        const agent = await one.agent
        const { model } = request.model
        const result = await agent.queryLlm(
          { prompt: request.prompt, systemPrompt: request.systemPrompt, model, maxTokens: request.maxTokens, ...(!request.thinks && { thinking: 'off' }) },
          // The program that asks gives up earlier than the host by this much
          { signal: request.signal, timeoutMs: request.timeoutMs + LLM_QUERY_CLEANUP_MS },
        )
        const prices = modelPricesOf(getLlmConnection(request.model.connection), model)
        const costUsd = prices ? priceBilledTokens({ input: result.inputTokens ?? 0, output: result.outputTokens ?? 0, cacheRead: 0, cacheWrite: 0 }, prices) : result.costUsd ?? 0
        return { text: result.text, costUsd }
      } finally {
        if (--one.asked === 0 && waiting.get(key) === one) one.timer = setTimeout(() => end(key), options.idleMs ?? IDLE_MS)
      }
    },
    stop() {
      for (const key of [...waiting.keys()]) end(key)
    },
  }
}
