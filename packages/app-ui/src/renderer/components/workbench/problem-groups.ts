/**
 * The Problems view's list (ProblemsView.tsx): problems that pass the severity toggles and the
 * text filter, grouped by file. Pure, so it can be tested without the editor.
 */

import { matchesSearchSubstring } from '@nexgile/shared/search'
import type { Problem, ProblemSeverity } from '@/lib/editor-status'
import { relativeProblemPath } from '@/lib/problems-context'

export interface ProblemFileGroup {
  path: string
  /** Relative to the folder when inside it */
  label: string
  problems: Problem[]
}

const ORDER: Record<ProblemSeverity, number> = { error: 0, warning: 1, info: 2 }

export function groupProblems(
  problems: readonly Problem[],
  shown: ReadonlySet<ProblemSeverity>,
  filter: string,
  root: string | null,
): ProblemFileGroup[] {
  const needle = filter.trim().toLowerCase()
  const byFile = new Map<string, ProblemFileGroup>()
  for (const problem of problems) {
    if (!shown.has(problem.severity)) continue
    const label = relativeProblemPath(problem.path, root)
    if (!matchesSearchSubstring(needle, problem.message, label, problem.source, problem.code)) continue
    let group = byFile.get(problem.path)
    if (!group) byFile.set(problem.path, group = { path: problem.path, label, problems: [] })
    group.problems.push(problem)
  }
  for (const group of byFile.values()) {
    group.problems.sort((a, b) => a.line - b.line || a.column - b.column || ORDER[a.severity] - ORDER[b.severity])
  }
  // Files with errors first, then by path
  const worst = (group: ProblemFileGroup) => Math.min(...group.problems.map(p => ORDER[p.severity]))
  return [...byFile.values()].sort((a, b) => worst(a) - worst(b) || a.label.localeCompare(b.label))
}
