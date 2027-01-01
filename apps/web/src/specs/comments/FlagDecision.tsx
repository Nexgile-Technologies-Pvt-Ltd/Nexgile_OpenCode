/**
 * SOU-2: deciding a flag, on its card and in the open thread. It says what the other place has, asks the question, and each answer is one
 * press: the one side, the other side, or that both are right, with the reason. Where nobody here knows, somebody else is asked. The same
 * difference in other places can be decided with the same press. It is ticked where they are about the same words, and taken away with one press.
 *
 * Once the words are others in the text, no answer fits them: the reason why the text stays, and asking somebody, are left.
 *
 * An answer that changes the text waits as a suggestion, or is in the text at once for whoever chose that; what the press did stands above the
 * list, with **Undo**.
 */
import { useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, Minus, Plus } from 'lucide-react'
import { FLAG_REASON_CHARS } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useUnsentText } from '../../studio/unsent'
import { documentPath } from '../agent/chat/answer-changes'
import { ShellLink } from '../components/parts'
import { SPECS_FIELD } from '../components/specs-styles'
import { langOf } from '../text-lang'
import { COMMENT_BUTTON } from './buttons'
import { answersOf, bothWords, isAskedAbove, isSameWords, keepsAt, saysOf, type Flagged } from './flags'
import type { MentionCandidate } from './model'
import { changeWords } from './OfferActions'
import type { Offers } from './useOffers'
import { AskSomebody } from './walk/AskSomebody'
import type { WalkChoice } from './walk/model'

/** What the other place says, and what was written for now. The open thread of a review's flag has the first in its comment. */
export function FlagWords({ finding, isShort = false }: { finding: Flagged; isShort?: boolean }) {
  const { t } = useTranslation()
  const { wrote } = finding.flag
  const says = isShort ? saysOf(finding) : finding.flag.says
  if (!says && !wrote) return null
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm wrap-anywhere" data-flag-words="">
      {says && (
        <p lang={langOf(says)} dir="auto" data-flag-says="">
          {says}
        </p>
      )}
      {wrote && !isShort && (
        <p className="text-foreground/80" lang={langOf(wrote)} dir="auto" data-flag-wrote="">
          {t('specs.comments.flags.wrote', { text: wrote })}
        </p>
      )}
    </div>
  )
}

export interface FlagDecisionProps {
  finding: Flagged
  /** "Contradicts, 1 of 2", for who hears the buttons of several one after the other. */
  name: string
  offers: Offers
  /** Each answer says what it changes and what speaks for it; a card has only the buttons. */
  isWhole: boolean
  /** Resolves it with the reason, where the agent gave no answer that keeps the text. Absent for who may not. */
  onStays?: ((reason: string) => Promise<string | null>) | undefined
  /** Absent for who may not write comments, or where nobody can be asked. */
  asking?: { people: readonly MentionCandidate[]; onAsk(person: MentionCandidate, note: string): Promise<string | null> } | undefined
}

