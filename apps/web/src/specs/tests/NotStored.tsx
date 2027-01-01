/**
 * What of a test case or a bug was not stored, in words, under the reason. Its field may show again what the server has, and the form of a case is
 * closed: without this, what somebody wrote would be nowhere on the page until Retry has worked.
 */
import { useTranslation } from 'react-i18next'
import { BUG_STATUS_KEYS } from './bugs-model'
import { STATUS_KEYS, type CaseChange } from './model'
import type { BugChange } from './TestBugPage'

export interface UnstoredField {
  /** The key of the name of the field. */
  name: string
  /** Null for what is chosen from a list that the notice does not know: its name alone. */
  value: string | null
}

/** In the order of the page. */
export function unstoredCase(change: CaseChange, t: (key: string) => string): UnstoredField[] {
  const values: Record<string, [name: string, value: () => string | null]> = {
    title: ['specs.tests.field.title', () => change.title!],
    status: ['specs.tests.field.status', () => t(STATUS_KEYS[change.status!])],
    defaultAssigneeId: ['specs.tests.field.assignee', () => null],
    labels: ['specs.tests.field.labels', () => change.labels!.join(', ') || null],
    description: ['specs.tests.field.description', () => change.description!.trim() || null],
    preconditions: ['specs.tests.field.preconditions', () => change.preconditions!.trim() || null],
    steps: ['specs.tests.field.steps', () => change.steps!.map((step, n) => `${n + 1}. ${step.action}${step.expected.trim() === '' ? '' : `\n${step.expected}`}`).join('\n') || null],
  }
  return Object.entries(values).flatMap(([field, [name, value]]) => (field in change ? [{ name, value: value() }] : []))
}

/** The description of a bug stands in its own form, which stays open. */
export function unstoredBug(change: BugChange, t: (key: string) => string): UnstoredField[] {
  return [
    ...(change.title !== undefined ? [{ name: 'specs.tests.field.title', value: change.title }] : []),
    ...(change.status !== undefined ? [{ name: 'specs.tests.field.status', value: [t(BUG_STATUS_KEYS[change.status]), change.declinedReason?.trim()].filter(Boolean).join(': ') }] : []),
    ...(change.assigneeId !== undefined ? [{ name: 'specs.tests.bugs.assignee', value: null }] : []),
    ...(change.description !== undefined ? [{ name: 'specs.tests.field.description', value: null }] : []),
  ]
}

export function NotStored({ fields }: { fields: readonly UnstoredField[] }) {
  const { t } = useTranslation()
  if (fields.length === 0) return null
  return (
    // a long text can be read and copied here, and the page below stays in sight
    <ul className="flex max-h-48 min-w-0 flex-col gap-1 overflow-y-auto text-label-sm" aria-label={t('specs.workItems.fields.notStored')} tabIndex={0} data-tests-unstored="">
      {fields.map(({ name, value }) => (
        <li key={name} className="min-w-0 whitespace-pre-wrap wrap-anywhere">
          <span className="text-secondary">{t(name)}{value !== null && ': '}</span><bdi>{value}</bdi>
        </li>
      ))}
    </ul>
  )
}
