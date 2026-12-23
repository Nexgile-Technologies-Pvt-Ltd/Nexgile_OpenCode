/**
 * RPO-3.2: the unified diff of a file, for a host that says which files differ and not how (Azure DevOps): the same form as
 * GitHub's and GitLab's, hunks without file headers and three lines around each change.
 */
import { computeHunks, splitLines, type ReviewHunk } from '@nexgile/shared/review/line-diff'

/** Lines of the part that differs, both sides together: a longer one is shown as taken away and written again. */
const COMPARED_LINES_MAX = 2_000
const CONTEXT = 3

const isBinary = (bytes: Uint8Array): boolean => bytes.subarray(0, 8_000).includes(0)

/** The lines from the first that differs to the last, with where they start. */
function middle(a: readonly string[], b: readonly string[]): { start: number; a: string[]; b: string[] } {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return { start, a: a.slice(start, a.length - end), b: b.slice(start, b.length - end) }
}

const range = (start: number, count: number) => `${count === 0 ? start : start + 1}${count === 1 ? '' : `,${count}`}`

/** The diff from `before` to `after` with its counts of lines; null for a binary file or when nothing differs. */
export function unifiedDiff(before: Uint8Array, after: Uint8Array): { patch: string; additions: number; deletions: number } | null {
  if (isBinary(before) || isBinary(after)) return null
  const decoder = new TextDecoder()
  const [from, to] = [decoder.decode(before), decoder.decode(after)]
  if (from === to) return null
  const old = splitLines(from)
  const differs = middle(old, splitLines(to))
  const changes: Array<Pick<ReviewHunk, 'oldStart' | 'oldLines' | 'newStart' | 'newLines'>> =
    differs.a.length + differs.b.length > COMPARED_LINES_MAX ? [{ oldStart: differs.start, oldLines: differs.a, newStart: differs.start, newLines: differs.b }] : computeHunks(from, to)
  const out: string[] = []
  let additions = 0
  let deletions = 0
  const line = (sign: ' ' | '+' | '-', text: string) => {
    if (text.endsWith('\n')) out.push(sign + text.slice(0, -1))
    else out.push(sign + text, '\\ No newline at end of file')
  }
  for (let i = 0; i < changes.length; ) {
    // changes with six lines or fewer between them are one hunk
    let last = i
    while (last + 1 < changes.length && changes[last + 1]!.oldStart - (changes[last]!.oldStart + changes[last]!.oldLines.length) <= 2 * CONTEXT) last++
    const group = changes.slice(i, last + 1)
    i = last + 1
    const first = group[0]!
    const end = group.at(-1)!
    const lead = Math.min(CONTEXT, first.oldStart)
    const oldEnd = end.oldStart + end.oldLines.length
    const tail = Math.min(CONTEXT, old.length - oldEnd)
    const oldFrom = first.oldStart - lead
    const newFrom = first.newStart - lead
    out.push(`@@ -${range(oldFrom, oldEnd + tail - oldFrom)} +${range(newFrom, end.newStart + end.newLines.length + tail - newFrom)} @@`)
    let at = oldFrom
    for (const change of group) {
      for (; at < change.oldStart; at++) line(' ', old[at]!)
      for (const text of change.oldLines) line('-', text)
      for (const text of change.newLines) line('+', text)
      at += change.oldLines.length
      deletions += change.oldLines.length
      additions += change.newLines.length
    }
    for (; at < oldEnd + tail; at++) line(' ', old[at]!)
  }
  return { patch: out.join('\n'), additions, deletions }
}
