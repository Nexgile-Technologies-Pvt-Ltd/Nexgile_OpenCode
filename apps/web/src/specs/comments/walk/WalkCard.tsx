/**
 * RVW-5: one question of the walk: where it stands in the text, what has to be decided, two or three answers with what speaks for and against
 * each, the one that the agent would take, and a field for own words. The answer that is chosen shows in the text at once, and nothing is
 * written before **Take … and go on** is pressed.
 *
 * The number keys choose an answer and Enter goes on, anywhere in the card but in a field, where Ctrl+Enter (Cmd+Enter on macOS) does. A
 * finding that the agent wrote no answers for has the changes that it offers itself, and the field.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, Minus, Plus } from 'lucide-react'
import { REVIEW_WALK_LIMITS, type ReviewWalkQuestion, type SpecComment } from '@nexgile/platform-client'
import type { SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { useFieldSizingFallback } from '@/hooks/useFieldSizingFallback'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { KindChip } from '../../components/KindChip'
import { shownText } from '../../editor/shown-text'
import { COMMENT_BUTTON } from '../buttons'
import { OtherPlace } from '../FindingCards'
import type { Finding } from '../kinds'
import { commentAuthor, type MentionCandidate } from '../model'
import { changeWords } from '../OfferActions'
import { anchorWords } from '../other-place'
import type { AnswerPreview } from '../store'
import { AskSomebody } from './AskSomebody'
import { askedIn, choicesOf, ownChangeOf, type WalkChoice } from './model'

/** What is taken: one of the answers, or own words and where they go. */
export type WalkPick = { choice: WalkChoice } | { own: { text: string; change: 'insert' | 'replace' } }

export interface WalkCardProps {
  finding: Finding
  /** What the comment says, each paragraph in one line, and the last answer under it, as plain text. */
  words: string
  reply: Pick<SpecComment, 'authorUserId' | 'authorName' | 'source' | 'sourceRef'> & { text: string } | null
  question: ReviewWalkQuestion | null
  place: SourceAnchor | null
  /** The passage is not in the text any more: an answer is a comment then. */
  isGone: boolean
  /** The words that the answers were written for are others now. */
  isOld: boolean
  hasSheet: boolean
  /** The document is approved: an answer waits. */
  isApproved: boolean
  /** Why there are no answers of the agent: it still writes them, it wrote none, or a sentence of what went wrong. */
  missing: 'writing' | 'none' | { sentence: string; /** What the provider of the agent's AI connection said about it. */ trouble?: ReactNode } | null
  draft: string
  busy: 'answer' | 'other' | null
  people: readonly MentionCandidate[]
  userId: string
  onDraft(text: string): void
  onPreview(preview: Omit<AnswerPreview, 'threadId'>): void
  onTake(pick: WalkPick): void
  onSkip(): void
  onAsk(person: MentionCandidate, note: string): Promise<string | null>
  onStop(): void
  onWriteAgain(): void
}

type Chosen = number | 'own' | null

