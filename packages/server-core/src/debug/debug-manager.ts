/**
 * The desktop app's debug sessions: at most one per key (the chat session the editor belongs to).
 * Starting a session for a key stops the one it had.
 */

import type {
  DebugBreakpointResult,
  DebugEvaluateResult,
  DebugOutput,
  DebugScope,
  DebugSessionState,
  DebugSourceBreakpoint,
  DebugStartRequest,
  DebugStepCommand,
  DebugVariable,
} from '@nexgile/shared/protocol'
import type { AdapterFactory } from './adapters'
import { DebugSession } from './debug-session'

export interface DebugManagerEvents {
  onState(state: DebugSessionState): void
  onOutput(key: string, output: DebugOutput): void
}

export class DebugManager {
  private readonly sessions = new Map<string, DebugSession>()
  private events: DebugManagerEvents = { onState: () => {}, onOutput: () => {} }

  constructor(private readonly createAdapter: AdapterFactory) {}

  setEvents(events: DebugManagerEvents): void {
    this.events = events
  }

  async start(key: string, request: DebugStartRequest): Promise<DebugSessionState> {
    if (!request?.config?.program) throw new Error('Nothing to debug: open a JavaScript, TypeScript or Python file first')
    await this.stop(key)
    const session: DebugSession = new DebugSession(key, request.config, request.breakpoints ?? {}, this.createAdapter, {
      // A replaced session's late events must not overwrite its successor's state.
      onState: (state) => { if (this.sessions.get(key) === session) this.events.onState(state) },
      onOutput: (output) => { if (this.sessions.get(key) === session) this.events.onOutput(key, output) },
    })
    this.sessions.set(key, session)
    return session.start()
  }

  async stop(key: string): Promise<void> {
    await this.sessions.get(key)?.stop()
  }

  /** Stop the key's session and start it again with the same configuration and breakpoints. */
  async restart(key: string): Promise<DebugSessionState | null> {
    const session = this.sessions.get(key)
    if (!session) return null
    return this.start(key, session.getStartRequest())
  }

  getState(key: string): DebugSessionState | null {
    return this.sessions.get(key)?.getState() ?? null
  }

  async command(key: string, command: DebugStepCommand): Promise<void> {
    await this.sessions.get(key)?.command(command)
  }

  async setBreakpoints(key: string, path: string, breakpoints: DebugSourceBreakpoint[]): Promise<DebugBreakpointResult[]> {
    const session = this.sessions.get(key)
    if (!session) return breakpoints.map(b => ({ line: b.line, verified: false }))
    return session.setBreakpoints(path, breakpoints)
  }

  private require(key: string): DebugSession {
    const session = this.sessions.get(key)
    if (!session) throw new Error('No debug session is running')
    return session
  }

  scopes(key: string, frameId: number): Promise<DebugScope[]> {
    return this.require(key).scopes(frameId)
  }

  variables(key: string, variablesReference: number): Promise<DebugVariable[]> {
    return this.require(key).variables(variablesReference)
  }

  evaluate(key: string, expression: string, frameId?: number): Promise<DebugEvaluateResult> {
    return this.require(key).evaluate(expression, frameId)
  }

  /** End every session (app quit, or a chat session deleted) */
  async stopAll(): Promise<void> {
    await Promise.all([...this.sessions.values()].map(session => session.stop().catch(() => {})))
  }

  async forget(key: string): Promise<void> {
    await this.stop(key)
    this.sessions.delete(key)
  }
}
