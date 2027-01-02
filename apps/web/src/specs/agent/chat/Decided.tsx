/**
 * EAS-2: **Already decided**, under the messages of a chat in which the agent asked: each question with what holds of it now. Pressing one opens
 * its answers again; another answer goes to the agent, which says what changes by it and asks again only what has another answer now.
 *
 * It stands open while the agent asks, and closed when it is done.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import type { AgentChatMessage } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { LineWords, type PointHref } from './AnswerWords'
import { answerOfPick, chosenOf, decisionsOf, isSameAnswer, isTooLong, pickOfAnswer, type CoursePick, type Decision } from './course'
import { QuestionBody } from './OneQuestion'
import type { CardAnswers } from './questions'

/** More than this many are folded, with the newest in sight. */
const SHOWN = 6

export interface DecidedProps {
  messages: readonly AgentChatMessage[]
  /** The agent writes, or a request is on its way: nothing is changed meanwhile. */
  isWaiting: boolean
  /** The chat takes no more messages. */
  isClosed: boolean
  locale: string
  pointHref: PointHref
  onAnswer(answers: CardAnswers): void
}

const keyOf = (d: Decision) => `${d.messageId}:${d.question.id}`

export function Decided({ messages, isWaiting, isClosed, locale, pointHref, onAnswer }: DecidedProps) {
  const { t } = useTranslation()
  const id = useId()
  const root = useRef<HTMLElement>(null)
  const decisions = decisionsOf(messages)
  const last = messages.at(-1)
  const isUnderWay = last !== undefined && (Boolean(last.questions?.length) || (last.status === 'streaming' && messages.at(-2)?.answers != null && !messages.at(-2)?.answers?.enough))
  const [opened, setOpened] = useState<boolean | null>(null)
  const [isWhole, setIsWhole] = useState(false)
  const [changing, setChanging] = useState<{ key: string; pick: CoursePick } | null>(null)
  if (decisions.length === 0) return null
  const isOpen = opened ?? isUnderWay
  const folded = isWhole || decisions.length <= SHOWN ? 0 : decisions.length - SHOWN + 1
  const back = (key: string) => {
    setChanging(null)
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-decided-row="${key}"]`)?.focus())
  }
  const save = (d: Decision, pick: CoursePick) => {
    const answer = answerOfPick(d.question, pick)
    if (isWaiting || !answer || isTooLong(pick)) return
    if (!isSameAnswer(answer, d.answer)) onAnswer({ messageId: d.messageId, changed: true, answers: [answer] })
    back(keyOf(d))
  }
  return (
    <section ref={root} aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col rounded-xl border border-border bg-raised px-3.5 py-2.5" data-decided={decisions.length}>
      <h3 id={`${id}-title`} className="flex min-w-0 text-label-sm">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={`${id}-list`}
          className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-x-2 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11"
          onClick={() => setOpened(!isOpen)}
          data-decided-toggle=""
        >
          <span className="font-semibold">{t('specs.agent.chat.course.decided.title')}</span>
          <span className="text-muted-foreground">{isOpen && !isClosed ? t('specs.agent.chat.course.decided.hint') : t('specs.agent.chat.course.decided.count', { count: decisions.length })}</span>
          <ChevronDown aria-hidden="true" className={`ms-auto size-4 shrink-0 text-muted-foreground motion-safe:transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </button>
      </h3>
      <ul id={`${id}-list`} hidden={!isOpen} className="flex min-w-0 flex-col divide-y divide-border">
        {folded > 0 && (
          <li className="py-1">
            <button
              type="button"
              className="min-h-7 rounded-sm text-label-sm text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11"
              onClick={() => {
                const next = keyOf(decisions[0]!)
                setIsWhole(true)
                back(next)
              }}
              data-decided-all=""
            >
              {t('specs.agent.chat.course.decided.all', { count: decisions.length })}
            </button>
          </li>
        )}
        {decisions.slice(folded).map((d) => {
          const key = keyOf(d)
          if (changing?.key === key) return <ChangeRow key={key} id={`${id}-change`} d={d} pick={changing.pick} isWaiting={isWaiting} locale={locale} onPick={(pick) => setChanging({ key, pick })} onSave={(pick) => save(d, pick)} onKeep={() => back(key)} />
          const words = (
            <>
              <span className="min-w-0 flex-[1_1_10rem] text-muted-foreground wrap-anywhere">{d.question.text}</span>
              <span className="min-w-0 flex-[1_1_10rem] whitespace-pre-line wrap-anywhere @md:text-end" data-decided-answer="">
                <LineWords line={d.line} pointHref={isClosed ? pointHref : undefined} />
              </span>
            </>
          )
          return (
            <li key={key} className="@container min-w-0">
              {isClosed ? (
                <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 py-1.5 text-label-sm">{words}</div>
              ) : (
                <button
                  type="button"
                  aria-disabled={isWaiting || undefined}
                  className="flex w-full min-w-0 flex-wrap gap-x-4 gap-y-0.5 rounded-sm py-1.5 text-start text-label-sm outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent aria-disabled:hover:bg-transparent pointer-coarse:min-h-11"
                  onClick={() => {
                    if (isWaiting) return
                    setChanging({ key, pick: pickOfAnswer(d.answer) })
                    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[data-decided-change] [data-course-question]')?.focus())
                  }}
                  data-decided-row={key}
                >
                  {words}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

interface ChangeRowProps {
  id: string
  d: Decision
  pick: CoursePick
  isWaiting: boolean
  locale: string
  onPick(pick: CoursePick): void
  onSave(pick: CoursePick): void
  onKeep(): void
}

function ChangeRow({ id, d, pick, isWaiting, locale, onPick, onSave, onKeep }: ChangeRowProps) {
  const { t } = useTranslation()
  const canSave = chosenOf(d.question, pick) !== null && !isTooLong(pick)
  return (
    <li
      className="flex min-w-0 flex-col gap-3 py-3"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        onKeep()
      }}
      data-decided-change=""
    >
      <QuestionBody id={id} q={d.question} pick={pick} isLocked={isWaiting} locale={locale} onPick={onPick} onTake={() => onSave(pick)} />
      <div role="group" aria-label={d.question.text} className="flex flex-wrap items-center gap-2">
        <PrimaryButton className="min-h-8 px-3 text-label-sm pointer-coarse:min-h-11" disabled={isWaiting || !canSave} onClick={() => onSave(pick)} data-decided-save="">
          {t('specs.agent.chat.course.decided.change')}
        </PrimaryButton>
        <SecondaryButton className="min-h-8 px-3 text-label-sm pointer-coarse:min-h-11" onClick={onKeep} data-decided-keep="">
          {t('specs.agent.chat.course.decided.keep')}
        </SecondaryButton>
        <span className="min-w-0 text-label-sm text-muted-foreground">{t('specs.agent.chat.course.decided.changeHint')}</span>
      </div>
    </li>
  )
}
