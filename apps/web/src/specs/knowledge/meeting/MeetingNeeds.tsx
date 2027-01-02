/**
 * SOU-4: what a decision needs besides its own statement, on its card: every criterion with its minute or "asked, not said", what nobody
 * in the meeting said as a question with possible answers, and a button that takes this one decision over with all of it.
 */
import { useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { AnswerMeetingQuestionBody, MeetingCriterion, MeetingPoint, MeetingQuestion } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { SecondaryButton, TextField } from '../../../pages/page-parts'
import { ShellLink } from '../../components/parts'
import { questionSetPath } from '../../paths'
import { LINK, MinuteButton, PROBLEMS, Said } from './card-parts'
import { outcomeWords, resultHref, titleOfPlace, type PageAddress } from './model'
import { bringsCriteria, canTakeCriterion, canTakeOver, changedWords, criteriaOf, criteriaToTake } from './needs'

const QUIET = 'text-label-sm text-foreground/70'
const SMALL = '!h-auto min-h-8 !px-2.5 !py-1 text-start text-label-sm !whitespace-normal wrap-anywhere'

export interface MeetingNeedsProps {
  point: MeetingPoint
  at: PageAddress
  me: string
  mayTake: boolean
  isBusy: boolean
  /** The question whose answer is on its way. */
  answering: string | null
  hasRecording: boolean
  onTick(id: string, ticked: boolean): void
  onShow(second: number): void
  onAnswer(question: string, body: AnswerMeetingQuestionBody): Promise<boolean>
  onTakeOver(): void
}

export function MeetingNeeds({ point, at, me, mayTake, isBusy, answering, hasRecording, onTick, onShow, onAnswer, onTakeOver }: MeetingNeedsProps) {
  const { t } = useTranslation()
  const criteria = criteriaOf(point)
  const goes = bringsCriteria(point)
  // a contradiction shows both sides above
  const hasOwn = point.kind !== 'against' && (point.text !== '' || point.kind === 'remove')
  const more = point.state === 'done' ? criteriaToTake(point).length : 0
  return (
    <>
      {(criteria.length > 0 || hasOwn) && (
        <ul aria-label={t('specs.knowledge.meeting.needs.criteria')} className="mt-1.5 flex min-w-0 flex-col border-t border-border" data-meeting-criteria={criteria.length}>
          {hasOwn && <li className={`border-b border-border py-1.5 wrap-anywhere last:border-b-0 ${mayTake && criteria.some(canTakeCriterion) ? 'ps-6' : ''}`} dir="auto" data-meeting-own=""><StatementWords says={point} /></li>}
          {criteria.map((c) => <Criterion key={c.id} criterion={c} point={point} at={at} me={me} mayTake={mayTake} isBusy={isBusy} goes={goes} hasRecording={hasRecording} onTick={(ticked) => onTick(c.id, ticked)} onShow={onShow} />)}
        </ul>
      )}
      {point.questions.length > 0 && (
        <ul aria-label={t('specs.knowledge.meeting.needs.questions')} className="mt-1.5 flex min-w-0 flex-col gap-2" data-meeting-questions={point.questions.length}>
          {point.questions.map((q) => <Question key={q.id} question={q} at={at} mayAnswer={mayTake && !criteria.some((c) => c.questionId === q.id && c.state !== 'open')} isBusy={isBusy} isOnItsWay={answering === q.id} onAnswer={(body) => onAnswer(q.id, body)} />)}
        </ul>
      )}
      {mayTake && canTakeOver(point) && (
        <SecondaryButton onClick={onTakeOver} disabled={isBusy} aria-label={t(more > 0 ? 'specs.knowledge.meeting.needs.takeMoreOf' : 'specs.knowledge.meeting.needs.takeOf', { what: point.short, count: more })} className={`mt-1.5 self-start ${SMALL}`} data-meeting-take="">
          {t(more > 0 ? 'specs.knowledge.meeting.needs.takeMore' : 'specs.knowledge.meeting.needs.take', { count: more })}
        </SecondaryButton>
      )}
    </>
  )
}

interface CriterionProps extends Pick<MeetingNeedsProps, 'point' | 'at' | 'me' | 'mayTake' | 'isBusy' | 'hasRecording' | 'onShow'> {
  criterion: MeetingCriterion
  /** Its decision goes with the next press, or went before. */
  goes: boolean
  onTick(ticked: boolean): void
}

function Criterion({ criterion: c, point, at, me, mayTake, isBusy, goes, hasRecording, onTick, onShow }: CriterionProps) {
  const { t } = useTranslation()
  const id = useId()
  const isTakeable = mayTake && canTakeCriterion(c)
  const isAsked = c.questionId !== null
  const isElsewhere = c.place !== null && !(c.place.type === 'page' && point.place?.type === 'page' && c.place.documentId === point.place.documentId)
  const outcome = c.state === 'done' ? t(DONE[c.result?.status ?? 'gone'] ?? 'specs.knowledge.meeting.needs.done.pending') : outcomeWords(t, c, me)
  const href = c.state === 'done' ? resultHref(at, { result: c.result, place: c.place ?? point.place }) : null
  return (
    <li className="flex min-w-0 items-start gap-2 border-b border-border py-1.5 last:border-b-0" data-meeting-criterion={c.id} data-meeting-criterion-kind={c.kind} data-meeting-criterion-state={c.state} data-meeting-problem={c.problem ?? undefined}>
      {isTakeable && <input id={`${id}-tick`} type="checkbox" checked={c.ticked && goes} disabled={isBusy || !goes} onChange={(event) => onTick(event.target.checked)} aria-labelledby={`${id}-text`} className="mt-1 size-4 shrink-0 accent-accent-solid" data-meeting-criterion-tick="" />}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label id={`${id}-text`} htmlFor={isTakeable ? `${id}-tick` : undefined} className="wrap-anywhere" dir="auto" data-meeting-criterion-text="">
          <StatementWords says={c} />
        </label>
        {isElsewhere && <p className={`${QUIET} wrap-anywhere`} dir="auto">{t('specs.knowledge.meeting.needs.on', { page: titleOfPlace(c.place!) })}</p>}
        {outcome !== null && <p className={`${QUIET} wrap-anywhere`} data-meeting-outcome="">{outcome} {href !== null && <ShellLink href={href} aria-describedby={`${id}-text`} className={LINK} data-meeting-result={c.result!.type}>{t('specs.knowledge.meeting.open')}</ShellLink>}</p>}
        {c.problem !== null && c.state !== 'done' && <p className="text-label-sm text-destructive wrap-anywhere" data-meeting-why="">{t(PROBLEMS[c.problem])}</p>}
        {c.second === null && !isAsked && (
          <details className="text-label-sm">
            <summary aria-describedby={`${id}-text`} className="min-h-6 w-fit cursor-pointer rounded-sm py-0.5 text-foreground/70 outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.knowledge.meeting.words')}</summary>
            <Said point={c} />
          </details>
        )}
      </div>
      {isAsked ? <span className={`max-w-20 shrink-0 text-end ${QUIET}`} data-meeting-asked="">{t('specs.knowledge.meeting.needs.asked')}</span> : c.second !== null && <MinuteButton second={c.second} hasRecording={hasRecording} onShow={onShow} words={c.quote} />}
    </li>
  )
}

const DONE: Partial<Record<NonNullable<MeetingCriterion['result']>['status'], string>> = {
  pending: 'specs.knowledge.meeting.needs.done.pending',
  accepted: 'specs.knowledge.meeting.needs.done.accepted',
  rejected: 'specs.knowledge.meeting.needs.done.rejected',
  gone: 'specs.knowledge.meeting.needs.done.gone',
}

/** A new sentence, the words that change in one that is there, or one that goes. */
function StatementWords({ says: c }: { says: Pick<MeetingPoint, 'kind' | 'was' | 'text' | 'place'> }) {
  const { t } = useTranslation()
  const at = c.place?.type === 'page' ? c.place.at : null
  if ((c.kind !== 'change' && c.kind !== 'remove') || c.was === null) return <>{c.text}</>
  const isRemoved = c.kind === 'remove'
  const words = isRemoved ? { before: '', was: c.was, now: '', after: '' } : changedWords(c.was, c.text)
  return (
    <>
      <span className="text-foreground/70">{t(isRemoved ? 'specs.knowledge.meeting.needs.goes' : at === null ? 'specs.knowledge.meeting.needs.changesAny' : 'specs.knowledge.meeting.needs.changes', { at })}</span> {words.before}
      {words.was !== '' && <><span className="sr-only"> {t('specs.suggestions.panel.before')} </span><del className="text-foreground/70 decoration-2">{words.was}</del>{words.now !== '' && ' '}</>}
      {words.now !== '' && <><span className="sr-only"> {t('specs.suggestions.panel.after')} </span><ins className="rounded-sm bg-accent-tint underline decoration-2 underline-offset-2">{words.now}</ins></>}
      {words.after}
    </>
  )
}

interface QuestionProps {
  question: MeetingQuestion
  at: PageAddress
  /** Its answer can be given or changed: the criterion of it was not taken over yet. */
  mayAnswer: boolean
  isBusy: boolean
  isOnItsWay: boolean
  onAnswer(body: AnswerMeetingQuestionBody): Promise<boolean>
}

/** What nobody said. An answer makes a criterion, which goes with its decision. */
function Question({ question: q, at, mayAnswer, isBusy, isOnItsWay, onAnswer }: QuestionProps) {
  const { t } = useTranslation()
  const id = useId()
  const box = useRef<HTMLLIElement>(null)
  const other = useRef<HTMLButtonElement>(null)
  const [words, setWords] = useState<string | null>(null)
  const [isMissing, setMissing] = useState(false)
  /** What the answer was when this person began to write one. Once they heard of another, it is the one that stands on the card. */
  const [seen, setSeen] = useState<{ answer: string | null } | null>(null)
  const isSettled = q.state === 'answered' || q.state === 'skipped'
  const send = async (body: AnswerMeetingQuestionBody) => {
    // what was typed stays until the server has it
    const isSaved = await onAnswer({ ...body, was: seen ?? { answer: q.answer } })
    setSeen(null)
    if (!isSaved) return
    setWords(null)
    focusSoon(() => box.current, { preventScroll: true })
  }
  const sendWords = (event: FormEvent) => {
    event.preventDefault()
    const said = (words ?? '').replace(/\s+/g, ' ').trim()
    setMissing(said === '')
    if (said === '') focusSoon(() => document.getElementById(`${id}-words`))
    else void send({ answer: 'other', words: said })
  }
  const close = () => {
    setWords(null)
    setSeen(null)
    setMissing(false)
    // what opened the form is gone when somebody else has answered meanwhile
    focusSoon(() => other.current ?? box.current)
  }
  return (
    <li ref={box} tabIndex={-1} aria-labelledby={`${id}-question`} aria-busy={isOnItsWay || undefined} className={`flex min-w-0 flex-col gap-1.5 rounded-lg border px-2.5 py-2 outline-none focus-visible:ring-2 focus-visible:ring-accent ${isSettled ? 'border-border' : 'border-info/50'}`} data-meeting-question={q.id} data-meeting-question-state={q.state}>
      <p id={`${id}-question`} className="font-medium wrap-anywhere" dir="auto">{q.text}</p>
      {q.state === 'answered' && <p className="wrap-anywhere" data-meeting-answer=""><span dir="auto">{q.answer}</span> <span className={QUIET}>{t('specs.knowledge.meeting.needs.answeredBy', { name: q.answeredBy?.name ?? t('specs.knowledge.meeting.somebody') })}</span></p>}
      {q.state === 'skipped' && <p className={QUIET}>{t('specs.knowledge.meeting.needs.skipped')}</p>}
      {q.state === 'open' && <p className={QUIET}>{t('specs.knowledge.meeting.needs.nobody')}</p>}
      {q.state === 'sent' && <p className={QUIET}>{t('specs.knowledge.meeting.needs.sent')} {q.setId !== null && <ShellLink href={questionSetPath(at.orgSlug, at.projectKey, q.setId)} aria-describedby={`${id}-question`} className={LINK} data-meeting-question-set="">{t('specs.knowledge.meeting.needs.openSet')}</ShellLink>}</p>}
      {mayAnswer && isSettled && <SecondaryButton onClick={() => void send({ answer: 'none' })} disabled={isBusy} aria-label={t('specs.knowledge.meeting.needs.reopenOf', { question: q.text })} className={`self-start ${SMALL}`} data-meeting-reopen="">{t('specs.knowledge.meeting.needs.reopen')}</SecondaryButton>}
      {mayAnswer && !isSettled && (
        <div role="group" aria-labelledby={`${id}-question`} className="flex min-w-0 flex-wrap gap-1.5">
          {q.answers.map((a, choice) => (
            <SecondaryButton key={a.answer} onClick={() => void send({ answer: 'chosen', choice })} disabled={isBusy} title={a.text} className={SMALL} data-meeting-choice={choice}><span dir="auto">{a.answer}</span></SecondaryButton>
          ))}
          <SecondaryButton ref={other} onClick={() => (words === null ? (setWords(''), setSeen({ answer: q.answer }), focusSoon(() => document.getElementById(`${id}-words`))) : close())} disabled={isBusy} aria-expanded={words !== null} className={SMALL} data-meeting-other="">{t('specs.knowledge.meeting.needs.other')}</SecondaryButton>
          <SecondaryButton onClick={() => void send({ answer: 'skip' })} disabled={isBusy} className={SMALL} data-meeting-skip="">{t('specs.knowledge.meeting.needs.skip')}</SecondaryButton>
        </div>
      )}
      {mayAnswer && words !== null && (
        <form
          aria-labelledby={`${id}-question`}
          onSubmit={sendWords}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
            event.stopPropagation()
            close()
          }}
          className="flex min-w-0 flex-col gap-1.5"
          data-meeting-own-words=""
        >
          <TextField id={`${id}-words`} label={t('specs.knowledge.meeting.needs.yourAnswer')} value={words} maxLength={500} autoComplete="off" readOnly={isBusy} onChange={(event) => (setWords(event.target.value), setMissing(false))} error={isMissing ? t('specs.knowledge.meeting.needs.missing') : null} />
          <SecondaryButton type="submit" disabled={isBusy} className={`self-start ${SMALL}`} data-meeting-use-words="">{t('specs.knowledge.meeting.needs.use')}</SecondaryButton>
        </form>
      )}
    </li>
  )
}
