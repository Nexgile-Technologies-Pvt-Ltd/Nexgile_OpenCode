/**
 * EAS-2: the open card of an agent's questions, one question at a time: what it is about, why it is asked, two to four answers with what speaks
 * for and against each, the one that the agent would take, and a field for own words. A card with several questions shows them one after the other.
 *
 * What always works beside an answer: "I do not know: ask somebody", "Decide for me", "Skip", and "Enough, write now". A question that is only
 * about going on, and the card of a plan, have an answer and Skip. The number keys choose, and Enter takes, in the field too, as in the box of
 * the chat. What is not sent stays in this browser (`course.ts`).
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle } from 'lucide-react'
import { AGENT_CHAT_LIMITS, type AgentChatQuestion, type PlatformClient } from '@nexgile/platform-client'
import { useFieldSizingFallback } from '@/hooks/useFieldSizingFallback'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { AskSomebody } from '../../comments/walk/AskSomebody'
import { useCommentPeople } from '../../comments/people'
import { ChoiceCard } from '../../components/ChoiceCard'
import { chosenOf, courseAnswers, hasWays, isTooLong, keepDraft, keptDraft, NO_PICK, OWN, type CourseDraft, type CoursePick } from './course'
import { hasFingers } from './fingers'
import type { CardAnswers } from './questions'

const BUTTON = 'min-h-8 px-3 text-label-sm pointer-coarse:min-h-11'
const QUIET =
  'min-h-8 rounded-sm px-1 text-label-sm text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 pointer-coarse:min-h-11'

/** Who can be asked: the people of the project. */
export interface AskPeople {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  projectId: string
  /** The person who asks. */
  userId: string
}

export interface OneQuestionProps {
  messageId: string
  questions: readonly AgentChatQuestion[]
  /** Where the question stands in the course. */
  stand(at: number): { n: number; more: number | null }
  /** The card of a Plan first answer: which plan to carry out. */
  isPlan: boolean
  busy: boolean
  locale: string
  /** Null where nobody else can be asked. */
  ask: AskPeople | null
  onAnswer(answers: CardAnswers): void
  /** What is chosen and typed by now: the card may be closed by another tab of the same person. */
  onDraft?(draft: CourseDraft): void
}

/** Two presses within this time are one. */
const TWICE_MS = 350

const isField = (target: HTMLElement) => target.closest('textarea, select, input:not([type="radio"])') !== null

