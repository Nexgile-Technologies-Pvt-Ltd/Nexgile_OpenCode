/**
 * The editor that a chat is used from (CLI-3, `nexgile acp`): as long as its program is connected, the agent's tools see the texts as they stand in
 * the editor. It is kept in memory only, like the environment of a shell (`shell-env.ts`).
 */
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { EDITOR_TEXTS, EditorFiles, EditorTerminals, saveInEditor, type EditorServer, type EditorText, type ShownCommand } from '@nexgile/shared/agent/editor'
import { getSessionPath as getSessionStoragePath } from '@nexgile/shared/sessions'
import { stopEditorServers } from './editor-servers'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/** What the editor of a chat does for it. The one who gives it is the one who can take it away. */
export interface ChatEditor {
  /** Absent: the editor lets nobody see its texts. */
  readonly text?: EditorText
  /** Opens a terminal there for a command. Absent: the editor has none. */
  show?(command: ShownCommand): void
  /** The MCP servers that the person entered there. */
  readonly servers?: readonly EditorServer[]
}

/** From now on, in a turn that runs too. False when there is no such chat. */
export function setSessionEditor(this: SessionManager, sessionId: string, editor: ChatEditor): boolean {
  const managed = this.sessions.get(sessionId)
  if (!managed) return false
  managed.editor?.terminals?.endAll(true)
  managed.editor = { given: editor, files: editor.text ? new EditorFiles(editor.text) : null, terminals: editor.show ? new EditorTerminals(editor.show) : null, tried: new Set() }
  return true
}

/** The editor is gone: the disk is all there is. Another one that came meanwhile stays. */
export function takeSessionEditor(this: SessionManager, sessionId: string, editor: ChatEditor): void {
  const managed = this.sessions.get(sessionId)
  if (managed?.editor?.given !== editor) return
  managed.editor.terminals?.endAll(true)
  managed.editor = undefined
  void stopEditorServers(managed)
}

/** What the agent of the chat asks for it. */
export const editorCallbacks = (managed: ManagedSession) => ({
  editorFilesFn: () => managed.editor?.files ?? null,
  editorTerminalsFn: () => managed.editor?.terminals ?? null,
  saveInEditorFn: (path: string) => saveInEditor(managed.id, path, managed.workingDirectory ?? managed.workspace.rootPath),
})

/** A turn is over, however it ended. Texts that nobody saved stay nowhere. */
export function endTurnInEditor(managed: ManagedSession): void {
  if (!managed.editor) return
  managed.editor.files?.forgetCalls()
  managed.editor.terminals?.endAll()
  rm(join(getSessionStoragePath(managed.workspace.rootPath, managed.id), EDITOR_TEXTS), { recursive: true, force: true })
    .catch((error: unknown) => sessionLog.warn(`Session ${managed.id}: the copies of the editor's texts were not removed:`, error))
}
