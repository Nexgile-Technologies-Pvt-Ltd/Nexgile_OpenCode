/**
 * GRN-2's Questions card under an answer of Ask the agent: the agent asked the person for decisions (`ask_questions`)
 * and ended its turn. While the card is the chat's last message it takes answers: a group of radio buttons per
 * multiple-choice question (the option the agent recommends is marked, in words too), a box for another answer when
 * the question offers one, a box per free-text question, a note, **Submit answers** and **Skip all**. GRN-3.1: a
 * question the agent asked with `preselect` opens with its recommended option chosen and marked **Default** (the
 * card then says the defaults are chosen), so Submit keeps every default the person leaves as it is. Once answered it
 * shows the answers read-only; a card a later message closed shows its questions, unanswered.
 *
 * DPH-8: the card also shows what the agent took from pictures and notes (`taken/TakenLists.tsx`), above its questions: a person leaves lines
 * out and adds others, and **Write the criteria** sends both with the answers. A question that nobody answers stays open then.
 *
 * EAS-2: with `course` (Specs in full depth) the open card shows one question at a time (`OneQuestion.tsx`). A card whose defaults are all
 * chosen stays one form, because there is nothing to go through.
 * A card with the lists of what was taken from pictures stays one form too: its questions are about its lines.
 *
 * Every control has its label (a question's legend names its group), so the card works by keyboard and with a screen
 * reader; the logic is in `questions.ts`.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { AGENT_CHAT_LIMITS, type AgentChatMessage, type AgentChatQuestion } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { holdsTooLong, linesLeft, newTakenDraft, picturesToKeep, takenAnswer, withTyped, type TakenDraft } from '../../taken/model'
import { TakenLists, type TakenListsProps } from '../../taken/TakenLists'
import { InsteadLine, type PointHref } from './AnswerWords'
import { unsentWords, type CourseDraft, type wentOnWith } from './course'
import { OneQuestion, type OneQuestionProps } from './OneQuestion'
import { answeredLine, checkDraft, initialDraft, isPreselected, OTHER, pickOf, skippedAnswers, submittedAnswers, type CardAnswers, type CardDraft, type CardStanding, type QuestionPick } from './questions'

export interface QuestionsCardProps {
  message: Pick<AgentChatMessage, 'id'>
  questions: readonly AgentChatQuestion[]
  standing: CardStanding
  /** A request of a button of the chat is on its way. */
  busy: boolean
  locale: string
  onAnswer(answers: CardAnswers): void
  /** DPH-8: what the agent took, and whether the person may keep its pictures in Knowledge. */
  taken?: (Pick<TakenListsProps, 'lists' | 'orgId' | 'chatId'> & { mayKeep: boolean }) | undefined
  /** EAS-2: one question at a time; absent in the chats that show a card at once. */
  course?: CardCourse | undefined
}

export interface CardCourse extends Pick<OneQuestionProps, 'stand' | 'isPlan' | 'ask'> {
  pointHref: PointHref
  /** What the person sent instead of answers. */
  closedBy: ReturnType<typeof wentOnWith>
}

const BOX_BASE = 'min-h-12 rounded-md border bg-background px-2 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'
const BOX = `${BOX_BASE} w-full`
/** The box for another answer, indented under its options: the card's width less the indent (GRN-3.1's hand test found `w-full` with the indent overflowing the card). */
const OTHER_BOX = `${BOX_BASE} ml-6 w-[calc(100%-1.5rem)]`
const RECOMMENDED = 'ml-1.5 inline-flex shrink-0 items-center rounded-full border border-info px-1.5 text-label-sm text-info'

