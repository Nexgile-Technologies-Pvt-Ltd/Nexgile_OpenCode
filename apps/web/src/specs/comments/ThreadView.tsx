/**
 * One comment thread (SPC-05 step 5): the text it is on (or "The text this comment was on was removed" with the quote,
 * or "On the whole document"), its comments in the order they arrived with who wrote each (a badge for an agent, an
 * automation, an MCP client or an API token; "Deleted user" once an account is gone), edit and delete on one's own
 * comments (edit for 7 days), delete for moderators, a reply box with mentions, Resolve and Reopen for the thread's
 * author and moderators, and **Copy link** (`…/<doc>?thread=<id>`).
 *
 * Bodies are drawn by `CommentMarkdown` (no raw HTML, links only to safe targets, no images). A comment's attachments
 * (SPC-17) show under it as thumbnails and file links, and the reply box has **Attach** (`CommentAttachments.tsx`).
 *
 * EDT-8: a thread an agent started (`byAgent`) is resolved with a rating: **Useful**, **Not useful** or **Skip**; once
 * resolved it says "Rated useful by …" (the rating stays when it is reopened).
 *
 * TRC-5: a thread that is a question about a source says whom it went to, and each answer has **Use as source**.
 *
 * DFT-2: a comment that marks a difference between code and documents says how that stands and leads to it.
 *
 * RVW-4: a finding with an offered change has the button that takes it, and says what settled it, with the way back.
 *
 * RVW-6: **Ask agent** stands beside Reply, and the agent's answer says what it found and where (`AskAgent.tsx`).
 *
 * A long thread opens with its first comment, a button for the ones that follow, and the last ones; above what is new to
 * the person it says so.
 *
 * Where guests read the document, a thread says whether they read it too. Its author and moderators keep it for members,
 * or show it to guests, which asks first: what was written before is then theirs to read.
 */
import { LockKeyhole } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { COMMENT_LIMITS, type CommentAgentRating, type CommentThreadStatus, type FindingKind, type SpecComment, type SpecCommentThread, type ThreadQuestion } from '@nexgile/platform-client'
import { hasGoneOn } from '@nexgile/ui/focus-soon'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDate, formatNumber } from '../../format'
import { DangerButton, LOCKED, Notice, SecondaryButton } from '../../pages/page-parts'
import { shownText } from '../editor/shown-text'
import { askedWords, reasonWords } from '../source-questions/model'
import { NotRead } from '../components/choices'
import { KindChip } from '../components/KindChip'
import { AskAgentButton, AskedHere, CheckedLine, VerdictChip } from './AskAgent'
import { COMMENT_BUTTON, SMALL_COMMENT_BUTTON } from './buttons'
import { AttachPicker, CommentAttachmentList } from './CommentAttachments'
import { KindField } from './KindField'
import { CommentMarkdown } from './markdown'
import { CommentComposer, type MentionHere, type SendAgain } from './MentionPicker'
import { commentAuthor, commentBadge, draftKey, firstAfterGap, type DraftStore, type MentionCandidate, type UnreadPeople } from './model'
import { NotAProblemButton, NotAProblemForm } from './NotAProblem'
import { changeWords, OfferActions, SettledLine, WaitingLine } from './OfferActions'
import { mainChange } from './offers'
import { FlagDecision, FlagWords } from './FlagDecision'
import { isFlagged } from './flags'
import { DifferenceLine, OpenDifference } from './OpenDifference'
import { OtherSide } from './OtherPlace'
import type { AskAgent } from './useAskAgent'
import type { Offers } from './useOffers'

/** Before the page is drawn; there is nothing to draw on the server. */
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

