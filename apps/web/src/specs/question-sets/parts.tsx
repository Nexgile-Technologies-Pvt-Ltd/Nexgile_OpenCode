/** Small pieces the pages of questions for people share (SCP-6). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { MergedQuestion, PersonsAnswer, PlatformClient, QuestionSetState, QuestionSetSummary } from '@nexgile/platform-client'
import { formatDate, formatList, numberFormat } from '../../format'
import { apart } from '../../shell/display'
import { BADGE } from '../standards/parts'
import { givenWords, SET_STATE_WORDS } from './model'

export type SetsClient = Pick<PlatformClient, 'call'>
export const LINK = 'rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

const TONES: Readonly<Record<QuestionSetState, string>> = { proposed: 'border-info/50 bg-info-tint', draft: 'border-border', open: 'border-accent/40 bg-accent-tint', closed: 'border-border text-foreground/70' }

export function SetStateBadge({ state }: { state: QuestionSetState }) {
  const { t } = useTranslation()
  return <span className={`${BADGE} ${TONES[state]}`} data-set-state={state}>{t(SET_STATE_WORDS[state])}</span>
}

/** Numbers and lists in the person's language. */
export function useWords() {
  const { i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return {
    number: (n: number) => numberFormat(locale, { maximumFractionDigits: 6 }).format(n),
    list: (items: string[]) => formatList(items, { locale, type: 'conjunction' }),
    /** "A, B, or C" */
    oneOf: (items: string[]) => formatList(items, { locale, type: 'disjunction' }),
  }
}

/** What somebody answered, as the page writes it. */
export function useAnswerWords() {
  const { number, list } = useWords()
  return (q: Pick<MergedQuestion, 'options' | 'unit'>, given: PersonsAnswer['given']) => givenWords(q, given, number, list) ?? ''
}

/** "3 of 8 people have answered everything · until 12 January 2027" */
export function useSetFacts() {
  const { t, i18n } = useTranslation()
  // closed by hand before the last day, that day may still be to come
  const closedOn = (at: string) => t('specs.questionSets.wasClosedOn', { date: formatDate(at, { locale: i18n.language || 'en' }) })
  return (s: Pick<QuestionSetSummary, 'state' | 'forRole' | 'questions' | 'people' | 'done' | 'closed'>, day: string | null): string[] =>
    [
      s.forRole && apart(s.forRole),
      t('specs.questionSets.counts.questions', { count: s.questions }),
      s.state === 'open' || s.state === 'closed' ? t('specs.questionSets.counts.done', { count: s.people, done: s.done }) : t('specs.questionSets.counts.people', { count: s.people }),
      s.closed?.early ? closedOn(s.closed.at) : day === null ? null : t(s.state === 'closed' ? 'specs.questionSets.wasUntil' : 'specs.questionSets.until.day', { date: day }),
    ].filter((x): x is string => x !== null)
}

export function Heading({ id, title, children, actions }: { id: string; title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
        <h2 id={id} tabIndex={-1} className="text-xl font-semibold tracking-tight wrap-anywhere outline-none" data-set-heading="">{title}</h2>
        {children}
      </div>
      {actions && <div className="flex min-w-0 flex-wrap gap-2">{actions}</div>}
    </div>
  )
}
