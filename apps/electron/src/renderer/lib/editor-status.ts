/**
 * What the code editor shows, for the status bar (issue #24, KR-16): the active file with its
 * cursor, and the problems (diagnostics) reported for the files open in the editor.
 *
 * Monaco publishes here (CodeEditor.tsx, monaco.ts) and the status bar reads it without loading
 * Monaco. Problems are kept per file, so another source of diagnostics (a language server, #28)
 * can report into the same list.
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
}

export interface EditorStatusSnapshot {
  activeFile: ActiveFileStatus | null
  /** Errors first, then warnings, then by file and line */
  problems: readonly Problem[]
  errors: number
  warnings: number
}

const SEVERITY_ORDER: Record<ProblemSeverity, number> = { error: 0, warning: 1, info: 2 }

let activeOwner: object | null = null
let activeFile: ActiveFileStatus | null = null
const problemsByFile = new Map<string, Problem[]>()
let snapshot: EditorStatusSnapshot = { activeFile: null, problems: [], errors: 0, warnings: 0 }
const listeners = new Set<() => void>()

function publish(): void {
  const problems = [...problemsByFile.values()].flat().sort((a, b) =>
    SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
    || a.path.localeCompare(b.path)
    || a.line - b.line
    || a.column - b.column)
  snapshot = {
    activeFile,
    problems,
    errors: problems.filter(p => p.severity === 'error').length,
    warnings: problems.filter(p => p.severity === 'warning').length,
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
    && prev.column === status.column && prev.selected === status.selected) return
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

/** Replaces the problems of one file (an empty list removes them). */
export function setFileProblems(path: string, problems: Problem[]): void {
  if (problems.length === 0) {
    if (!problemsByFile.delete(path)) return
  } else {
    problemsByFile.set(path, problems)
  }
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
  problemsByFile.clear()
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
