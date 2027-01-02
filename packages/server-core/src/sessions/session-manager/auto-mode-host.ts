/**
 * Auto mode's host for one chat (Claude Code's auto mode, Cowork's "Automatically approve"): what
 * its reviewer is shown and the model it runs on. The decision is `@nexgile/shared`
 * `core/guarded-mode.ts` with `core/auto-mode-review.ts`.
 *
 * - The reviewer is shown the person's own words (a message the app or another agent wrote on their
 *   behalf, or that came from outside the app, is marked as such: it says what to do and allows nothing), the names and inputs of the newest earlier tool calls, the call
 *   itself, and facts the person controls (OS and shell, the repository's git remotes when the chat's
 *   first review ran, the trusted-infrastructure notes). Never a tool's result, the agent's own text,
 *   AGENTS.md or memory: that is where an injection arrives.
 * - It runs on Settings → Permissions → Auto mode's reviewer connection and model, or on the chat's
 *   own connection and model when none is chosen (Claude Code's CLAUDE_CODE_AUTO_MODE_MODEL).
 */

import { execFileSync } from 'node:child_process'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { createBackendFromConnection } from '@nexgile/shared/agent/backend'
import { SIDE_REQUEST_MAX_TOKENS, getThreadReviewRequest, type AutoModeHost, type ThreadReviewRequest } from '@nexgile/shared/agent'
import { getActiveWorkspace, getLlmConnection, getWorkspaces } from '@nexgile/shared/config'
import { getAutoModeSettings } from '@nexgile/shared/config/storage'
import { forcedSandboxSettings, isOwnContainer } from '@nexgile/shared/sandbox/settings'
import { acquireSessionMiniAgent } from './mini-completion'
import { sessionLog, buildBackendHostRuntimeContext } from './runtime'
import type { AgentInstance, ManagedSession } from './managed-session'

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
      const result = await agent.queryLlm({ prompt, systemPrompt, ...(model ? { model } : {}), maxTokens: SIDE_REQUEST_MAX_TOKENS }, { signal })
      return result.text
    } finally {
      agent.destroy()
    }
  }
  const mini = await acquireSessionMiniAgent(managed, 'auto-mode')
  if (!mini) throw new Error('No model connection is set up for this chat')
  try {
    const model = settings.model ?? managed.model
    const result = await mini.agent.queryLlm({ prompt, systemPrompt, ...(model ? { model } : {}), maxTokens: SIDE_REQUEST_MAX_TOKENS }, { signal })
    return result.text
  } finally {
    mini.release()
  }
}

type HistoryMessage = Pick<ManagedSession['messages'][number], 'role' | 'hidden' | 'content' | 'sender' | 'outside' | 'toolName' | 'toolInput' | 'toolStatus'>

/** The person's Start on the card that proposed a thread, as the reviewer reads it. */
export const startedOnCard = (started: true | string): string =>
  `(Recorded by the app: the user was shown this task on a card, after the request that it came from, and ${started === true ? 'pressed Start on it' : `started it with the words: ${JSON.stringify(started)}`}. What the task says is approved with that, and nothing beyond it.)`

/**
 * The chat as the reviewer is shown it. A thread's brief is sent hidden, so a thread's request
 * comes from what the runner set for its session (#341): the person's own message as the
 * request the task started from (`rootRequest`, shown as `root_user`), the coordinator's task as
 * an agent's instruction (`parent_agent`), the person's Start on the card that proposed it, and what
 * the person wrote to it before its chat began.
 * Without it the reviewer saw `(none)` in every thread and blocked installs the person had named.
 */