export interface ThreadViewProps {
  thread: SpecCommentThread
  userId: string
  now: number
  /** May write (`document.comment`). */
  canComment: boolean
  /** May delete others' comments and resolve or reopen any thread (`comment.moderate`). */
  canModerate: boolean
  /** Its text is placed in the document now (so "Show in document" can go there). */
  placed: boolean
  /** What stands there now, where it is not what the thread was started on. */
  textNow?: string | undefined
  /** The first comment that was new to the person when they opened the thread; null when they never saw it before, or nothing is new. */
  newFrom?: string | null | undefined
  people: readonly MentionCandidate[]
  drafts: DraftStore
  busy: boolean
  /** The sentence of the last failure (an i18n key), shown with Retry. */
  error: string | null
  errorValues?: Record<string, string | number> | undefined
  /** SPC-17: the files that did not go onto the reply, each with its own sentence (instead of `error`'s). */
  errorFiles?: readonly { name: string; key: string }[] | undefined
  /** Trying again can help (true when absent): a file of a kind that a comment does not take is refused each time. */
  errorRetry?: boolean | undefined
  /** `byHand`: the browser keeps the clipboard to itself, and the address bar has the link. */
  copied: boolean | 'byHand'
  mac?: boolean
  /** Files may be attached to a reply (SPC-17); not on a document shared with the person (EDT-7). True when absent. */
  canAttach?: boolean
  /** Which links of a comment the person can open (SGN-2.2, a guest); every safe one when absent. */
  mayFollow?: (href: string) => boolean
  /** Posts the reply, then attaches `files` to it (SPC-17). */
  onReply(body: string, reopen: boolean, files: File[]): Promise<boolean>
  onEdit(commentId: string, body: string): Promise<boolean>
  onDelete(commentId: string): void
  /** EDT-8: with a rating on a thread an agent started; without one, Skip (or a person's thread). */
  onResolve(rating?: CommentAgentRating): void
  onReopen(): void
  onCopyLink(): void
  onShow(): void
  /** Guests read the document, so the thread says that they read it. */
  guestsRead?: boolean
  /** Whether they do, and whom one can mention, could not be read. */
  unread?: UnreadPeople | undefined
  /** Keeps the thread for members, or shows it to guests; absent where the person may not, or a guest wrote in it. */
  onAudience?: ((membersOnly: boolean) => void) | undefined
  /** TRC-5: makes an answer a source of the requirement that was asked about; absent for who may not. */
  onUseAsSource?: ((commentId: string) => void) | undefined
  /** TRC-5: shows the source that was asked about. */
  onShowSource?: ((anchor: string) => void) | undefined
  onClose(): void
  onRetry(): void
  sendAgain?: SendAgain
  /** RVW-2: the thread says what kind of finding it is; absent where the kinds are not shown. */
  finding?: ThreadFinding
  /** RVW-6: asks the agent about the comment; absent for whom there is none. */
  ask?: AskAgent | undefined
}

export interface ThreadFinding {
  /** "Missing, 2 of 3", of an open one. */
  name: string | null
  /** Whether the other place opens in the sheet beside the text. */
  hasSheet: boolean
  /** Sets the kind or takes it away. */
  onKind(kind: FindingKind | null): void
  /** Resolves it as not a problem, with the reason; answers the key of a sentence when that failed. */
  onNotAProblem(reason: string): Promise<string | null>
  /** RVW-4: what the person may do with the change that it offers. */
  offers: Offers | null
  /** SOU-2: asks somebody about a flag; answers why it was not sent. Absent for who may not write comments. */
  onAskSomebody?: ((person: MentionCandidate, note: string) => Promise<string | null>) | undefined
}

function When({ at, now }: { at: string; now: number }) {
  const { i18n } = useTranslation()
  return (
    <time dateTime={at} className="shrink-0 text-label-sm text-foreground/70">
      {relativeTime(at, now, i18n.language || 'en') ?? ''}
    </time>
  )
}

/** TRC-5: an answer to the question of its thread: somebody's reply, not the asker's own and not an agent's. The server decides again. */
function answers(thread: SpecCommentThread, comment: SpecComment): boolean {
  const { question } = thread
  if (!question || comment.deletedAt || comment.id === thread.comments[0]?.id || comment.source === 'agent' || comment.source === 'automation') return false
  return comment.authorUserId === question.to?.userId || comment.authorUserId !== thread.createdBy
}

function UseAsSource({ comment, author, props }: { comment: SpecComment; author: string; props: ThreadViewProps }) {
  const { t } = useTranslation()
  const taken = props.thread.question!.taken.includes(comment.id)
  const said = useRef<HTMLParagraphElement>(null)
  const pressed = useRef(false)
  // the button goes with the answer of the server: the focus stays at the reply
  useEffect(() => {
    if (!taken || !pressed.current) return
    pressed.current = false
    said.current?.focus()
  }, [taken])
  if (taken) return <p ref={said} tabIndex={-1} className="w-fit rounded-sm text-label-sm text-foreground/70 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-comment-taken="">{t('specs.sourceQuestions.thread.taken')}</p>
  if (!props.onUseAsSource) return null
  return (
    <SecondaryButton
      className={`w-fit ${SMALL_COMMENT_BUTTON}`}
      disabled={props.busy}
      aria-label={t('specs.sourceQuestions.thread.useOf', { name: author })}
      title={t('specs.sourceQuestions.thread.useHint')}
      onClick={() => {
        pressed.current = true
        props.onUseAsSource?.(comment.id)
      }}
      data-comment-use-as-source=""
    >
      {t('specs.sourceQuestions.thread.use')}
    </SecondaryButton>
  )
}