export function OneQuestion(props: OneQuestionProps) {
  const { messageId, questions, busy, isPlan, locale } = props
  const { t } = useTranslation()
  const id = useId()
  const [draft, setDraft] = useState<CourseDraft>(() => keptDraft(messageId, questions))
  const [isAsking, setIsAsking] = useState(false)
  const [pressed, setPressed] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  /** Since when the question stands in the place of the one before: a second press on that one is not for it. */
  const shownAt = useRef(Number.NEGATIVE_INFINITY)
  /** Whether the last thing done here was a key. Not `:focus-visible`: in Safari an arrow key on an answer does not count as that. */
  const isByKeys = useRef(false)
  useEffect(() => {
    // who answered the card before goes on with the keyboard; who is somewhere else stays there. For the empty box a phone shows its keyboard, over half
    // of the question (WLK-1)
    if (document.activeElement?.closest('[data-chat-questions]:not([data-questions-state="open"])') || (hasFingers() && document.activeElement?.matches('[data-chat-question]:placeholder-shown'))) title.current?.focus({ preventScroll: true })
  }, [])
  const { onDraft } = props
  useEffect(() => onDraft?.(draft), [onDraft, draft])
  const at = Math.min(draft.at, questions.length - 1)
  const q = questions[at]!
  const pick = draft.picks[q.id] ?? NO_PICK
  const withWays = !isPlan && hasWays(questions)
  const isLast = at === questions.length - 1

  const change = (next: CourseDraft) => {
    setDraft(next)
    keepDraft(messageId, next)
  }
  const show = (next: CourseDraft) => {
    change(next)
    shownAt.current = performance.now()
    setIsAsking(false)
    requestAnimationFrame(() => title.current?.focus())
  }
  /**
   * A choice is only half of an answer: on a low screen the button that sends it stands below the edge, so it comes into view. Whoever goes through the
   * answers with the keys reads the one they are on first: where there is no room for both it stays, and Tab leads to the button (WLK-1).
   */
  const choose = (next: CoursePick) => {
    change({ ...draft, at, picks: { ...draft.picks, [q.id]: next } })
    if (next.choice === pick.choice || next.choice === OWN) return
    requestAnimationFrame(() => {
      root.current?.querySelector('[data-course-take]')?.scrollIntoView({ block: 'nearest' })
      if (isByKeys.current) root.current?.querySelector('[data-course-choices] input:focus')?.scrollIntoView({ block: 'nearest' })
    })
  }
  const isTooSoon = () => performance.now() - shownAt.current < TWICE_MS
  const send = (what: string, answers: CardAnswers) => {
    if (busy || isTooSoon()) return
    setPressed(what)
    props.onAnswer(answers)
  }
  /** Goes on from this question; after the last one the answers go to the agent. */
  const goOn = (what: string, done: CoursePick) => {
    if (busy || isTooSoon()) return
    const next: CourseDraft = { at: at + 1, picks: { ...draft.picks, [q.id]: done } }
    if (!isLast) return show(next)
    change({ ...next, at })
    send(what, courseAnswers(messageId, questions, next))
  }
  const take = () => {
    if (chosenOf(q, pick) === null || isTooLong(pick)) return
    const { instead: _instead, ...own } = pick
    goOn('take', { ...own, done: true })
  }
  const say = (as: 'unknown' | 'decide') => goOn(as, { ...pick, instead: { as }, done: true })
  const skip = () => {
    if (withWays) return say('unknown')
    if (busy || isTooSoon()) return
    change({ ...draft, picks: { ...draft.picks, [q.id]: { ...pick, instead: { as: 'unknown' } } } })
    send('unknown', { messageId, skipped: true })
  }

  const { n, more } = props.stand(at)
  return (
    <div
      ref={root}
      className="chat-one-question flex min-w-0 flex-col gap-3"
      onKeyDownCapture={() => void (isByKeys.current = true)}
      onPointerDownCapture={() => void (isByKeys.current = false)}
      data-one-question={q.id}
      data-one-question-at={at + 1}
    >
      {!isPlan && <CourseLine n={n} more={more} locale={locale} />}
      <QuestionBody id={id} q={q} pick={pick} isLocked={busy} isAsking={isAsking} locale={locale} titleRef={title} onPick={choose} onTake={take} />
      {isAsking && props.ask ? (
        <AskHere
          place={`question.ask.${messageId}.${q.id}`}
          ask={props.ask}
          isBusy={busy}
          sendLabel={isLast ? t('specs.agent.chat.course.askSend') : undefined}
          onAsk={(personId, note) => goOn('ask', { ...pick, instead: { as: 'ask', personId, ...(note ? { text: note } : {}) }, done: true })}
          onCancel={() => {
            setIsAsking(false)
            requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[data-course-ask]')?.focus())
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2" data-course-actions="">
          <PrimaryButton className={BUTTON} disabled={busy || chosenOf(q, pick) === null || isTooLong(pick)} aria-busy={(busy && pressed === 'take') || undefined} onClick={take} data-course-take="" data-questions-submit="">
            {busy && pressed === 'take' && <Turning />}
            {t(chosenOf(q, pick) === OWN ? 'specs.agent.chat.course.takeOwn' : 'specs.agent.chat.course.take')}
          </PrimaryButton>
          {withWays && props.ask && (
            <SecondaryButton className={BUTTON} disabled={busy} onClick={() => setIsAsking(true)} data-course-ask="">
              {t('specs.agent.chat.course.ask')}
            </SecondaryButton>
          )}
          {withWays && (
            <SecondaryButton className={BUTTON} disabled={busy} onClick={() => say('decide')} data-course-decide="">
              {busy && pressed === 'decide' && <Turning />}
              {t('specs.agent.chat.course.decide')}
            </SecondaryButton>
          )}
          <span className="ms-auto flex flex-wrap items-center gap-x-3 gap-y-2">
            {at > 0 && (
              <button type="button" className={QUIET} disabled={busy} onClick={() => show({ ...draft, at: at - 1 })} data-course-back="">
                {t('specs.agent.chat.course.back')}
              </button>
            )}
            <button type="button" className={QUIET} disabled={busy} onClick={skip} data-course-skip="">
              {t('specs.agent.chat.course.skip')}
            </button>
            {withWays && (
              <button type="button" className={QUIET} disabled={busy || isTooLong(pick)} onClick={() => send('enough', courseAnswers(messageId, questions, draft, true))} data-course-enough="">
                {t('specs.agent.chat.course.enough')}
              </button>
            )}
          </span>
          <span role="status" className="sr-only">
            {busy && pressed ? t('specs.agent.chat.sending') : ''}
          </span>
        </div>
      )}
    </div>
  )
}

const Turning = () => <LoaderCircle aria-hidden="true" className="me-1.5 size-3.5 shrink-0 motion-safe:animate-spin" />

/** "Question 3, about 4 more", with a bar where the agent says how many it still has. */
function CourseLine({ n, more, locale }: { n: number; more: number | null; locale: string }) {
  const { t } = useTranslation()
  const number = formatNumber(n, { locale })
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-course-stand={n} {...(more === null ? {} : { 'data-course-more': more })}>
      <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-label-sm text-muted-foreground">
        <span className="font-semibold text-foreground/80">{t('specs.agent.chat.course.title')}</span>
        <span>{more === null ? t('specs.agent.chat.course.stand', { number }) : more === 0 ? t('specs.agent.chat.course.standLast', { number }) : t('specs.agent.chat.course.standMore', { number, count: more })}</span>
      </p>
      {more !== null && (
        <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-foreground/[0.07]">
          <span className="block h-full rounded-full bg-accent-solid motion-safe:transition-[width]" style={{ width: `${Math.round((100 * n) / (n + more))}%` }} />
        </span>
      )}
    </div>
  )
}

export interface QuestionBodyProps {
  id: string
  q: AgentChatQuestion
  pick: CoursePick
  isLocked: boolean
  /** A form for something else stands below: the keys are its own. */
  isAsking?: boolean
  locale: string
  titleRef?: RefObject<HTMLHeadingElement>
  onPick(pick: CoursePick): void
  onTake(): void
}

/** A question with its answers and the field, without buttons. */
export function QuestionBody({ id, q, pick, isLocked, isAsking = false, locale, titleRef, onPick, onTake }: QuestionBodyProps) {
  const { t } = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  useFieldSizingFallback(field, pick.text)
  const chosen = chosenOf(q, pick)
  const options = q.kind === 'choice' ? q.options : []
  const tooLong = isTooLong(pick)
  const choose = (choice: string) => onPick({ ...pick, choice })
  // what the person typed is what they mean, until they choose an answer again
  const type = (text: string) => onPick({ ...pick, text, choice: OWN })
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || isAsking) return
    const target = event.target as HTMLElement
    if (isField(target)) {
      if (event.key !== 'Enter' || event.shiftKey || event.altKey) return
      event.preventDefault()
      if (!isLocked && pick.text.trim() !== '') onTake()
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const option = /^[1-6]$/.test(event.key) ? options[Number(event.key) - 1] : undefined
    if (option) {
      event.preventDefault()
      if (isLocked) return
      choose(option.id)
      root.current?.querySelector<HTMLElement>(`[data-course-choice="${event.key}"] input`)?.focus()
    } else if (event.key === 'Enter' && !target.closest('button, a')) {
      event.preventDefault()
      if (!isLocked) onTake()
    }
  }
  const label = t(options.length > 0 ? 'specs.comments.walk.own.or' : 'specs.comments.walk.own.only')
  // a card of before has "Another answer" only where the agent offered it
  const takesWords = q.kind === 'text' || q.other
  return (
    <div ref={root} className="@container flex min-w-0 flex-col gap-3" onKeyDown={onKeyDown}>
      <div className="flex min-w-0 flex-col items-start gap-1">
        {q.topic && (
          <span className="max-w-full rounded-md border border-transparent bg-accent-solid/10 px-1.5 py-0.5 text-label-sm font-medium text-accent wrap-anywhere" data-course-topic="">
            {q.topic}
          </span>
        )}
        <h3 ref={titleRef} id={`${id}-question`} tabIndex={-1} className="rounded-sm text-label-lg font-semibold outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-course-question="">
          {q.text}
        </h3>
        {q.why && (
          <p className="text-label-sm text-muted-foreground wrap-anywhere" data-course-why="">
            {q.why}
          </p>
        )}
      </div>
      {options.length > 0 && (
        <div role="radiogroup" aria-labelledby={`${id}-question`} className="flex flex-col gap-2" data-course-choices="">
          {options.map((o, i) => (
            <ChoiceCard
              key={o.id}
              id={`${id}-${o.id}`}
              name={`${id}-${q.id}`}
              n={i + 1}
              title={o.label}
              pro={o.pro}
              con={o.con}
              from={o.from}
              recommended={q.kind === 'choice' && q.recommended === o.id ? t('specs.agent.chat.questions.recommended') : null}
              isBeside
              isChosen={chosen === o.id}
              isLocked={isLocked}
              onChoose={() => choose(o.id)}
              of="course"
              option={`${q.id}:${o.id}`}
            />
          ))}
        </div>
      )}
      {takesWords && (
        <div className="flex flex-col gap-1">
          <textarea
            ref={field}
            rows={1}
            enterKeyHint="send"
            value={pick.text}
            readOnly={isLocked}
            aria-label={label}
            placeholder={label}
            aria-invalid={tooLong || undefined}
            aria-describedby={tooLong ? `${id}-too-long` : undefined}
            onChange={(event) => type(event.target.value)}
            className={`field-sizing-content max-h-60 min-h-9 w-full rounded-lg border bg-background px-3 py-2 text-label-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11 ${tooLong ? 'border-destructive' : chosen === OWN ? 'border-accent' : 'border-[color:var(--border-control)]'}`}
            data-course-own=""
            data-keeps-itself=""
          />
          {tooLong && (
            <p id={`${id}-too-long`} className="text-label-sm text-destructive" data-course-too-long="">
              {t('specs.agent.chat.questions.tooLong', { max: formatNumber(AGENT_CHAT_LIMITS.answerChars, { locale }) })}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/** Who may know it: the form of the walk through a document, with the people of the project, who are read when it opens. */
function AskHere({ place, ask, isBusy, sendLabel, onAsk, onCancel }: { place: string; ask: AskPeople; isBusy: boolean; sendLabel: string | undefined; onAsk(personId: string, note: string): void; onCancel(): void }): ReactNode {
  const { mention, unread } = useCommentPeople(ask.client, ask.orgId, { projectId: ask.projectId }, 'ask')
  return (
    <AskSomebody
      place={place}
      people={mention}
      unread={unread}
      userId={ask.userId}
      isBusy={isBusy}
      onAsk={(person, note) => {
        onAsk(person.userId, note.trim())
        // what the server refuses stands where the chat says it
        return Promise.resolve(null)
      }}
      onCancel={onCancel}
      {...(sendLabel ? { sendLabel } : {})}
    />
  )
}
