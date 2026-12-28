/**
 * LIV-2: one grey line under the to-do list that says what the agent read and did so far ("Read 6 documents, searched the code
 * 3 times"). It opens the list of every step, in its order, with its time and the way to what was read.
 */
import type { AgentChatMessage, AgentChatStep } from '@nexgile/platform-client'
import { ChevronRight } from 'lucide-react'
import { useEffect, useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ShellLink } from '../../components/parts'
import { durationWords } from '../model'
import type { ChatPlace } from './answer'
import { helperTitle, stepsOfHelper } from './helpers'
import { useOpenPart, type AnswerPart } from './open-parts'
import { NO_STEPS, stepHref, stepSeconds, stepsMissing, stepTime, type AnswerSteps } from './progress'
import { GoesOn, PRESSED } from './TodoCard'

const LINK = `rounded-sm underline decoration-foreground/40 underline-offset-2 hover:text-accent ${PRESSED}`

function Step({ message, step, place, by, onFollow }: { message: Pick<AgentChatMessage, 'createdAt'>; step: AgentChatStep; place: ChatPlace | null; /** The helper that took it, where the list has the steps of all. */ by?: string | undefined; onFollow?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const to = stepHref(step.target, place)
  const words = !to ? (
    step.name
  ) : to.outside ? (
    <a href={to.href} target="_blank" rel="noopener noreferrer" className={LINK}>{step.name}</a>
  ) : (
    <ShellLink href={to.href} className={LINK} onClick={() => onFollow?.()}>{step.name}</ShellLink>
  )
  return (
    <li className="flex min-w-0 items-baseline gap-2 py-0.5" data-answer-step={step.position} data-step-state={step.state}>
      <span className="min-w-0 flex-1 wrap-anywhere" dir="auto">
        {words}
        {step.state === 'failed' && <span className="text-destructive"> {t('specs.agent.chat.progress.stepFailed')}</span>}
        {step.state === 'stopped' && <span> {t('specs.agent.chat.progress.stepStopped')}</span>}
        {by !== undefined && <span className="text-foreground/65" data-step-helper={step.helper}> ({by})</span>}
      </span>
      <time dateTime={step.startedAt} className="shrink-0 tabular-nums text-foreground/65">
        <span aria-hidden="true">{stepTime(message, step)}</span>
        <span className="sr-only">{t('specs.agent.chat.progress.stepAfter', { time: durationWords(stepSeconds(message, step), t) })}</span>
      </time>
    </li>
  )
}

export interface StepListProps {
  message: Pick<AgentChatMessage, 'id' | 'createdAt' | 'stepCount' | 'helpers'>
  steps: AnswerSteps | undefined
  place: ChatPlace | null
  /** Reads the steps that are missing here. */
  onRead(messageId: string): void
  /** LIV-4: only the steps of this helper; absent: all of the answer, each of a helper with whose it is. */
  helper?: string | undefined
  /** A link was followed (the drawer closes where it covers the page). */
  onFollow?: (() => void) | undefined
}

export function StepList({ message, steps = NO_STEPS, place, onRead, helper, onFollow }: StepListProps) {
  const { t } = useTranslation()
  const missing = stepsMissing(message, steps)
  const shown = helper === undefined ? steps.items : stepsOfHelper(steps, helper)
  const titles = new Map((message.helpers ?? []).map((h) => [h.id, helperTitle(h, t)]))
  const wanted = missing && !steps.reading && !steps.failed
  useEffect(() => {
    if (wanted) onRead(message.id)
  }, [wanted, onRead, message.id])
  const beyond = missing || helper !== undefined ? 0 : (message.stepCount ?? 0) - steps.items.length
  return (
    <div className="min-w-0 border-s border-border ps-3 text-foreground/80" data-answer-steps="">
      {shown.length > 0 && (
        // a long list scrolls in itself, so that the answer under it is not far
        <ol aria-label={t(helper === undefined ? 'specs.agent.chat.progress.steps' : 'specs.agent.chat.helpers.steps')} tabIndex={0} className={`relative max-h-80 min-w-0 overflow-y-auto overscroll-contain rounded-sm pe-1 ${PRESSED}`}>
          {shown.map((step) => <Step key={step.position} message={message} step={step} place={place} by={helper === undefined && step.helper ? titles.get(step.helper) : undefined} onFollow={onFollow} />)}
        </ol>
      )}
      {helper !== undefined && shown.length === 0 && !missing && <p data-helper-no-steps="">{t('specs.agent.chat.helpers.noSteps')}</p>}
      {beyond > 0 && <p data-answer-steps-beyond={beyond}>{t('specs.agent.chat.progress.stepsBeyond', { count: beyond })}</p>}
      {missing && !steps.failed && <p role="status">{t('specs.agent.chat.progress.stepsLoading')}</p>}
      {steps.failed && (
        <p className="flex flex-wrap items-baseline gap-x-2" role="status">
          {t('specs.agent.chat.progress.stepsFailed')}
          <button type="button" className={`${LINK} font-medium`} onClick={() => onRead(message.id)} data-answer-steps-again="">{t('specs.agent.chat.progress.stepsAgain')}</button>
        </p>
      )}
    </div>
  )
}

/** A line that opens what is under it. `goesOn`: something of it is still being done. */
export function FoldLine({ messageId, part, words, time, goesOn = false, children }: { messageId: string; part: AnswerPart; words: string; /** How long it took, behind the words. */ time?: string | null; goesOn?: boolean; children: ReactNode }) {
  const id = useId()
  const [isOpen, toggle] = useOpenPart(messageId, part)
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={isOpen}
        aria-controls={id}
        className={`flex min-h-6 min-w-0 items-start gap-1.5 rounded-sm py-0.5 text-start text-foreground/70 hover:text-accent pointer-coarse:min-h-11 pointer-coarse:items-center ${PRESSED}`}
        data-answer-fold={part}
      >
        <span className="flex h-[1.5em] shrink-0 items-center">
          <ChevronRight aria-hidden="true" className={`size-4 shrink-0 motion-safe:transition-transform ${isOpen ? 'rotate-90' : 'rtl:rotate-180'}`} />
        </span>
        {goesOn && <span className="flex h-[1.5em] shrink-0 items-center"><GoesOn /></span>}
        <span className="min-w-0 wrap-anywhere leading-normal" dir="auto">
          <span data-answer-sum="">{words}</span>
          {time && <span className="tabular-nums" data-answer-time="">, {time}</span>}
        </span>
      </button>
      <div id={id} hidden={!isOpen} className="flex min-w-0 flex-col gap-1.5">{isOpen && children}</div>
    </div>
  )
}
