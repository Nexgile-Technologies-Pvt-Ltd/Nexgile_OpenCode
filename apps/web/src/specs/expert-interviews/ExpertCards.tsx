/**
 * RUL-5: what the person who is asked sees, one thing at a time: a question with one sentence of context and an example,
 * then each sentence that was made of their answers, to be confirmed, corrected or refused. For people who know the work
 * and may never have seen Specs, also on a phone.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { EXPERT_INTERVIEW_LIMITS, FEATURE_RULE_LIMITS, type AnswerExpertQuestionBody, type DecideExpertStatementBody, type ExpertQuestion, type ExpertStatement } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { keepTyped, questionWords, typedFor, type Typed } from './model'

const CARD = `${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-6`
const AREA = 'w-full min-w-0 resize-y rounded-md border border-[color:var(--border-control)] bg-background px-3 py-2 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent'
const HEADING = 'min-w-0 rounded-sm text-xl leading-snug font-semibold wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent'

interface CardProps<Body> {
  busy: boolean
  /** Puts the focus on the heading when the card appears. */
  focus: boolean
  onSend(body: Body): void
}

function useHeadingFocus(focus: boolean) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focus) heading.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the card appears
  }, [])
  return heading
}

export interface QuestionCardProps extends CardProps<AnswerExpertQuestionBody> {
  question: ExpertQuestion
  /** Set when an answer that was given is changed. */
  before?: Typed | null
  /** The person comes back to it after the others; null when there is no other. */
  onLater: (() => void) | null
  /** Leaves the answer as it is; null while the question waits. */
  onKeep?: (() => void) | null
}