/** Own words as they go into the text: behind a passage, a sentence begins with a space. The service does the same. */
export const ownText = (text: string, change: 'insert' | 'replace'): string => (change === 'insert' && /^[\p{L}\p{N}("'„“«]/u.test(text.trim()) ? ` ${text.trim()}` : text.trim())

const isField = (target: HTMLElement) => target.closest('textarea, select, input:not([type="radio"])') !== null

export function WalkCard(props: WalkCardProps) {
  const { finding, question, isGone, isOld, missing, draft, busy, onPreview } = props
  const { t } = useTranslation()
  const id = useId()
  const card = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  useFieldSizingFallback(field, draft)
  const isLocked = busy !== null
  const choices = isOld || isGone ? [] : choicesOf(finding, question)
  const recommended = choices.findIndex((one) => one.isRecommended)
  // what the person chose, for the question that they saw; until then what they typed, or the one that the agent would take
  const key = `${finding.id}:${question?.madeAt ?? ''}:${choices.length}`
  const [picked, setPicked] = useState<{ key: string; value: Chosen } | null>(null)
  const fallback: Chosen = draft.trim() ? 'own' : recommended === -1 ? null : recommended
  const chosen: Chosen = picked?.key === key ? (picked.value === 'own' && !draft.trim() ? (recommended === -1 ? null : recommended) : picked.value) : fallback
  const [where, setWhere] = useState<{ id: string; change: 'insert' | 'replace' } | null>(null)
  const ownChange = where?.id === finding.id ? where.change : ownChangeOf(finding.kind)
  const [askedAt, setAskedAt] = useState<string | null>(null)
  const isAsking = askedAt === finding.id
  const canPlace = !isGone && finding.anchor.type === 'range'
  const choose = (value: Chosen) => setPicked({ key, value })

  const choice = typeof chosen === 'number' ? (choices[chosen] ?? null) : null
  const own = chosen === 'own' ? draft.trim() : ''
  const canTake = choice !== null || own !== ''
  const preview = choice ? (choice.change?.side === 'here' ? choice.change.offer : null) : own && canPlace ? { change: ownChange, text: ownText(own, ownChange) } : null
  const anchor = question?.anchor ?? null
  useEffect(() => {
    onPreview({ anchor, change: preview && { change: preview.change, text: preview.text }, isOwn: own !== '' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by what is drawn, not by the object of each drawing
  }, [finding.id, anchor, preview?.change, preview?.text, own !== ''])

  const take = () => {
    if (isLocked || !canTake) return
    props.onTake(choice ? { choice } : { own: { text: own, change: ownChange } })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || isAsking) return
    const target = event.target as HTMLElement
    if (isField(target)) {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
      event.preventDefault()
      take()
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const n = /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : -1
    if (choices[n]) {
      event.preventDefault()
      if (isLocked) return
      choose(n)
      card.current?.querySelector<HTMLElement>(`[data-walk-choice="${n + 1}"] input`)?.focus()
    } else if (event.key === 'Enter' && !target.closest('button, a')) {
      event.preventDefault()
      take()
    }
  }
  const said = askedIn(props.words)
  const title = question?.question ?? (said.question || t('specs.comments.thread.deleted'))
  return (
    <div ref={card} role="group" tabIndex={-1} aria-labelledby={`${id}-question`} className="flex min-w-0 flex-col gap-3 outline-none" onKeyDown={onKeyDown} data-walk-card={finding.id}>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-muted-foreground" data-walk-place="">
          <KindChip kind={finding.kind} />
          <span className="min-w-0 wrap-anywhere">
            {props.place && !isGone ? anchorWords(props.place.id, props.place.text) : t(isGone ? 'specs.comments.kinds.gone' : finding.anchor.type === 'document' ? 'specs.comments.panel.onDocument' : 'specs.comments.kinds.inText')} <OtherPlace finding={finding} hasSheet={props.hasSheet} />
          </span>
        </p>
        <h3 id={`${id}-question`} tabIndex={-1} className="rounded-sm text-label-lg font-semibold outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-walk-question="">
          {title}
        </h3>
        {question?.why && <p className="text-label-sm text-muted-foreground wrap-anywhere">{question.why}</p>}
        {!question && said.more && (
          <p className="text-label-sm whitespace-pre-line wrap-anywhere" data-walk-more="">
            {said.more}
          </p>
        )}
        {finding.anchor.type === 'range' && (
          <p className="line-clamp-2 border-s-2 border-border ps-2 text-label-sm text-muted-foreground italic wrap-anywhere" data-walk-passage="">
            {shownText(finding.anchor.quote.exact, t)}
          </p>
        )}
        {props.reply && (
          <p className="line-clamp-4 text-label-sm wrap-anywhere" data-walk-reply="">
            <span className="font-medium">{commentAuthor(props.reply, t)}:</span> {props.reply.text}
          </p>
        )}
      </div>
      {isOld && (
        <div className="flex flex-col items-start gap-1.5" data-walk-old="">
          <p className="text-label-sm">{t('specs.comments.walk.old')}</p>
          <SecondaryButton className={COMMENT_BUTTON} disabled={isLocked} onClick={props.onWriteAgain} data-walk-write-again="">
            {t('specs.comments.offers.again.action')}
          </SecondaryButton>
        </div>
      )}
      {!question && missing && <NoAnswers missing={missing} isLocked={isLocked} onWriteAgain={props.onWriteAgain} />}
      {choices.length > 0 && (
        <div role="radiogroup" aria-labelledby={`${id}-question`} className="flex flex-col gap-2" data-walk-choices="">
          {choices.map((one, i) => (
            <Choice key={`${key}:${i}`} id={`${id}-${i}`} name={id} n={i + 1} choice={one} isChosen={chosen === i} isLocked={isLocked} onChoose={() => choose(i)} />
          ))}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <textarea
          ref={field}
          rows={1}
          value={draft}
          readOnly={isLocked}
          maxLength={REVIEW_WALK_LIMITS.ownChars}
          aria-label={t(choices.length > 0 ? 'specs.comments.walk.own.or' : 'specs.comments.walk.own.only')}
          placeholder={t(choices.length > 0 ? 'specs.comments.walk.own.or' : 'specs.comments.walk.own.only')}
          onChange={(event) => {
            props.onDraft(event.target.value)
            choose('own')
          }}
          onFocus={() => draft.trim() && choose('own')}
          className={`field-sizing-content max-h-48 min-h-9 w-full rounded-lg border bg-background px-3 py-2 text-label-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11 ${chosen === 'own' ? 'border-accent-solid' : 'border-[color:var(--border-control)]'}`}
          data-walk-own=""
          data-keeps-itself="page"
        />
        {chosen === 'own' && canPlace && (
          <div role="radiogroup" aria-label={t('specs.comments.walk.own.where')} className="flex flex-wrap gap-x-4 gap-y-1 text-label-sm" data-walk-own-where="">
            {(['insert', 'replace'] as const).map((change) => (
              <label key={change} className="flex items-center gap-1.5 pointer-coarse:min-h-11">
                <input type="radio" name={`${id}-where`} className="accent-accent-solid" checked={ownChange === change} disabled={isLocked} onChange={() => setWhere({ id: finding.id, change })} data-walk-own-change={change} />
                {t(change === 'insert' ? 'specs.comments.walk.own.insert' : 'specs.comments.walk.own.replace')}
              </label>
            ))}
          </div>
        )}
        {!canPlace && <p className="text-label-sm text-muted-foreground">{t('specs.comments.walk.own.comment')}</p>}
      </div>
      {props.isApproved && <p className="text-label-sm text-foreground/80">{t('specs.comments.offers.approved')}</p>}
      {isAsking ? (
        <AskSomebody
          people={props.people}
          userId={props.userId}
          isBusy={isLocked}
          onAsk={props.onAsk}
          onCancel={() => {
            setAskedAt(null)
            requestAnimationFrame(() => card.current?.querySelector<HTMLElement>('[data-walk-ask]')?.focus())
          }}
        />
      ) : (
        <form
          className="sticky bottom-0 z-local -mx-1 flex flex-wrap items-center gap-2 bg-background px-1 py-2 after:absolute after:inset-x-0 after:top-full after:h-6 after:bg-background"
          onSubmit={(event) => {
            event.preventDefault()
            take()
          }}
          data-walk-actions=""
        >
          <PrimaryButton type="submit" className={COMMENT_BUTTON} disabled={isLocked || !canTake} aria-busy={busy === 'answer' || undefined} data-walk-take="">
            {busy === 'answer' && <LoaderCircle aria-hidden="true" className="me-1.5 size-3.5 shrink-0 motion-safe:animate-spin" />}
            {typeof chosen === 'number' ? t('specs.comments.walk.take', { n: chosen + 1 }) : t(chosen === 'own' ? 'specs.comments.walk.takeOwn' : 'specs.comments.walk.takeNone')}
          </PrimaryButton>
          <SecondaryButton className={COMMENT_BUTTON} disabled={isLocked} onClick={props.onSkip} data-walk-skip="">
            {t('specs.comments.walk.skip')}
          </SecondaryButton>
          <SecondaryButton className={COMMENT_BUTTON} disabled={isLocked} onClick={() => setAskedAt(finding.id)} data-walk-ask="">
            {t('specs.comments.walk.ask.action')}
          </SecondaryButton>
          <StopButton onStop={props.onStop} />
          <span role="status" className="sr-only">
            {busy === 'answer' ? t('specs.pieces.waiting') : ''}
          </span>
        </form>
      )}
    </div>
  )
}

export function StopButton({ onStop }: { onStop(): void }) {
  const { t } = useTranslation()
  return (
    <button type="button" className="ms-auto min-h-7 rounded-sm px-1 text-label-sm text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11" onClick={onStop} data-walk-stop="">
      {t('specs.comments.walk.stop')}
    </button>
  )
}

function Choice({ id, name, n, choice, isChosen, isLocked, onChoose }: { id: string; name: string; n: number; choice: WalkChoice; isChosen: boolean; isLocked: boolean; onChoose(): void }) {
  const { t } = useTranslation()
  const { title, pro, con, change } = choice
  const what = change ? changeWords(change, t) : t('specs.comments.walk.keep')
  return (
    <label
      className={`relative flex cursor-pointer flex-col gap-1 rounded-lg border px-3 py-2.5 has-focus-visible:ring-2 has-focus-visible:ring-accent has-focus-visible:ring-offset-1 has-disabled:cursor-default ${isChosen ? 'border-accent-solid ring-1 ring-accent-solid' : 'border-border hover:bg-fill-hover'}`}
      title={what}
      data-walk-choice={n}
    >
      {/* a child of the label itself: the rule for thumbs (thumb.css) then knows that the whole card is its area */}
      <input type="radio" name={name} className="absolute inset-0 size-full cursor-[inherit] opacity-0" checked={isChosen} disabled={isLocked} onChange={onChoose} aria-labelledby={`${id}-title`} aria-describedby={`${id}-sides ${id}-what`} />
      <span className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
        <span aria-hidden="true" className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full text-label-sm font-medium ${isChosen ? 'bg-accent-solid text-on-accent' : 'bg-foreground/[0.07]'}`}>
          {n}
        </span>
        <span id={`${id}-title`} className="min-w-0 flex-1 basis-40 text-label-sm font-semibold wrap-anywhere">
          {title}
        </span>
        {choice.isRecommended && (
          <span className="ms-7 shrink-0 rounded-md border border-transparent bg-accent-solid/10 px-1.5 py-0.5 text-label-sm font-medium text-accent" data-walk-recommended="">
            {t('specs.comments.walk.recommended')}
          </span>
        )}
      </span>
      <span id={`${id}-sides`} className="flex flex-col gap-0.5 text-label-sm empty:hidden">
        {pro && (
          <span className="flex items-start gap-1 text-success" data-walk-pro="">
            <Plus aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 wrap-anywhere">
              <span className="sr-only">{t('specs.comments.walk.pro')} </span>
              {pro}
            </span>
          </span>
        )}
        {con && (
          <span className="flex items-start gap-1 text-destructive" data-walk-con="">
            <Minus aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 wrap-anywhere">
              <span className="sr-only">{t('specs.comments.walk.con')} </span>
              {con}
            </span>
          </span>
        )}
      </span>
      {/* the text beside the card shows it; another document does not */}
      <span id={`${id}-what`} className={change?.side !== 'here' ? 'text-label-sm text-muted-foreground wrap-anywhere' : 'sr-only'} data-walk-what="">
        {change?.side === 'there' && change.place ? t('specs.comments.walk.inOther', { name: change.place.name, what }) : what}
      </span>
    </label>
  )
}

function NoAnswers({ missing, isLocked, onWriteAgain }: { missing: NonNullable<WalkCardProps['missing']>; isLocked: boolean; onWriteAgain(): void }) {
  const { t } = useTranslation()
  const isWriting = missing === 'writing'
  return (
    <div className="flex flex-col items-start gap-1.5" data-walk-no-answers={typeof missing === 'string' ? missing : 'failed'}>
      <p role="status" className="flex items-start gap-1.5 text-label-sm text-muted-foreground">
        {isWriting && <LoaderCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 motion-safe:animate-spin" />}
        {typeof missing === 'object' ? missing.sentence : t(isWriting ? 'specs.comments.walk.stillWriting' : 'specs.comments.walk.none')}
      </p>
      {typeof missing === 'object' && missing.trouble}
      {!isWriting && (
        <SecondaryButton className={COMMENT_BUTTON} disabled={isLocked} onClick={onWriteAgain} data-walk-write-again="">
          {t('specs.comments.walk.again')}
        </SecondaryButton>
      )}
    </div>
  )
}
