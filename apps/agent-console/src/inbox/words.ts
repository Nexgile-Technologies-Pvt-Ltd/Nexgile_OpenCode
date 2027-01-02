/** What the pages of the inbox say about an approval, in the words of the person. */
import { calculate, moneyIn } from '@nexgile/agent-spec/values'
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export type Approval = Answer<'approvals.get'>
export type Question = Answer<'questions.get'>
export type Now = Answer<'approvals.now'>
export type NowChange = Now['changes'][number]
export type PackageNames = Approval['names']
export type Unknown = Answer<'unknown_results.get'>
export type Entry = Answer<'inbox.list'>['entries'][number]
type Limit = Approval['limits'][number]

export interface LimitWords {
  /** `At most EUR 5,000.00 a day, for this agent` */
  limit: string
  /** Before the action, and after it. */
  left: string
  after: string
  /** The limit does not leave what the action takes. */
  isShort: boolean
}

export function limitWords({ t, language }: Texts, { name, per, max, takes, left, currency }: Limit): LimitWords {
  const amount = (value: string): string => (currency === null ? t('inbox.limit.times', { count: Number(value) }) : moneyIn(language, { value, currency }))
  // `refunds/book-refund/0/agent:refunder`
  const scope = (/\/(agent|workflow|person|area):/.exec(name)?.[1] ?? 'other') as 'agent' | 'workflow' | 'person' | 'area' | 'other'
  const after = calculate(left, '-', takes)
  const isShort = after?.startsWith('-') ?? false
  return { limit: t('inbox.limit', { max: amount(max), window: t(`inbox.limit.per.${per}` as TextKey), scope: t(`inbox.limit.for.${scope}`) }), left: amount(left), after: after === null || isShort ? '' : amount(after), isShort }
}

/** Every reason of the Runtime for a no, and why somebody may not decide (`INBOX_REFUSALS` in `@nexgile/agent-runtime/people`). */
export const problemText = ({ t }: Texts, code: string): string => t(`inbox.problem.${code}` as TextKey)

/** Why what a person sent was not taken. The area, or a check of the company, can have words of its own for them. Of a stop, the Runtime says who made it. */
export function refusedText(texts: Texts, problem: { code: string; message?: string | undefined; say?: string | undefined } | null | undefined): string {
  if (!problem) return problemText(texts, 'answer_refused')
  if (problem.say !== undefined) return visible(problem.say)
  return problem.code === 'stopped' && problem.message !== undefined ? `${problemText(texts, problem.code)} ${visible(problem.message)}` : problemText(texts, problem.code)
}