/** What Delete asks first: the comment's words and files are gone for good, and the button stands beside Edit (#1116). */
export function DeleteAsk({ author, busy, onDelete, onKeep }: { author: string; busy: boolean; onDelete(): void; onKeep(): void }) {
  const { t } = useTranslation()
  const labelId = useId()
  const keep = useRef<HTMLButtonElement>(null)
  // Delete, which had the focus, is gone: the keyboard goes to the answer that loses nothing
  useEffect(() => keep.current?.focus(), [])
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="flex flex-wrap items-center gap-1.5"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onKeep()
      }}
      data-comment-delete-ask=""
    >
      <span id={labelId} className="text-label-sm text-foreground/80">
        {t('specs.comments.thread.deleteAsk')}
      </span>
      <DangerButton className={SMALL_COMMENT_BUTTON} disabled={busy} onClick={onDelete} aria-label={t('specs.comments.thread.deleteYesOne', { name: author })} data-comment-delete-yes="">
        {t('specs.comments.thread.deleteYes')}
      </DangerButton>
      <SecondaryButton ref={keep} className={SMALL_COMMENT_BUTTON} disabled={busy} onClick={onKeep} data-comment-delete-no="">
        {t('specs.comments.thread.deleteNo')}
      </SecondaryButton>
    </div>
  )
}

function CommentItem({ comment, props, item, editing, onEditing, onAskPerson }: { comment: SpecComment; props: ThreadViewProps; item?: Ref<HTMLLIElement> | undefined; editing: boolean; onEditing(on: boolean): void; onAskPerson: ((person: MentionCandidate) => void) | null }) {
  const { t } = useTranslation()
  const [asking, setAsking] = useState(false)
  const author = commentAuthor(comment, t)
  const badge = commentBadge(comment)
  const deleted = comment.deletedAt !== null
  const mine = comment.authorUserId !== null && comment.authorUserId === props.userId
  const { check } = comment
  // what the agent found out is nobody's to rewrite
  const editable = mine && !deleted && !check && props.canComment && props.now - Date.parse(comment.createdAt) <= COMMENT_LIMITS.editDays * 86_400_000
  const deletable = !deleted && ((mine && props.canComment) || props.canModerate)
  return (
    <li ref={item} tabIndex={item ? -1 : undefined} className="flex flex-col gap-1 px-2 py-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" data-comment-id={comment.id} data-comment-source={comment.source} data-comment-deleted={deleted ? '' : undefined}>
      {comment.id === props.newFrom && (
        <p className="border-b border-accent pb-0.5 text-label-sm font-medium text-accent" data-comment-new-from="">
          {t('specs.comments.thread.newSince')}
        </p>
      )}
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-label-sm">
        <span className="min-w-0 break-words font-medium" dir="auto" data-comment-author="">
          {author}
        </span>
        {badge && (
          <span className="shrink-0 rounded border border-border bg-foreground/[0.04] px-1 text-label-sm font-medium" data-comment-badge={comment.source}>
            {t(badge)}
          </span>
        )}
        {check && !deleted && <VerdictChip verdict={check.verdict} />}
        <When at={comment.createdAt} now={props.now} />
        {comment.sourceRef.wordAt && !deleted && (
          <span className="text-label-sm text-foreground/70" data-comment-word-at="">
            {t('specs.comments.thread.writtenOn', { date: formatDate(comment.sourceRef.wordAt, { timeZone: 'UTC' }) })}
          </span>
        )}
        {comment.editedAt && !deleted && <span className="text-label-sm text-foreground/65">{t('specs.comments.thread.edited')}</span>}
      </div>
      {deleted ? (
        <p className="text-label-sm italic text-foreground/65">{t('specs.comments.thread.deleted')}</p>
      ) : editing ? (
        <CommentComposer
          label={t('specs.comments.thread.editLabel')}
          sendLabel={t('specs.comments.thread.save')}
          people={props.people}
          drafts={props.drafts}
          draftKey={`${draftKey(props.thread.documentId, props.thread.id)}.edit.${comment.id}`}
          initial={comment.body}
          busy={props.busy}
          mac={props.mac}
          autoFocus
          onSend={async (body) => {
            const ok = await props.onEdit(comment.id, body)
            if (ok) onEditing(false)
            return ok
          }}
          onCancel={() => onEditing(false)}
          sendAgain={props.sendAgain}
        />
      ) : (
        <>
          <CommentMarkdown body={comment.body} mentionLabel={(name) => t('specs.comments.thread.mention', { name })} mayFollow={props.mayFollow} />
          <CommentAttachmentList attachments={comment.attachments ?? []} />
          {check && <CheckedLine check={check} userId={props.userId} onAsk={onAskPerson} />}
        </>
      )}
      {!editing && answers(props.thread, comment) && <UseAsSource comment={comment} author={author} props={props} />}
      {!deleted && !editing && asking && deletable && (
        <DeleteAsk
          author={author}
          busy={props.busy}
          onDelete={() => {
            setAsking(false)
            props.onDelete(comment.id)
          }}
          onKeep={() => setAsking(false)}
        />
      )}
      {!deleted && !editing && !asking && (editable || deletable) && (
        <div className="flex gap-1.5">
          {editable && (
            <SecondaryButton className={SMALL_COMMENT_BUTTON} disabled={props.busy} onClick={() => onEditing(true)} aria-label={t('specs.comments.thread.editOne', { name: author })} data-comment-edit="">
              {t('specs.comments.thread.edit')}
            </SecondaryButton>
          )}
          {deletable && (
            <SecondaryButton className={SMALL_COMMENT_BUTTON} disabled={props.busy} onClick={() => setAsking(true)} aria-label={t('specs.comments.thread.deleteOne', { name: author })} data-comment-delete="">
              {t('specs.comments.thread.delete')}
            </SecondaryButton>
          )}
        </div>
      )}
    </li>
  )
}

