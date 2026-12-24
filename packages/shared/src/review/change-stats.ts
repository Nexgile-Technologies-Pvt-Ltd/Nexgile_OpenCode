/**
 * The lines a file-changing tool call really added and removed: from the file as it was just
 * before the call (its baseline, `file-baselines.ts`) to what the call left. A Write that rewrites
 * an existing file sends only the new text, so the transcript used to count every line as added
 * ("orders.js +49" for a 39-line file it tidied); Claude Code shows the real difference.
 *
 * Edit calls carry their own old and new text, which the transcript already counts exactly.
 */
import { readFileBaseline } from './file-baselines.ts'
import { computeHunks, hunkStats } from './line-diff.ts'
import { readCurrent } from './turn-review.ts'

export interface ChangeStats {
  additions: number
  deletions: number
}

/** Beyond this, a file is not diffed here (the transcript keeps its own count) */
export const MAX_CHANGE_STATS_CHARS = 1_000_000

/** Lines added and removed going from `before` to `after` */
export function changeStats(before: string, after: string): ChangeStats {
  return hunkStats(computeHunks(before, after))
}

/** Tools whose calls this counts against their baseline (Edit counts itself) */
const BASELINE_COUNTED_TOOLS = new Set(['write', 'multiedit'])

/**
 * The real change a finished Write / MultiEdit call made to a file that existed before it, or null
 * (a new file, no baseline, a file too large or unreadable): the transcript then counts as before.
 */
export async function toolCallChangeStats(
  sessionPath: string,
  toolCallId: string,
  toolName: string,
  input: Record<string, unknown> | undefined,
): Promise<ChangeStats | null> {
  if (!BASELINE_COUNTED_TOOLS.has(toolName.toLowerCase())) return null
  const baseline = await readFileBaseline(sessionPath, toolCallId)
  if (!baseline || !baseline.existed || baseline.content === null) return null
  let after: string
  if (toolName.toLowerCase() === 'write' && typeof input?.content === 'string') {
    after = input.content
  } else {
    try {
      const current = await readCurrent(baseline.filePath)
      if (!current.exists || current.unreadable) return null
      after = current.content
    } catch {
      return null
    }
  }
  if (baseline.content.length > MAX_CHANGE_STATS_CHARS || after.length > MAX_CHANGE_STATS_CHARS) return null
  return changeStats(baseline.content, after)
}
