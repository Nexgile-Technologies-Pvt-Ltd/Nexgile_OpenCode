/**
 * Hook between the agent backends and the checkpoint store.
 *
 * The session manager knows which prompt a turn belongs to; the backends know when an edit tool is
 * about to run. The session manager registers the active turn per session, and both backends call
 * `captureCheckpointForToolUse` from their PreToolUse path once a call is allowed and before it
 * runs (Claude: the SDK PreToolUse hook; Pi: the main-process pre_tool_use_request handler, which
 * the subprocess awaits before executing the tool).
 */

import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { captureFileBeforeEdit } from './store.ts'

/** Built-in tools that write files, as they reach the permission pipeline (Pi's lowercase names too). */
export const CHECKPOINT_EDIT_TOOLS: ReadonlySet<string> = new Set([
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'write',
  'edit',
])

export interface ActiveCheckpointTurn {
  /** Id of the user message that started the turn. */
  turnId: string
  /** The session folder (checkpoints live under it). */
  sessionPath: string
  /** The session's working directory: relative tool paths resolve against it. */
  workingDirectory?: string
}

const activeTurns = new Map<string, ActiveCheckpointTurn>()

export function setActiveCheckpointTurn(sessionId: string, turn: ActiveCheckpointTurn): void {
  activeTurns.set(sessionId, turn)
}

export function getActiveCheckpointTurn(sessionId: string): ActiveCheckpointTurn | undefined {
  return activeTurns.get(sessionId)
}

export function clearActiveCheckpointTurn(sessionId: string): void {
  activeTurns.delete(sessionId)
}

function expandHome(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/')) return join(homedir(), path.slice(2))
  return path
}

/**
 * Absolute paths an edit tool call will write. Claude's tools take `file_path` (`notebook_path` for
 * NotebookEdit); Pi's take `path`, which the subprocess mirrors to `file_path`. Pi strips a leading
 * `@` and resolves relative paths against the working directory, so this does the same.
 */
export function resolveEditedPaths(
  toolName: string,
  input: Record<string, unknown> | undefined,
  workingDirectory?: string,
): string[] {
  if (!CHECKPOINT_EDIT_TOOLS.has(toolName) || !input) return []
  const raw = [input.file_path, input.path, input.notebook_path]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  const paths = new Set<string>()
  for (const value of raw) {
    let p = value.trim()
    if (p.startsWith('@')) p = p.slice(1)
    p = expandHome(p)
    if (!isAbsolute(p)) {
      if (!workingDirectory) continue
      p = resolve(expandHome(workingDirectory), p)
    } else {
      p = resolve(p)
    }
    paths.add(p)
  }
  return [...paths]
}

/**
 * Snapshot the files an allowed edit tool call is about to change. Never throws: a checkpoint
 * that cannot be written must not block the user's edit (it is logged through `onDebug`).
 */
export async function captureCheckpointForToolUse(
  sessionId: string | undefined,
  toolName: string,
  input: Record<string, unknown> | undefined,
  onDebug?: (message: string) => void,
): Promise<void> {
  if (!sessionId || !CHECKPOINT_EDIT_TOOLS.has(toolName)) return
  const turn = activeTurns.get(sessionId)
  if (!turn) return
  for (const path of resolveEditedPaths(toolName, input, turn.workingDirectory)) {
    try {
      const outcome = await captureFileBeforeEdit(turn.sessionPath, turn.turnId, path, toolName)
      // in quotes: the cloud runner takes the file's path out of its log, spaces and all
      onDebug?.(`Checkpoint ${turn.turnId}: ${outcome} ${JSON.stringify(path)}`)
    } catch (error) {
      onDebug?.(`Checkpoint ${turn.turnId}: failed to capture ${JSON.stringify(path)}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
