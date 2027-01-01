/**
 * A settings page's unexpected failure, reported to the web `CrashReporter` (WEB-07 observability, WEB-01 step 8) with
 * the tags `area: 'settings'` and the page id only. The report is a new `Error` that names the answer's code, status
 * and `requestId`, never the failed call's error itself: nothing the person typed (a secret's value, an email) can be
 * in it.
 *
 * Development and test builds also keep the reports in `window.__nexgileSettingsReports`, so end-to-end tests can read
 * what was reported (WEB-07's leak scan).
 */
import type { CrashReporter } from '@/host/types'
import { codeOf, requestIdOf, statusOf, wasCanceled } from '../shell/errors'
import { webCrashReporter } from '../host/shell-host'

export const SETTINGS_REPORTS_GLOBAL = '__nexgileSettingsReports'

export interface SettingsReport {
  message: string
  tags: Record<string, string>
  extra: Record<string, string>
}

/** What is reported for `error` on page `page`: codes and the request id only. */
export function settingsReportOf(error: unknown, page: string): SettingsReport {
  const code = codeOf(error) ?? (error instanceof Error ? error.name : typeof error)
  const status = statusOf(error)
  const requestId = requestIdOf(error)
  return {
    message: `Settings page ${page}: ${code}${status === undefined ? '' : ` (${status})`}`,
    tags: { area: 'settings', page },
    extra: requestId ? { requestId } : {},
  }
}

const keepReports = Boolean(import.meta.env?.DEV) || import.meta.env?.MODE === 'test'

/** Reports `error` of page `page`; a test passes its own reporter. */
export function reportSettingsProblem(error: unknown, page: string, reporter: Pick<CrashReporter, 'captureException'> = webCrashReporter): void {
  // the person was asked and left it as it is: nothing went wrong
  if (wasCanceled(error)) return
  const report = settingsReportOf(error, page)
  if (keepReports && typeof window !== 'undefined') {
    const kept = window as unknown as Record<string, SettingsReport[] | undefined>
    ;(kept[SETTINGS_REPORTS_GLOBAL] ??= []).push(report)
  }
  reporter.captureException(new Error(report.message), { tags: report.tags, extra: report.extra })
}
