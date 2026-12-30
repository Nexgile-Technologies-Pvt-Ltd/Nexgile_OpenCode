/**
 * LIV-2: over an answer, what the agent does while it writes it (epic LIV, #1854): its to-do list, and one line that sums up its
 * steps. Until it made a list and wrote its first words, that line is the present step ("Reading Saved basket").
 *
 * - Once the answer stands, all of it is one line, "6 steps, 2 min 10 s", which opens. An answer that broke off keeps its list
 *   open, with **Go on from here**, as long as it is the last of the chat.
 * - A short answer without steps shows nothing here but "Working on the answer…", as before.
 * - LIV-4: under them a card for each helper of the answer (HelperCard.tsx), one line once all have ended. Under a finished
 *   answer, `AnswerCost` says what it cost, to whoever the platform tells it: the person whose chat it is.
 * - `useAnswerProgressWords` are the words of a live region: each line of the list once, when it is done, and each helper when it
 *   begins and when it ends.
 */
import type { AgentChatMessage } from '@nexgile/platform-client'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { serverNow } from '../../../server-clock'
import { SecondaryButton } from '../../../pages/page-parts'
import { costWords } from '../model'
import type { ChatPlace } from './answer'
import { AnswerWaiting, WAITING_TIME_AFTER_S } from './AnswerWaiting'
import { HelperCards, type HelperActions } from './HelperCard'
import { helperTitle } from './helpers'
import { answerSeconds, answerTime, begunAt, canGoOn, countLine, goOnRequest, NO_STEPS, presentStep, stepsMissing, sumLine, todoCount, type AnswerSteps } from './progress'
import { FoldLine, StepList } from './StepsLine'
import { TodoCard } from './TodoCard'
import { WorkCard } from './WorkCard'
import { endedEarly, minuteWords, workNow } from './work'

/** What the chat needs to show what its answers do; absent: the chat of before. */
export interface ChatProgress {
  steps: Readonly<Record<string, AnswerSteps>>
  /** Reads the steps of an answer that are missing here. */
  onRead(messageId: string): void
  /** LIV-4: what the cards of helpers need. */
  helpers?: HelperActions | undefined
  /** Asks the agent to go on where its last answer broke off; absent: it is not offered (nobody can ask now). */
  onGoOn?: ((request: string) => void) | undefined
  /** TIM-1: the same for an answer whose work ended before all was there (`WorkEnd`). */
  onGoOnWork?: (() => void) | undefined
  /** TIM-1: stops the answer being written; absent: nobody can here. */
  onStop?: (() => void) | undefined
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
  const helpers = message.helpers ?? []
  const steps = progress.steps[message.id] ?? NO_STEPS
  const work = workNow(message)
  const isEarly = endedEarly(message) !== null
  const brokeOff = canGoOn(messages, message.id) || (isEarly && messages.at(-1)?.id === message.id)
  // of a finished answer they are read when somebody opens them
  const wanted = (streaming || brokeOff) && stepsMissing(message, steps) && !steps.reading && !steps.failed
  const { onRead } = progress
  useEffect(() => {
    if (wanted) onRead(message.id)
  }, [wanted, onRead, message.id])

  if (!todo && count === 0 && helpers.length === 0 && !work) return streaming && !hasText ? <AnswerWaiting since={begunAt(message)} /> : null
  const at = now ?? clock
  const list = <StepList message={message} steps={steps} place={place} onRead={onRead} onFollow={onFollow} />
  const cards = <HelperCards message={message} helpers={helpers} steps={steps} place={place} now={at} onRead={onRead} actions={progress.helpers} onFollow={onFollow} />
  const sum = sumLine(steps.items, count, t, locale)
  const stepWords = countLine(message, steps.items, t)

  if (!streaming && !brokeOff) {
    const { done, total } = todo ? todoCount(todo) : { done: 0, total: 0 }
    return (
      <div className="flex min-w-0 flex-col gap-0.5" data-answer-progress="folded">
        <FoldLine messageId={message.id} part="answer" words={count > 0 ? stepWords : t('specs.agent.chat.progress.todoDone', { done, total })} time={answerTime(message, at, t)}>
          {todo && <TodoCard message={message} todo={todo} />}
          {count > 0 && sum !== '' && <p className="text-foreground/70" data-answer-sum="">{sum}</p>}
          {count > 0 && list}
        </FoldLine>
        {cards}
      </div>
    )
  }

