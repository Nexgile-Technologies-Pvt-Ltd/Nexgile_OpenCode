/**
 * Extensions (#67) as seen by the renderer: the installed list and host state for Settings >
 * Extensions, and the requests extensions make of this window.
 *
 * Prompts (messages, quick picks, input boxes) are shown by <ExtensionPrompts />; editor requests
 * (run an editor command, apply edits to an open file) go to the code editor's extension runtime,
 * which registers itself here once the editor has loaded.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { hostOffersMethod } from '@/host'
import type { ExtensionsState, ExtensionWindowRequest, SnapshotTextEdit } from '@nexgile/shared/extensions'

let state: ExtensionsState | null = null
let started = false
const listeners = new Set<() => void>()

function emit(next: ExtensionsState): void {
  state = next
  for (const listener of listeners) listener()
}

function start(): void {
  if (started || typeof window === 'undefined') return
  const api = window.electronAPI
  // A host without an extension host (the web host, WEB-02) has no extensions to list
  if (!api?.getExtensionsState || !hostOffersMethod('getExtensionsState')) return
  started = true
  api.getExtensionsState()
    .then((loaded) => { if (loaded) emit(loaded) })
    .catch((error) => console.warn('[extensions] Could not load extensions:', error))
  api.onExtensionsChanged?.((next) => { if (next) emit(next) })
}

export function subscribeExtensions(listener: () => void): () => void {
  start()
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getExtensionsSnapshot(): ExtensionsState | null {
  start()
  return state
}

/** Adopts a state returned by an action, before the push arrives. */
export function setExtensionsSnapshot(next: ExtensionsState | null | undefined): void {
  if (next) emit(next)
}

export function useExtensionsState(): ExtensionsState | null {
  return useSyncExternalStore(subscribeExtensions, getExtensionsSnapshot)
}

// ── Editor requests ─────────────────────────────────────────────────────────

export interface EditorRequestHandler {
  /** Runs a command the editor knows (editor.action.*, vscode.open, ...). */
  runCommand(command: string, args: unknown[]): Promise<unknown>
  /** Applies edits to a file open in the editor; false when it isn't open. */
  applyEdit(uri: string, edits: SnapshotTextEdit[]): boolean
}

let editorHandler: EditorRequestHandler | null = null

export function setEditorRequestHandler(handler: EditorRequestHandler | null): void {
  editorHandler = handler
}

/** Answers an editor request from an extension; prompts are handled by <ExtensionPrompts />. */
export async function answerEditorRequest(request: Extract<ExtensionWindowRequest, { kind: 'editorCommand' | 'applyEdit' }>): Promise<unknown> {
  if (!editorHandler) return request.kind === 'applyEdit' ? false : undefined
  if (request.kind === 'applyEdit') return editorHandler.applyEdit(request.uri, request.edits)
  return editorHandler.runCommand(request.command, request.args)
}

/** Tells extensions which folder is open (vscode.workspace.workspaceFolders): the active session's working directory */
export function useExtensionWorkspaceFolder(folder: string | undefined): void {
  // A host without an extension host (the web host, WEB-02) has nobody to tell
  const available = hostOffersMethod('setExtensionWorkspaceFolders')
  useEffect(() => {
    if (!available) return
    void window.electronAPI?.setExtensionWorkspaceFolders?.(folder ? [folder] : [])
  }, [folder, available])
}
