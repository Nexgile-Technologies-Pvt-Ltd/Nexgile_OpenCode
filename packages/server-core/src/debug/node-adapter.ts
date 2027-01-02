/**
 * The built-in debug adapter for Node.js: Debug Adapter Protocol on one side, the V8 Inspector
 * (Chrome DevTools Protocol) on the other.
 *
 * Why not VS Code's js-debug: it ships as a large separately-downloaded bundle, and the app must
 * debug offline. Node's own inspector covers what Run and Debug needs (breakpoints, stepping,
 * call stack, variables, evaluate), so a small in-process adapter is the more robust choice.
 *
 * It runs `node --inspect-brk=127.0.0.1:0 <program>`, reads the inspector URL from stderr,
 * connects over a WebSocket and maps requests and events:
 *   setBreakpoints → Debugger.setBreakpointByUrl · continue/next/stepIn/stepOut/pause → Debugger.*
 *   stackTrace/scopes → the last Debugger.paused call frames · variables → Runtime.getProperties
 *   evaluate → Debugger.evaluateOnCallFrame / Runtime.evaluate
 * It is a DapTransport, so the session code drives it exactly like an adapter process.
 */

import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { DapEvent, DapMessage, DapRequest, DapResponse, DapTransport } from './dap-protocol'
import { connectCdp, type CdpLike } from './cdp-connection'
import { describeRemoteObject, isExpandable, remoteObjectType, type CdpRemoteObject } from './cdp-values'

export interface NodeLaunchArguments {
  program: string
  args?: string[]
  cwd?: string
  env?: Record<string, string>
  stopOnEntry?: boolean
  /** Node binary (default `node`) */
  runtimeExecutable?: string
  runtimeArgs?: string[]
}

export interface NodeAdapterDeps {
  /** Starts the program (the runner: through its launcher, so it may take a moment) */
  spawn?: (command: string, args: string[], options: { cwd?: string; env: NodeJS.ProcessEnv }) => ChildProcess | Promise<ChildProcess>
  connect?: (url: string) => Promise<CdpLike>
  platform?: NodeJS.Platform
  /** How long to wait for the inspector to come up (ms) */
  startTimeoutMs?: number
}

interface CdpLocation { scriptId: string; lineNumber: number; columnNumber?: number }
interface CdpScope { type: string; object: CdpRemoteObject; name?: string }
interface CdpCallFrame {
  callFrameId: string
  functionName: string
  location: CdpLocation
  url: string
  scopeChain: CdpScope[]
}
interface CdpPropertyDescriptor { name: string; value?: CdpRemoteObject; get?: CdpRemoteObject }
interface CdpEvaluateResult { result: CdpRemoteObject; exceptionDetails?: { text: string; exception?: CdpRemoteObject } }

const THREAD_ID = 1
/** How long a program may take to end after its inspector went away */
const ENDS_WITHIN_MS = 5_000
const SCOPE_NAMES: Record<string, string> = {
  local: 'Local', closure: 'Closure', block: 'Block', script: 'Script', global: 'Global',
  module: 'Module', catch: 'Catch', with: 'With', eval: 'Eval', wasmExpressionStack: 'Stack',
}
/** Inspector banner lines Node writes to stderr: not the program's output */
const INSPECTOR_NOISE = /^(Debugger listening on ws:|For help, see: https:\/\/nodejs\.org|Debugger attached\.|Waiting for the debugger to disconnect\.\.\.|Debugger ending on ws:)/
const INTERNAL_PROPERTIES_SHOWN = new Set(['[[Entries]]', '[[PrimitiveValue]]', '[[Target]]', '[[Handler]]', '[[PromiseState]]', '[[PromiseResult]]', '[[BoundThis]]', '[[BoundArgs]]', '[[TargetFunction]]'])
const MAX_VARIABLES = 1000

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

/** Inspector `urlRegex` matching a file however Node names its script (file URL or plain path). */
export function urlRegexForPath(path: string, platform: NodeJS.Platform = process.platform): string {
  // Node names a program by its real path (links and Windows short names such as ADMINI~1
  // resolved), so a file opened by another name matches by that too.
  let real: string | undefined
  try {
    real = realpathSync.native(path)
  } catch {
    // Not on disk: its name as given
  }
  const windows = platform === 'win32'
  const variants = new Set<string>()
  for (const name of real && real !== path ? [path, real] : [path]) {
    variants.add(name)
    // The file URL by the named platform's rules, not the host's. The inspector leaves `~` (as in
    // ADMINI~1) as it is; Bun's pathToFileURL writes it as %7E, the same URL that would not match.
    variants.add(pathToFileURL(name, { windows }).href.replace(/%7E/gi, '~'))
    if (windows) variants.add(name.replace(/\\/g, '/'))
  }
  let source = `^(?:${[...variants].map(escapeRegex).join('|')})$`
  if (platform === 'win32' || platform === 'darwin') {
    // Case-insensitive file systems: match each letter in either case.
    source = source.replace(/[a-zA-Z]/g, c => `[${c.toLowerCase()}${c.toUpperCase()}]`)
  }
  return source
}

