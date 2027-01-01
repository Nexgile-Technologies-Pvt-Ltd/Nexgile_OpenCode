/**
 * Run and Debug state in the renderer (issue #22): breakpoints, each key's debug session state,
 * its debug console, and the selected stack frame.
 *
 * A module store rather than atoms: the Monaco editors (glyph margin clicks, decorations) and
 * the Run and Debug view both read and change it, and editors live outside React's render flow.
 * Debug sessions run in the main process; their state and output arrive as push events.
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { requestReveal } from '@/lib/editor-status'
import * as storage from '@/lib/local-storage'
import { resolveFileVariables, runCurrentFileConfig } from '@nexgile/shared/protocol'
import type {
  DebugLaunchConfig,
  DebugLaunchConfigsResult,
  DebugOutputCategory,
  DebugSessionState,
  DebugSourceBreakpoint,
  DebugStackFrame,
  DebugStepCommand,
} from '@nexgile/shared/protocol'

export type DebugConsoleCategory = DebugOutputCategory | 'input' | 'result' | 'error'

export interface DebugConsoleEntry {
  id: number
  category: DebugConsoleCategory
  text: string
  /** Evaluation results that can be expanded */
  variablesReference?: number
}

const MAX_CONSOLE_ENTRIES = 1000
const ANSI_ESCAPES = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g

/** The debug session key for a chat session (or none) */
export function debugKeyFor(sessionId: string | null | undefined): string {
  return sessionId || 'default'
}

class DebugStore {
  version = 0
  private listeners = new Set<() => void>()
  private readonly breakpoints = new Map<string, DebugSourceBreakpoint[]>()
  private readonly states = new Map<string, DebugSessionState>()
  private readonly consoles = new Map<string, DebugConsoleEntry[]>()
  private readonly selectedFrames = new Map<string, number>()
  private readonly stopSerials = new Map<string, number>()
  private nextEntryId = 1
  private listening = false
  /** The key the workbench shows (the focused chat's) */
  activeKey = 'default'

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getVersion = (): number => this.version

  private emit(): void {
    this.version++
    for (const listener of [...this.listeners]) listener()
  }

  /** Start receiving session state and output from the main process (once). */
  ensureListening(): void {
    if (this.listening || typeof window === 'undefined' || !window.electronAPI?.debug) return
    this.listening = true
    window.electronAPI.debug.onState((state) => this.applyState(state))
    window.electronAPI.debug.onOutput((key, output) => this.appendConsole(key, output.category, output.text))
  }

  /** Adopt a state pushed from (or returned by) the main process. */
  applyState(state: DebugSessionState): void {
    const previous = this.states.get(state.key)
    this.states.set(state.key, state)
    if (state.status === 'stopped' && (previous?.status !== 'stopped' || previous.frames !== state.frames)) {
      this.stopSerials.set(state.key, (this.stopSerials.get(state.key) ?? 0) + 1)
      const first = state.frames.find(f => f.path) ?? state.frames[0]
      if (first) this.selectedFrames.set(state.key, first.id)
      else this.selectedFrames.delete(state.key)
    } else if (state.status !== 'stopped') {
      this.selectedFrames.delete(state.key)
    }
    this.emit()
  }

  setActiveKey(key: string): void {
    if (this.activeKey === key) return
    this.activeKey = key
    this.emit()
  }

  // ─── View and launch configurations ─────────────────────────────

  /** `.vscode/launch.json` configurations by folder */
  private readonly launchConfigs = new Map<string, DebugLaunchConfigsResult>()
  /** Name of the chosen launch.json configuration; null = run the current file */
  selectedConfig: string | null = null

  getLaunchConfigs(root: string | null): DebugLaunchConfigsResult {
    return (root && this.launchConfigs.get(root)) || { configs: [] }
  }

  async loadLaunchConfigs(root: string | null): Promise<void> {
    if (!root || !window.electronAPI?.debug) return
    try {
      this.launchConfigs.set(root, await window.electronAPI.debug.launchConfigs(root))
    } catch {
      return // no answer: what was read before stays
    }
    this.emit()
  }

  selectConfig(name: string | null): void {
    // How the last run ended says nothing about the configuration chosen now
    for (const key of [...this.states.keys()]) if (!this.isActive(key)) this.states.delete(key)
    this.selectedConfig = name
    this.emit()
  }

