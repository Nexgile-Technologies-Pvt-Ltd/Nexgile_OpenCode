/** What a list says of a change that was not stored: above its rows, or in the corner when its person is on another page by then. */
import i18n from 'i18next'
import { toast } from 'sonner'
import { detailString } from '../../shell/errors'
import { sessionStore } from '../../shell/session'
import { wordingOfSpace } from '../../shell/space-wording'
import { workItemProblem } from '../items/errors'
import type { WriteFailure } from './model/table-store'

type Words = (key: string, values?: Record<string, unknown>) => string

/** Why a change was refused; one of many items at once also says which item it was, because none of them was changed. */
export function refusalWords(error: unknown, t: Words): string {
  const p = workItemProblem(error)
  const problem = t(p.key, p.values)
  const key = detailString(error, 'item')
  return key ? t('specs.views.errors.bulkItem', { key, problem }) : problem
}

export function failureWords(failure: WriteFailure, isBulk: boolean, t: Words): string {
  if (failure.kind === 'notSaved') return t('specs.views.errors.notSaved')
  if (failure.kind === 'conflict') return failure.keys.length > 1 || isBulk ? t('specs.views.errors.bulkStale', { keys: failure.keys.join(', ') }) : t('specs.views.errors.conflict', { key: failure.keys[0] ?? '' })
  return refusalWords(failure.error, t)
}

/** It stays until the person closes it, because it is their work that is missing. Try again sends the same change, also from another page. */
export function tellUnheard(orgId: string, failure: WriteFailure): void {
  const [key, ...others] = failure.keys
  const wording = wordingOfSpace(sessionStore.snapshot().session?.memberships, orgId)
  const t: Words = (name, values) => i18n.t(name, { ...values, ...wording })
  const isOne = key !== undefined && others.length === 0 && failure.kind !== 'conflict'
  const words = `${isOne ? t('specs.workItems.sheet.leftBehind', { key }) : ''} ${isOne && failure.kind === 'notSaved' ? '' : failureWords(failure, others.length > 0, t)}`.trim()
  const { retry } = failure
  toast.error(words, { id: `list-left-behind-${failure.keys.join(' ')}`, duration: Number.POSITIVE_INFINITY, closeButton: true, action: retry ? { label: t('specs.views.tryAgain'), onClick: () => retry() } : undefined })
}
