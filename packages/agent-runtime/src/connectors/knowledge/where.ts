/** Which documents of a base a read may find at all (KBS-4), as the connector and the stand-in for a try take it from the operation. Pure. */
import { type AgeDay, type AgeSetting, comparableConditions, type FixedCondition, valuesOf } from '@nexgile/agent-spec/documents'
import type { DocumentCondition } from '@nexgile/agent-spec/schema'
import { CallFailure } from '../failure.ts'

/** `day`: of the search. A field of the case is a fixed value by now (`operationFor`, ../../knowledge/for-case.ts). Where nobody could say what it is, nothing is searched. */
export function conditionsOf(where: readonly DocumentCondition[], day: string): FixedCondition[] {
  const open = where.find((condition) => condition.case !== undefined)
  if (open) throw new CallFailure('refused', 'not_for_case', `Which documents may be searched hangs on the field "${open.case}" of a case, and there is none here. Nothing was searched.`)
  return comparableConditions(where.map(({ field, is, value, today, or_empty }) => ({ field, is, values: today ? [day] : (valuesOf(value) ?? []), orEmpty: or_empty === true })))
}

/** What an agent hears of it, so that it does not say that there is no rule. The values stay out: they can say something about a person. */
export function whichDocuments(fields: readonly string[], system: string): string[] {
  const names = [...new Set(fields)].map((name) => `"${name}"`)
  if (names.length === 0) return []
  const all = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return [`Only the documents of ${system} were searched whose ${names.length === 1 ? 'field' : 'fields'} ${all} ${names.length === 1 ? 'fits' : 'fit'}. There can be others, which you cannot search. So when you find nothing, say that you found nothing in these, and not that there is no rule.`]
}

const DAYS_SAID: Record<Exclude<AgeDay, 'field'>, string> = { changed: 'the day on which a document was changed', made: 'the day on which a document was made' }
/** What an agent hears when newer documents count more: what stands first is not always what fits best, and what is old can still hold. */
export function newerFirst(ages: ReadonlyArray<AgeSetting | null>): string[] {
  const days = [...new Set(ages.flatMap((age) => (age === null ? [] : [age.day === 'field' ? `the day in the field "${age.field}"` : DAYS_SAID[age.day]])))]
  return days.length === 0 ? [] : [`Newer documents count more in this search, by ${days.join(' or ')}. So the first part is not always the one that fits best, and an older one can still hold.`]
}
