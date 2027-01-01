/** What a page says when the platform starts nothing because a budget in money is used up (402 `quota_exceeded` with `limitKey: 'budget'`, CTL-1): whose it is, and when there is a new one. */
import { budgetEndOf } from '@nexgile/platform-client'
import { budgetEndedWords } from '@nexgile/ui/budget-ended'
import { activeLanguage } from '../format'
import { codeOf, detailsOf, statusOf } from '../shell/errors'

type Words = ReturnType<typeof budgetEndedWords>

/** Null for every other refusal. */
export const budgetWords = (error: unknown): Words | null => (codeOf(error) !== 'quota_exceeded' && statusOf(error) !== 402 ? null : budgetEndWords(detailsOf(error)))

/** The same for the end of a budget in the middle of an answer. Null: it says nothing of one. */
export function budgetEndWords(details: unknown): Words | null {
  const end = budgetEndOf(details)
  return end && budgetEndedWords(end, activeLanguage())
}