export function autoModeHistory(messages: readonly HistoryMessage[], thread: ThreadReviewRequest | undefined): ReturnType<AutoModeHost['history']> {
  const visible = messages
    .filter(m => m.role === 'user' && !m.hidden && typeof m.content === 'string' && m.content.trim())
    .map(m => ({ text: m.content, from: m.sender || m.outside ? 'agent_instruction' as const : 'user' as const }))
  const shown = new Set(visible.filter(t => t.from === 'user').map(t => t.text.trim()))
  const userTurns = thread
    ? [
      ...(thread.task.trim() ? [{ text: thread.task, from: 'agent_instruction' as const }] : []),
      // a request such as "propose it first" is answered by then, which nothing else here says
      ...(thread.started ? [{ text: startedOnCard(thread.started), from: 'user' as const }] : []),
      ...(thread.personSaid ?? []).filter(words => words.trim() && !shown.has(words.trim())).map(words => ({ text: words, from: 'user' as const })),
      ...visible,
    ]
    : visible
  const priorToolCalls = messages
    .filter(m => m.role === 'tool' && typeof m.toolName === 'string')
    .slice(-40)
    .map(m => ({ name: m.toolName!, input: m.toolInput ?? {}, ...(m.toolStatus === 'pending' || m.toolStatus === 'executing' ? { running: true } : {}) }))
  const rootRequest = thread?.person?.trim()
  return { userTurns, priorToolCalls, ...(rootRequest ? { rootRequest } : {}) }
}

/** A remote's URL without a user or password, so a token in an https remote never reaches the reviewer. */
export function remoteWithoutCredentials(url: string): string {
  if (!URL.canParse(url)) return url // scp form, `git@github.com:owner/repo.git`, or a path
  const parsed = new URL(url)
  if (!parsed.username && !parsed.password) return url
  parsed.username = ''
  parsed.password = ''
  return parsed.toString()
}

type RunGit = (args: string[], cwd: string) => string

const runGit: RunGit = (args, cwd) => execFileSync(programOnPath('git'), args, { cwd, encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'] })

/**
 * The repository's remotes as `<name> <fetch URL>`, for the reviewer's `<environment>`: the classifier trusts
 * infrastructure only when it is one of them or the person names it, so without them a push to `origin` that the
 * person asked for was refused as exfiltration (found by WEB-05's nightly journey). None outside a repository.
 */
export function gitRemotesOf(cwd: string | undefined, run: RunGit = runGit): string[] {
  if (!cwd) return []
  try {
    const remotes = new Set<string>()
    for (const line of run(['remote', '-v'], cwd).split('\n')) {
      // A partial clone (the runner's checkouts) adds its filter after the kind: `(fetch) [blob:none]`
      const match = /^(\S+)\s+(\S+)\s+\(fetch\)(\s|$)/.exec(line.trim())
      if (match) remotes.add(`${match[1]} ${remoteWithoutCredentials(match[2]!)}`)
    }
    return [...remotes]
  } catch {
    return []
  }
}

export function buildAutoModeHost(managed: ManagedSession): AutoModeHost {
  // Read once, at the chat's first review: "the remotes when the task started", which a command cannot change later
  let remotes: string[] | undefined
  return {
    history: () => autoModeHistory(managed.messages ?? [], getThreadReviewRequest(managed.id)),
    ask: (systemPrompt, prompt, signal) => askReviewer(managed, systemPrompt, prompt, signal),
    facts: () => {
      const notes = getAutoModeSettings().environmentNotes.slice(0, 2_000)
      const landing = getThreadReviewRequest(managed.id)?.landing
      remotes ??= gitRemotesOf(managed.workingDirectory)
      return {
        os: process.platform,
        shell: process.platform === 'win32' ? 'Git Bash (Bash tool) / PowerShell' : process.env.SHELL,
        // A workspace's commands always run in the sandbox; on a computer it depends on the chat's own settings, which are not known here
        sandboxed: forcedSandboxSettings()?.enabled === true,
        ...(isOwnContainer() ? { workspace: true } : {}),
        ...(remotes.length > 0 ? { remotes } : {}),
        ...(notes.trim() ? { environmentNotes: notes } : {}),
        ...(landing ? { landing } : {}),
      }
    },
    timeoutMs: () => getAutoModeSettings().timeoutMs,
    unattended: () => getThreadReviewRequest(managed.id) !== undefined,
    log: line => sessionLog.info(`${line} (session ${managed.id})`),
  }
}