/** EDT-8: the words of each rating (the button, its accessible name, and the line on a resolved thread). */
const RATING_KEYS = {
  up: { button: 'specs.comments.thread.rate.up', label: 'specs.comments.thread.rate.upLabel', rated: 'specs.comments.thread.rated.up', mark: '👍' },
  down: { button: 'specs.comments.thread.rate.down', label: 'specs.comments.thread.rate.downLabel', rated: 'specs.comments.thread.rated.down', mark: '👎' },
} as const satisfies Record<CommentAgentRating, unknown>

/** EDT-8: Resolve on a thread an agent started: was its comment useful? Each choice resolves it. */
function RateAndResolve({ busy, onResolve }: { busy: boolean; onResolve(rating?: CommentAgentRating): void }) {
  const { t } = useTranslation()
  const labelId = useId()
  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-wrap items-center gap-1.5" data-comment-rate="">
      <span id={labelId} className="text-label-sm text-foreground/80">
        {t('specs.comments.thread.rate.question')}
      </span>
      {(['up', 'down'] as const).map((rating) => (
        <SecondaryButton key={rating} className={`gap-1 ${COMMENT_BUTTON}`} disabled={busy} onClick={() => onResolve(rating)} aria-label={t(RATING_KEYS[rating].label)} data-comment-resolve-rating={rating}>
          <span aria-hidden="true">{RATING_KEYS[rating].mark}</span> {t(RATING_KEYS[rating].button)}
        </SecondaryButton>
      ))}
      <SecondaryButton className={COMMENT_BUTTON} disabled={busy} onClick={() => onResolve()} aria-label={t('specs.comments.thread.rate.skipLabel')} data-comment-resolve="">
        {t('specs.comments.thread.rate.skip')}
      </SecondaryButton>
    </div>
  )
}

