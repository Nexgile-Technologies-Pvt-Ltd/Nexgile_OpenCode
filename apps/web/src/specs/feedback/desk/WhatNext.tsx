/**
 * "What should happen?" (FDB-2): what the theme is, in the agent's sentence, and four answers of which one is given with one press.
 * The one the agent would take is marked and never pressed. Afterwards the box says who decided what, when and why, and the
 * question can be opened again.
 *
 * - Pressing twice does it once: until the server answered, no answer can be pressed.
 * - Somebody decided meanwhile: the box shows what they decided and says so. Nothing of theirs is undone.
 * - **Not now** asks for the reason and the day first. **Fix it now** goes on in the page, which shows what Cowork costs.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, Sparkles } from 'lucide-react'
import { THEME_ANSWER_LIMITS, type GiveThemeAnswerInput, type ThemeAnswerGiven, type ThemeDetail, type ThemeVerdictAnswerKind } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { relativeTime } from '../../../cloud/agents/relative-time'
import { formatDateTime } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { useFlag } from '../../../shell/flags'
import { useOptionalCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../components/parts'
import { SPECS_AREA, SPECS_CONTROL, SPECS_FIELD, SPECS_LINK_ACTION } from '../../components/specs-styles'
import { specPath, workItemPath } from '../../paths'
import type { FeedbackProblem } from '../model'
import { FeedbackProblemNotice } from '../parts'
import { answersOf, answerWords, decisionWords, LOOK_PROBLEM_KEYS, monthAhead, suggestedOf, verdictKey, type Words } from './model'

/** An answer as the box gives it: what the page showed when it was pressed goes with it. */
export type AnswerInput = GiveThemeAnswerInput

export interface WhatNextProps {
  orgSlug: string
  projectKey: string
  theme: ThemeDetail
  canTriage: boolean
  now: number
  /** The answer that is on its way. */
  giving: ThemeVerdictAnswerKind | null
  problem: FeedbackProblem | null
  /** Somebody else decided while the page was open. */
  wasDecided: boolean
  /** Asking the agent to look again is on its way. */
  isAsking: boolean
  onAnswer(input: AnswerInput): void
  onAsk(): void
  /** Lets Cowork build the item of the decision: the page shows what it costs first. */
  onStart(itemKey: string): void
  /** The item that a run was started for here: it is in the backlog until the run begins. */
  startedKey?: string | null
  /** Says since when it is live, for who may: what is left once the item is done. */
  onMark?: (() => void) | undefined
}

const CHIP_KEYS: Readonly<Record<'pending' | 'decided' | 'looked', string>> = {
  pending: 'specs.feedback.desk.chip.pending',
  decided: 'specs.feedback.desk.chip.decided',
  looked: 'specs.feedback.desk.chip.looked',
}

const LOOK: Readonly<Record<'suggested' | 'plain', string>> = {
  suggested: 'border-accent/50 bg-accent-tint hover:bg-accent-tint-strong',
  plain: 'border-border bg-background hover:bg-fill-hover',
}

