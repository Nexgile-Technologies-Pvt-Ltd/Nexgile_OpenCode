/**
 * A chat that begins before there is a workspace to have it in (docs/cloud/home.md, "Cowork begins with a chat"): the
 * person's private workspace is found or made, its runner is started, and the first message is sent to it. One start at a
 * time, for the whole tab: whoever looks at another product meanwhile finds it going on.
 *
 * What went wrong stays with the words, so that "Try again" sends the same message.
 */
import type { Workspace } from '@nexgile/platform-client'
import { agentsProblem, type AgentsProblem } from './agents-errors'

/** In this order: the workspace is there, its runner answers, and the message is on its way. */
export const CHAT_STEPS = ['workspace', 'runner', 'message'] as const
export type ChatStep = (typeof CHAT_STEPS)[number]

/** Fly allows five minutes for cold provisioning, followed by the RPC handshake. */
export const CHAT_START_TIMEOUT_MS = 330_000

export interface ChatRequest {
  /** The organisation and the person: another account in this tab does not see the start of this one. */
  owner: string
  text: string
}

export interface ChatStartState {
  request: ChatRequest
  step: ChatStep
  problem: AgentsProblem | null
  /** Where the chat is, once the message is there. */
  href: string | null
}

export interface ChatStartDeps {
  /** The person's own workspace; null when there is none and they may not make one. */
  workspace(signal: AbortSignal): Promise<Workspace | null>
  /** Starts the runner, sends the message and answers the address of the chat. */
  send(args: { workspace: Workspace; text: string; signal: AbortSignal; onStep(step: ChatStep): void }): Promise<string>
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

  /** Forgets the start, and stops it when it is under way. */
  forget(): void {
    this.running?.abort()
    this.running = null
    if (this.state) this.set(null)
  }

  private async run(request: ChatRequest, deps: ChatStartDeps, controller: AbortController): Promise<void> {
    const { signal } = controller
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    const mine = () => this.running === controller
    const step = (next: ChatStep) => {
      if (mine() && this.state) this.set({ ...this.state, step: next })
    }
    try {
      const workspace = await deps.workspace(signal)
      signal.throwIfAborted()
      if (!workspace) throw new NoWorkspace('cloud.start.notAllowed')
      if (!workspace.cowork?.canRun) throw new NoWorkspace('cloud.cowork.noRunnerHere')
      step('runner')
      const href = await deps.send({ workspace, text: request.text, signal, onStep: step })
      if (mine() && this.state) this.set({ ...this.state, href })
    } catch (error) {
      if (!mine() || !this.state) return
      const known = error instanceof NoWorkspace ? { key: error.key } : agentsProblem(error, { onWorkspace: true })
      this.set({ ...this.state, problem: known.key === 'web.common.unexpected' ? { key: 'cloud.cowork.startFailed' } : known })
    } finally {
      clearTimeout(timer)
      if (mine()) this.running = null
    }
  }
}

/** There is nothing to send the message to, and `key` says why. */
class NoWorkspace extends Error {
  constructor(readonly key: 'cloud.start.notAllowed' | 'cloud.cowork.noRunnerHere') {
    super(key)
  }
}