/** A script URL from the inspector as a file path, or null for code with no file (node:internal…) */
export function scriptUrlToPath(url: string | undefined, platform: NodeJS.Platform = process.platform): string | null {
  if (!url) return null
  if (url.startsWith('file://')) {
    try { return fileURLToPath(url, { windows: platform === 'win32' }) } catch { return null }
  }
  if (url.startsWith('/') || /^[A-Za-z]:[\\/]/.test(url)) return url
  return null
}

export class NodeDebugAdapter implements DapTransport {
  private seq = 1
  private readonly messageListeners: Array<(message: DapMessage) => void> = []
  private readonly closeListeners: Array<(error?: Error) => void> = []
  private child: ChildProcess | null = null
  private cdp: CdpLike | null = null
  private readonly scripts = new Map<string, string>()
  private callFrames: CdpCallFrame[] | null = null
  /** Who waits until the program, told to go on, really does. */
  private whenItGoesOn: Array<() => void> = []
  private handles = new Map<number, string>()
  private nextHandle = 1
  private readonly breakpointIds = new Map<string, string[]>()
  private stopOnEntry = false
  private startPauseSeen = false
  private lastCommand: 'step' | 'pause' | null = null
  private defaultContextId: number | null = null
  private terminated = false
  private closed = false
  private readonly spawnFn: NonNullable<NodeAdapterDeps['spawn']>
  private readonly connectFn: NonNullable<NodeAdapterDeps['connect']>
  private readonly platform: NodeJS.Platform
  private readonly startTimeoutMs: number

