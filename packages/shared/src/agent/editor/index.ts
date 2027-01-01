/**
 * What the two engines ask when a chat is used from an editor (CLI-3). A chat without one costs nothing here. Both call these around the calls of
 * the agent, after the rights and the questions, which are the same as without an editor.
 */
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { resolveEditedPaths } from '../../checkpoints/capture.ts'
import { messageRulesOf } from '../../message-rules/in-force.ts'
import { resolveToolFilePath } from '../../review/file-baselines.ts'
import { getSessionScopedToolCallbacks } from '../session-scoped-tool-callback-registry.ts'
import { apartNote, unsavedNote, type EditorFiles } from './files.ts'

export { EditorFiles, type EditorText } from './files.ts'
export { AGENTS_COMMAND, commandThatShows, EditorTerminals, type ShownCommand } from './terminals.ts'

/** An MCP server that the person entered in the editor: a command of this computer, or an address. It is never stored or logged. */
export type EditorServer =
  | { name: string; command: string; args: readonly string[]; env: Readonly<Record<string, string>> }
  | { name: string; url: string; headers: Readonly<Record<string, string>> }

/** The folder of a chat that holds copies of texts that are not saved, until its turn is over. */
export const EDITOR_TEXTS = 'editor-texts'

/** The editor of this chat, as long as one is there. */
export const editorOf = (sessionId: string | undefined): EditorFiles | null => (sessionId ? getSessionScopedToolCallbacks(sessionId)?.editorFilesFn?.() ?? null : null)

/** `save_in_editor`, and the same as an edit that changes nothing, for the rights and the rules. */
export const isSaveInEditor = (toolName: string): boolean => toolName === 'save_in_editor' || toolName === 'mcp__session__save_in_editor'
export const asEditOfFile = (input: Readonly<Record<string, unknown>>): Record<string, unknown> => ({ file_path: typeof input.path === 'string' ? input.path : '', old_string: '', new_string: '' })

export interface EditorCall {
  sessionId: string | undefined
  toolName: string
  callId: string | undefined
  input: Readonly<Record<string, unknown>> | undefined
  cwd: string
}

const isCommand = (toolName: string): boolean => toolName === 'Bash'
const isRead = (toolName: string): boolean => toolName === 'Read'

/** An allowed call is about to run. `refusal`: it must not; `isSaved`: what the person typed is on the disk since now. */
export async function beforeCallInEditor({ sessionId, toolName, callId, input, cwd }: EditorCall): Promise<{ isSaved: boolean; refusal?: string }> {
  const editor = editorOf(sessionId)
  if (!editor || !callId) return { isSaved: false }
  if (isCommand(toolName)) editor.callBegins(callId, input?.run_in_background === true)
  let isSaved = false
  for (const path of resolveEditedPaths(toolName, { ...input }, cwd)) {
    const done = await editor.beforeChange(callId, path)
    if (done.refusal !== undefined) return done
    isSaved ||= done.isSaved
  }
  return { isSaved }
}

/** Our own engine is about to write a file that it changes, and asks the editor to do it. The Claude engine writes by itself. */
export const writesInEditor = ({ sessionId, toolName, callId, input, cwd }: EditorCall): boolean => !!callId && editorOf(sessionId)?.canWrite === true && resolveEditedPaths(toolName, { ...input }, cwd).length > 0
export const writeInEditor = async (sessionId: string | undefined, callId: string, path: string, text: string): Promise<boolean> => await editorOf(sessionId)?.write(callId, resolve(path), text) ?? false

const terminalsOf = (sessionId: string | undefined) => (sessionId ? getSessionScopedToolCallbacks(sessionId)?.editorTerminalsFn?.() ?? null : null)

/**
 * An allowed command runs now: the folder for what it writes, where the editor shows it in a terminal. Not where somebody decided what of it may be
 * seen: the rules for messages (CTL-13) look at the whole result, and `hidesSecrets` says that values have to be taken out of it first.
 */
