/**
 * What the code editor shows, for the status bar (issue #24, KR-16): the active file with its
 * cursor, and the problems (diagnostics) in the workspace.
 *
 * Monaco publishes here (CodeEditor.tsx, monaco.ts) and the status bar reads it without loading
 * Monaco. Problems are kept per reporter and file: the editor's own language services report
 * for open files, and each language server (#28) for any file of the folder, so the status bar,
 * the Problems view and `#problems` all read one list.
 */

import * as React from 'react'

export interface ActiveFileStatus {
  path: string
  languageId: string
  /** 1-based cursor position */
  line: number
  column: number
  /** Characters selected (0 without a selection) */
  selected: number
  /** The file's character set, when it is not plain UTF-8 */
  charset?: string
}

export type ProblemSeverity = 'error' | 'warning' | 'info'

export interface Problem {
  path: string
  /** 1-based */
  line: number
  column: number
  severity: ProblemSeverity
  message: string
  /** Who reported it, e.g. `typescript` or `json` */
  source?: string
  /** The rule or error code, e.g. `2322` */
  code?: string
}

export interface EditorStatusSnapshot {
  activeFile: ActiveFileStatus | null
  /** Errors first, then warnings, then by file and line */
  problems: readonly Problem[]
  errors: number
  warnings: number
  infos: number
  /** The folder the problems are for (the editor's folder), if known */
  root: string | null
}

const SEVERITY_ORDER: Record<ProblemSeverity, number> = { error: 0, warning: 1, info: 2 }

/** Problems from the editor's own language services (Monaco markers of open files) */
export const EDITOR_PROBLEMS = 'editor'

let activeOwner: object | null = null
let activeFile: ActiveFileStatus | null = null
let problemsRoot: string | null = null
/** reporter → file → problems */
const problemsByReporter = new Map<string, Map<string, Problem[]>>()
let snapshot: EditorStatusSnapshot = { activeFile: null, problems: [], errors: 0, warnings: 0, infos: 0, root: null }
const listeners = new Set<() => void>()

let problemsDirty = true
let sortedProblems: Problem[] = []

function publish(): void {
  if (problemsDirty) {
    problemsDirty = false
    sortedProblems = [...problemsByReporter.values()].flatMap(byFile => [...byFile.values()].flat()).sort((a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
      || a.path.localeCompare(b.path)
      || a.line - b.line
      || a.column - b.column)
  }
  const problems = sortedProblems
  snapshot = {
    activeFile,
    problems,
    errors: problems.filter(p => p.severity === 'error').length,
    warnings: problems.filter(p => p.severity === 'warning').length,
    infos: problems.filter(p => p.severity === 'info').length,
    root: problemsRoot,
  }
  for (const listener of listeners) listener()
}

/**
 * The focused editor reports its file and cursor. `owner` identifies the editor, so a later
 * `clearActiveFile` from an editor that has since lost focus doesn't clear the new one.
 */
export function setActiveFile(owner: object, status: ActiveFileStatus): void {
  activeOwner = owner
  const prev = activeFile
  if (prev && prev.path === status.path && prev.languageId === status.languageId && prev.line === status.line
    && prev.column === status.column && prev.selected === status.selected && prev.charset === status.charset) return
  activeFile = status
  publish()
}

export function clearActiveFile(owner: object): void {
  if (activeOwner !== owner) return
  activeOwner = null
  if (!activeFile) return
  activeFile = null
  publish()
}

/**
 * Replaces the problems one reporter has for one file (an empty list removes them). `reporter`
 * is the editor's own services by default, or a language server (`lsp:<id>`).
 */
export function setFileProblems(path: string, problems: Problem[], reporter: string = EDITOR_PROBLEMS): void {
  let byFile = problemsByReporter.get(reporter)
  if (problems.length === 0) {
    if (!byFile?.delete(path)) return
    if (byFile.size === 0) problemsByReporter.delete(reporter)
  } else {
    if (!byFile) problemsByReporter.set(reporter, byFile = new Map())
    byFile.set(path, problems)
  }
  problemsDirty = true
  publish()
}

/** Removes every problem of the reporters whose name starts with `prefix` (a folder's language servers). */
export function clearProblems(prefix: string): void {
  let changed = false
  for (const reporter of [...problemsByReporter.keys()]) {
    if (!reporter.startsWith(prefix)) continue
    problemsByReporter.delete(reporter)
    changed = true
  }
  if (!changed) return
  problemsDirty = true
  publish()
}

/** The folder the problems belong to (relative paths in the Problems view and `#problems`). */
export function setProblemsRoot(root: string | null): void {
  if (root === problemsRoot) return
  problemsRoot = root
  publish()
}

export function getEditorStatus(): EditorStatusSnapshot {
  return snapshot
}

export function subscribeEditorStatus(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useEditorStatus(): EditorStatusSnapshot {
  return React.useSyncExternalStore(subscribeEditorStatus, getEditorStatus, getEditorStatus)
}

/** For tests */
export function resetEditorStatus(): void {
  activeOwner = null
  activeFile = null
  problemsRoot = null
  problemsByReporter.clear()
  problemsDirty = true
  publish()
}

// ---------------------------------------------------------------------------
// Go to a position: "open this file at line N" from outside the editor (the problems list)
// ---------------------------------------------------------------------------

export interface RevealRequest {
  path: string
  line: number
  column: number
  /** Characters to select from the column (a search match) */
  length?: number
  /** Leave keyboard focus where it is (e.g. in the Search view's results) */
  preserveFocus?: boolean
}

export const EDITOR_REVEAL_EVENT = 'nexgile:editor-reveal'

const pendingReveals = new Map<string, RevealRequest>()

/**
 * Asks the editor showing `path` to move its cursor to the position. The editor that opens the
 * file next takes it (`takeReveal`); one already showing it gets the event.
 */
export function requestReveal(request: RevealRequest): void {
  pendingReveals.set(request.path, request)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<RevealRequest>(EDITOR_REVEAL_EVENT, { detail: request }))
  }
}

/** The pending position for `path`, removed once taken. */
export function takeReveal(path: string): RevealRequest | null {
  const request = pendingReveals.get(path) ?? null
  pendingReveals.delete(path)
  return request
}