  constructor(deps: NodeAdapterDeps = {}) {
    this.spawnFn = deps.spawn ?? ((command, args, options) => nodeSpawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] }))
    this.connectFn = deps.connect ?? connectCdp
    this.platform = deps.platform ?? process.platform
    this.startTimeoutMs = deps.startTimeoutMs ?? 15_000
  }

  // ─── DapTransport ────────────────────────────────────────────────

  send(message: DapMessage): void {
    if (message.type !== 'request' || this.closed) return
    void this.dispatch(message)
  }

  onMessage(listener: (message: DapMessage) => void): void {
    this.messageListeners.push(listener)
  }

  onClose(listener: (error?: Error) => void): void {
    this.closeListeners.push(listener)
  }

  close(): void {
    if (this.closed) return
    this.killProgram()
    this.cdp?.close()
    this.closed = true
    for (const listener of this.closeListeners) listener()
  }

  // ─── Plumbing ────────────────────────────────────────────────────

  private emit(message: DapMessage): void {
    if (this.closed) return
    for (const listener of this.messageListeners) listener(message)
  }

  private event(event: string, body?: unknown): void {
    const message: DapEvent = { seq: this.seq++, type: 'event', event }
    if (body !== undefined) message.body = body
    this.emit(message)
  }

  private async dispatch(request: DapRequest): Promise<void> {
    const respond = (success: boolean, body?: unknown, message?: string) => {
      const response: DapResponse = { seq: this.seq++, type: 'response', request_seq: request.seq, command: request.command, success }
      if (body !== undefined) response.body = body
      if (message !== undefined) response.message = message
      this.emit(response)
    }
    try {
      const body = await this.handle(request.command, (request.arguments ?? {}) as Record<string, unknown>)
      respond(true, body)
    } catch (error) {
      respond(false, undefined, error instanceof Error ? error.message : String(error))
    }
  }

  private requireCdp(): CdpLike {
    if (!this.cdp || this.terminated) throw new Error('The program is not running')
    return this.cdp
  }

  private handleFor(objectId: string): number {
    const handle = this.nextHandle++
    this.handles.set(handle, objectId)
    return handle
  }

  // ─── Requests ────────────────────────────────────────────────────

  private async handle(command: string, args: Record<string, unknown>): Promise<unknown> {
    switch (command) {
      case 'initialize':
        return {
          supportsConfigurationDoneRequest: true,
          supportsConditionalBreakpoints: true,
          supportsEvaluateForHovers: true,
          supportsTerminateRequest: true,
        }
      case 'launch':
        await this.launch(args as unknown as NodeLaunchArguments)
        return undefined
      case 'configurationDone':
        await this.run()
        return undefined
      case 'setBreakpoints':
        return this.setBreakpoints(args)
      case 'setExceptionBreakpoints':
        return {}
      case 'threads':
        return { threads: [{ id: THREAD_ID, name: 'Main Thread' }] }
      case 'stackTrace':
        return this.stackTrace(args)
      case 'scopes':
        return this.scopes(args)
      case 'variables':
        return this.variables(args)
      case 'evaluate':
        return this.evaluate(args)
      case 'continue':
        this.lastCommand = null
        await this.requireCdp().send('Debugger.resume')
        return { allThreadsContinued: true }
      case 'next':
        this.lastCommand = 'step'
        await this.requireCdp().send('Debugger.stepOver')
        return undefined
      case 'stepIn':
        this.lastCommand = 'step'
        await this.requireCdp().send('Debugger.stepInto')
        return undefined
      case 'stepOut':
        this.lastCommand = 'step'
        await this.requireCdp().send('Debugger.stepOut')
        return undefined
      case 'pause':
        await this.hasGoneOn()
        this.lastCommand = 'pause'
        await this.requireCdp().send('Debugger.pause')
        return undefined
      case 'terminate':
      case 'disconnect':
        this.killProgram()
        return undefined
      default:
        throw new Error(`"${command}" is not supported by the Node.js debugger`)
    }
  }

  private async launch(args: NodeLaunchArguments): Promise<void> {
    if (!args.program) throw new Error('No program to debug')
    this.stopOnEntry = !!args.stopOnEntry
    const runtime = args.runtimeExecutable || 'node'
    const argv = [...(args.runtimeArgs ?? []), '--inspect-brk=127.0.0.1:0', args.program, ...(args.args ?? [])]
    const child = await this.spawnFn(runtime, argv, { cwd: args.cwd, env: { ...process.env, ...args.env } })
    this.child = child
    // Closed (Stop) while the program was being started: it does not run on
    if (this.closed) {
      this.killProgram()
      throw new Error('The debug session was stopped')
    }

    const url = await new Promise<string>((resolve, reject) => {
      let found = false
      let stderrHead = ''
      const timer = setTimeout(() => reject(new Error('Node.js did not start its debugger in time')), this.startTimeoutMs)
      child.stdout?.setEncoding('utf8').on('data', (output: string) => this.event('output', { category: 'stdout', output }))
      child.stderr?.setEncoding('utf8').on('data', (text: string) => {
        if (!found) {
          stderrHead += text
          const match = /Debugger listening on (ws:\/\/\S+)/.exec(stderrHead)
          if (match) {
            found = true
            clearTimeout(timer)
            resolve(match[1]!)
          }
        }
        this.programStderr(text)
      })
      child.once('error', (error) => {
        clearTimeout(timer)
        reject(new Error(`Could not start Node.js (${runtime}): ${error.message}`))
      })
      // 'close' (not 'exit'): after the program's output has been read to the end
      child.once('close', (code) => {
        clearTimeout(timer)
        if (!found) reject(new Error(`Node.js exited before its debugger started (exit code ${code ?? 'unknown'})${stderrHead ? `: ${stderrHead.trim()}` : ''}`))
        this.programExited(code)
      })
    })

    const cdp = await this.connectFn(url)
    this.cdp = cdp
    cdp.onEvent((method, params) => this.handleCdpEvent(method, params as Record<string, unknown>))
    cdp.onClose(() => { this.cdp = null })
    await cdp.send('Runtime.enable')
    await cdp.send('Debugger.enable')
    // Step over Node's own internals, as js-debug's default skipFiles does.
    await cdp.send('Debugger.setBlackboxPatterns', { patterns: ['^node:internal', '^internal/'] }).catch(() => {})
    await cdp.send('Debugger.setPauseOnExceptions', { state: 'none' }).catch(() => {})
    this.event('process', { name: args.program, systemProcessId: child.pid, isLocalProcess: true, startMethod: 'launch' })
    this.event('thread', { reason: 'started', threadId: THREAD_ID })
    this.event('initialized')
  }

  /**
   * Lets the program run. One that ends at once, for example because its file is missing, takes the inspector with it
   * before that has answered: it did run, and its output and its exit say how it ended. Only when it stays without its
   * inspector it is stopped, which nobody could debug.
   */
  private async run(): Promise<void> {
    try {
      await this.requireCdp().send('Runtime.runIfWaitingForDebugger')
    } catch (error) {
      if (this.cdp) throw error
      setTimeout(() => this.killProgram(), ENDS_WITHIN_MS).unref?.()
    }
  }

  private programStderr(text: string): void {
    const kept = text.split(/(?<=\n)/).filter((line) => {
      if (/^Waiting for the debugger to disconnect/.test(line)) {
        // The program finished; Node keeps running until the inspector lets go.
        this.cdp?.close()
      }
      return !INSPECTOR_NOISE.test(line)
    }).join('')
    if (kept) this.event('output', { category: 'stderr', output: kept })
  }

  private programExited(code: number | null): void {
    if (this.terminated) return
    this.terminated = true
    this.callFrames = null
    this.cdp?.close()
    this.event('exited', { exitCode: code ?? 0 })
    this.event('terminated')
  }

  private killProgram(): void {
    const child = this.child
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    try { child.kill() } catch { /* already gone */ }
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch { /* gone */ } }, 2000)
    timer.unref?.()
    child.once('exit', () => clearTimeout(timer))
  }

  private async setBreakpoints(args: Record<string, unknown>): Promise<unknown> {
    const source = args.source as { path?: string } | undefined
    const requested = (args.breakpoints as Array<{ line: number; condition?: string }> | undefined) ?? []
    const path = source?.path
    if (!path) throw new Error('Breakpoints need a file path')
    const cdp = this.cdp
    if (!cdp || this.terminated) return { breakpoints: requested.map(b => ({ verified: false, line: b.line })) }
    for (const id of this.breakpointIds.get(path) ?? []) {
      await cdp.send('Debugger.removeBreakpoint', { breakpointId: id }).catch(() => {})
    }
    const ids: string[] = []
    const results: Array<{ verified: boolean; line: number; message?: string }> = []
    const urlRegex = urlRegexForPath(path, this.platform)
    const seen = new Set<number>()
    for (const breakpoint of requested) {
      if (seen.has(breakpoint.line)) {
        results.push({ verified: true, line: breakpoint.line })
        continue
      }
      seen.add(breakpoint.line)
      try {
        const result = await cdp.send<{ breakpointId: string; locations: CdpLocation[] }>('Debugger.setBreakpointByUrl', {
          urlRegex,
          lineNumber: breakpoint.line - 1,
          condition: breakpoint.condition ?? '',
        })
        ids.push(result.breakpointId)
        const location = result.locations[0]
        results.push({ verified: true, line: location ? location.lineNumber + 1 : breakpoint.line })
      } catch (error) {
        results.push({ verified: false, line: breakpoint.line, message: error instanceof Error ? error.message : String(error) })
      }
    }
    this.breakpointIds.set(path, ids)
    return { breakpoints: results }
  }

  private frames(): CdpCallFrame[] {
    if (!this.callFrames) throw new Error('The program is not paused')
    return this.callFrames
  }

  private stackTrace(args: Record<string, unknown>): unknown {
    const frames = this.callFrames ?? []
    const start = typeof args.startFrame === 'number' ? args.startFrame : 0
    const levels = typeof args.levels === 'number' && args.levels > 0 ? args.levels : frames.length
    const { basename } = this.platform === 'win32' ? win32 : posix
    const stackFrames = frames.slice(start, start + levels).map((frame, i) => {
      const url = this.scripts.get(frame.location.scriptId) ?? frame.url
      const path = scriptUrlToPath(url, this.platform)
      return {
        id: start + i + 1,
        name: frame.functionName || '(anonymous)',
        line: frame.location.lineNumber + 1,
        column: (frame.location.columnNumber ?? 0) + 1,
        source: path ? { name: basename(path), path } : { name: url || '<unknown>', presentationHint: 'deemphasize' },
        presentationHint: path ? 'normal' : 'subtle',
      }
    })
    return { stackFrames, totalFrames: frames.length }
  }

  private scopes(args: Record<string, unknown>): unknown {
    const frame = this.frames()[Number(args.frameId) - 1]
    if (!frame) throw new Error('Unknown stack frame')
    const scopes = frame.scopeChain
      .filter(scope => scope.object.objectId)
      .map(scope => ({
        name: SCOPE_NAMES[scope.type] ?? scope.type,
        variablesReference: this.handleFor(scope.object.objectId!),
        expensive: scope.type === 'global',
      }))
    return { scopes }
  }

  private toVariable(name: string, value: CdpRemoteObject) {
    return {
      name,
      value: describeRemoteObject(value),
      type: remoteObjectType(value),
      variablesReference: isExpandable(value) ? this.handleFor(value.objectId!) : 0,
    }
  }

  private async variables(args: Record<string, unknown>): Promise<unknown> {
    const objectId = this.handles.get(Number(args.variablesReference))
    if (!objectId) return { variables: [] }
    const result = await this.requireCdp().send<{ result: CdpPropertyDescriptor[]; internalProperties?: Array<{ name: string; value?: CdpRemoteObject }> }>(
      'Runtime.getProperties',
      { objectId, ownProperties: true, generatePreview: true },
    )
    const variables: Array<ReturnType<NodeDebugAdapter['toVariable']>> = []
    for (const property of result.result) {
      if (variables.length >= MAX_VARIABLES) break
      if (property.name === '__proto__') continue
      if (property.value) variables.push(this.toVariable(property.name, property.value))
      else if (property.get) variables.push({ name: property.name, value: '(…)', type: 'getter', variablesReference: 0 })
    }
    for (const property of result.internalProperties ?? []) {
      if (property.value && INTERNAL_PROPERTIES_SHOWN.has(property.name)) variables.push(this.toVariable(property.name, property.value))
    }
    return { variables }
  }

  private async evaluate(args: Record<string, unknown>): Promise<unknown> {
    const cdp = this.requireCdp()
    const expression = String(args.expression ?? '')
    const frameId = typeof args.frameId === 'number' ? args.frameId : undefined
    const frame = frameId !== undefined && this.callFrames ? this.callFrames[frameId - 1] : undefined
    const silent = args.context === 'hover'
    const result = frame
      ? await cdp.send<CdpEvaluateResult>('Debugger.evaluateOnCallFrame', { callFrameId: frame.callFrameId, expression, generatePreview: true, silent })
      : await cdp.send<CdpEvaluateResult>('Runtime.evaluate', {
        expression,
        generatePreview: true,
        silent,
        ...(this.defaultContextId !== null ? { contextId: this.defaultContextId } : {}),
      })
    if (result.exceptionDetails) {
      const description = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text
      throw new Error(description.split('\n')[0] ?? description)
    }
    const variable = this.toVariable('', result.result)
    return { result: variable.value, type: variable.type, variablesReference: variable.variablesReference }
  }

  // ─── Inspector events ────────────────────────────────────────────

  private handleCdpEvent(method: string, params: Record<string, unknown>): void {
    switch (method) {
      case 'Debugger.scriptParsed':
        this.scripts.set(String(params.scriptId), String(params.url ?? ''))
        break
      case 'Debugger.paused':
        this.paused(params)
        break
      case 'Debugger.resumed':
        this.callFrames = null
        this.handles = new Map()
        for (const goesOn of this.whenItGoesOn.splice(0)) goesOn()
        this.event('continued', { threadId: THREAD_ID, allThreadsContinued: true })
        break
      case 'Runtime.executionContextCreated': {
        const context = params.context as { id: number; auxData?: { isDefault?: boolean } }
        if (context.auxData?.isDefault && this.defaultContextId === null) this.defaultContextId = context.id
        break
      }
      case 'Runtime.executionContextDestroyed':
        // The main script finished: let go of the inspector so Node can exit.
        if (params.executionContextId === this.defaultContextId) this.cdp?.close()
        break
    }
  }

  /** V8 answers "done" to a pause that comes while the program still stands where it was told to go on, and then it runs: the pause would be lost. */
  private async hasGoneOn(): Promise<void> {
    if (!this.callFrames) return
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 1_000)
      this.whenItGoesOn.push(() => { clearTimeout(timer); resolve() })
    })
  }

  private paused(params: Record<string, unknown>): void {
    const reason = String(params.reason ?? 'other')
    const hit = (params.hitBreakpoints as string[] | undefined) ?? []
    const isStart = !this.startPauseSeen && reason === 'Break on start'
    if (isStart) {
      this.startPauseSeen = true
      if (!this.stopOnEntry && hit.length === 0) {
        void this.cdp?.send('Debugger.resume').catch(() => {})
        return
      }
    }
    this.callFrames = params.callFrames as CdpCallFrame[]
    this.handles = new Map()
    let dapReason: string
    if (hit.length > 0) dapReason = 'breakpoint'
    else if (isStart) dapReason = 'entry'
    else if (reason === 'exception' || reason === 'promiseRejection') dapReason = 'exception'
    else if (this.lastCommand === 'pause') dapReason = 'pause'
    else if (this.lastCommand === 'step') dapReason = 'step'
    else dapReason = 'debugger statement'
    this.lastCommand = null
    this.event('stopped', { reason: dapReason, threadId: THREAD_ID, allThreadsStopped: true })
  }
}