  const present = presentStep(steps)
  // while there is neither a list nor a word of the answer, the line is what the agent is at
  const waits = streaming && !todo && !hasText && !work?.waitsUntil
  const words = (waits ? present?.name : sum || present?.name) ?? stepWords
  const time = !streaming || answerSeconds(message, at) >= WAITING_TIME_AFTER_S ? answerTime(message, at, t) : null
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-answer-progress={streaming ? 'running' : 'broken-off'} {...(waits ? { 'data-answer-waiting': '' } : {})}>
      {work ? (
        <WorkCard message={message} work={work} now={at} locale={locale} busy={busy} onStop={progress.onStop} />
      ) : (
        todo && <TodoCard message={message} todo={todo} />
      )}
      {count > 0 ? (
        <FoldLine messageId={message.id} part="steps" words={words} time={time} goesOn={waits}>
          {list}
        </FoldLine>
      ) : (
        streaming && !hasText && !work && <AnswerWaiting since={begunAt(message)} />
      )}
      {cards}
      {/* of longer work the note that says why it ended has the button */}
      {brokeOff && !isEarly && progress.onGoOn && (
        <SecondaryButton className="h-7 self-start px-2 text-label-sm" disabled={busy} onClick={() => progress.onGoOn?.(goOnRequest(todo, t))} data-answer-go-on="">
          {t('specs.agent.chat.progress.goOn')}
        </SecondaryButton>
      )}
    </div>
  )
}

/** Under a finished answer, small: "This answer cost $0.42, 3 helpers included". Nothing where the platform does not say it. */
export function AnswerCost({ message, locale }: { message: Pick<AgentChatMessage, 'status' | 'costUsd' | 'helpers'>; locale: string }) {
  const { t } = useTranslation()
  if (message.status === 'streaming' || !message.costUsd) return null
  const cost = costWords(message.costUsd, locale)
  const count = message.helpers?.length ?? 0
  return (
    <p className="text-label-sm tabular-nums text-foreground/65" data-answer-cost={message.costUsd}>
      {count > 0 ? t('specs.agent.chat.helpers.costWith', { cost, count }) : t('specs.agent.chat.helpers.cost', { cost })}
    </p>
  )
}

/**
 * What a screen reader is told of the chat's last answer: each line of its to-do list once, when it is done, and each helper when
 * it begins and when it ends. What was so when the chat was opened is not said. The words stand in a live region, which reads them
 * when they change.
 */
export function useAnswerProgressWords(messages: readonly AgentChatMessage[], on: boolean): string {
  const { t } = useTranslation()
  const newest = on ? messages.findLast((m) => m.role === 'agent') : undefined
  // TIM-1: of longer work the state is read out, once a minute
  const last = newest?.work ? undefined : newest
  const known = useRef<{ id: string; said: Set<string> } | null>(null)
  const [words, setWords] = useState('')
  const id = last?.id ?? null
  const todo = last?.todo
  const helpers = last?.helpers
  useEffect(() => {
    if (id === null) return
    const news = [
      ...(todo?.lines ?? []).filter((l) => l.state === 'done').map((l) => ({ key: l.id, words: t('specs.agent.chat.progress.lineDone', { words: l.words }) })),
      ...(helpers ?? [])
        .filter((h) => h.state !== 'waiting')
        .map((h) => ({ key: `${h.id} ${h.state}`, words: t('specs.agent.chat.helpers.said', { title: helperTitle(h, t), state: t(`specs.agent.chat.helpers.state.${h.state}`) }) })),
    ]
    if (known.current?.id !== id) {
      known.current = { id, said: new Set(news.map((n) => n.key)) }
      setWords('')
      return
    }
    const { said } = known.current
    const fresh = news.filter((n) => !said.has(n.key))
    if (fresh.length === 0) return
    for (const n of fresh) said.add(n.key)
    // the same words twice would not be read a second time: a no-break space makes them others
    setWords((before) => {
      const next = fresh.map((n) => n.words).join(' ')
      return before === next ? `${next}\u00a0` : next
    })
  }, [id, todo, helpers, t])
  return id === null ? '' : words
}

/**
 * TIM-1: what a screen reader is told of an answer that writes for a long time: how it stands when it is seen first, and once in each minute after that. What
 * changes meanwhile (another line done, another requirement) is said with the next minute.
 */
export function useWorkWords(messages: readonly AgentChatMessage[], locale: string): string {
  const { t } = useTranslation()
  const message = messages.findLast((m) => m.status === 'streaming')
  const work = message ? workNow(message) : null
  const [words, setWords] = useState('')
  const now = useRef({ message, work, locale, t })
  now.current = { message, work, locale, t }
  const id = message && work ? message.id : null
  const isWaiting = work?.waitsUntil !== undefined
  useEffect(() => {
    if (id === null) return setWords('')
    const say = () => {
      const { message: m, work: w, locale: l, t: words } = now.current
      if (m && w) setWords(minuteWords(m, w, serverNow(), words, l))
    }
    say()
    const timer = setInterval(say, 60_000)
    return () => clearInterval(timer)
  }, [id, isWaiting])
  return id === null ? '' : words
}