export function FlagDecision({ finding, name, offers, isWhole, onStays, asking }: FlagDecisionProps) {
  const { t } = useTranslation()
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<'stays' | 'ask' | null>(null)
  const [isAsking, setIsAsking] = useState(false)
  const [isAlso, setIsAlso] = useState(() => isSameWords(finding))
  const { flag } = finding
  // the answers were written for words that are others now; a flag without answers has none that could be old
  const isOld = flag.question !== null && offers.isOld(finding, { side: 'here' })
  const answers = isOld ? [] : answersOf(finding)
  const isBusy = offers.isBusy(finding)
  const keeps = isOld ? -1 : keepsAt(finding)
  const mayDecide = offers.maySuggest && finding.suggestion?.status !== 'pending'
  const decide = (n: number, reason?: string) => {
    const answer = answers[n]
    if (isBusy || !answer || !flag.question) return Promise.resolve([] as readonly string[])
    return offers.onDecide(finding, name, { madeAt: flag.question.madeAt, n, isKept: answer.change === null, side: answer.change?.side ?? 'here', reason, also: isAlso ? flag.alsoOn.map((one) => one.threadId) : [] })
  }
  const close = (what: 'stays' | 'ask') => {
    setOpen(null)
    focusSoon(() => box.current?.querySelector<HTMLElement>(`[data-flag-open="${what}"]`))
  }
  const mayStay = mayDecide && (keeps >= 0 || onStays !== undefined)
  const isRead = isWhole && !offers.maySuggest && answers.length > 0
  if (!mayDecide && !asking && !isRead) return null
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-2" data-flag-decision={finding.id}>
      {isWhole && flag.question && !isAskedAbove(finding) && (
        <p className="text-label-sm font-medium wrap-anywhere" lang={langOf(flag.question.text)} dir="auto" data-flag-question="">
          {flag.question.text}
        </p>
      )}
      {mayDecide && isOld && (
        <p className="text-label-sm text-foreground/80" data-flag-old="">
          {t('specs.comments.flags.old')}
        </p>
      )}
      {mayDecide && answers.length > 0 && (
        <div role="group" aria-label={t('specs.comments.kinds.of', { action: t('specs.comments.flags.answers'), name })} className={isWhole ? 'flex flex-col gap-1.5' : 'flex flex-wrap gap-1.5'} aria-busy={isBusy || undefined} data-flag-answers="">
          {answers.map((answer, n) =>
            // the words of the other place are others now
            answer.change && offers.isOld(finding, answer.change) ? null : <Answer key={`${flag.question!.madeAt}:${n}`} id={`${id}-${n}`} answer={answer} name={name} isWhole={isWhole} isBusy={isBusy} onTake={() => void decide(n)} />,
          )}
        </div>
      )}
      {isRead && (
        <div className="flex flex-col gap-0.5 text-label-sm" data-flag-to-read="">
          <p id={`${id}-read`}>{t('specs.comments.flags.answers')}</p>
          <ul aria-labelledby={`${id}-read`} className="ms-4 list-disc">
            {answers.map((answer, n) => (
              <li key={n} className="wrap-anywhere" dir="auto">
                {answer.title}
              </li>
            ))}
          </ul>
        </div>
      )}
      {mayDecide && answers.length > 0 && flag.alsoOn.length > 0 && <AlsoOn finding={finding} isAlso={isAlso} isBusy={isBusy} onAlso={setIsAlso} />}
      {(mayStay || asking) && (
        <div className="flex flex-wrap gap-1.5">
          {mayStay && (
            <SecondaryButton className={COMMENT_BUTTON} disabled={isBusy} aria-expanded={open === 'stays'} aria-label={t('specs.comments.kinds.of', { action: t(bothWords(finding.kind)), name })} onClick={() => setOpen(open === 'stays' ? null : 'stays')} data-flag-open="stays">
              {t(bothWords(finding.kind))}
            </SecondaryButton>
          )}
          {asking && (
            <SecondaryButton className={COMMENT_BUTTON} disabled={isBusy} aria-expanded={open === 'ask'} aria-label={t('specs.comments.kinds.of', { action: t('specs.comments.walk.ask.action'), name })} onClick={() => setOpen(open === 'ask' ? null : 'ask')} data-flag-open="ask">
              {t('specs.comments.walk.ask.action')}
            </SecondaryButton>
          )}
        </div>
      )}
      {open === 'stays' && mayStay && (
        <StaysForm
          id={finding.id}
          name={`${t(bothWords(finding.kind))} ${name}`}
          onClose={() => close('stays')}
          onReason={async (reason) => {
            if (keeps < 0) return onStays!(reason)
            await decide(keeps, reason)
            return null
          }}
        />
      )}
      {open === 'ask' && asking && (
        <AskSomebody
          place={`comment.ask.${finding.id}`}
          sendLabel={t('specs.comments.flags.ask')}
          people={asking.people}
          userId={offers.userId}
          isBusy={isAsking}
          onCancel={() => close('ask')}
          onAsk={async (person, note) => {
            setIsAsking(true)
            const problem = await asking.onAsk(person, note)
            setIsAsking(false)
            if (!problem) close('ask')
            return problem
          }}
        />
      )}
    </div>
  )
}

/** One answer, which one press takes. */
function Answer({ id, answer, name, isWhole, isBusy, onTake }: { id: string; answer: WalkChoice; name: string; isWhole: boolean; isBusy: boolean; onTake(): void }) {
  const { t } = useTranslation()
  const { title, pro, con, change, isRecommended } = answer
  const what = change ? (change.side === 'there' && change.place ? t('specs.comments.walk.inOther', { name: change.place.name, what: changeWords(change, t) }) : changeWords(change, t)) : t('specs.comments.walk.keep')
  const Press = isRecommended ? PrimaryButton : SecondaryButton
  const button = (
    <Press
      className={`${COMMENT_BUTTON} h-auto min-h-7 w-fit max-w-full min-w-0 py-1 text-start wrap-anywhere`}
      disabled={isBusy}
      aria-label={t('specs.comments.kinds.of', { action: title, name })}
      aria-describedby={`${id}-what`}
      title={what}
      onClick={onTake}
      data-flag-answer={change ? change.side : 'keep'}
      data-flag-recommended={isRecommended ? '' : undefined}
    >
      {isBusy && isRecommended && <LoaderCircle aria-hidden="true" className="me-1.5 size-3.5 shrink-0 motion-safe:animate-spin" />}
      <span dir="auto">{title}</span>
    </Press>
  )
  if (!isWhole)
    return (
      <>
        {button}
        <span id={`${id}-what`} className="sr-only">
          {what}
        </span>
      </>
    )
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border p-2 text-label-sm" data-flag-choice="">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {button}
        {isRecommended && <span className="text-accent">{t('specs.comments.walk.recommended')}</span>}
      </span>
      <span id={`${id}-what`} className="text-foreground/80 wrap-anywhere">
        {what}
      </span>
      {pro && <Side icon="pro" text={pro} />}
      {con && <Side icon="con" text={con} />}
    </div>
  )
}

