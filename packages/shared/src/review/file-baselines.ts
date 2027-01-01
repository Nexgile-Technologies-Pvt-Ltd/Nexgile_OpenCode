/**
 * File baselines: the content a file had just before the agent's Write/Edit
 * tool call changed it.
 *
 * Both agent backends call `captureFileBaselineForTool()` from their
 * PreToolUse step, before the tool runs. One small JSON file per tool call is
 * kept in the session folder (`file-baselines/<toolCallId>.json`). The review
 * service (`turn-review.ts`) uses the earliest baseline of each file in a turn
 * to show what the turn changed and to put back the parts the user rejects.
 */

import { existsSync } from '../utils/guarded-fs.ts'
import { mkdir, readFile, stat, writeFile } from '../utils/guarded-fs-promises.ts'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { getSessionPath } from '../sessions/storage.ts'
import { readTextBytes, type TextForm } from '../utils/text-file.ts'
import { readProjectFile } from '../agent/core/project-files.ts'

/** Tools whose calls change a file named in their input. */
export const REVIEWABLE_FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit'])

/** Files larger than this are not snapshotted (and so not reviewable per hunk). */
export const MAX_BASELINE_BYTES = 5 * 1024 * 1024

export interface FileBaseline {
  version: 1
  toolCallId: string
  toolName: string
  /** Absolute path of the file the tool call changed. */
  filePath: string
  /** False when the tool call created the file. */
  existed: boolean
  /** The text before the call (null when it did not exist or was skipped). */
  content: string | null
  /** The character set and byte order mark of the file, which its text goes back in; absent for plain UTF-8. */
  form?: TextForm
  /** Set when the file could not be snapshotted; the change is then not reviewable. */
  skipped?: 'too-large' | 'binary' | 'characters' | 'unreadable'
  capturedAt: number
}

/** Folder of a session's file baselines, given the session folder. */
export function getFileBaselinesDir(sessionPath: string): string {
  return join(sessionPath, 'file-baselines')
}

/** Tool call ids come from model providers; keep them to a safe file name. */
export function toolCallIdToFileName(toolCallId: string): string {
  const safe = toolCallId.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 180)
  return `${safe || 'call'}.json`
}

/** Resolve the file path a Write/Edit tool input targets, like the tools do. */
export function resolveToolFilePath(
  input: Record<string, unknown>,
  workingDirectory: string | undefined,
): string | null {
  const raw = typeof input.file_path === 'string' ? input.file_path
    : typeof input.path === 'string' ? input.path
      : null
  if (!raw || !raw.trim()) return null
  let filePath = raw.trim()
  if (filePath === '~') filePath = homedir()
  else if (filePath.startsWith('~/') || filePath.startsWith('~\\')) filePath = join(homedir(), filePath.slice(2))
  if (!isAbsolute(filePath)) {
    if (!workingDirectory) return null
    filePath = resolve(workingDirectory, filePath)
  }
  return resolve(filePath)
}

async function snapshotFile(filePath: string): Promise<Pick<FileBaseline, 'existed' | 'content' | 'form' | 'skipped'>> {
  try {
    const info = await stat(filePath)
    if (!info.isFile()) return { existed: true, content: null, skipped: 'unreadable' }
    if (info.size > MAX_BASELINE_BYTES) return { existed: true, content: null, skipped: 'too-large' }
    const read = readTextBytes(await readProjectFile(filePath))
    if (!read) return { existed: true, content: null, skipped: 'binary' }
    if (!read.exact) return { existed: true, content: null, skipped: 'characters' }
    return { existed: true, content: read.text, ...(read.form.charset !== 'utf-8' || read.form.mark ? { form: read.form } : {}) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return { existed: false, content: null }
    return { existed: true, content: null, skipped: 'unreadable' }
  }
}

export interface CaptureFileBaselineOptions {
  workspaceRootPath: string
  sessionId: string | undefined
  toolName: string
  toolCallId: string | undefined
  input: Record<string, unknown>
  workingDirectory?: string
  /** The person's own unsaved text was written to the file since the first snapshot of this call (CLI-3): that is no change of the agent. */
  isAgain?: boolean
  onDebug?: (message: string) => void
}

/**
 * Snapshot the file a Write/Edit call is about to change. Never throws:
 * failing to snapshot only means that change can't be reviewed per hunk.
 * Returns the saved baseline, or null when nothing was captured.
 */
export async function captureFileBaselineForTool(options: CaptureFileBaselineOptions): Promise<FileBaseline | null> {
  const { workspaceRootPath, sessionId, toolName, toolCallId, input, workingDirectory, isAgain, onDebug } = options
  if (!REVIEWABLE_FILE_TOOLS.has(toolName) || !sessionId || !toolCallId) return null
  try {
    const filePath = resolveToolFilePath(input, workingDirectory)
    if (!filePath) return null
    const sessionPath = getSessionPath(workspaceRootPath, sessionId)
    const dir = getFileBaselinesDir(sessionPath)
    const target = join(dir, toolCallIdToFileName(toolCallId))
    // A retried PreToolUse for the same call must not overwrite the first snapshot.
    if (!isAgain && existsSync(target)) return await readFileBaseline(sessionPath, toolCallId)
    const snapshot = await snapshotFile(filePath)
    const baseline: FileBaseline = {
      version: 1,
      toolCallId,
      toolName,
      filePath,
      ...snapshot,
      capturedAt: Date.now(),
    }
    await mkdir(dir, { recursive: true })
    await writeFile(target, JSON.stringify(baseline), 'utf-8')
    return baseline
  } catch (error) {
    onDebug?.(`file baseline capture failed for ${toolName} (${toolCallId}): ${error}`)
    return null
  }
}

export async function readFileBaseline(sessionPath: string, toolCallId: string): Promise<FileBaseline | null> {
  try {
    const raw = await readFile(join(getFileBaselinesDir(sessionPath), toolCallIdToFileName(toolCallId)), 'utf-8')
    const parsed = JSON.parse(raw) as FileBaseline
    if (parsed?.version !== 1 || typeof parsed.filePath !== 'string') return null
    return parsed
  } catch {
    return null
  }
}