export function shownInEditor({ sessionId, toolName, callId, input, cwd }: EditorCall, hidesSecrets = false): string | null {
  const terminals = terminalsOf(sessionId)
  if (!terminals || !callId || !isCommand(toolName) || typeof input?.command !== 'string' || input.run_in_background === true || hidesSecrets || messageRulesOf(sessionId)) return null
  return terminals.begin(callId, input.command, cwd)
}

/** The command of a call as the model wrote it, where the engine was given another one so that the editor can show it. */
export const commandBeforeEditor = (sessionId: string | undefined, callId: string | undefined): string | undefined => (callId ? terminalsOf(sessionId)?.commandOf(callId) : undefined)

/** A command was answered; `goesOn`: it runs on in the background. */
export const endedInEditor = (sessionId: string | undefined, callId: string | undefined, goesOn = false): void => { if (callId) terminalsOf(sessionId)?.end(callId, goesOn) }

/** It ran, whether it worked or not. */
export async function afterCallInEditor({ sessionId, toolName, callId, input, cwd }: EditorCall): Promise<void> {
  const editor = editorOf(sessionId)
  if (!editor || !callId) return
  if (isCommand(toolName)) editor.callEnds(callId)
  for (const path of resolveEditedPaths(toolName, { ...input }, cwd)) await editor.afterChange(callId, path)
}

/** Whether `afterCallInEditor` has something to do for this tool. */
export const isForEditor = (sessionId: string | undefined, toolName: string): boolean => !!editorOf(sessionId) && (isCommand(toolName) || resolveEditedPaths(toolName, { path: '/' }).length > 0)

/** The Claude engine read a file: its answer with the editor's text, where that is not saved, and what the agent should know. */
export async function readFromEditor({ sessionId, toolName, input, cwd }: EditorCall, response: unknown): Promise<{ response?: unknown; note?: string } | null> {
  const editor = editorOf(sessionId)
  const path = editor && isRead(toolName) ? resolveToolFilePath({ ...input }, cwd) : null
  if (!editor || !path) return null
  const look = await editor.look(path)
  if (look.kind === 'both') return { note: apartNote(path) }
  const answer = await editor.answerFor(path, look, response, input)
  return answer ? { response: answer, ...(look.kind === 'unsaved' ? { note: unsavedNote(path, editor.canWrite) } : {}) } : null
}

/** The other engine is about to read one: a copy of the editor's text that it reads instead. It saves the file by itself before it changes it. */
export async function copyFromEditor({ sessionId, toolName, input, cwd }: EditorCall, sessionPath: string): Promise<{ path?: string; note: string } | null> {
  const editor = editorOf(sessionId)
  const path = editor && isRead(toolName) ? resolveToolFilePath({ ...input }, cwd) : null
  if (!editor || !path) return null
  const look = await editor.look(path)
  if (look.kind === 'both') return { note: apartNote(path) }
  if (look.kind !== 'unsaved') return null
  const folder = join(sessionPath, EDITOR_TEXTS, createHash('sha256').update(path).digest('hex').slice(0, 16))
  const copy = join(folder, basename(path))
  try {
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await writeFile(copy, look.text, { mode: 0o600 })
  } catch {
    return { note: apartNote(path) }
  }
  return { path: copy, note: unsavedNote(path, false) }
}

/** `save_in_editor`: the words for the agent. */
export async function saveInEditor(sessionId: string, file: string, cwd: string): Promise<string> {
  const editor = editorOf(sessionId)
  if (!editor) return 'No editor is there any more. The file on the disk is all there is.'
  const path = resolveToolFilePath({ file_path: file }, cwd)
  if (!path) throw new Error('Name the file with its whole path.')
  const done = await editor.save(path)
  if (typeof done === 'object') throw new Error(done.refusal)
  if (done === 'both') return apartNote(path)
  return done === 'saved' ? `${basename(path)} is saved. Read it again before you change it.` : `${basename(path)} has nothing that is not saved.`
}