function Side({ icon, text }: { icon: 'pro' | 'con'; text: string }) {
  const { t } = useTranslation()
  const Icon = icon === 'pro' ? Plus : Minus
  return (
    <span className={`flex items-start gap-1 ${icon === 'pro' ? 'text-success' : 'text-destructive'}`}>
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">
        <span className="sr-only">{t(icon === 'pro' ? 'specs.comments.walk.pro' : 'specs.comments.walk.con')} </span>
        {text}
      </span>
    </span>
  )
}

/** So many of the other places are named. */
const NAMED = 3

/** The other places, on this page or another one, where the same difference stands. */
function AlsoOn({ finding, isAlso, isBusy, onAlso }: { finding: Flagged; isAlso: boolean; isBusy: boolean; onAlso(isAlso: boolean): void }) {
  const { t } = useTranslation()
  const { alsoOn } = finding.flag
  const org = typeof window === 'undefined' ? undefined : /^\/o\/([^/]+)\//.exec(window.location.pathname)?.[1]
  const more = alsoOn.length - NAMED
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-label-sm" data-flag-also={alsoOn.length}>
      <label className="flex w-fit items-start gap-2 pointer-coarse:min-h-11 pointer-coarse:items-center">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent-solid" checked={isAlso} disabled={isBusy} onChange={(event) => onAlso(event.target.checked)} data-flag-also-choice="" />
        {t('specs.comments.flags.also', { count: alsoOn.length })}
      </label>
      <ul className="ms-6 flex flex-col gap-0.5 text-foreground/80">
        {alsoOn.slice(0, NAMED).map((page) => {
          const href = org ? documentPath({ documentId: page.documentId, specSlug: page.specSlug, kind: page.kind as Parameters<typeof documentPath>[0]['kind'], name: page.docName ?? '' }, { orgSlug: decodeURIComponent(org), projectKey: page.projectKey }) : null
          const words = page.documentId === finding.documentId ? t('specs.comments.flags.alsoHere', { quote: page.quote }) : page.quote ? t('specs.comments.flags.alsoThere', { name: page.name, quote: page.quote }) : page.name
          return (
            <li key={page.threadId} className="min-w-0 wrap-anywhere">
              {href ? (
                <ShellLink href={`${href}?thread=${page.threadId}`} className="inline-flex min-h-6 items-center rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11">
                  <span dir="auto">{words}</span>
                </ShellLink>
              ) : (
                <span dir="auto">{words}</span>
              )}
            </li>
          )
        })}
        {more > 0 && <li>{t('specs.comments.kinds.more', { count: more })}</li>}
      </ul>
    </div>
  )
}

/** "Both are right, because …": the reason stays with the decision. */
function StaysForm({ id: findingId, name, onClose, onReason }: { id: string; name: string; onClose(): void; onReason(reason: string): Promise<string | null> }) {
  const { t } = useTranslation()
  const id = useId()
  const [reason, setReason] = useUnsentText(`comment.stays.${findingId}`)
  const close = () => {
    setReason('')
    onClose()
  }
  const [problem, setProblem] = useState<string | null>(null)
  const [isSending, setIsSending] = useState(false)
  const isUnderWay = useRef(false)
  const send = async (event: FormEvent) => {
    event.preventDefault()
    const words = reason.trim()
    if (isUnderWay.current) return
    if (words === '') return setProblem('specs.comments.kinds.reasonMissing')
    isUnderWay.current = true
    setIsSending(true)
    setProblem(null)
    const failed = await onReason(words)
    isUnderWay.current = false
    setIsSending(false)
    if (failed) setProblem(failed)
    else setReason('')
  }
  return (
    <form
      onSubmit={(event) => void send(event)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}
      aria-label={name}
      aria-busy={isSending}
      className="flex flex-col gap-1.5"
      data-flag-stays=""
    >
      <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">
        {t('specs.comments.flags.because')}
      </label>
      <input
        id={`${id}-reason`}
        type="text"
        autoFocus
        maxLength={FLAG_REASON_CHARS}
        value={reason}
        readOnly={isSending}
        onChange={(event) => setReason(event.target.value)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        className={`${SPECS_FIELD} pointer-coarse:h-11`}
        autoComplete="off"
      />
      {problem && (
        <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive" data-flag-stays-problem={problem}>
          {t(problem)}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        <PrimaryButton type="submit" className={COMMENT_BUTTON} disabled={isSending} data-flag-stays-send="">
          {t(isSending ? 'specs.comments.kinds.sending' : 'specs.comments.flags.keep')}
        </PrimaryButton>
        <SecondaryButton className={COMMENT_BUTTON} disabled={isSending} onClick={close}>
          {t('specs.comments.kinds.cancel')}
        </SecondaryButton>
      </div>
    </form>
  )
}
