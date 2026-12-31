/**
 * Where a comment beside the lines stands, for the made-up GitLab, Azure DevOps and Bitbucket (PRQ-3, #2317): each of them looks the
 * place up in its own difference and keeps the text of the line that it found there. So a test sees at which line a comment really
 * stands, whatever the caller meant.
 */
import type { FakeGitRepository } from './git-repository.ts'

export interface FakeSpot {
  path: string
  side: 'new' | 'old'
  /** null: at the file, at no line. */
  line: number | null
  startLine: number | null
  /** What the line says; null: at no line, or at one that is not in the file. */
  text: string | null
  /** The commit whose difference it is in. */
  commit: string
}

interface Row {
  sign: '+' | '-' | ' '
  old: number
  now: number
  text: string
}

/** The lines of the unified difference of one file. */
export function rowsOf(diff: string): Row[] {
  const rows: Row[] = []
  let [old, now, left, right] = [0, 0, 0, 0]
  for (const line of diff.split('\n')) {
    if (left <= 0 && right <= 0) {
      const at = line.match(/^@@ -(\d+)(,\d+)? \+(\d+)(,\d+)? @@/)
      if (at) [old, now, left, right] = [Number(at[1]), Number(at[3]), at[2] ? Number(at[2].slice(1)) : 1, at[4] ? Number(at[4].slice(1)) : 1]
      continue
    }
    if (line.startsWith('\\')) continue
    const sign = line.startsWith('+') ? '+' : line.startsWith('-') ? '-' : ' '
    rows.push({ sign, old, now, text: line.slice(1) })
    if (sign !== '+') [old, left] = [old + 1, left - 1]
    if (sign !== '-') [now, right] = [now + 1, right - 1]
  }
  return rows
}

/** The row at a line of one side; undefined: the difference does not show that line. */
export const rowAt = (rows: readonly Row[], side: 'new' | 'old', line: number): Row | undefined =>
  rows.find((r) => (side === 'new' ? r.sign !== '-' && r.now === line : r.sign !== '+' && r.old === line))

/**
 * PRQ-5: where a comment stands after a later commit, as all of these hosts move them: at the same text, the nearest one, with `line` null when it is gone. A
 * line of the file before stays as it is, because the base is the same.
 */
export function movedTo(git: Pick<FakeGitRepository, 'entry' | 'blob'>, spot: FakeSpot, head: string | null): FakeSpot {
  const { line, startLine } = spot
  if (!head || head === spot.commit || line === null || spot.text === null || spot.side === 'old') return spot
  const blob = git.entry(head, spot.path)?.sha
  const lines = blob ? git.blob(blob).toString('utf8').split('\n') : []
  const found = lines.flatMap((text, i) => (text === spot.text ? [i + 1] : [])).sort((a, b) => Math.abs(a - line) - Math.abs(b - line))[0] ?? null
  return { ...spot, line: found, startLine: startLine === null || found === null ? null : startLine + found - line, commit: found === null ? spot.commit : head }
}