/** TRC-5: whom the thread asks about a source, and why them. */
function QuestionLine({ question, me, onShowSource }: { question: ThreadQuestion; me: string; onShowSource: ThreadViewProps['onShowSource'] }) {
  const { t } = useTranslation()
  const asked = askedWords(question, me, t('specs.members.unnamed'))
  const why = reasonWords(question)
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5 text-label-sm wrap-anywhere" data-comment-question={question.sourceId}>
      <p>{t(asked.key, asked.values)}</p>
      {why && <p className="text-foreground/70">{t(why.key, why.values)}</p>}
      {onShowSource && (
        <button type="button" className="rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => onShowSource(question.anchor)} data-comment-show-source="">
          {t('specs.sourceQuestions.thread.showSource')}
        </button>
      )}
    </div>
  )
}

/** Says that only members read a thread. */
export function MembersOnlyBadge() {
  const { t } = useTranslation()
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-foreground/[0.04] px-1 text-label-sm font-medium" data-comment-members-only="">
      <LockKeyhole className="h-3 w-3" aria-hidden="true" />
      {t('specs.comments.audience.badge')}
    </span>
  )
}

/** Who reads the thread, for those who decide it. Showing it to guests cannot be taken back once they looked, so it asks first. */
function AudienceButton({ membersOnly, busy, onAudience }: { membersOnly: boolean; busy: boolean; onAudience(membersOnly: boolean): void }) {
  const { t } = useTranslation()
  const labelId = useId()
  const [asking, setAsking] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const keep = useRef<HTMLButtonElement>(null)
  const asked = useRef(false)
  // the question takes the place of the button until it is answered: the keyboard stays with what is there
  useEffect(() => {
    if (asking && !membersOnly) setAsking(false)
    else if (asking) {
      if (!asked.current) keep.current?.focus()
      asked.current = true
    } else if (asked.current && !busy) {
      asked.current = false
      if (!hasGoneOn()) button.current?.focus()
    }
  }, [asking, membersOnly, busy])
  if (asking && membersOnly)
    return (
      <div
        role="group"
        aria-labelledby={labelId}
        className="flex basis-full flex-wrap items-center gap-1.5"
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.stopPropagation()
          setAsking(false)
        }}
        data-comment-show-ask=""
      >
        <span id={labelId} className="basis-full text-label-sm text-foreground/80">
          {t('specs.comments.audience.showAsk')}
        </span>
        <SecondaryButton
          className={COMMENT_BUTTON}
          disabled={busy}
          onClick={() => onAudience(false)}
          data-comment-show-yes=""
        >
          {t('specs.comments.audience.showYes')}
        </SecondaryButton>
        <SecondaryButton ref={keep} className={COMMENT_BUTTON} disabled={busy} onClick={() => setAsking(false)} data-comment-show-no="">
          {t('specs.comments.audience.showNo')}
        </SecondaryButton>
      </div>
    )
  return (
    <SecondaryButton ref={button} className={COMMENT_BUTTON} disabled={busy} onClick={() => (membersOnly ? setAsking(true) : onAudience(true))} data-comment-audience={membersOnly ? 'members' : 'all'}>
      {t(membersOnly ? 'specs.comments.audience.show' : 'specs.comments.audience.keep')}
    </SecondaryButton>
  )
}

