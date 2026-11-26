/**
 * Auto mode's host for one chat (Claude Code's auto mode, Cowork's "Automatically approve"): what
 * its reviewer is shown and the model it runs on. The decision is `@nexgile/shared`
 * `core/guarded-mode.ts` with `core/auto-mode-review.ts`.
 *
 * - The reviewer is shown the person's own words (a message the app or another agent wrote on their
 *   behalf is marked as such), the names and inputs of the newest earlier tool calls, the call
 *   itself, and facts the person controls (OS and shell, the trusted-infrastructure notes). Never a
 *   tool's result, the agent's own text, AGENTS.md or memory: that is where an injection arrives.
 * - It runs on Settings → Permissions → Auto mode's reviewer connection and model, or on the chat's
 *   own connection and model when none is chosen (Claude Code's CLAUDE_CODE_AUTO_MODE_MODEL).
 */

import { createBackendFromConnection } from '@nexgile/shared/agent/backend'
import { getThreadReviewRequest, type AutoModeHost, type ThreadReviewRequest } from '@nexgile/shared/agent'
import { getActiveWorkspace, getLlmConnection, getWorkspaces } from '@nexgile/shared/config'
import { getAutoModeSettings } from '@nexgile/shared/config/storage'
import { acquireSessionMiniAgent } from './mini-completion'
import { sessionLog, buildBackendHostRuntimeContext } from './runtime'
import type { AgentInstance, ManagedSession } from './managed-session'

/** The reviewer's answer is a short JSON verdict. */
const REVIEWER_MAX_TOKENS = 1024

/** One request to the reviewer: the chosen profile (a temporary agent) or the chat's own connection. */
async function askReviewer(managed: ManagedSession, systemPrompt: string, prompt: string, signal: AbortSignal): Promise<string> {
  const settings = getAutoModeSettings()
  const profile = settings.connection
  if (profile && profile !== managed.llmConnection) {
    const connection = getLlmConnection(profile)
    if (!connection) throw new Error(`The auto mode reviewer profile "${profile}" no longer exists`)
    const workspace = getWorkspaces().find(w => w.rootPath === managed.workspace.rootPath) ?? getActiveWorkspace()
    if (!workspace) throw new Error('No workspace to run the auto mode reviewer in')
    const model = settings.model ?? connection.defaultModel
    const agent = createBackendFromConnection(profile, {
      workspace,
      ...(model ? { model, miniModel: model } : {}),
      session: {
        id: `auto-mode-${managed.id}-${Date.now().toString(36)}`,
        workspaceRootPath: workspace.rootPath,
        llmConnection: profile,
        createdAt: Date.now(),
        lastUsedAt: Date.now(),
      },
      isHeadless: true,
    }, buildBackendHostRuntimeContext()) as AgentInstance
    try {
      await agent.postInit()
      const result = await agent.queryLlm({ prompt, systemPrompt, ...(model ? { model } : {}), maxTokens: REVIEWER_MAX_TOKENS }, { signal })
      return result.text
    } finally {
      agent.destroy()
    }
  }
  const mini = await acquireSessionMiniAgent(managed, 'auto-mode')
  if (!mini) throw new Error('No model connection is set up for this chat')
  try {
    const model = settings.model ?? managed.model
    const result = await mini.agent.queryLlm({ prompt, systemPrompt, ...(model ? { model } : {}), maxTokens: REVIEWER_MAX_TOKENS }, { signal })
    return result.text
  } finally {
    mini.release()
  }
}

type HistoryMessage = Pick<ManagedSession['messages'][number], 'role' | 'hidden' | 'content' | 'sender' | 'toolName' | 'toolInput'>

/**
 * The chat as the reviewer is shown it. A thread's brief is sent hidden, so a thread's request
 * comes from what the runner set for its session (#341): the person's own message as the
 * request the task started from (`rootRequest`, shown as `root_user`), the coordinator's task as
 * an agent's instruction (`parent_agent`), and what the person wrote to it before its chat began.
 * Without it the reviewer saw `(none)` in every thread and blocked installs the person had named.
 */
export function autoModeHistory(messages: readonly HistoryMessage[], thread: ThreadReviewRequest | undefined): ReturnType<AutoModeHost['history']> {
  const visible = messages
    .filter(m => m.role === 'user' && !m.hidden && typeof m.content === 'string' && m.content.trim())
    .map(m => ({ text: m.content, from: m.sender ? 'agent_instruction' as const : 'user' as const }))
  const shown = new Set(visible.filter(t => t.from === 'user').map(t => t.text.trim()))
  const userTurns = thread
    ? [
      ...(thread.task.trim() ? [{ text: thread.task, from: 'agent_instruction' as const }] : []),
      ...(thread.personSaid ?? []).filter(words => words.trim() && !shown.has(words.trim())).map(words => ({ text: words, from: 'user' as const })),
      ...visible,
    ]
    : visible
  const priorToolCalls = messages
    .filter(m => m.role === 'tool' && typeof m.toolName === 'string')
    .slice(-40)
    .map(m => ({ name: m.toolName!, input: m.toolInput ?? {} }))
  const rootRequest = thread?.person?.trim()
  return { userTurns, priorToolCalls, ...(rootRequest ? { rootRequest } : {}) }
}

export function buildAutoModeHost(managed: ManagedSession): AutoModeHost {
  return {
    history: () => autoModeHistory(managed.messages ?? [], getThreadReviewRequest(managed.id)),
    ask: (systemPrompt, prompt, signal) => askReviewer(managed, systemPrompt, prompt, signal),
    facts: () => {
      const notes = getAutoModeSettings().environmentNotes.slice(0, 2_000)
      return {
        os: process.platform,
        shell: process.platform === 'win32' ? 'Git Bash (Bash tool) / PowerShell' : process.env.SHELL,
        sandboxed: false,
        ...(notes.trim() ? { environmentNotes: notes } : {}),
      }
    },
    timeoutMs: () => getAutoModeSettings().timeoutMs,
    log: line => sessionLog.info(`${line} (session ${managed.id})`),
  }
}
