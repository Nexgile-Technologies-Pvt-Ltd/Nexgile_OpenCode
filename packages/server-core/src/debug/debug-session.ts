/**
 * One debug session: drives a debug adapter through the DAP launch sequence and keeps the
 * adapter-neutral state the renderer shows (status, call stack of the stopped thread).
 *
 * Launch sequence (DAP): initialize → launch → (initialized event) → setBreakpoints… →
 * configurationDone. debugpy answers `launch` only after configurationDone, so the launch
 * response is awaited last.
 */

import { realpathSync } from 'node:fs'
import { basename } from 'node:path'
import type {
  DebugBreakpointResult,
  DebugEvaluateResult,
  DebugLaunchConfig,
  DebugOutput,
  DebugOutputCategory,
  DebugScope,
  DebugSessionState,
  DebugSourceBreakpoint,
  DebugStackFrame,
  DebugStartRequest,
  DebugStepCommand,
  DebugVariable,
} from '@nexgile/shared/protocol'
import { DapClient } from './dap-client'
import type { DapEvent } from './dap-protocol'
import type { AdapterFactory } from './adapters'

export interface DebugSessionEvents {
  onState(state: DebugSessionState): void
  onOutput(output: DebugOutput): void
}

interface Capabilities {
  supportsConfigurationDoneRequest?: boolean
  supportsTerminateRequest?: boolean
}

const OUTPUT_CATEGORIES = new Set<DebugOutputCategory>(['stdout', 'stderr', 'console', 'important'])

