/**
 * The sets of questions as rows of one line (UIK-4): what is not sent can be chosen and sent together, and the menu of a row holds what
 * the page of the set offers.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { QuestionSetSummary } from '@nexgile/platform-client'
import { CircleCheck, Copy, FileInput, ListChecks, MessageCircleQuestion, PencilLine, Send, Sparkles, SquareX, Trash2 } from 'lucide-react'
import { PrimaryButton } from '../../pages/page-parts'
import type { RowAction, RowWords } from '../components/ListRow'
import { RowList } from '../components/RowList'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { dayWords } from '../deputies/model'
import { questionAnswersPath, questionSetPath } from '../paths'
import { answersSearch, GAP_WORDS, gapsBesideDate, lacksDate, partsOf, SET_STATE_WORDS, setsApart } from './model'
import { SetStateBadge, useSetFacts } from './parts'
import type { Place } from './SetFields'
import { startSearch } from './start'

export type SetAction = 'send' | 'close' | 'delete'

export interface SetRowsProps {
  items: readonly QuestionSetSummary[]
  at: Place
  /** The project can only be read: a set is opened, and nothing is done with it. */
  readOnly?: boolean
  chosen: ReadonlySet<string>
  onChosen(chosen: ReadonlySet<string>): void
  /** Sends what is chosen. */
  onSend(): void
  onAction(what: SetAction, set: QuestionSetSummary): void
}

const SYMBOLS = { proposed: Sparkles, draft: PencilLine, open: MessageCircleQuestion, closed: CircleCheck } as const

export function SetRows({ items, at, readOnly = false, chosen, onChosen, onSend, onAction }: SetRowsProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const factsOf = useSetFacts()
  const { unsent, open, closed } = partsOf(items)
  const titles = setsApart(items)
  const picked = unsent.filter((s) => chosen.has(s.id))
  const isAll = picked.length === unsent.length

  const rowOf = (set: QuestionSetSummary): RowWords => {
    const isUnsent = set.sentAt === null
    const Symbol = SYMBOLS[set.state]
    const href = questionSetPath(at.orgSlug, at.projectKey, set.id)
    const day = set.dueOn && !set.closed?.early && !(isUnsent && lacksDate(set.gaps)) ? dayWords(set.dueOn, i18n.language || 'en') : null
    const missing = isUnsent && !readOnly ? gapsBesideDate(set.gaps).map((gap) => t(GAP_WORDS[gap])) : []
    const opens: RowAction = { id: 'open', label: t('specs.questionSets.open'), icon: FileInput, href }
    const answers: RowAction = { id: 'answers', label: t('specs.questionSets.answers.open'), icon: ListChecks, href: questionAnswersPath(at.orgSlug, at.projectKey, answersSearch({ setId: set.id, show: 'all' })) }
    const actions: RowAction[] = readOnly ? [opens, ...(isUnsent ? [] : [answers])] : [
      opens,
      isUnsent ? { id: 'send', label: t('specs.questionSets.send.open'), icon: Send, run: () => onAction('send', set) } : answers,
      { id: 'copy', label: t('specs.questionSets.copy'), icon: Copy, href: questionSetPath(at.orgSlug, at.projectKey, null, startSearch({ from: 'copy', setId: set.id })) },
      ...(set.state === 'open' ? [{ id: 'close', label: t('specs.questionSets.close.open'), icon: SquareX, apart: true, run: () => onAction('close', set) }] : []),
      ...(isUnsent ? [{ id: 'delete', label: t('specs.questionSets.remove.open'), icon: Trash2, apart: true, danger: true, run: () => onAction('delete', set) }] : []),
    ]
    return {
      id: set.id,
      name: titles.get(set.id)!,
      href,
      symbol: <Symbol />,
      second: [...missing, factsOf(set, null).join(' · ')].join(' '),
      // the heading says it of the others
      ...(isUnsent ? { chips: [<SetStateBadge key="state" state={set.state} />] } : {}),
      ...(day ? { facts: [t(set.state === 'closed' ? 'specs.questionSets.wasUntil' : 'specs.questionSets.until.day', { date: day })] } : {}),
      actions,
    }
  }
  const part = (name: string, title: string, sets: readonly QuestionSetSummary[], beside?: ReactNode) =>
    sets.length > 0 && (
      <section aria-labelledby={`${id}-${name}`} className="flex min-w-0 flex-col gap-1.5" data-set-part={name}>
        <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <h3 id={`${id}-${name}`} className="text-label font-semibold">{title}</h3>
          {beside}
        </div>
        <RowList items={sets} rowOf={rowOf} labelledBy={`${id}-${name}`} {...(name === 'unsent' && !readOnly ? { chosen, onChosen } : {})} className={`${SPECS_PANEL} overflow-hidden`} />
      </section>
    )
  return (
    <div className="flex min-w-0 flex-col gap-4" data-set-rows={items.length}>
      {part('unsent', t('specs.questionSets.list.unsent'), unsent, !readOnly && (
        <>
          {unsent.length > 1 && (
            <label className="flex items-center gap-2 text-label-sm text-secondary">
              <input type="checkbox" checked={isAll} onChange={() => onChosen(new Set(isAll ? [] : unsent.map((s) => s.id)))} data-set-choose-all="" />
              {t('specs.questionSets.list.all')}
            </label>
          )}
          {picked.length > 0 && <PrimaryButton className="ms-auto !px-3 !py-1" onClick={onSend} data-sets-send="">{t('specs.questionSets.send.chosen', { count: picked.length })}</PrimaryButton>}
        </>
      ))}
      {part('open', t(readOnly ? SET_STATE_WORDS.open : 'specs.questionSets.list.open'), open)}
      {part('closed', t('specs.questionSets.list.closed'), closed)}
    </div>
  )
}
