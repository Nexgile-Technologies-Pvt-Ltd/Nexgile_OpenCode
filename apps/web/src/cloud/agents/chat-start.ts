/**
 * A chat that begins before there is a workspace to have it in (docs/cloud/home.md, "Cowork begins with a chat"): the
 * person's private workspace is found or made, its runner is started (with the code, for a chat about a repository), and the
 * first message is sent to it. One start at a time, for the whole tab: whoever looks at another product meanwhile finds it
 * going on.
 *
 * What went wrong stays with the words, so that "Try again" sends the same message.
 */
import type { ResourceClassName, Workspace, WorkspacePlace } from '@nexgile/platform-client'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import type { ChatRepository } from './repository-search'
import { isUnused } from './unused-workspace'

/** In this order: the workspace is there, its runner answers, and the message is on its way. */
export const CHAT_STEPS = ['workspace', 'runner', 'message'] as const
export type ChatStep = (typeof CHAT_STEPS)[number]

/** Fly allows five minutes for cold provisioning, followed by the RPC handshake. */
export const CHAT_START_TIMEOUT_MS = 330_000

/** All workspaces are busy: the message waits for the one that is in line for it (TIM-4). */
export interface ChatInLine {
  workspaceId: string
  place: WorkspacePlace
}

/** Ends a start that takes too long. Its time in line does not count: that takes as long as the work of the others, and then the start has all its time. */
export class StartClock {
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly controller: AbortController, private readonly ms = CHAT_START_TIMEOUT_MS) {
    this.go()
  }

  private go(): void {
    this.timer ??= setTimeout(() => this.controller.abort(), this.ms)
  }

  /** Each answer about the workspace: its place while it waits in line, otherwise null. */
  readonly onLine = (line: ChatInLine | null): void => {
    if (line) this.end()
    else if (!this.controller.signal.aborted) this.go()
  }

  end(): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }
}

export interface ChatRequest {
  /** Open inside Cowork, including while the first message is waiting for a runner. */
  fromHome?: boolean
  /** The organisation and the person: another account in this tab does not see the start of this one. */
  owner: string
  text: string
  files: readonly File[]
  /** The code it is about; null for a chat without any. */
  repository: ChatRepository | null
  settings: ChatSettings
  /** One key for the making of a workspace, also when the same request goes again: a lost answer makes no second one. */
  key: string
}

/** What the platform sets when nobody says otherwise (`chat-settings.ts`). */
export interface ChatSettings {
  size: ResourceClassName
  timeZone: string
  /** What the chat may cost, in US dollars; null for no limit. */
  limitUsd: number | null
}

/** What is said of a message whose workspace was taken out of the line. It is no failure. */
export const OUT_OF_LINE = 'cloud.line.outDone'

/** Why a chat did not start, where the page knows it better than from an answer's code. */
export class ChatProblem extends Error {
  constructor(readonly problem: AgentsProblem) {
    super(problem.key)
  }
}

/** Keep the same actionable failure for a first turn from Home or Cowork. */
export function chatStartProblem(error: unknown): AgentsProblem {
  const problem = error instanceof ChatProblem ? error.problem : agentsProblem(error, { onWorkspace: true })
  return problem.key === 'web.common.unexpected' ? { key: 'cloud.cowork.startFailed' } : problem
}

export interface ChatStartState {
  request: ChatRequest
  step: ChatStep
  problem: AgentsProblem | null
  /** All workspaces are busy, and the message waits for its turn. */
  line?: ChatInLine | null
  /** Nobody had a chat in this workspace before; known once the workspace is there. */
  isFirstChat?: boolean
  /** A final answer can arrive before the full transcript renderer has mounted. */
  reply?: string
  /** Where the chat is, once the message is there. */
  href: string | null
}

export interface ChatStartDeps {
  /** The person's own workspace for it; null when there is none and they may not make one. */
  workspace(request: ChatRequest, signal: AbortSignal): Promise<Workspace | null>
  /** Starts the runner, sends the message and answers the address of the chat. */
  send(args: { workspace: Workspace; request: ChatRequest; signal: AbortSignal; onStep(step: ChatStep): void; onLine(line: ChatInLine | null): void }): Promise<string>
}

export class ChatStarter {
  private state: ChatStartState | null = null
  private readonly listeners = new Set<() => void>()
  private running: AbortController | null = null

  constructor(private readonly timeoutMs = CHAT_START_TIMEOUT_MS) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): ChatStartState | null => this.state

  showReply(request: ChatRequest, text: string): void {
    if (this.state?.request === request && !this.state.problem && text.trim()) {
      this.set({ ...this.state, reply: text })
    }
  }

  private set(state: ChatStartState | null): void {
    this.state = state
    for (const listener of [...this.listeners]) listener()
  }

  /** Begins, and says whether it did: not while another start is under way, nor without words. */
  begin(request: ChatRequest, deps: ChatStartDeps): boolean {
    if (this.running || request.text.trim() === '') return false
    const controller = new AbortController()
    this.running = controller
    this.set({ request, step: 'workspace', problem: null, href: null })
    void this.run(request, deps, controller)
    return true
  }

  /** The person took the message out of the line: it stays with its words, to send it again or to change it. */
  takeOut(): void {
    if (!this.running || !this.state) return
    this.running.abort()
    this.running = null
    this.set({ ...this.state, line: null, problem: { key: OUT_OF_LINE } })
  }

  /** Forgets the start, and stops it when it is under way. */
  forget(): void {
    this.running?.abort()
    this.running = null
    if (this.state) this.set(null)
  }

  private async run(request: ChatRequest, deps: ChatStartDeps, controller: AbortController): Promise<void> {
    const { signal } = controller
    const clock = new StartClock(controller, this.timeoutMs)
    const mine = () => this.running === controller
    const step = (next: ChatStep) => {
      if (mine() && this.state) this.set({ ...this.state, step: next })
    }
    try {
      const workspace = await deps.workspace(request, signal)
      signal.throwIfAborted()
      if (!workspace) throw new ChatProblem({ key: 'cloud.start.notAllowed' })
      // Only the personal workspace says whether anything can run here; for another one the start says it
      if (request.repository === null && !workspace.cowork?.canRun) throw new ChatProblem({ key: 'cloud.cowork.noRunnerHere' })
      if (mine() && this.state) this.set({ ...this.state, step: 'runner', isFirstChat: isUnused(workspace) })
      const onLine = (line: ChatInLine | null) => {
        clock.onLine(line)
        if (mine() && this.state && (line || this.state.line)) this.set({ ...this.state, line })
      }
      const href = await deps.send({ workspace, request, signal, onStep: step, onLine })
      if (mine() && this.state) this.set({ ...this.state, line: null, href })
    } catch (error) {
      if (!mine() || !this.state) return
      this.set({ ...this.state, line: null, problem: chatStartProblem(error) })
    } finally {
      clock.end()
      if (mine()) this.running = null
    }
  }
}