export function QuestionCard({ question, before = null, busy, focus, onSend, onLater, onKeep = null }: QuestionCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const heading = useHeadingFocus(focus)
  const field = useRef<HTMLTextAreaElement>(null)
  const who = useRef<HTMLInputElement>(null)
  const [answer, setAnswer] = useState<Typed>(() => {
    const kept = typedFor(question.id)
    return before && kept.option === null && kept.text === '' ? before : kept
  })
  const [asking, setAsking] = useState(false)
  const [knows, setKnows] = useState('')
  const [missing, setMissing] = useState(false)
  // an answer that was written elsewhere and pasted is never cut without a word
  const tooLong = answer.text.trim().length > EXPERT_INTERVIEW_LIMITS.answerChars
  const change = (next: Typed) => {
    setAnswer(next)
    keepTyped(question.id, next)
    setMissing(false)
  }
  useEffect(() => {
    if (asking) who.current?.focus()
  }, [asking])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (asking) return onSend({ answer: 'unknown', ...(knows.trim() ? { who: knows } : {}) })
    if (answer.option === null && answer.text.trim() === '') {
      setMissing(true)
      field.current?.focus()
      return
    }
    if (tooLong) return field.current?.focus()
    onSend({ answer: 'said', option: answer.option, text: answer.text })
  }
  const { options, context, example, feature, rule } = question
  return (
    <form className={CARD} onSubmit={submit} aria-labelledby={`${id}-question`} data-expert-question={question.id} data-expert-question-kind={question.kind}>
      {feature && <p className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere">{t('specs.expertInterviews.card.about')} <span className="font-medium text-foreground" dir="auto">{feature.title}</span></p>}
      <div className="flex min-w-0 flex-col gap-2 border-s-4 border-accent-solid ps-3 sm:ps-4">
        <h2 ref={heading} id={`${id}-question`} tabIndex={-1} className={HEADING} dir="auto">{questionWords(question, t)}</h2>
        {question.kind === 'last' && <p className="min-w-0 text-label-sm text-foreground/70">{t('specs.expertInterviews.lastHint')}</p>}
        {context && <p className="min-w-0 text-label-sm wrap-anywhere" dir="auto" data-expert-context="">{context}</p>}
        {example && <p className="min-w-0 text-label-sm wrap-anywhere" data-expert-example=""><span className="text-foreground/70">{t('specs.expertInterviews.card.example')}</span> <span dir="auto">{example}</span></p>}
        {rule && <p className="min-w-0 text-label-sm wrap-anywhere" data-expert-rule=""><span className="text-foreground/70">{t('specs.expertInterviews.card.rule')}</span> <span dir="auto">{rule.text}</span></p>}
      </div>
      {asking ? (
        <TextField ref={who} id={`${id}-who`} label={t('specs.expertInterviews.unknown.who')} hint={t('specs.expertInterviews.unknown.hint')} maxLength={EXPERT_INTERVIEW_LIMITS.whoChars} value={knows} disabled={busy} onChange={(event) => setKnows(event.target.value)} dir="auto" data-expert-who="" />
      ) : (
        <>
          {options.length > 0 && (
            <fieldset className="flex min-w-0 flex-col gap-1.5">
              <legend className="mb-1.5 text-label-sm font-medium">{t('specs.expertInterviews.card.choose')}</legend>
              {options.map((option) => (
                <label key={option} className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 rounded-md border border-border px-3 py-2 text-label has-[:checked]:border-accent has-[:checked]:bg-accent-tint">
                  <input type="radio" name={`${id}-option`} className="shrink-0" checked={answer.option === option} disabled={busy} onChange={() => change({ ...answer, option })} data-expert-option={option} />
                  <span className="min-w-0 wrap-anywhere" dir="auto">{option}</span>
                </label>
              ))}
              {answer.option !== null && <button type="button" className="w-fit rounded-sm py-1 text-label-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" disabled={busy} onClick={() => change({ ...answer, option: null })} data-expert-no-option="">{t('specs.expertInterviews.card.noOption')}</button>}
            </fieldset>
          )}
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-text`} className="text-label-sm font-medium">{t(options.length > 0 ? 'specs.expertInterviews.card.more' : 'specs.expertInterviews.card.answer')}</label>
            <textarea ref={field} id={`${id}-text`} rows={4} dir="auto" value={answer.text} disabled={busy} aria-invalid={missing || tooLong || undefined} aria-describedby={missing || tooLong ? `${id}-missing` : undefined} onChange={(event) => change({ ...answer, text: event.target.value })} className={AREA} data-expert-text="" />
            {(missing || tooLong) && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive" data-expert-missing="">{tooLong ? t('specs.questionSets.form.tooLong', { max: EXPERT_INTERVIEW_LIMITS.answerChars }) : t('specs.expertInterviews.card.missing')}</p>}
          </div>
        </>
      )}
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton type="submit" className="min-h-11" disabled={busy} aria-disabled={busy} data-expert-send="">{t(busy ? 'specs.expertInterviews.card.sending' : 'specs.expertInterviews.card.send')}</PrimaryButton>
        <SecondaryButton className="min-h-11" disabled={busy} onClick={() => setAsking(!asking)} aria-expanded={asking} data-expert-unknown="">{t(asking ? 'specs.expertInterviews.card.back' : 'specs.expertInterviews.unknown.button')}</SecondaryButton>
        {onLater && !asking && <SecondaryButton className="min-h-11" disabled={busy} onClick={onLater} data-expert-later="">{t('specs.expertInterviews.card.later')}</SecondaryButton>}
        {onKeep && !asking && <SecondaryButton className="min-h-11" disabled={busy} onClick={onKeep} data-expert-keep="">{t('specs.expertInterviews.card.keep')}</SecondaryButton>}
      </div>
    </form>
  )
}

export interface StatementCardProps extends CardProps<DecideExpertStatementBody> {
  statement: ExpertStatement
  /** The answer it was made of, in the person's own words. */
  said?: string | null
}

const SAID: Readonly<Record<ExpertStatement['what'], string>> = {
  new: 'specs.expertInterviews.statement.new',
  change: 'specs.expertInterviews.statement.change',
  same: 'specs.expertInterviews.statement.same',
  reason: 'specs.expertInterviews.statement.reason',
}

/** One sentence that was made of an answer, with what will become of it once the person says that it is right. */
export function StatementCard({ statement, said, busy, focus, onSend }: StatementCardProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const heading = useHeadingFocus(focus)
  const field = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const correcting = text !== null
  useEffect(() => {
    if (correcting) field.current?.focus()
  }, [correcting])
  const { what, rule, feature, added, readInCode } = statement
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (text === null) return onSend({ answer: 'right' })
    if (!/[\p{L}\p{N}]/u.test(text)) {
      setMissing(true)
      field.current?.focus()
      return
    }
    onSend({ answer: 'right', text })
  }
  const note = (name: string, children: ReactNode) => <p className="min-w-0 text-label-sm wrap-anywhere" data-statement-note={name}>{children}</p>
  return (
    <form className={CARD} onSubmit={submit} aria-labelledby={`${id}-text`} data-expert-statement={statement.id} data-expert-statement-what={what}>
      <div className="flex min-w-0 flex-col gap-1 text-label-sm text-foreground/70">
        <p id={`${id}-said`} className="font-medium text-foreground">{t(SAID[what])}</p>
        {feature && <p className="min-w-0 wrap-anywhere">{t('specs.expertInterviews.card.about')} <span dir="auto">{feature.title}</span></p>}
      </div>
      <h2 ref={heading} id={`${id}-text`} tabIndex={-1} aria-describedby={`${id}-said`} className={`${HEADING} border-s-4 border-accent-solid ps-3 sm:ps-4`} dir="auto" data-expert-statement-text="">{statement.text}</h2>
      {said && (
        <div className="min-w-0 text-label-sm" data-statement-note="said">
          <span className="text-foreground/70">{t('specs.expertInterviews.statement.said')}</span>
          <p className="line-clamp-6 min-w-0 whitespace-pre-line wrap-anywhere" dir="auto">{said}</p>
        </div>
      )}
      {rule && what === 'change' && note('instead', <><span className="text-foreground/70">{t('specs.expertInterviews.statement.instead')}</span> <span dir="auto">{rule.text}</span></>)}
      {rule && what === 'reason' && note('of', <><span className="text-foreground/70">{t('specs.expertInterviews.statement.of')}</span> <span dir="auto">{rule.text}</span></>)}
      {readInCode && what === 'change' && note('code', t('specs.expertInterviews.statement.code'))}
      {added.length > 0 && note('added', t('specs.expertInterviews.statement.added', { words: formatList(added, { locale: i18n.language || 'en' }) }))}
      {correcting && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-right`} className="text-label-sm font-medium">{t('specs.expertInterviews.statement.right')}</label>
          <textarea ref={field} id={`${id}-right`} rows={3} dir="auto" maxLength={FEATURE_RULE_LIMITS.ruleChars} value={text} disabled={busy} aria-invalid={missing || undefined} aria-describedby={missing ? `${id}-missing` : undefined} onChange={(event) => {
            setText(event.target.value)
            setMissing(false)
          }} className={AREA} data-statement-right="" />
          {missing && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive">{t('specs.expertInterviews.statement.empty')}</p>}
        </div>
      )}
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton type="submit" className="min-h-11" disabled={busy} aria-disabled={busy} data-statement-yes="">{t(correcting ? 'specs.expertInterviews.statement.send' : 'specs.expertInterviews.statement.yes')}</PrimaryButton>
        <SecondaryButton className="min-h-11" disabled={busy} onClick={() => {
          setText(correcting ? null : statement.text)
          setMissing(false)
        }} aria-expanded={correcting} data-statement-correct="">{t(correcting ? 'specs.expertInterviews.card.back' : 'specs.expertInterviews.statement.correct')}</SecondaryButton>
        {!correcting && <SecondaryButton className="min-h-11" disabled={busy} onClick={() => onSend({ answer: 'wrong' })} data-statement-no="">{t('specs.expertInterviews.statement.no')}</SecondaryButton>}
      </div>
    </form>
  )
}
