/**
 * `#problems` (issue #28, KR-56): typing `#problems` in a message attaches the current problems
 * — what the Problems view and the status bar show: the language servers' diagnostics for the
 * editor's folder and the editor's own for open files — as a `<context provider="problems">`
 * block, with a chip in the transcript. Imported once for its side effect (App.tsx).
 */

import i18n from 'i18next'
import { newContextItemId, registerContextProvider, type ChatContextItem } from '@/lib/chat-context'
import { getEditorStatus, type Problem } from '@/lib/editor-status'

/** At most this many problems go to the model (errors first) */
export const MAX_CONTEXT_PROBLEMS = 200

/** `path` relative to `root` when it is inside it (with `/`), else as is. */
export function relativeProblemPath(path: string, root: string | null | undefined): string {
  if (!root) return path
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
  const file = norm(path)
  const base = norm(root)
  const inside = /^[a-z]:\//i.test(base) ? file.toLowerCase().startsWith(`${base.toLowerCase()}/`) : file.startsWith(`${base}/`)
  return inside ? file.slice(base.length + 1) : path
}

/** One line per problem: `src/app.ts:3:7 error TS2322 [typescript] Type 'string' is not…` */
export function formatProblemLine(problem: Problem, root: string | null | undefined): string {
  const source = problem.source ? ` [${problem.source}]` : ''
  const code = problem.code ? ` ${/^\d+$/.test(problem.code) && problem.source === 'typescript' ? `TS${problem.code}` : problem.code}` : ''
  const message = problem.message.replace(/\s*\n\s*/g, ' ').trim()
  return `${relativeProblemPath(problem.path, root)}:${problem.line}:${problem.column} ${problem.severity}${code}${source} ${message}`
}

/** The context item for a list of problems, or null when there are none. */
export function problemsContextItem(problems: readonly Problem[], root: string | null | undefined): ChatContextItem | null {
  if (problems.length === 0) return null
  const errors = problems.filter(p => p.severity === 'error').length
  const warnings = problems.filter(p => p.severity === 'warning').length
  const files = new Set(problems.map(p => p.path)).size
  const shown = problems.slice(0, MAX_CONTEXT_PROBLEMS)
  const lines = shown.map(problem => formatProblemLine(problem, root))
  if (shown.length < problems.length) lines.push(`… and ${problems.length - shown.length} more`)
  return {
    id: newContextItemId(),
    provider: 'problems',
    label: i18n.t('problems.contextLabel', { total: problems.length }),
    body: lines.join('\n'),
    attrs: {
      ...(root ? { root } : {}),
      errors: String(errors),
      warnings: String(warnings),
      files: String(files),
      ...(shown.length < problems.length ? { truncated: 'true' } : {}),
    },
  }
}

registerContextProvider({
  id: 'problems',
  descriptionKey: 'problems.contextDescription',
  status: async () => {
    const { errors, warnings, infos } = getEditorStatus()
    return { descriptionKey: 'problems.contextStatus', values: { errors, warnings, infos } }
  },
  resolve: () => {
    const { problems, root } = getEditorStatus()
    return problemsContextItem(problems, root)
  },
})
