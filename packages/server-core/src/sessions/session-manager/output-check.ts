/**
 * Doc Gen's output rule, checked when its request ends (`unprintedOutputBlocks`): the documents the
 * agent wrote in the request may show output only a command of the request printed. The agent gets
 * one hidden note listing the blocks that no command printed, once per request, so it cannot loop.
 */
import { relative } from 'node:path'
import { getSessionMode } from '@nexgile/shared/modes/policy'
import { DOCUMENT_FILE, modeForbidsUnprintedOutput, unprintedOutputBlocks, unprintedOutputNote } from '@nexgile/shared/modes'
import { readFileBaseline, resolveToolFilePath } from '@nexgile/shared/review'
import { getSessionPath } from '@nexgile/shared/sessions'
import type { ManagedSession } from './managed-session'
import { readProjectFile } from '@nexgile/shared/agent/project-files'

const COMMAND_TOOLS = new Set(['bash', 'powershell'])
const WRITE_TOOLS = new Set(['write', 'edit', 'multiedit'])
const MAX_FILES = 20
const MAX_FILE_CHARS = 1_000_000

/**
 * The note for the request that just ended, when its mode has the output rule and its documents
 * show output no command printed: `promptId` marks the request as checked (also with no note).
 */
export async function findUnprintedOutput(managed: ManagedSession): Promise<{ promptId: string; note?: string } | null> {
  if (!modeForbidsUnprintedOutput(getSessionMode(managed.id))) return null
  const messages = managed.messages
  let start = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!
    if (message.role === 'user' && !message.hidden && !message.steered) { start = i; break }
  }
  if (start === -1) return null
  const promptId = messages[start]!.id
  if (managed.outputCheckPromptId === promptId) return null

  const steps = messages.slice(start + 1).filter(m => m.role === 'tool' && !m.isError && m.toolName)
  // What commands printed, and the person's own words (output they gave the agent to show)
  const printed = [
    ...steps.filter(m => COMMAND_TOOLS.has(m.toolName!.toLowerCase())).map(m => m.toolResult ?? ''),
    messages[start]!.content ?? '',
  ]
  // Each document the request wrote, with its first write's call (its baseline is the file before)
  const firstWrites = new Map<string, string | undefined>()
  for (const step of steps) {
    if (!WRITE_TOOLS.has(step.toolName!.toLowerCase())) continue
    const path = resolveToolFilePath(step.toolInput ?? {}, managed.workingDirectory)
    if (path && DOCUMENT_FILE.test(path) && !firstWrites.has(path) && firstWrites.size < MAX_FILES) firstWrites.set(path, step.toolUseId)
  }
  const sessionPath = getSessionPath(managed.workspace.rootPath, managed.id)
  const files: Array<{ path: string; content: string; before?: string | null }> = []
  for (const [path, toolUseId] of firstWrites) {
    try {
      const content = (await readProjectFile(path)).toString('utf-8')
      if (content.length > MAX_FILE_CHARS) continue
      // What the file already had before this request is not this request's output
      const before = toolUseId ? (await readFileBaseline(sessionPath, toolUseId))?.content : undefined
      const shown = managed.workingDirectory ? relative(managed.workingDirectory, path).replace(/\\/g, '/') : path
      files.push({ path: shown && !shown.startsWith('..') ? shown : path, content, before })
    } catch {
      // Gone or unreadable: nothing to check in it
    }
  }
  const blocks = unprintedOutputBlocks(files, printed)
  return { promptId, ...(blocks.length > 0 ? { note: unprintedOutputNote(blocks) } : {}) }
}