/** What the agent says it is, or why it says nothing. */
function Verdict({ theme, canTriage, isAsking, onAsk }: Pick<WhatNextProps, 'theme' | 'canTriage' | 'isAsking' | 'onAsk'>) {
  const { t } = useTranslation()
  const { verdict, pending, problem } = theme.look
  const usesAi = useFlag('cloud.ai', useOptionalCurrentOrg()?.orgId ?? null)
  // nobody waits for an agent's opinion where there is none
  if (!usesAi && !verdict) return null
  const ask = usesAi && canTriage && theme.status !== 'archived' && !pending && (
    <button type="button" className={`${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} disabled={isAsking} aria-busy={isAsking || undefined} onClick={onAsk} data-desk-ask="">{t(verdict || problem ? 'specs.feedback.desk.look.again' : 'specs.feedback.desk.look.ask')}</button>
  )
  return (
    <div className="flex max-w-4xl min-w-0 flex-col gap-1 text-label">
      {verdict ? (
        <p className="wrap-anywhere" data-desk-verdict={verdict.verdict}><strong className="font-semibold">{t(verdictKey(verdict))}:</strong> <span dir="auto">{verdict.sentence}</span></p>
      ) : (
        <p data-desk-verdict="none">{pending ? t('specs.feedback.desk.look.pending') : problem ? t(LOOK_PROBLEM_KEYS[problem]) : t('specs.feedback.desk.look.none')} {ask}</p>
      )}
      {verdict?.question && <p className="wrap-anywhere" data-desk-verdict-question="">{t('specs.feedback.desk.look.question')} <span dir="auto">{verdict.question}</span></p>}
      {verdict && problem && !pending && <p className="text-label-sm text-secondary" data-desk-look-problem={problem}>{t(LOOK_PROBLEM_KEYS[problem])} {ask}</p>}
    </div>
  )
}

interface NotNowWords {
  reason: string
  day: string
}

/** Why not now, and until when. What is half written stays in `written`: a colleague who decides first closes the question, and it can be opened again. */
function NotNowForm({ id, isGiving, now, written, onGive, onCancel }: { id: string; isGiving: boolean; now: number; written: { current: NotNowWords | null }; onGive(reason: string, day: string): void; onCancel(): void }) {
  const { t } = useTranslation()
  const [reason, setReason] = useState(written.current?.reason ?? '')
  const [day, setDay] = useState(() => written.current?.day ?? monthAhead(now))
  useEffect(() => {
    written.current = { reason, day }
  }, [written, reason, day])
  const [wasSent, setWasSent] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const dayField = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])
  const dayAhead = (days: number) => new Date(now + days * 86_400_000).toISOString().slice(0, 10)
  const [min, max] = [dayAhead(1), dayAhead(THEME_ANSWER_LIMITS.lookAgainDays)]
  const reasonProblem = wasSent && !reason.trim() ? t('specs.feedback.desk.notNow.reasonNeeded') : null
  const dayProblem = wasSent && !(day >= min && day <= max) ? t('specs.feedback.desk.notNow.dayWrong') : null
  return (
    <form
      id={id}
      noValidate
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-sunken p-3"
      onSubmit={(event) => {
        event.preventDefault()
        setWasSent(true)
        if (!reason.trim()) return field.current?.focus()
        if (!(day >= min && day <= max)) return dayField.current?.focus()
        onGive(reason.trim(), day)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || isGiving) return
        event.stopPropagation()
        onCancel()
      }}
      data-desk-not-now=""
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">{t('specs.feedback.desk.notNow.reason')}</label>
        <textarea ref={field} id={`${id}-reason`} rows={2} maxLength={THEME_ANSWER_LIMITS.reasonChars} value={reason} disabled={isGiving} onChange={(event) => setReason(event.target.value)} aria-invalid={reasonProblem ? true : undefined} aria-describedby={reasonProblem ? `${id}-reason-problem` : undefined} className={SPECS_AREA} data-desk-reason="" />
        {reasonProblem && <p id={`${id}-reason-problem`} className="text-label-sm text-destructive">{reasonProblem}</p>}
      </div>
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-day`} className="text-label-sm font-medium">{t('specs.feedback.desk.notNow.day')}</label>
          <input ref={dayField} type="date" id={`${id}-day`} value={day} min={min} max={max} disabled={isGiving} onChange={(event) => setDay(event.target.value)} aria-invalid={dayProblem ? true : undefined} aria-describedby={dayProblem ? `${id}-day-problem` : undefined} className={`${SPECS_FIELD} max-w-48`} data-desk-day="" />
          {dayProblem && <p id={`${id}-day-problem`} className="text-label-sm text-destructive">{dayProblem}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <SecondaryButton type="button" className={`${SPECS_CONTROL} text-label-sm`} disabled={isGiving} onClick={onCancel}>{t('specs.feedback.desk.notNow.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" className={`${SPECS_CONTROL} gap-2 text-label-sm`} disabled={isGiving} aria-busy={isGiving || undefined} data-desk-not-now-give="">
            {isGiving && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
            {t('specs.feedback.desk.notNow.give')}
          </PrimaryButton>
        </div>
      </div>
    </form>
  )
}

/** A decision in a sentence that leads to what came of it. */
export function DecisionLine({ given, orgSlug, projectKey }: { given: ThemeAnswerGiven; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  const words: Words = decisionWords(given)
  const { workItem, spec } = given
  const to = workItem ? { href: workItemPath(orgSlug, workItem.key.slice(0, workItem.key.lastIndexOf('-')) || projectKey, workItem.key), label: t('specs.feedback.desk.decision.openItem', { key: workItem.key }) } : spec ? { href: specPath(orgSlug, projectKey, spec.slug), label: t('specs.feedback.desk.decision.openSpec') } : null
  return (
    <>
      <span className="font-semibold wrap-anywhere" dir="auto">{t(words.key, words.values)}</span>
      {to && <> <ShellLink href={to.href} className="rounded-sm whitespace-nowrap underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-desk-made="">{to.label}</ShellLink></>}
    </>
  )
}

export const personWords = (given: Pick<ThemeAnswerGiven, 'decidedBy'>, t: (key: string) => string): string => given.decidedBy?.name || t(given.decidedBy ? 'specs.feedback.desk.decision.unnamed' : 'specs.feedback.desk.decision.gonePerson')

export function WhatNext(props: WhatNextProps) {
  const { orgSlug, projectKey, theme, canTriage, now, giving, problem, wasDecided, isAsking, onAnswer, onAsk, onStart, startedKey, onMark } = props
  const { t, i18n } = useTranslation()
  const id = useId()
  const { current } = theme.next
  // which answer the question was opened again for; another decision closes it
  const [openedAgain, setOpenedAgain] = useState<string | null>(null)
  const [isNotNow, setIsNotNow] = useState(false)
  const written = useRef<NotNowWords | null>(null)
  const decided = useRef<HTMLParagraphElement>(null)
  const question = useRef<HTMLHeadingElement>(null)
  const isArchived = theme.status === 'archived'
  const asks = !isArchived && canTriage && (current === null || openedAgain === current.id)
  const suggested = suggestedOf(theme)
  const { verdict, pending } = theme.look
  const seen = current?.id ?? null

  // the buttons that were pressed are gone after a decision: the focus goes to what was decided
  const before = useRef(seen)
  useEffect(() => {
    if (before.current === seen) return
    before.current = seen
    if (current?.answer === 'not_now' && current.reason === written.current?.reason.trim()) written.current = null
    setIsNotNow(false)
    setOpenedAgain(null)
    if (seen && isFocusLost()) decided.current?.focus({ preventScroll: true })
  }, [seen, current])

  const press = (answer: ThemeVerdictAnswerKind) => {
    if (giving) return
    if (answer === 'not_now') return setIsNotNow((is) => !is)
    setIsNotNow(false)
    if (answer === 'raise' && theme.next.workItem) onAnswer({ answer, workItemId: theme.next.workItem.id, seen })
    if (answer === 'fix' || answer === 'write') onAnswer({ answer, seen })
  }
  const chip = pending ? 'pending' : current && !asks ? 'decided' : verdict ? 'looked' : null
  const item = current?.answer === 'fix' && !current.asked && theme.next.fix === 'may' ? current.workItem : null
  const isStartable = item !== null && ['backlog', 'ready', 'blocked'].includes(item.status) && !(startedKey === item.key && item.status !== 'blocked')
  const isBuilt = current?.workItem?.status === 'done'
  // What the links alone say of the item that this decision made, the decision says itself. So it does what the agent says of the item that
  // is built for it, and as it stands now: "SHOP-2 repairs it and is not started yet" stood above "SHOP-2 is being built" (QAL-1)
  const ofDecision = current?.workItem && !asks ? current.workItem : null
  // The links call the item a gap or, when it is a bug, a bug; what the agent says of a bug is why it is one, and stays
  const ofLinks = verdict?.source === 'rule' && (verdict.verdict === 'known_gap' || verdict.verdict === 'bug')
  const saysNew = !(ofDecision && (ofLinks || (verdict?.verdict === 'known_gap' && current?.answer === 'fix' && verdict.restsOn.some((ref) => ref.kind === 'work_item' && ref.label === ofDecision.key))))

  return (
    <section aria-labelledby={`${id}-question`} className="flex min-w-0 flex-col gap-3 rounded-xl border-2 border-accent/60 bg-raised p-4" data-desk-question={current ? 'decided' : 'open'}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-question`} ref={question} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('specs.feedback.desk.question')}</h3>
        {chip && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-tint px-2.5 py-0.5 text-caption text-accent" title={verdict && chip === 'looked' ? formatDateTime(verdict.checkedAt) : undefined} data-desk-look={chip}>
            {chip === 'pending' ? <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" /> : chip === 'looked' && <Sparkles aria-hidden="true" className="size-3.5" />}
            {t(CHIP_KEYS[chip])}
          </span>
        )}
      </div>
      {saysNew && <Verdict theme={theme} canTriage={canTriage} isAsking={isAsking} onAsk={onAsk} />}

      <div aria-live="polite" className="flex min-w-0 flex-col gap-2 empty:hidden">
        {wasDecided && <Notice tone="info">{t(current ? 'specs.feedback.desk.meanwhile' : 'specs.feedback.desk.meanwhileOpen')}</Notice>}
        <FeedbackProblemNotice problem={problem} />
      </div>

      {current && (
        <div className="flex min-w-0 flex-col gap-1 rounded-lg bg-sunken p-3 text-label-sm" data-desk-decision={current.answer}>
          <p ref={decided} tabIndex={-1} className="outline-none"><DecisionLine given={current} orgSlug={orgSlug} projectKey={projectKey} /></p>
          {current.reason && <p className="whitespace-pre-wrap wrap-anywhere" dir="auto" data-desk-decision-reason="">{current.reason}</p>}
          <p className="text-secondary" data-desk-decision-by="">{t('specs.feedback.desk.decision.by', { name: personWords(current, t), when: relativeTime(current.decidedAt, now, i18n.language) ?? current.decidedAt })}</p>
          {canTriage && !isArchived && !asks && (
            <div className="flex flex-wrap gap-2 pt-1">
              {item && isStartable && <PrimaryButton className="min-h-9 text-label-sm pointer-coarse:min-h-11" onClick={() => onStart(item.key)} data-desk-start="">{t('specs.feedback.desk.decision.start')}</PrimaryButton>}
              {isBuilt && onMark && <PrimaryButton className="min-h-9 text-label-sm pointer-coarse:min-h-11" onClick={onMark} aria-describedby={`${id}-mark`} data-desk-mark-built="">{t('specs.feedback.desk.live.mark.title')}</PrimaryButton>}
              <SecondaryButton
                className="min-h-9 text-label-sm pointer-coarse:min-h-11"
                onClick={() => {
                  setOpenedAgain(current.id)
                  question.current?.focus({ preventScroll: true })
                }}
                data-desk-again=""
              >{t('specs.feedback.desk.decision.again')}</SecondaryButton>
            </div>
          )}
          {isBuilt && onMark && !asks && <p id={`${id}-mark`} className="text-secondary" data-desk-mark-first="">{t('specs.feedback.desk.live.mark.first')}</p>}
        </div>
      )}

      {asks && (
        <div role="group" aria-labelledby={`${id}-question`} aria-busy={giving !== null || undefined} className="grid min-w-0 gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(9.5rem, 100%), 1fr))' }} data-desk-answers="">
          {answersOf(theme).map((answer) => {
            const words = answerWords(answer, theme.next)
            const isSuggested = suggested === answer
            return (
              <button
                key={answer}
                type="button"
                // it stays where the focus is; a second press does nothing
                aria-disabled={giving !== null || undefined}
                aria-describedby={isSuggested ? `${id}-suggested` : undefined}
                {...(answer === 'not_now' ? { 'aria-expanded': isNotNow, 'aria-controls': `${id}-not-now` } : {})}
                onClick={() => press(answer)}
                className={`flex min-h-16 min-w-0 flex-col items-start gap-0.5 rounded-lg border p-3 text-start text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent aria-disabled:cursor-default ${giving && giving !== answer ? 'opacity-60' : ''} ${LOOK[isSuggested ? 'suggested' : 'plain']}`}
                data-desk-answer={answer}
                data-desk-suggested={isSuggested ? '' : undefined}
              >
                <span className="flex min-w-0 items-center gap-1.5 font-semibold wrap-anywhere">
                  {giving === answer && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
                  {t(words.title.key, words.title.values)}
                </span>
                <span className="text-secondary wrap-anywhere">{t(words.more.key, words.more.values)}</span>
              </button>
            )
          })}
          {suggested && <span id={`${id}-suggested`} className="hidden">{t('specs.feedback.desk.suggested')}</span>}
        </div>
      )}
      {giving && <p role="status" className="sr-only">{t('specs.pieces.waiting')}</p>}
      {asks && isNotNow && (
        <NotNowForm
          id={`${id}-not-now`}
          isGiving={giving === 'not_now'}
          now={now}
          written={written}
          onGive={(reason, lookAgainOn) => onAnswer({ answer: 'not_now', reason, lookAgainOn, seen })}
          onCancel={() => {
            written.current = null
            setIsNotNow(false)
            question.current?.focus({ preventScroll: true })
          }}
        />
      )}
      {asks && openedAgain && <SecondaryButton className="min-h-9 self-start text-label-sm" disabled={giving !== null} onClick={() => setOpenedAgain(null)} data-desk-keep="">{t('specs.feedback.desk.decision.keep')}</SecondaryButton>}
      {isArchived ? <p className="text-label-sm text-secondary" data-desk-archived="">{t(canTriage ? 'specs.feedback.desk.archived' : 'specs.feedback.desk.archivedRead')}</p> : !canTriage && !current && <p className="text-label-sm text-secondary" data-desk-read-only="">{t('specs.feedback.desk.readOnly')}</p>}
    </section>
  )
}