/** RVW-4: the change that an open finding offers: what it does, and its button. */
function OfferedHere({ thread, name, offers, isGone }: { thread: SpecCommentThread; name: string | null; offers: Offers; isGone: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const change = isGone ? null : mainChange(thread)
  if (!change && thread.suggestion?.status !== 'pending') return null
  return (
    <div className="flex flex-col gap-1.5" data-thread-offer="">
      {change && !offers.isOld(thread, change) && (
        <p className="text-label-sm wrap-anywhere">
          {t('specs.comments.offers.offered')} {changeWords(change, t)}
        </p>
      )}
      <WaitingLine finding={thread} offers={offers} />
      {offers.isApproved && offers.maySuggest && (
        <p id={id} className="text-label-sm text-foreground/80">
          {t('specs.comments.offers.approved')}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        <OfferActions finding={thread} name={name ?? t('specs.comments.thread.heading')} offers={offers} isGone={isGone} hintId={offers.isApproved ? id : undefined} />
      </div>
    </div>
  )
}

export function ThreadView(props: ThreadViewProps) {
  const { t } = useTranslation()
  const { thread } = props
  const [editing, setEditing] = useState<string | null>(null)
  const [reopen, setReopen] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const mentionHere: MentionHere = useRef(null)
  const [dismissing, setDismissing] = useState<string | null>(null)
  const isDismissing = dismissing === thread.id
  const setIsDismissing = (isOpen: boolean) => setDismissing(isOpen ? thread.id : null)
  // what is behind the button is decided when the thread opens: a comment that comes meanwhile takes none of the shown ones away
  const [gap, setGap] = useState(() => ({ thread: thread.id, before: firstAfterGap(thread.comments, props.newFrom ?? null) }))
  if (gap.thread !== thread.id) setGap({ thread: thread.id, before: firstAfterGap(thread.comments, props.newFrom ?? null) })
  const hidden = gap.before === null ? 0 : Math.max(0, thread.comments.findIndex((c) => c.id === gap.before) - 1)
  const firstOfGap = useRef<HTMLLIElement>(null)
  const isFilled = useRef(false)
  // the button is gone with the press: the keyboard goes on at the first comment that came for it
  useEffect(() => {
    if (!isFilled.current || gap.before !== null) return
    isFilled.current = false
    firstOfGap.current?.focus()
  }, [gap.before])
  // an answer that comes while the person writes theirs moves the box down: it stays in sight
  const writing = useRef<HTMLDivElement>(null)
  const drawn = useRef({ thread: thread.id, count: thread.comments.length })
  useBeforePaint(() => {
    const more = drawn.current.thread === thread.id && thread.comments.length > drawn.current.count
    drawn.current = { thread: thread.id, count: thread.comments.length }
    if (more && writing.current?.contains(document.activeElement)) writing.current.scrollIntoView({ block: 'nearest' })
  }, [thread.id, thread.comments.length])
  const resolved = thread.status === 'resolved'
  const canStatus = props.canComment && (thread.createdBy === props.userId || props.canModerate)
  const quote = thread.anchor.type === 'range' ? shownText(thread.anchor.quote.exact, t) : null
  const textNow = props.textNow === undefined ? null : shownText(props.textNow, t)
  const headingId = `spec-comment-thread-${thread.id}`
  // EDT-8: on a thread the agent started, Useful, Not useful, Skip and Reopen replace the buttons they are on, so the
  // keyboard would land on the page; it moves to the first button of what replaced them (Reopen, or Useful)
  const statusRow = useRef<HTMLDivElement>(null)
  const focusFrom = useRef<CommentThreadStatus | null>(null)
  useEffect(() => {
    const from = focusFrom.current
    if (from === null || props.busy) return
    focusFrom.current = null
    const row = statusRow.current
    // whoever went on into the document while the server answered stays there
    if (from !== thread.status && !hasGoneOn()) row?.querySelector<HTMLButtonElement>(`button:not(${LOCKED})`)?.focus()
  }, [thread.status, props.busy])
  const resolve = (rating?: CommentAgentRating) => {
    focusFrom.current = thread.status
    props.onResolve(rating)
  }
  const reopenThread = () => {
    focusFrom.current = thread.status
    props.onReopen()
  }
  // text that came back (an undo) shows at once: no event says so, the server only clears its mark
  const removed = thread.orphanedAt !== null && !props.placed
  // SOU-2: a flag has its answers here, and "Both are right" in the place of "Not a problem"
  const flag = props.finding && isFlagged(thread) ? thread : null
  const decidesFlag = flag !== null && props.finding?.offers?.maySuggest === true
  const { onAskSomebody } = props.finding ?? {}
  return (
    <section className="flex flex-col gap-2 rounded-md border border-border p-2" aria-labelledby={headingId} data-comment-thread-view={thread.id} data-comment-status={thread.status} data-comment-orphaned={removed ? '' : undefined}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
          <h3 id={headingId} tabIndex={-1} className="rounded-sm text-label-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent">
            {resolved ? t('specs.comments.thread.resolvedHeading') : t('specs.comments.thread.heading')}
          </h3>
          {props.finding && thread.kind && <KindChip kind={thread.kind} />}
          {thread.membersOnly && <MembersOnlyBadge />}
        </div>
        <SecondaryButton className={SMALL_COMMENT_BUTTON} onClick={props.onClose} data-comment-close="">
          {t('specs.comments.thread.close')}
        </SecondaryButton>
      </div>
      {removed ? (
        <div className="flex flex-col gap-0.5 text-label-sm" data-comment-orphaned-note="">
          <p className="font-medium">{t('specs.comments.thread.orphaned')}</p>
          {quote && <blockquote className="border-l-2 border-border pl-2 italic text-foreground/80">{quote}</blockquote>}
        </div>
      ) : quote !== null ? (
        <>
          <button type="button" className="min-h-6 rounded-sm border-l-2 border-accent pl-2 text-left text-label-sm italic pointer-coarse:min-h-11 text-foreground/80 outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default" onClick={props.onShow} disabled={!props.placed} data-comment-quote="">
            <span className="sr-only">{t('specs.comments.thread.showInDocument')} </span>
            {textNow ?? quote}
          </button>
          {textNow !== null && (
            <div className="flex flex-col gap-0.5 text-label-sm" data-comment-changed-note="">
              <p className="font-medium">{t('specs.comments.thread.textChanged')}</p>
              <blockquote className="border-l-2 border-border pl-2 italic text-foreground/80">{quote}</blockquote>
            </div>
          )}
        </>
      ) : (
        <p className="text-label-sm text-foreground/70">{t('specs.comments.thread.wholeDocument')}</p>
      )}
      {props.finding && <OtherSide thread={thread} hasSheet={props.finding.hasSheet} />}
      {thread.difference && <DifferenceLine difference={thread.difference} />}
      {thread.question && <QuestionLine question={thread.question} me={props.userId} onShowSource={props.onShowSource} />}
      {resolved && (
        <p className="text-label-sm text-foreground/80" data-comment-resolved-by="">
          {t(props.finding && thread.notAProblem ? 'specs.comments.kinds.dismissedBy' : 'specs.comments.thread.resolvedBy', { name: thread.resolvedByName ?? t('specs.comments.deletedUser') })} {thread.resolvedAt && <When at={thread.resolvedAt} now={props.now} />}
        </p>
      )}
      {thread.agentRating && (
        <p className="text-label-sm text-foreground/80" data-comment-rating={thread.agentRating}>
          <span aria-hidden="true">{RATING_KEYS[thread.agentRating].mark}</span> {t(RATING_KEYS[thread.agentRating].rated, { name: thread.ratedByName ?? t('specs.comments.deletedUser') })}
        </p>
      )}
      {props.finding?.offers && <SettledLine finding={thread} offers={props.finding.offers} />}
      {props.error !== null && (
        <div data-comment-error={props.error}>
          <Notice>
            <span className="flex flex-col items-start gap-1.5">
              {props.errorFiles && props.errorFiles.length > 0 ? (
                props.errorFiles.map((f, i) => (
                  <span key={`${i}-${f.name}`} className="min-w-0 max-w-full break-words" data-comment-file-error={f.key}>
                    {t('specs.comments.attachments.notAttached', { name: f.name, reason: t(f.key) })}
                  </span>
                ))
              ) : (
                <span>{t(props.error, props.errorValues)}</span>
              )}
              {props.errorRetry !== false && (
                <SecondaryButton className={COMMENT_BUTTON} onClick={props.onRetry} disabled={props.busy} data-comment-retry="">
                  {t('specs.comments.panel.retry')}
                </SecondaryButton>
              )}
            </span>
          </Notice>
        </div>
      )}
      {flag && <FlagWords finding={flag} />}
      <ol className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.comments.thread.comments')} data-comment-list="">
        {thread.comments.map((c, i) => i >= 1 && i <= hidden ? i === 1 && (
          <li key="gap" className="px-2 py-1.5">
            <button
              type="button"
              className="min-h-6 rounded-sm text-label-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11"
              onClick={() => {
                isFilled.current = true
                setGap({ thread: thread.id, before: null })
              }}
              data-comment-show-earlier={hidden}
            >
              {t('specs.comments.thread.showEarlier', { count: hidden, formatted: formatNumber(hidden) })}
            </button>
          </li>
        ) : (
          <CommentItem key={c.id} comment={c} item={i === 1 ? firstOfGap : undefined} props={props} editing={editing === c.id} onEditing={(on) => setEditing(on ? c.id : null)} onAskPerson={props.canComment && !resolved ? (person) => mentionHere.current?.(person) : null} />
        ))}
      </ol>
      <AskedHere thread={thread} ask={props.ask} userId={props.userId} />
      {flag && props.finding?.offers && (
        <FlagDecision
          key={`flag:${flag.id}`}
          finding={flag}
          name={props.finding.name ?? t('specs.comments.thread.heading')}
          offers={props.finding.offers}
          isWhole
          onStays={canStatus ? props.finding.onNotAProblem : undefined}
          asking={props.canComment && onAskSomebody ? { people: props.people, onAsk: onAskSomebody } : undefined}
        />
      )}
      {props.finding?.offers && <OfferedHere thread={thread} name={props.finding.name} offers={props.finding.offers} isGone={removed} />}
      {props.guestsRead && (
        <p className="text-label-sm text-foreground/70" data-comment-readers={thread.membersOnly ? 'members' : 'all'}>
          {t(thread.membersOnly ? 'specs.comments.audience.badgeHint' : 'specs.comments.audience.threadRead')}
        </p>
      )}
      {props.canComment && (
        <div ref={writing} className="flex flex-col gap-1">
          {props.unread && <NotRead choices={props.unread} />}
          <CommentComposer
            label={t('specs.comments.thread.replyLabel')}
            sendLabel={t('specs.comments.thread.reply')}
            people={props.people}
            drafts={props.drafts}
            draftKey={draftKey(thread.documentId, thread.id)}
            busy={props.busy}
            mac={props.mac}
            onSend={async (body) => {
              const ok = await props.onReply(body, resolved && reopen, files)
              if (ok) setFiles([])
              return ok
            }}
            sendAgain={props.sendAgain}
            mentionHere={mentionHere}
            hasAgent={props.ask !== undefined}
            beside={props.ask && !resolved && <AskAgentButton thread={thread} ask={props.ask} />}
          />
          {props.canAttach !== false && <AttachPicker files={files} disabled={props.busy} onChange={setFiles} />}
          {resolved && canStatus && (
            <label className="flex items-center gap-1.5 text-label-sm">
              <input type="checkbox" checked={reopen} onChange={(e) => setReopen(e.target.checked)} data-comment-reply-reopen="" />
              {t('specs.comments.thread.reopenWithReply')}
            </label>
          )}
        </div>
      )}
      {props.finding && canStatus && !resolved && !thread.difference && <KindField kind={thread.kind} disabled={props.busy} onKind={props.finding.onKind} />}
      {props.finding?.name && canStatus && !resolved && !thread.difference && !decidesFlag && (
        <div className="flex flex-col gap-1.5" data-finding-actions="">
          <div>
            <NotAProblemButton name={props.finding.name} isOpen={isDismissing} onOpen={setIsDismissing} />
          </div>
          {isDismissing && <NotAProblemForm key={thread.id} id={thread.id} name={props.finding.name} onOpen={setIsDismissing} onReason={props.finding.onNotAProblem} />}
        </div>
      )}
      <div ref={statusRow} className="flex flex-wrap gap-1.5">
        {thread.difference && <OpenDifference difference={thread.difference} name={props.finding?.name ?? t('specs.comments.thread.heading')} className={COMMENT_BUTTON} />}
        {canStatus &&
          (resolved ? (
            <SecondaryButton className={COMMENT_BUTTON} disabled={props.busy} onClick={reopenThread} data-comment-reopen="">
              {t('specs.comments.thread.reopen')}
            </SecondaryButton>
          ) : thread.byAgent ? (
            <RateAndResolve busy={props.busy} onResolve={resolve} />
          ) : (
            <SecondaryButton className={COMMENT_BUTTON} disabled={props.busy} onClick={() => resolve()} data-comment-resolve="">
              {t('specs.comments.thread.resolve')}
            </SecondaryButton>
          ))}
        <SecondaryButton className={COMMENT_BUTTON} onClick={props.onCopyLink} data-comment-copy-link="">
          {props.copied === true ? t('specs.comments.thread.linkCopied') : t('specs.comments.thread.copyLink')}
        </SecondaryButton>
        {props.onAudience && canStatus && <AudienceButton key={thread.id} membersOnly={thread.membersOnly === true} busy={props.busy} onAudience={props.onAudience} />}
      </div>
      <p role="status" data-press-result={props.copied === 'byHand' ? '' : undefined} className={props.copied === 'byHand' ? 'text-label-sm text-foreground/70' : 'sr-only'} data-comment-link-copied={props.copied ? String(props.copied) : undefined}>
        {props.copied === 'byHand' ? t('cloud.common.copyFailed') : props.copied ? t('specs.comments.thread.linkCopied') : ''}
      </p>
    </section>
  )
}
