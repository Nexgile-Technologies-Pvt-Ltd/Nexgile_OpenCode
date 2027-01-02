/**
 * What the app itself writes into a thread's record, in the language of whoever reads it. A record holds it in English, because the coordinator
 * and the thread read it too; on a page it is the app's text like any other (EVR-5). What an agent wrote stays as it is.
 */
import type { TFunction } from 'i18next'
import { failedIn, TESTS_CHECK_NOTES } from '@nexgile/shared/look-back/tests-seen'
import type { ThreadAppCheck } from '@nexgile/shared/threads/types'
import { DONE_WHEN_EARLIER, DONE_WHEN_UNANSWERED, NO_CHANGE_CHECK_NOTE, NO_REPORT_CHECK_NOTE, notVerifiedCheckNote } from '@nexgile/shared/threads/verify'

/** `text` with the app's `start` in the reader's words, and after ": " what somebody else wrote. Null: it does not start so. */
function continued(text: string, start: string, words: string): string | null {
  if (text === start || text === `${start}.`) return `${words}.`
  return text.startsWith(`${start}: `) ? `${words}: ${text.slice(start.length + 2)}` : null
}

/** What the app saw of the tests (#2305), each as `testsCheckNote` writes it. */
const TESTS_NOTE_KEYS: Readonly<Record<string, string>> = {
  [TESTS_CHECK_NOTES.broken]: 'threads.report.appCheck.testsBrokenNote',
  [TESTS_CHECK_NOTES.outdated]: 'threads.report.appCheck.testsOutdatedNote',
  [TESTS_CHECK_NOTES.no_result]: 'threads.report.appCheck.testsNoResultNote',
  [TESTS_CHECK_NOTES.not_run]: 'threads.report.appCheck.testsNotRunNote',
}

/** What the app found of a report (#343 to #345, #2305). */
export function appCheckWords(t: TFunction, { kind, note }: Pick<ThreadAppCheck, 'kind' | 'note'>): string {
  if (kind === 'no_report' && note === NO_REPORT_CHECK_NOTE) return t('threads.report.appCheck.noReportNote')
  if (kind === 'no_change' && note === NO_CHANGE_CHECK_NOTE) return t('threads.report.appCheck.noChangeNote')
  const failed = kind === 'tests_failed' && failedIn(note)
  if (failed) return t('threads.report.appCheck.testsFailedNote', failed)
  if (TESTS_NOTE_KEYS[note]) return t(TESTS_NOTE_KEYS[note])
  return (kind === 'not_verified' && continued(note, notVerifiedCheckNote(undefined).slice(0, -1), t('threads.report.appCheck.notVerifiedNote'))) || note
}

/** How a "Done when" line was checked, or the app's own word where the report says nothing of it. */
export function checkedHow(t: TFunction, how: string): string {
  if (how === DONE_WHEN_UNANSWERED) return t('threads.doneWhen.unanswered')
  if (how === DONE_WHEN_EARLIER) return t('threads.doneWhen.earlier')
  return continued(how, DONE_WHEN_EARLIER, t('threads.doneWhen.earlier')) ?? how
}