export function QuestionsCard(props: QuestionsCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const titleId = `${id}-title`
  const count = props.questions.length
  const state = props.standing.kind
  const { course, taken } = props
  const card = useRef<HTMLElement>(null)
  /** One question that is behind the person: the question and the answer say what it is. */
  const isAlone = course !== undefined && taken === undefined && state === 'answered' && count === 1
  const isOneByOne = course !== undefined && taken === undefined && state === 'open' && !props.questions.every(isPreselected)
  // the buttons go with the answer: the focus stays in the card, from where the next question takes it
  const wasOneByOne = useRef(isOneByOne)
  /** What was chosen and typed here while the card was open. */
  const [typed, setTyped] = useState<CourseDraft | null>(null)
  useEffect(() => {
    if (wasOneByOne.current && !isOneByOne && isFocusLost()) card.current?.focus({ preventScroll: true })
    wasOneByOne.current = isOneByOne
  }, [isOneByOne])
  if (isOneByOne)
    return (
      <section ref={card} className="@container flex min-w-0 flex-col rounded-xl border border-border bg-raised p-3.5" aria-label={t('specs.agent.chat.questions.title', { count })} data-chat-questions={props.message.id} data-questions-state={state}>
        <OneQuestion messageId={props.message.id} questions={props.questions} stand={course.stand} isPlan={course.isPlan} ask={course.ask} busy={props.busy} locale={props.locale} onAnswer={props.onAnswer} onDraft={setTyped} />
      </section>
    )
  const unsent = typed === null || state === 'open' ? [] : unsentWords(props.questions, typed, props.standing.kind === 'answered' ? props.standing.answers.answers : [])
  return (
    <section
      ref={card}
      {...(course ? { tabIndex: -1 } : {})}
      className={`flex min-w-0 flex-col gap-2 rounded-md border p-2 outline-none ${state === 'open' ? 'border-info' : 'border-border'}`}
      aria-labelledby={titleId}
      data-chat-questions={props.message.id}
      data-questions-state={state}
      data-questions-taken={taken ? '' : undefined}
    >
      <h3 id={titleId} className={isAlone ? 'sr-only' : 'text-label-sm font-semibold'}>
        {taken ? t(state === 'open' ? 'specs.taken.card.open' : 'specs.taken.card.closed') : state === 'answered' ? t('specs.agent.chat.questions.answeredTitle') : t('specs.agent.chat.questions.title', { count })}
      </h3>
      {props.standing.kind === 'open' ? (
        <OpenCard {...props} ids={{ id }} />
      ) : props.standing.kind === 'answered' ? (
        <>
          {taken && <TakenLists {...taken} draft={null} answer={props.standing.answers.skipped ? null : (props.standing.answers.taken ?? null)} />}
          <AnsweredCard questions={props.questions} answers={props.standing.answers} isChanged={props.standing.changed === true} isAlone={isAlone} hasLists={taken !== undefined} pointHref={course?.pointHref} />
        </>
      ) : (
        <>
          {taken && <TakenLists {...taken} draft={null} />}
          <ClosedCard questions={props.questions} hasLists={taken !== undefined} by={course?.closedBy} />
        </>
      )}
      {unsent.length > 0 && (
        <div role="status" className="flex min-w-0 flex-col gap-1 border-t border-border pt-2 text-label-sm" data-questions-unsent="">
          <p className="font-medium">{t('specs.agent.chat.course.unsent')}</p>
          {unsent.map((words, i) => (
            <p key={i} className="whitespace-pre-wrap wrap-anywhere" data-typed-words="">
              {words}
            </p>
          ))}
        </div>
      )}
    </section>
  )
}

/** A question's text, numbered as the agent reads it. */
const numbered = (i: number, q: AgentChatQuestion) => `${i + 1}. ${q.text}`