  /**
   * What F5 runs: the chosen launch.json configuration (with `${file}` filled in), else the
   * active file. Null when there is nothing debuggable.
   */
  resolveLaunch(root: string | null, activeFile: string | null): DebugLaunchConfig | null {
    const chosen = this.selectedConfig ? this.getLaunchConfigs(root).configs.find(c => c.name === this.selectedConfig) : undefined
    if (chosen) {
      const resolved = resolveFileVariables(chosen, activeFile)
      return resolved.program ? resolved : null
    }
    return activeFile ? runCurrentFileConfig(activeFile) : null
  }

  /** The same with launch.json as it is now: it may have changed since the list was read. */
  async launchNow(root: string | null, activeFile: string | null): Promise<DebugLaunchConfig | null> {
    if (this.selectedConfig) await this.loadLaunchConfigs(root)
    return this.resolveLaunch(root, activeFile)
  }

  // ─── Session state ──────────────────────────────────────────────

  getState(key: string): DebugSessionState | null {
    return this.states.get(key) ?? null
  }

  isActive(key: string): boolean {
    const status = this.states.get(key)?.status
    return status === 'starting' || status === 'running' || status === 'stopped'
  }

  /** Increases with every new stop: views reset their variables when it changes */
  getStopSerial(key: string): number {
    return this.stopSerials.get(key) ?? 0
  }

  getSelectedFrame(key: string): DebugStackFrame | null {
    const state = this.states.get(key)
    const id = this.selectedFrames.get(key)
    if (!state || state.status !== 'stopped' || id === undefined) return null
    return state.frames.find(f => f.id === id) ?? null
  }

  selectFrame(key: string, frameId: number): void {
    this.selectedFrames.set(key, frameId)
    const frame = this.getSelectedFrame(key)
    if (frame?.path) this.requestReveal(frame.path, frame.line)
    this.emit()
  }

  /** Where the active key's program is stopped (the selected frame), for the editor highlight */
  getStoppedLocation(): { path: string; line: number; isTopFrame: boolean } | null {
    const frame = this.getSelectedFrame(this.activeKey)
    if (!frame?.path) return null
    const state = this.states.get(this.activeKey)
    return { path: frame.path, line: frame.line, isTopFrame: state?.frames[0]?.id === frame.id }
  }

  /** Open-file position: the editor showing (or next opening) `path` moves to the line */
  requestReveal(path: string, line: number): void {
    requestReveal({ path, line, column: 1 })
  }

  // ─── Console ────────────────────────────────────────────────────

  getConsole(key: string): DebugConsoleEntry[] {
    return this.consoles.get(key) ?? []
  }

  appendConsole(key: string, category: DebugConsoleCategory, text: string, variablesReference?: number): void {
    // Programs may color their output (FORCE_COLOR); the console shows plain text.
    text = text.replace(ANSI_ESCAPES, '')
    const entries = [...(this.consoles.get(key) ?? [])]
    const last = entries[entries.length - 1]
    // Program output arrives in chunks: continue an unfinished line of the same stream.
    if (last && last.category === category && (category === 'stdout' || category === 'stderr') && !last.text.endsWith('\n')) {
      entries[entries.length - 1] = { ...last, text: last.text + text }
    } else {
      entries.push({ id: this.nextEntryId++, category, text, ...(variablesReference ? { variablesReference } : {}) })
    }
    this.consoles.set(key, entries.slice(-MAX_CONSOLE_ENTRIES))
    this.emit()
  }

  clearConsole(key: string): void {
    this.consoles.set(key, [])
    this.emit()
  }

  // ─── Breakpoints ────────────────────────────────────────────────

  getBreakpoints(path: string): DebugSourceBreakpoint[] {
    return this.breakpoints.get(path) ?? []
  }

  allBreakpoints(): Array<{ path: string; line: number }> {
    const all: Array<{ path: string; line: number }> = []
    for (const [path, list] of [...this.breakpoints.entries()].sort(([a], [b]) => a.localeCompare(b, shownLocale()))) {
      for (const breakpoint of list) all.push({ path, line: breakpoint.line })
    }
    return all
  }

  breakpointMap(): Record<string, DebugSourceBreakpoint[]> {
    return Object.fromEntries([...this.breakpoints.entries()].filter(([, list]) => list.length > 0))
  }

  hasBreakpoint(path: string, line: number): boolean {
    return this.getBreakpoints(path).some(b => b.line === line)
  }