function realPath(path: string): string | null {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

export class DebugSession {
  private state: DebugSessionState
  private client: DapClient | null = null
  private capabilities: Capabilities = {}
  private readonly breakpoints: Map<string, DebugSourceBreakpoint[]>
  private readonly threadIds = new Set<number>()
  private configured = false
  private stopToken = 0
  private exitCode: number | null = null
  private ended = false

  constructor(
    readonly key: string,
    private readonly config: DebugLaunchConfig,
    breakpoints: Record<string, DebugSourceBreakpoint[]>,
    private readonly createAdapter: AdapterFactory,
    private readonly events: DebugSessionEvents,
    private readonly timeouts: { request: number; launch: number } = { request: 15_000, launch: 60_000 },
  ) {
    this.breakpoints = new Map(Object.entries(breakpoints))
    this.state = { key, status: 'starting', config, threadId: null, frames: [] }
  }

  getState(): DebugSessionState {
    return this.state
  }

  /** The request that would start this session again (with the current breakpoints) */
  getStartRequest(): DebugStartRequest {
    return { config: this.config, breakpoints: Object.fromEntries(this.breakpoints) }
  }

  private update(patch: Partial<DebugSessionState>): void {
    this.state = { ...this.state, ...patch }
    this.events.onState(this.state)
  }

  private output(category: DebugOutputCategory, text: string): void {
    this.events.onOutput({ category, text })
  }

  async start(): Promise<DebugSessionState> {
    this.update({ status: 'starting' })
    try {
      const adapter = await this.createAdapter(this.config)
      if (this.ended) {
        adapter.transport.close()
        return this.state
      }
      const client = new DapClient(adapter.transport, { timeoutMs: this.timeouts.request })
      this.client = client
      client.onEvent((event) => { void this.handleEvent(event) })
      client.onClose(() => this.finish())
      // Programs run with their output in the debug console; nothing may open a terminal.
      client.setReverseRequestHandler((request) => {
        throw new Error(`"${request.command}" is not supported`)
      })
      this.output('console', `Debugging ${basename(this.config.program)} with ${adapter.description}\n`)

      this.capabilities = (await client.request<Capabilities>('initialize', {
        clientID: 'nexgile-code',
        clientName: 'Nexgile Code',
        adapterID: adapter.adapterId,
        locale: 'en',
        linesStartAt1: true,
        columnsStartAt1: true,
        pathFormat: 'path',
        supportsVariableType: true,
        supportsVariablePaging: false,
        supportsRunInTerminalRequest: false,
        supportsProgressReporting: false,
      })) ?? {}

      const initialized = client.waitForEvent('initialized', this.timeouts.launch)
      const launched = client.request('launch', adapter.launchArgs, this.timeouts.launch)
      // Observed below; keep an early failure from being reported as unhandled.
      launched.catch(() => {})
      initialized.catch(() => {})
      await Promise.race([initialized, launched.then(() => initialized)])

      this.configured = true
      for (const [path, breakpoints] of this.breakpoints) await this.sendBreakpoints(path, breakpoints)
      await client.request('setExceptionBreakpoints', { filters: [] }).catch(() => {})
      if (this.capabilities.supportsConfigurationDoneRequest) await client.request('configurationDone')
      await launched
      if (this.state.status === 'starting') this.update({ status: 'running' })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.output('important', `${message}\n`)
      this.update({ status: 'terminated', error: message, frames: [], threadId: null })
      this.ended = true
      this.client?.close()
    }
    return this.state
  }

  private async handleEvent(event: DapEvent): Promise<void> {
    const body = (event.body ?? {}) as Record<string, unknown>
    switch (event.event) {
      case 'output': {
        const category = String(body.category ?? 'console') as DebugOutputCategory
        if ((body.category as string) === 'telemetry') return
        const text = typeof body.output === 'string' ? body.output : ''
        if (text) this.output(OUTPUT_CATEGORIES.has(category) ? category : 'console', text)
        return
      }
      case 'thread':
        if (typeof body.threadId === 'number') {
          if (body.reason === 'exited') this.threadIds.delete(body.threadId)
          else this.threadIds.add(body.threadId)
        }
        return
      case 'stopped':
        await this.stopped(body)
        return
      case 'continued':
        this.stopToken++
        if (this.state.status !== 'terminated') this.update({ status: 'running', frames: [], stopReason: undefined })
        return
      case 'exited':
        if (typeof body.exitCode === 'number') this.exitCode = body.exitCode
        return
      case 'terminated':
        this.finish()
        return
    }
  }

  private async firstThreadId(): Promise<number | null> {
    if (this.threadIds.size > 0) return [...this.threadIds][0]!
    try {
      const result = await this.client?.request<{ threads: Array<{ id: number }> }>('threads')
      const id = result?.threads[0]?.id
      return typeof id === 'number' ? id : null
    } catch {
      return null
    }
  }

  private async stopped(body: Record<string, unknown>): Promise<void> {
    const token = ++this.stopToken
    const threadId = typeof body.threadId === 'number' ? body.threadId : await this.firstThreadId()
    let frames: DebugStackFrame[] = []
    if (threadId !== null && this.client) {
      try {
        const trace = await this.client.request<{ stackFrames: Array<{ id: number; name: string; line: number; column: number; source?: { path?: string } }> }>(
          'stackTrace', { threadId, startFrame: 0, levels: 100 },
        )
        frames = trace.stackFrames.map(frame => ({
          id: frame.id,
          name: frame.name,
          path: this.appPath(frame.source?.path ?? null),
          line: frame.line,
          column: frame.column,
        }))
      } catch (error) {
        this.output('important', `Could not read the call stack: ${error instanceof Error ? error.message : String(error)}\n`)
      }
    }
    if (token !== this.stopToken || this.ended) return
    this.update({ status: 'stopped', threadId, stopReason: typeof body.reason === 'string' ? body.reason : 'pause', frames })
  }

  /**
   * A stopped file by the name the app gave it. Adapters name a file by its real path (Node: /private/var/… for the
   * /var/… the app opened on macOS, links resolved), and the app knows a file by its own name: given the real one, it
   * opened a second tab of the program and F9 there set a second breakpoint on the same line (DSK-12). A frame in the
   * program or a file with breakpoints gets that file's name back; any other path is left as the adapter gave it.
   */
  private appPath(path: string | null): string | null {
    if (!path) return path
    const names = [this.config.program, ...this.breakpoints.keys()]
    if (names.includes(path)) return path
    const real = realPath(path)
    return (real && names.find(name => realPath(name) === real)) || path
  }

  private finish(): void {
    if (this.ended) return
    this.ended = true
    this.stopToken++
    const code = this.exitCode
    this.output('console', code === null ? 'Debug session ended\n' : `Program exited with code ${code}\n`)
    this.update({ status: 'terminated', frames: [], threadId: null, stopReason: undefined, exitCode: code })
    const client = this.client
    if (client && !client.isClosed) {
      // Let the adapter shut down cleanly, then make sure it is gone.
      void client.request('disconnect', { terminateDebuggee: true }, 2000).catch(() => {}).finally(() => client.close())
    }
  }

  async command(command: DebugStepCommand): Promise<void> {
    const client = this.client
    if (!client || this.ended) return
    if (command === 'pause') {
      if (this.state.status !== 'running') return
      const threadId = await this.firstThreadId()
      await client.request('pause', { threadId: threadId ?? 1 })
      return
    }
    if (this.state.status !== 'stopped') return
    const threadId = this.state.threadId ?? (await this.firstThreadId()) ?? 1
    // Shown as running right away: adapters needn't confirm a requested continue or step.
    this.stopToken++
    this.update({ status: 'running', frames: [], stopReason: undefined })
    try {
      await client.request(command, { threadId })
    } catch (error) {
      this.output('important', `${error instanceof Error ? error.message : String(error)}\n`)
    }
  }

  private async sendBreakpoints(path: string, breakpoints: DebugSourceBreakpoint[]): Promise<DebugBreakpointResult[]> {
    const client = this.client
    if (!client || client.isClosed) return breakpoints.map(b => ({ line: b.line, verified: false }))
    try {
      const result = await client.request<{ breakpoints: Array<{ line?: number; verified: boolean }> }>('setBreakpoints', {
        source: { path, name: basename(path) },
        breakpoints: breakpoints.map(b => (b.condition ? { line: b.line, condition: b.condition } : { line: b.line })),
        lines: breakpoints.map(b => b.line),
        sourceModified: false,
      })
      return breakpoints.map((b, i) => ({ line: result.breakpoints[i]?.line ?? b.line, verified: !!result.breakpoints[i]?.verified }))
    } catch (error) {
      this.output('important', `Could not set breakpoints in ${basename(path)}: ${error instanceof Error ? error.message : String(error)}\n`)
      return breakpoints.map(b => ({ line: b.line, verified: false }))
    }
  }

  async setBreakpoints(path: string, breakpoints: DebugSourceBreakpoint[]): Promise<DebugBreakpointResult[]> {
    this.breakpoints.set(path, breakpoints)
    if (!this.configured || this.ended) return breakpoints.map(b => ({ line: b.line, verified: false }))
    return this.sendBreakpoints(path, breakpoints)
  }

  private requireClient(): DapClient {
    if (!this.client || this.ended) throw new Error('The debug session has ended')
    return this.client
  }

  async scopes(frameId: number): Promise<DebugScope[]> {
    const result = await this.requireClient().request<{ scopes: Array<{ name: string; variablesReference: number; expensive?: boolean }> }>('scopes', { frameId })
    return result.scopes.map(s => ({ name: s.name, variablesReference: s.variablesReference, expensive: !!s.expensive }))
  }

  async variables(variablesReference: number): Promise<DebugVariable[]> {
    const result = await this.requireClient().request<{ variables: Array<{ name: string; value: string; type?: string; variablesReference: number }> }>('variables', { variablesReference })
    return result.variables.map(v => ({
      name: v.name,
      value: v.value,
      ...(v.type ? { type: v.type } : {}),
      variablesReference: v.variablesReference ?? 0,
    }))
  }

  async evaluate(expression: string, frameId?: number): Promise<DebugEvaluateResult> {
    const args: Record<string, unknown> = { expression, context: 'repl' }
    if (frameId !== undefined && this.state.status === 'stopped') args.frameId = frameId
    const result = await this.requireClient().request<{ result: string; type?: string; variablesReference?: number }>('evaluate', args)
    return { result: result.result, ...(result.type ? { type: result.type } : {}), variablesReference: result.variablesReference ?? 0 }
  }

  /** End the program and the adapter. */
  async stop(): Promise<void> {
    if (this.ended) return
    const client = this.client
    if (!client) {
      this.ended = true
      this.update({ status: 'terminated', frames: [], threadId: null })
      return
    }
    try {
      await client.request('disconnect', { terminateDebuggee: true, restart: false }, 3000)
    } catch {
      // The adapter may already be gone or slow to answer; it is closed below either way.
    }
    client.close()
    this.finish()
  }
}
