/**
 * LIV-2: over an answer, what the agent does while it writes it (epic LIV, #1854): its to-do list, and one line that sums up its
 * steps. Until it made a list and wrote its first words, that line is the present step ("Reading Saved basket").
 *
 * - Once the answer stands, all of it is one line, "6 steps, 2 min 10 s", which opens. An answer that broke off keeps its list
 *   open, with **Go on from here**, as long as it is the last of the chat.
 * - A short answer without steps shows nothing here but "Working on the answer…", as before.
 * - `useAnswerProgressWords` are the words of a live region: each line of the list once, when it is done.
 */
import type { AgentChatMessage } from '@nexgile/platform-client'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { serverNow } from '../../../server-clock'
import { SecondaryButton } from '../../../pages/page-parts'
import type { ChatPlace } from './answer'
import { AnswerWaiting, WAITING_TIME_AFTER_S } from './AnswerWaiting'
import { answerSeconds, answerTime, canGoOn, goOnRequest, NO_STEPS, presentStep, stepsMissing, sumLine, todoCount, type AnswerSteps } from './progress'
import { FoldLine, StepList } from './StepsLine'
import { TodoCard } from './TodoCard'

/** What the chat needs to show what its answers do; absent: the chat of before. */
export interface ChatProgress {
  steps: Readonly<Record<string, AnswerSteps>>
  /** Reads the steps of an answer that are missing here. */
  onRead(messageId: string): void
  /** Asks the agent to go on where its last answer broke off; absent: it is not offered (nobody can ask now). */
  onGoOn?: ((request: string) => void) | undefined
  /** The stream of the answer is broken, and is opened again. */
  connectingAgain: boolean
}

export interface AnswerProgressProps {
  message: AgentChatMessage
  /** The messages of the chat. */
  messages: readonly AgentChatMessage[]
  /** The answer has words that show. */
  hasText: boolean
  progress: ChatProgress
  place: ChatPlace | null
  busy: boolean
  locale: string
  onFollow?: (() => void) | undefined
  /** Tests give their own. */
  now?: number
}

/** The time as it goes on, read again each second while something waits for it. */
function useSeconds(goesOn: boolean): number {
  const [clock, setClock] = useState(serverNow)
  useEffect(() => {
    if (!goesOn) return
    const timer = setInterval(() => setClock(serverNow()), 1000)
    return () => clearInterval(timer)
  }, [goesOn])
  return clock
}

export function AnswerProgress({ message, messages, hasText, progress, place, busy, locale, onFollow, now }: AnswerProgressProps) {
  const { t } = useTranslation()
  const streaming = message.status === 'streaming'
  const clock = useSeconds(streaming)
  const todo = message.todo ?? null
  const count = message.stepCount ?? 0
  const steps = progress.steps[message.id] ?? NO_STEPS
  const brokeOff = canGoOn(messages, message.id)
  const wanted = (streaming || brokeOff) && stepsMissing(message, steps) && !steps.reading && !steps.failed
  const { onRead } = progress
  useEffect(() => {
    if (wanted) onRead(message.id)
  }, [wanted, onRead, message.id])

  if (!todo && count === 0) return streaming && !hasText ? <AnswerWaiting since={message.createdAt} /> : null
  const at = now ?? clock
  const list = <StepList message={message} steps={steps} place={place} onRead={onRead} onFollow={onFollow} />
  const sum = sumLine(steps.items, count, t, locale)
  const stepWords = t('specs.agent.chat.progress.sum.steps', { count })

  if (!streaming && !brokeOff) {
    const { done, total } = todo ? todoCount(todo) : { done: 0, total: 0 }
    return (
      <div className="min-w-0" data-answer-progress="folded">
        <FoldLine messageId={message.id} part="answer" words={count > 0 ? stepWords : t('specs.agent.chat.progress.todoDone', { done, total })} time={answerTime(message, at, t)}>
          {todo && <TodoCard message={message} todo={todo} />}
          {count > 0 && sum !== '' && <p className="text-foreground/70" data-answer-sum="">{sum}</p>}
          {count > 0 && list}
        </FoldLine>
      </div>
    )
  }

  const present = presentStep(steps)
  // while there is neither a list nor a word of the answer, the line is what the agent is at
  const waits = streaming && !todo && !hasText
  const words = (waits ? present?.name : sum || present?.name) ?? stepWords
  const time = !streaming || answerSeconds(message, at) >= WAITING_TIME_AFTER_S ? answerTime(message, at, t) : null
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-answer-progress={streaming ? 'running' : 'broken-off'} {...(waits ? { 'data-answer-waiting': '' } : {})}>
      {todo && <TodoCard message={message} todo={todo} />}
      {count > 0 ? (
        <FoldLine messageId={message.id} part="steps" words={words} time={time} goesOn={waits}>
          {list}
        </FoldLine>
      ) : (
        streaming && !hasText && <AnswerWaiting since={message.createdAt} />
      )}
      {brokeOff && progress.onGoOn && (
        <SecondaryButton className="h-7 self-start px-2 text-label-sm" disabled={busy} onClick={() => progress.onGoOn?.(goOnRequest(todo, t))} data-answer-go-on="">
          {t('specs.agent.chat.progress.goOn')}
        </SecondaryButton>
      )}
    </div>
  )
}

/**
 * What a screen reader is told of the to-do list of the chat's last answer: each line once, when it is done. The lines that
 * were done when the chat was opened are not said. The words stand in a live region, which reads them when they change.
 */
export function useAnswerProgressWords(messages: readonly AgentChatMessage[], on: boolean): string {
  const { t } = useTranslation()
  const last = on ? messages.findLast((m) => m.role === 'agent') : undefined
  const known = useRef<{ id: string; said: Set<string> } | null>(null)
  const [words, setWords] = useState('')
  const id = last?.id ?? null
  const todo = last?.todo
  useEffect(() => {
    if (id === null) return
    const done = (todo?.lines ?? []).filter((l) => l.state === 'done')
    if (known.current?.id !== id) {
      known.current = { id, said: new Set(done.map((l) => l.id)) }
      setWords('')
      return
    }
    const { said } = known.current
    const fresh = done.filter((l) => !said.has(l.id))
    if (fresh.length === 0) return
    for (const l of fresh) said.add(l.id)
    // the same words twice would not be read a second time: a no-break space makes them others
    setWords((before) => {
      const next = fresh.map((l) => t('specs.agent.chat.progress.lineDone', { words: l.words })).join(' ')
      return before === next ? `${next}\u00a0` : next
    })
  }, [id, todo, t])
  return id === null ? '' : words
}