function OpenCard({ questions, busy, locale, onAnswer, message, ids, taken }: QuestionsCardProps & { ids: { id: string } }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<CardDraft>(() => initialDraft(questions))
  const [lists, setLists] = useState<TakenDraft>(newTakenDraft)
  const check = checkDraft(questions, draft)
  const typed = taken ? withTyped(taken.lists, lists) : lists
  const canSubmit = taken ? check.tooLong.size === 0 && !check.noteTooLong && !holdsTooLong(taken.lists, lists) && linesLeft(taken.lists, typed) > 0 : check.canSubmit
  const pictures = taken?.mayKeep ? picturesToKeep(taken.lists, typed) : 0
  const setPick = (questionId: string, patch: Partial<QuestionPick>) =>
    setDraft((d) => ({ ...d, picks: { ...d.picks, [questionId]: { ...pickOf(d, questionId), ...patch } } }))
  const max = formatNumber(AGENT_CHAT_LIMITS.answerChars, { locale })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!busy && canSubmit) onAnswer({ ...submittedAnswers({ id: message.id, questions }, draft), ...(taken ? { taken: takenAnswer(taken.lists, lists, taken.mayKeep) } : {}) })
  }
  const noteId = `${ids.id}-note`
  const noteHintId = `${ids.id}-note-hint`
  return (
    <form className="flex min-w-0 flex-col gap-3" onSubmit={submit} data-questions-form="">
      <p className="text-label-sm text-foreground/70">
        {t(taken ? 'specs.taken.card.intro' : 'specs.agent.chat.questions.intro')}
      </p>
      {taken && <TakenLists {...taken} busy={busy} draft={lists} onDraft={setLists} />}
      {taken && questions.length > 0 && <h4 className="text-label-sm font-semibold">{t('specs.agent.chat.questions.title', { count: questions.length })}</h4>}
      {questions.some(isPreselected) && (
        <p className="text-label-sm text-foreground/70" data-questions-defaults="">
          {t('specs.agent.chat.questions.defaultsChosen')}
        </p>
      )}
      {questions.map((q, i) => {
        const pick = pickOf(draft, q.id)
        const tooLong = check.tooLong.has(q.id)
        const qid = `${ids.id}-${q.id}`
        const tooLongNote = tooLong ? (
          <p id={`${qid}-error`} className="text-label-sm text-destructive" data-question-too-long={q.id}>
            {t('specs.agent.chat.questions.tooLong', { max })}
          </p>
        ) : null
        if (q.kind === 'text') {
          return (
            <div key={q.id} className="flex min-w-0 flex-col gap-1" data-question={q.id} data-question-kind="text">
              <label htmlFor={`${qid}-text`} className="break-words text-label-sm font-medium">
                {numbered(i, q)}
              </label>
              <textarea
                id={`${qid}-text`}
                rows={2}
                value={pick.text}
                disabled={busy}
                onChange={(e) => setPick(q.id, { text: e.target.value })}
                aria-invalid={tooLong || undefined}
                aria-describedby={tooLong ? `${qid}-error` : undefined}
                className={`${BOX} ${tooLong ? 'border-destructive' : 'border-border'}`}
                data-question-text={q.id}
              />
              {tooLongNote}
            </div>
          )
        }
        return (
          <fieldset key={q.id} className="flex min-w-0 flex-col gap-1" data-question={q.id} data-question-kind="choice">
            <legend className="mb-1 break-words text-label-sm font-medium">{numbered(i, q)}</legend>
            {q.options.map((o) => (
              <label key={o.id} className="flex min-w-0 items-start gap-2 text-label-sm" data-question-option={`${q.id}:${o.id}`}>
                <input type="radio" name={qid} value={o.id} checked={pick.choice === o.id} disabled={busy} onChange={() => setPick(q.id, { choice: o.id })} className="mt-0.5 shrink-0" />
                <span className="min-w-0 break-words">
                  {o.label}
                  {q.recommended === o.id && ' '}
                  {q.recommended === o.id && (
                    <span className={RECOMMENDED} data-question-recommended={`${q.id}:${o.id}`} data-question-default={isPreselected(q) ? `${q.id}:${o.id}` : undefined}>
                      {isPreselected(q) ? t('specs.agent.chat.questions.default') : t('specs.agent.chat.questions.recommended')}
                    </span>
                  )}
                </span>
              </label>
            ))}
            {q.other && (
              <>
                <label className="flex min-w-0 items-start gap-2 text-label-sm" data-question-option={`${q.id}:${OTHER}`}>
                  <input type="radio" name={qid} value={OTHER} checked={pick.choice === OTHER} disabled={busy} onChange={() => setPick(q.id, { choice: OTHER })} className="mt-0.5 shrink-0" />
                  <span>{t('specs.agent.chat.questions.other')}</span>
                </label>
                {pick.choice === OTHER && (
                  <>
                    <textarea
                      rows={2}
                      value={pick.text}
                      disabled={busy}
                      onChange={(e) => setPick(q.id, { text: e.target.value })}
                      aria-label={t('specs.agent.chat.questions.otherLabel', { number: i + 1 })}
                      aria-invalid={tooLong || undefined}
                      aria-describedby={tooLong ? `${qid}-error` : undefined}
                      className={`${OTHER_BOX} ${tooLong ? 'border-destructive' : 'border-border'}`}
                      data-question-other-text={q.id}
                    />
                    {tooLongNote}
                  </>
                )}
              </>
            )}
          </fieldset>
        )
      })}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={noteId} className="text-label-sm font-medium">
          {t('specs.agent.chat.questions.note')}
        </label>
        <textarea
          id={noteId}
          rows={2}
          value={draft.note}
          disabled={busy}
          onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
          aria-invalid={check.noteTooLong || undefined}
          aria-describedby={check.noteTooLong ? noteHintId : undefined}
          className={`${BOX} ${check.noteTooLong ? 'border-destructive' : 'border-border'}`}
          data-questions-note=""
        />
        {check.noteTooLong && (
          <p id={noteHintId} className="text-label-sm text-destructive" data-questions-note-too-long="">
            {t('specs.agent.chat.questions.tooLong', { max: formatNumber(AGENT_CHAT_LIMITS.noteChars, { locale }) })}
          </p>
        )}
      </div>
      {pictures > 0 && (
        <label className="flex min-h-6 min-w-0 items-start gap-2 text-label-sm" data-taken-keep="">
          <input type="checkbox" checked={lists.keep} disabled={busy} onChange={(e) => setLists((d) => ({ ...d, keep: e.target.checked }))} className="mt-0.5 shrink-0" />
          <span className="min-w-0">{t('specs.taken.card.keep', { count: pictures })}</span>
        </label>
      )}
      {!taken && check.answered === 0 && !draft.note.trim() && (
        <p className="text-label-sm text-foreground/65" data-questions-nothing="">
          {t('specs.agent.chat.questions.nothingYet')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton type="submit" className="h-7 px-2 text-label-sm" disabled={busy || !canSubmit} data-questions-submit="">
          {busy ? t('specs.agent.chat.sending') : t(taken ? 'specs.taken.card.write' : 'specs.agent.chat.questions.submit')}
        </PrimaryButton>
        <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy || !check.canSkip} onClick={() => onAnswer(skippedAnswers(message, draft))} data-questions-skip="">
          {t(taken ? 'specs.taken.card.skip' : 'specs.agent.chat.questions.skip')}
        </SecondaryButton>
      </div>
    </form>
  )
}

function AnsweredCard({ questions, answers, isChanged, isAlone, hasLists, pointHref }: { questions: readonly AgentChatQuestion[]; answers: Extract<CardStanding, { kind: 'answered' }>['answers']; isChanged: boolean; isAlone: boolean; hasLists: boolean; pointHref: PointHref | undefined }) {
  const { t } = useTranslation()
  return (
    <>
      {answers.skipped && (
        <p className="text-label-sm text-foreground/70" data-questions-skipped="">
          {t(hasLists ? 'specs.taken.card.skipped' : 'specs.agent.chat.questions.skipped')}
        </p>
      )}
      <ol className="flex min-w-0 flex-col gap-1.5">
        {questions.map((q, i) => {
          const line = answeredLine(q, answers)
          return (
            <li key={q.id} className="flex min-w-0 flex-col" data-question={q.id} data-question-answer={line.kind}>
              <span className="break-words text-label-sm font-medium">{isAlone ? q.text : numbered(i, q)}</span>
              <span className={`whitespace-pre-wrap break-words text-label-sm ${line.kind === 'none' ? 'text-foreground/65' : ''}`}>
                {line.kind === 'option' ? (
                  <>
                    {t('specs.agent.chat.questions.yourAnswer', { answer: line.label })}
                    {line.recommended && ' '}
                    {line.recommended && <span className={RECOMMENDED}>{line.preselected ? t('specs.agent.chat.questions.default') : t('specs.agent.chat.questions.recommended')}</span>}
                  </>
                ) : line.kind === 'other' ? (
                  t('specs.agent.chat.questions.yourOtherAnswer', { answer: line.text })
                ) : line.kind === 'text' ? (
                  t('specs.agent.chat.questions.yourAnswer', { answer: line.text })
                ) : line.kind === 'none' ? (
                  t('specs.agent.chat.questions.notAnswered')
                ) : (
                  <InsteadLine line={line} pointHref={pointHref} />
                )}
              </span>
            </li>
          )
        })}
      </ol>
      {isChanged && (
        <p className="text-label-sm text-foreground/70" data-questions-changed="">
          {t('specs.agent.chat.course.changed')}
        </p>
      )}
      {answers.note && (
        <p className="whitespace-pre-wrap break-words text-label-sm" data-questions-sent-note="">
          {t('specs.agent.chat.questions.yourNote', { note: answers.note })}
        </p>
      )}
    </>
  )
}

function ClosedCard({ questions, hasLists, by }: { questions: readonly AgentChatQuestion[]; hasLists: boolean; by: ReturnType<typeof wentOnWith> }) {
  const { t } = useTranslation()
  return (
    <>
      <p className="text-label-sm text-foreground/70" data-questions-closed="">
        {t(by === 'message' ? 'specs.agent.chat.course.closedByMessage' : by === 'change' ? 'specs.agent.chat.course.closedByChange' : hasLists ? 'specs.taken.card.notAnswered' : 'specs.agent.chat.questions.closed')}
      </p>
      <ol className="flex min-w-0 flex-col gap-1.5">
        {questions.map((q, i) => (
          <li key={q.id} className="flex min-w-0 flex-col" data-question={q.id}>
            <span className="break-words text-label-sm font-medium">{numbered(i, q)}</span>
            {q.kind === 'choice' && (
              <ul className="list-disc pl-5 text-label-sm text-foreground/70">
                {q.options.map((o) => (
                  <li key={o.id} className="break-words">
                    {o.label}
                    {q.recommended === o.id && ' '}
                    {q.recommended === o.id && <span className={RECOMMENDED}>{isPreselected(q) ? t('specs.agent.chat.questions.default') : t('specs.agent.chat.questions.recommended')}</span>}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </>
  )
}