  toggleBreakpoint(path: string, line: number): void {
    const list = this.getBreakpoints(path)
    const next = list.some(b => b.line === line) ? list.filter(b => b.line !== line) : [...list, { line }]
    this.setBreakpoints(path, next)
  }

  /** Replace a file's breakpoints (also used when edits move lines) and tell running sessions. */
  setBreakpoints(path: string, list: DebugSourceBreakpoint[]): void {
    const unique = [...new Map(list.map(b => [b.line, b])).values()].sort((a, b) => a.line - b.line)
    const current = this.getBreakpoints(path)
    if (current.length === unique.length && current.every((b, i) => b.line === unique[i]!.line && b.condition === unique[i]!.condition)) return
    if (unique.length === 0) this.breakpoints.delete(path)
    else this.breakpoints.set(path, unique)
    this.emit()
    for (const [key] of this.states) {
      if (this.isActive(key)) void window.electronAPI.debug.setBreakpoints(key, path, unique).catch(() => {})
    }
  }

  /** Take the breakpoints a workspace had when it was last open, in place of the ones held now. */
  restoreBreakpoints(saved: unknown): void {
    this.breakpoints.clear()
    for (const [path, list] of Object.entries(saved && typeof saved === 'object' ? saved : {})) {
      const valid = Array.isArray(list) ? list.filter((b): b is DebugSourceBreakpoint => Number.isInteger(b?.line) && b.line > 0) : []
      if (valid.length > 0) this.breakpoints.set(path, valid)
    }
    this.emit()
  }

  removeAllBreakpoints(): void {
    for (const path of [...this.breakpoints.keys()]) this.setBreakpoints(path, [])
  }

  // ─── Commands ───────────────────────────────────────────────────

  async start(key: string, config: DebugLaunchConfig): Promise<void> {
    this.ensureListening()
    this.clearConsole(key)
    // Shown right away; the main process confirms (or reports an error) as it starts.
    this.applyState({ key, status: 'starting', config, threadId: null, frames: [] })
    try {
      const state = await window.electronAPI.debug.start(key, { config, breakpoints: this.breakpointMap() })
      // A push may already have moved on (stopped at a breakpoint); only adopt a final error.
      if (state.status === 'terminated' && state.error) this.applyState(state)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.appendConsole(key, 'important', `${message}\n`)
      this.applyState({ key, status: 'terminated', config, threadId: null, frames: [], error: message })
    }
  }

  async stop(key: string): Promise<void> {
    await window.electronAPI.debug.stop(key).catch(() => {})
  }

  async restart(key: string): Promise<void> {
    this.clearConsole(key)
    await window.electronAPI.debug.restart(key).catch((error: unknown) => {
      this.appendConsole(key, 'important', `${error instanceof Error ? error.message : String(error)}\n`)
    })
  }

  async command(key: string, command: DebugStepCommand): Promise<void> {
    await window.electronAPI.debug.command(key, command).catch((error: unknown) => {
      this.appendConsole(key, 'important', `${error instanceof Error ? error.message : String(error)}\n`)
    })
  }

  async evaluate(key: string, expression: string): Promise<void> {
    this.appendConsole(key, 'input', expression)
    try {
      const frame = this.getSelectedFrame(key)
      const result = await window.electronAPI.debug.evaluate(key, expression, frame?.id)
      this.appendConsole(key, 'result', result.result, result.variablesReference)
    } catch (error) {
      this.appendConsole(key, 'error', error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))
    }
  }
}

export const debugStore = new DebugStore()

/** Keep a workspace's breakpoints over a reload of the page, as its editor's tabs are. */
export function useBreakpointPersistence(workspaceId: string | null | undefined): void {
  React.useEffect(() => {
    if (!workspaceId) return
    const key = storage.KEYS.debugBreakpoints
    debugStore.restoreBreakpoints(storage.get(key, null, workspaceId))
    let written = JSON.stringify(debugStore.breakpointMap())
    return debugStore.subscribe(() => {
      const now = JSON.stringify(debugStore.breakpointMap())
      if (now === written) return
      written = now
      storage.set(key, debugStore.breakpointMap(), workspaceId)
    })
  }, [workspaceId])
}

/** Re-render on any debug state change. */
export function useDebugStore(): typeof debugStore {
  React.useSyncExternalStore(debugStore.subscribe, debugStore.getVersion)
  return debugStore
}
