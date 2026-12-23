/**
 * The spec editor's unexpected failures, reported to WEB-01's `CrashReporter` (SPC-03, Observability): a content error
 * from a newer schema, an editor that could not be created or drawn (`open`), ticket requests still failing after 5 tries, an offline copy that cannot be opened, a
 * registered panel, action or bar (EDT-2) that throws, the checks unavailable (SPC-08: `threw`, `start`, `timeout`), the places of the requirements' sources (TRC-1), of the demands they answer (SCP-1) or of what the board says of them (SCP-11). The report names what failed, the error's name and the ids; never the
 * document's text or the error's message (which could quote it).
 *
 * Development and test builds also keep the reports in `window.__nexgileSpecEditorReports`, so end-to-end tests can
 * read what was reported.
 */
import type { CrashReporter } from '@/host/types'
import { webCrashReporter } from '../../host/shell-host'

export const SPEC_EDITOR_REPORTS_GLOBAL = '__nexgileSpecEditorReports'

export type EditorProblem = 'contentError' | 'open' | 'ticket' | 'offlineCopy' | 'panel' | 'action' | 'bar' | 'checks' | 'sources' | 'demands' | 'scope' | 'goals' | 'variant'

export interface EditorReport {
  message: string
  tags: Record<string, string>
  extra: Record<string, string>
}

/** The report of `error` (what failed and its name; `id` is a document id, or a panel's or an action's id). */
export function editorReportOf(error: unknown, what: EditorProblem, id: string): EditorReport {
  const name = error instanceof Error ? error.name : typeof error
  const code = (error as { code?: unknown } | null)?.code
  return {
    message: `Spec editor ${what}: ${typeof code === 'string' && /^[a-z_]{1,64}$/.test(code) ? code : name}`,
    tags: { area: 'specs.editor', what },
    extra: what === 'panel' || what === 'action' || what === 'bar' ? { registeredId: id } : { documentId: id },
  }
}

const keepReports = Boolean(import.meta.env?.DEV) || import.meta.env?.MODE === 'test'

export function reportEditorProblem(error: unknown, what: EditorProblem, id: string, reporter: Pick<CrashReporter, 'captureException'> = webCrashReporter): void {
  const report = editorReportOf(error, what, id)
  if (keepReports && typeof window !== 'undefined') {
    const kept = window as unknown as Record<string, EditorReport[] | undefined>
    ;(kept[SPEC_EDITOR_REPORTS_GLOBAL] ??= []).push(report)
  }
  try {
    reporter.captureException(new Error(report.message), { tags: report.tags, extra: report.extra })
  } catch {
    // reporting never breaks the page
  }
}
