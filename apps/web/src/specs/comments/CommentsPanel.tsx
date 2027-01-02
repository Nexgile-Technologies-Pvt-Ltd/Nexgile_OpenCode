/**
 * The Comments tab of the spec page's side panel (SPC-05 step 5): the document's threads in document order, filtered
 * by Open, Resolved, Mine and Mentions me, each with an unread dot when someone else wrote in it since this person
 * last opened it; the open thread (`ThreadView`); and a new comment (`NewCommentPopover`). Threads come from the page's
 * store (`store.ts`), which the project event stream keeps live.
 *
 * Opening a thread marks it read (`specs.comments.markRead`), so its dot stays cleared after a reload. A failed post
 * keeps its draft with `specs.comments.errors.*` and Retry.
 *
 * Where guests read the document (`guestsRead`), a new comment and an open thread say so, and a comment can be for members
 * only (docs/specs/comments.md#only-for-members). A guest is told none of it: no thread of members reaches them.
 *
 * RVW-2: the open findings (threads with a kind) stand above as cards (`FindingCards.tsx`), and Open below lists
 * the comments without a kind. Resolved, Mine and Mentions me hold both. RVW-4: between them stands what the last press on an offered change did.
 * RVW-6: the agent answers in the open thread, by its button or `@agent`; the menu of the list has "Look at all comments".
 * RVW-5: below the cards is the way into the questions, one for each finding (`walk/`), which stand in the place of all this while the person goes
 * through them.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import { isMac } from '@/lib/platform'
import { toast } from '@/lib/host-toast'
import type { FindingKind, PlatformClient, SpecComment, SpecCommentThread } from '@nexgile/platform-client'
import { FINDING_KINDS } from '@nexgile/platform-client'
import { useNameFirst } from '../../guest/GuestName'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { copyText } from '../components/copy-text'
import { KindChip, KIND_LOOK } from '../components/KindChip'
import { tellUnsaved } from '../components/unsaved-elsewhere'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { useFlag } from '../../shell/flags'
import { useSession } from '../../shell/session'
import { codeOf, isHandledBySession } from '../../shell/errors'
import { currentPath } from '../../shell/router'
import { useNow } from '../../shell/use-now'
import { DotsMenu } from '../feedback/desk/parts'
import { ReturnedFileDialog } from '../doc-files/ReturnedFileDialog'
import { RETURNED_FILES_FLAG } from '../doc-files/returned-model'
import { uncoverText } from '../editor/document-frame'
import { Said } from '../editor/DocumentFrame'
import { nameOfDocument, type SpecDocumentContext } from '../editor/registries'
import { attachmentFailureKey } from '../editor/attachments/upload'
import { guestMayFollow } from '../editor/guest-links'
import { shownText } from '../editor/shown-text'
import { questionProblem } from '../source-questions/model'
import { mayEditSources } from '../sources/rights'
import { sourcesStoreFor } from '../sources/store'
import { showSourcesOf } from '../sources/useRequirementSources'
import { langOf } from '../text-lang'
import { asksAgent } from './ask-agent'
import { AllAsked, AskedMark } from './AskAgent'
import { showThreadText } from './attach'
import { attachFilesToComment, ownLastComment, withAttachments } from './attach-files'
import { BesideTheLine } from './BesideTheLine'
import { COMMENT_BUTTON } from './buttons'
import { settledPlaces, startsOf, type Placement } from './CommentHighlights'
import { FindingCards, type FindingCardsProps } from './FindingCards'
import { showKind } from './FindingsBar'
import { askWords, isFlagged, type Flagged } from './flags'
import { isOpenFinding, numberKinds } from './kinds'
import { plainSnippet } from './read-markdown'
import { OffersSaid } from './OffersSaid'
import { audienceKey, COMMENT_FILTERS, commentAuthor, commentErrorKey, commentProblem, existingThreadOf, FILTER_KEYS, inDocumentOrder, inFilter, kindKey, membersOf, sessionDrafts, threadLink, withAuthors, type CommentFilter, type DraftStore, type MentionCandidate } from './model'
import { NewCommentPopover } from './NewCommentPopover'
import { useCommentPeople } from './people'
import { commentStoreFor, type CommentStore, type NewThreadDraft } from './store'
import { MembersOnlyBadge, ThreadView, type ThreadViewProps } from './ThreadView'
import { commentRead } from './read-event'
import { useAskAgent, type AskAgent } from './useAskAgent'
import { useFindings, usePlaceAt } from './useFindings'
import { useOffers } from './useOffers'
import { isUnderWay, leftToAsk } from './walk/model'
import { useWalk } from './walk/useWalk'
import { WalkPanel } from './walk/WalkPanel'
import { WalkStart, type WalkStartProps } from './walk/WalkStart'

export interface CommentsPanelViewProps {
  status: 'loading' | 'ready' | 'error'
  /** The threads of the filter, in document order. */
  shown: readonly SpecCommentThread[]
  filter: CommentFilter
  counts: Readonly<Record<CommentFilter, number>>
  /** Threads whose text is placed in the document. */
  placed: ReadonlySet<string>
  /** Those of them where something else stands now than what they were started on. */
  changed?: ReadonlySet<string> | undefined
  canComment: boolean
  /** A sentence (an i18n key) shown once. */
  notice: string | null
  /** The open thread's view, or null. */
  thread: ThreadViewProps | null
  /** A new comment's form, or null. */
  newComment: Parameters<typeof NewCommentPopover>[0] | null
  onFilter(filter: CommentFilter): void
  onOpen(id: string): void
  onRetry(): void
  /** RVW-2: the open findings, which then are not among the open comments of the list. Absent where the kinds are not shown. */
  findings?: FindingCardsProps | undefined
  /** RVW-5: the way into the questions, below the findings. */
  walk?: WalkStartProps | undefined
  /** RVW-6: the open comments, which the agent can be asked about at once. Absent for whom there is none. */
  askAll?: { ask: AskAgent; open: readonly SpecCommentThread[] } | undefined
  /** PGE-3: where the open comment, or the new one, stands: beside its line, or here. */
  place?: ((now: ReactNode) => ReactNode) | undefined
  /** SGN-3.3: opens the dialog that brings comments back from a Word file; absent where that is not offered. */
  onFromWord?: (() => void) | undefined
}

/** One thread of the list. Its button is named by all that it shows: who wrote, that it is unread, the words it is about and the comment. */
function ThreadItem({ thread, placed, isChanged, hasKind, onOpen }: { thread: SpecCommentThread; placed: boolean; isChanged: boolean; hasKind: boolean; onOpen(id: string): void }) {
  const { t } = useTranslation()
  const first = thread.comments[0]
  const author = first ? commentAuthor(first, t) : t('specs.comments.someone')
  const replies = Math.max(0, thread.comments.length - 1)
  const snippet = first ? (first.deletedAt ? t('specs.comments.thread.deleted') : plainSnippet(first.body)) : ''
  // text that came back (an undo) shows at once: no event says so, the server only clears its mark
  const removed = thread.orphanedAt !== null && !placed
  return (
    <li data-comment-thread-item={thread.id} data-comment-unread={thread.unread ? '' : undefined} data-comment-status={thread.status}>
      <button
        type="button"
        onClick={() => onOpen(thread.id)}
        className="flex w-full flex-col gap-0.5 px-2 py-2 text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-label-sm">
          {thread.unread && (
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-accent" role="img" aria-label={t('specs.comments.panel.unread')} data-comment-unread-dot="" />
          )}
          {/* wraps, not cut: an automation's label ends with the person it runs as (SYNC-1.2) */}
          <span className="min-w-0 break-words font-medium" dir="auto" data-comment-thread-author="">
            {author}
          </span>
          {hasKind && thread.kind && <KindChip kind={thread.kind} />}
          {hasKind && thread.notAProblem && <span className="shrink-0 text-foreground/70">{t('specs.comments.kinds.notAProblem')}</span>}
          {thread.membersOnly && <MembersOnlyBadge />}
          <AskedMark thread={thread} />
          {replies > 0 && <span className="shrink-0 text-foreground/70">{t('specs.comments.panel.replies', { count: replies })}</span>}
          {removed && <span className="shrink-0 text-foreground/70">{t('specs.comments.panel.textRemoved')}</span>}
          {isChanged && <span className="shrink-0 text-foreground/70" data-comment-text-changed="">{t('specs.comments.panel.textChanged')}</span>}
          {!removed && thread.anchor.type === 'document' && <span className="shrink-0 text-foreground/70">{t('specs.comments.panel.onDocument')}</span>}
          {!removed && thread.anchor.type === 'range' && thread.status === 'open' && !placed && <span className="shrink-0 text-foreground/70">{t('specs.comments.panel.notPlaced')}</span>}
        </span>
        {thread.anchor.type === 'range' && <span className="min-w-0 truncate text-label-sm italic text-foreground/70">{shownText(thread.anchor.quote.exact, t)}</span>}
        <span className="min-w-0 break-words text-label-sm" lang={first && !first.deletedAt ? langOf(first.body) : undefined} data-comment-snippet="">{snippet}</span>
      </button>
    </li>
  )
}

export function CommentsPanelView(props: CommentsPanelViewProps) {
  const { t } = useTranslation()
  const { findings } = props
  const askable = props.askAll && props.askAll.open.length > 0 ? props.askAll : null
  // what the person is on now: a new comment, or the open thread
  const isOnOne = props.newComment !== null || props.thread !== null
  const place = props.place ?? ((what: ReactNode) => what)
  const now = (
    <>
      {props.notice && (
        <div data-comments-notice={props.notice}>
          <Notice tone="info">{t(props.notice)}</Notice>
        </div>
      )}
      {isOnOne && place(
        <>
          {props.newComment && <NewCommentPopover {...props.newComment} />}
          {props.thread && <ThreadView {...props.thread} />}
        </>,
      )}
    </>
  )
  return (
    <section className="flex flex-col gap-2" aria-labelledby="spec-comments-heading" aria-busy={props.status === 'loading'} data-comments-panel="">
      {findings && now}
      {findings?.offers && <OffersSaid offers={findings.offers} />}
      {findings && props.status === 'ready' && <FindingCards {...findings} />}
      {findings && props.status === 'ready' && props.walk && <WalkStart {...props.walk} isInList />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="spec-comments-heading" className="text-label-lg font-semibold">
          {t('specs.comments.panel.heading', { count: props.counts.open })}
        </h2>
        {(props.onFromWord || askable) && (
          <span className="flex flex-wrap items-center gap-1.5">
            {props.onFromWord && (
              <SecondaryButton className={COMMENT_BUTTON} aria-haspopup="dialog" onClick={props.onFromWord} data-comments-from-word="">
                {t('specs.docFiles.returned.button')}
              </SecondaryButton>
            )}
            {askable && <DotsMenu label={t('specs.comments.askAgent.all.menu')} isBusy={askable.ask.all.isBusy} actions={[{ id: 'ask-all', label: t('specs.comments.askAgent.all.action'), icon: Sparkles, run: askable.ask.onAskAll }]} data-comments-menu="" />}
          </span>
        )}
      </div>
      {props.askAll && <AllAsked threads={props.askAll.open} ask={props.askAll.ask} />}
      {!findings && now}
      <div role="group" aria-label={t('specs.comments.panel.filters')} className="flex flex-wrap gap-1" data-comments-filters="">
        {COMMENT_FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={props.filter === f}
            onClick={() => props.onFilter(f)}
            className={`rounded-md border px-1.5 py-0.5 text-label-sm ${props.filter === f ? 'border-accent bg-accent/10 font-medium' : 'border-border text-foreground/80'}`}
            data-comments-filter={f}
          >
            {t(FILTER_KEYS[f])} <span className="text-foreground/65">{props.counts[f]}</span>
          </button>
        ))}
      </div>
      {props.status === 'loading' && <LoadingStatus>{t('specs.comments.panel.loading')}</LoadingStatus>}
      {props.status === 'error' && (
        <div data-comments-error="">
          <Notice>
            <span className="flex flex-col items-start gap-1.5">
              <span>{t('specs.comments.errors.notLoaded')}</span>
              <SecondaryButton className={COMMENT_BUTTON} onClick={props.onRetry} data-comments-retry="">
                {t('specs.comments.panel.retry')}
              </SecondaryButton>
            </span>
          </Notice>
        </div>
      )}
      {props.status === 'ready' && props.shown.length === 0 && (
        <p className="text-label-sm text-foreground/70" data-comments-empty={props.filter}>
          {props.filter === 'open' && props.canComment ? t('specs.comments.panel.emptyCanComment') : t('specs.comments.panel.empty')}
        </p>
      )}
      {props.shown.length > 0 && (
        <ol className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.comments.panel.list')} data-comments-list="">
          {props.shown.map((thread) => (
            <ThreadItem key={thread.id} thread={thread} placed={props.placed.has(thread.id)} isChanged={props.changed?.has(thread.id) === true} hasKind={findings !== undefined} onOpen={props.onOpen} />
          ))}
        </ol>
      )}
    </section>
  )
}

/** What became of a press, for who only hears the page: the open comment looks as before with one line more. */
const SAID = {
  posted: 'specs.comments.said.posted',
  replied: 'specs.comments.said.replied',
  saved: 'specs.comments.said.saved',
  deleted: 'specs.comments.said.deleted',
  resolved: 'specs.comments.said.resolved',
  reopened: 'specs.comments.said.reopened',
} as const

const NO_PLACES: Placement = new Map()

export interface CommentsPanelDeps {
  client: Pick<PlatformClient, 'call'>
  store?: CommentStore
  drafts?: DraftStore
}

type Run = <T>(action: () => Promise<T>, problemOf?: (error: unknown) => { key: string; values?: Record<string, string | number>; existing?: string | null }, retry?: () => void) => Promise<T | null>

export function CommentsPanel({ ctx, deps }: { ctx: SpecDocumentContext; deps: CommentsPanelDeps }) {
  const { client } = deps
  const { t } = useTranslation()
  const { session } = useSession()
  const userId = session?.user.id ?? ''
  const store = useMemo(() => deps.store ?? commentStoreFor(client, ctx.orgId, ctx.documentId), [client, ctx.documentId, ctx.orgId, deps.store])
  useSyncExternalStore(store.subscribe, store.version, store.version)
  const drafts = useMemo(() => deps.drafts ?? sessionDrafts(), [deps.drafts])
  // EDT-7: on a shared document the project's members are not the person's to read (and cannot be mentioned); KB-3: a
  // knowledge note says whom its comments mention
  const writing = store.newThread() ? 'new' : store.selected()
  const readers = useCommentPeople(client, ctx.orgId, ctx.mentionPeople ?? (ctx.shared ? null : { projectId: ctx.projectId, documentId: ctx.documentId }), writing)
  // kept with the words of the new comment, for the document that is open
  const [, tickChanged] = useReducer((n: number) => n + 1, 0)
  const membersOnly = drafts.get(audienceKey(ctx.documentId)) !== ''
  const keepNew = (only: boolean) => {
    drafts.set(audienceKey(ctx.documentId), only ? '1' : '')
    tickChanged()
  }
  const [filter, setFilter] = useState<CommentFilter>('open')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ key: string; values?: Record<string, string | number>; files?: { name: string; key: string }[]; retryable?: boolean; existing?: string | null; retry: () => void } | null>(null)
  const [copied, setCopied] = useState<boolean | 'byHand'>(false)
  const [now] = useNow()
  const [fromWord, setFromWord] = useState(false)
  const [said, setSaid] = useState<keyof typeof SAID | null>(null)
  // no file is made from a knowledge note (`documentFileShown`), so none comes back; a guest has no files (SGN-2.2)
  const offersWord = useFlag(RETURNED_FILES_FLAG, ctx.guest ? null : ctx.orgId) && !ctx.guest && ctx.kind !== 'knowledge' && ctx.allowed.includes('document.comment')
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (!store.loaded()) void store.refresh()
  }, [store])

  const threads = store.list()
  const people = useMemo(() => withAuthors(readers.mention, threads), [readers, threads])
  const members = useMemo(() => withAuthors(membersOf(readers), threads.filter((x) => x.membersOnly)), [readers, threads])
  const placedMap = store.placed()
  const positions = useMemo(() => new Map([...placedMap].map(([id, r]) => [id, r.from])), [placedMap])
  const placed = useMemo(() => new Set(placedMap.keys()), [placedMap])
  const found = useFindings(store)
  const placeAt = usePlaceAt(ctx, found.all > 0)
  const offers = useOffers(client, ctx, store)
  const ask = useAskAgent(client, ctx, store)
  const walk = useWalk(client, ctx, store, found.all > 0)
  // the open findings have their cards above
  const isListed = useCallback((x: SpecCommentThread, f: CommentFilter) => inFilter(x, f, userId) && !(f === 'open' && isOpenFinding(x)), [userId])
  const counts = useMemo(() => Object.fromEntries(COMMENT_FILTERS.map((f) => [f, threads.filter((x) => isListed(x, f)).length])) as Record<CommentFilter, number>, [threads, isListed])
  // the settled ones in the order of the text too: whoever asks later why it says 5 minutes looks for that place
  const { editor, kind } = ctx
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `placedMap` is another one when the text has changed, and when it has come
  const settled = useMemo(() => (filter === 'resolved' && editor && !editor.isDestroyed ? settledPlaces(editor.state, kind, threads) : NO_PLACES), [filter, editor, kind, threads, placedMap])
  const listed = useMemo(() => new Map([...settled, ...placedMap]), [settled, placedMap])
  const changed = useMemo(() => new Set([...listed].flatMap(([id, r]) => (r.textNow === undefined ? [] : [id]))), [listed])
  const shown = useMemo(() => inDocumentOrder(threads.filter((x) => isListed(x, filter)), startsOf(listed)), [filter, listed, threads, isListed])
  const selected = store.selected() ? (store.get(store.selected()!) ?? null) : null
  const draft = store.newThread()
  const params = { orgId: ctx.orgId }
  // a comment shows who wrote it: a guest who signed up by email has no name yet
  const { named, dialog: nameDialog } = useNameFirst('web.guest.name.comment', client)

  // what is new in a thread stays marked as long as it is open, though it counts as read from the first moment
  const [news, setNews] = useState<{ thread: string; from: string | null } | null>(null)
  const fresh = selected?.newFrom && selected.newFrom !== selected.comments[0]?.id ? selected.newFrom : null
  if (selected?.id !== news?.thread || (news?.from === null && fresh !== null)) setNews(selected ? { thread: selected.id, from: fresh } : null)

  // opening a thread clears its dot, on the server too
  useEffect(() => {
    if (!selected?.unread) return
    const told = client.call('specs.comments.markRead', { params: { ...params, threadId: selected.id } })
    store.opened(selected.id, told)
    void told.then(() => commentRead(selected.id), () => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per thread opened unread
  }, [selected?.id, selected?.unread])

  const documentWords = nameOfDocument(ctx)
  const run: Run = useCallback(
    async (action, problemOf = commentProblem, retry) => {
      setBusy(true)
      setError(null)
      // The same words are read out again, too
      setSaid(null)
      const path = currentPath()
      try {
        return await action()
      } catch (err) {
        const problem = problemOf(err)
        if (alive.current) setError({ ...problem, retry: retry ?? (() => void run(action, problemOf)) })
        // they went on before the answer was there. What they wrote waits in its box, so no second try from here
        else tellUnsaved({ orgId: ctx.orgId, name: documentWords, problem: { ...problem, silent: isHandledBySession(err) }, path })
        return null
      } finally {
        if (alive.current) setBusy(false)
      }
    },
    [ctx.orgId, documentWords],
  )

  // Retry of words that did not go through is the box's own sending: it sends what stands in it now, and empties it after,
  // so that the same words are not posted twice
  const sendAgain = useRef<(() => void) | null>(null)
  const write = <T,>(action: () => Promise<T>, forMembers = false) => run(action, (err) => ({ ...commentProblem(err, forMembers), existing: existingThreadOf(err) }), () => (sendAgain.current ? sendAgain.current() : setError(null)))
  // the same words to the same place have the same key until they went through: a post whose answer was lost is not made again
  const lastPost = useRef<{ of: string; key: string } | null>(null)
  const postKey = (...of: unknown[]) => {
    const words = JSON.stringify(of)
    if (lastPost.current?.of !== words) lastPost.current = { of: words, key: crypto.randomUUID() }
    return { idempotencyKey: lastPost.current.key }
  }

  const withComment = (thread: SpecCommentThread, comment: SpecComment): SpecCommentThread => ({ ...thread, comments: thread.comments.map((c) => (c.id === comment.id ? comment : c)) })

  // SPC-17: files picked for a reply are attached to it once it is posted; the ones that do not go through are offered
  // again with Retry (the reply itself stays posted)
  const attachFiles = async (threadId: string, commentId: string, files: readonly File[]): Promise<void> => {
    setBusy(true)
    setError(null)
    const { ready, failed } = await attachFilesToComment({ client }, { orgId: ctx.orgId, projectId: ctx.projectId, commentId }, files)
    if (!alive.current) {
      // the person reads something else by now: what did not go through is said there
      for (const { file, error } of failed) toast.error(t('specs.editor.attachments.ofFile', { name: file.name, reason: t(attachmentFailureKey(error.reason)) }))
      return
    }
    setBusy(false)
    const thread = store.get(threadId)
    if (thread && ready.length > 0) store.upsert(withAttachments(thread, commentId, ready))
    const first = failed[0]
    if (!first) return
    // each file with its own reason; only what a second try can bring through is sent again
    const again = failed.filter((f) => f.error.retryable)
    setError({
      key: attachmentFailureKey(first.error.reason),
      files: failed.map((f) => ({ name: f.file.name, key: attachmentFailureKey(f.error.reason) })),
      retryable: again.length > 0,
      retry: () => void attachFiles(threadId, commentId, again.map((f) => f.file as File)),
    })
  }

  /** TRC-5: an answer becomes a source of the requirement that was asked about. */
  const takeReply = async (threadId: string, commentId: string) => {
    const source = await run(() => client.call('specs.sourceQuestions.takeReply', { params: { ...params, commentId } }, { idempotencyKey: crypto.randomUUID() }), questionProblem)
    if (!source) return void store.refresh()
    sourcesStoreFor(client, ctx.orgId, ctx.documentId).put(source)
    const thread = store.get(threadId)
    if (thread?.question) store.upsert({ ...thread, question: { ...thread.question, taken: [...thread.question.taken, commentId] } })
  }

  const mayDecide = (thread: SpecCommentThread) => ctx.allowed.includes('document.comment') && (thread.createdBy === userId || ctx.allowed.includes('comment.moderate'))
  /** RVW-2: resolves a finding with the reason why it is none; its own form waits and says what failed. */
  const dismiss = async (threadId: string, reason: string): Promise<string | null> => {
    try {
      setSaid(null)
      store.upsert(await client.call('specs.comments.resolve', { params: { ...params, threadId }, body: { notAProblem: reason } }))
      setSaid('resolved')
      return null
    } catch (err) {
      return commentErrorKey(err)
    }
  }
  /** SOU-2: asks somebody who can read the page about a flag, in a comment under it. */
  const askAbout = async (flag: Flagged, person: MentionCandidate, note: string): Promise<string | null> => {
    const body = askWords(flag, person, note)
    try {
      setSaid(null)
      store.upsert(await client.call('specs.comments.reply', { params: { ...params, threadId: flag.id }, body: { body } }, postKey(flag.id, body)))
      lastPost.current = null
      setSaid('replied')
      return null
    } catch (err) {
      return codeOf(err) === 'mention_not_member' ? 'specs.comments.walk.ask.cannotRead' : commentErrorKey(err)
    }
  }
  const numberOf = (thread: SpecCommentThread): string | null => {
    const number = numberKinds(threads, positions).get(thread.id)
    return number && thread.kind ? t('specs.comments.kinds.mark', { kind: t(KIND_LOOK[thread.kind].word), ...number }) : null
  }

  const threadProps: ThreadViewProps | null = selected
    ? {
        thread: selected,
        userId,
        now,
        canComment: ctx.allowed.includes('document.comment'),
        canModerate: ctx.allowed.includes('comment.moderate'),
        // SPC-17's uploads are the project's: not on a document shared with the person (EDT-7)
        canAttach: ctx.shared !== true,
        ...(ctx.guest ? { mayFollow: (href: string) => guestMayFollow(href, ctx.orgId, window.location.origin) } : {}),
        placed: placed.has(selected.id),
        textNow: placedMap.get(selected.id)?.textNow,
        newFrom: news?.thread === selected.id ? news.from : null,
        people: selected.membersOnly ? members : people,
        guestsRead: readers.guestsRead,
        unread: readers.unread,
        ...(selected.membersOnly || (readers.guestsRead && !selected.comments.some((c) => c.authorUserId !== null && readers.guests.has(c.authorUserId)))
          ? { onAudience: (only: boolean) => void run(async () => store.upsert(await client.call('specs.comments.setAudience', { params: { ...params, threadId: selected.id }, body: { membersOnly: only } }))) }
          : {}),
        drafts,
        busy,
        error: error?.key ?? null,
        errorValues: error?.values,
        errorFiles: error?.files,
        errorRetry: error?.existing ? false : error?.retryable,
        copied,
        mac: isMac,
        onReply: async (body, reopen, files) => {
          if (!(await named())) return false
          const next = await write(() => client.call('specs.comments.reply', { params: { ...params, threadId: selected.id }, body: { body, ...(reopen ? { reopen: true } : {}) } }, postKey(selected.id, reopen, body)), selected.membersOnly)
          if (!next) return false
          lastPost.current = null
          store.upsert(next)
          setSaid('replied')
          const commentId = files.length > 0 ? ownLastComment(next, userId) : null
          if (commentId) await attachFiles(next.id, commentId, files)
          if (asksAgent(body)) ask?.onAsk(next.id)
          return true
        },
        onEdit: async (commentId, body) => {
          const comment = await write(() => client.call('specs.comments.edit', { params: { ...params, commentId }, body: { body } }), selected.membersOnly)
          if (!comment) return false
          store.upsert(withComment(store.get(selected.id) ?? selected, comment))
          setSaid('saved')
          return true
        },
        onDelete: (commentId) =>
          void run(async () => {
            const comment = await client.call('specs.comments.delete', { params: { ...params, commentId } })
            store.upsert(withComment(store.get(selected.id) ?? selected, comment))
            setSaid('deleted')
          }),
        onResolve: (rating) =>
          void run(async () => {
            store.upsert(await client.call('specs.comments.resolve', { params: { ...params, threadId: selected.id }, ...(rating ? { body: { rating } } : {}) }))
            setSaid('resolved')
          }),
        onReopen: () =>
          void run(async () => {
            store.upsert(await client.call('specs.comments.reopen', { params: { ...params, threadId: selected.id } }))
            setSaid('reopened')
          }),
        onCopyLink: () => {
          const link = threadLink(window.location, ctx.kind, selected.id)
          Promise.resolve()
            .then(() => copyText(link))
            .then(
              () => {
                setCopied(true)
                setTimeout(() => alive.current && setCopied(false), 2000)
              },
              () => {
                // the address bar then has it to copy
                window.history.replaceState(window.history.state, '', link)
                if (alive.current) setCopied('byHand')
              },
            )
        },
        onShow: () => {
          uncoverText()
          showThreadText(ctx.editor, store, selected.id)
        },
        ...(selected.question && !ctx.shared && !ctx.guest ? { onShowSource: (anchor: string) => showSourcesOf(client, ctx.orgId, ctx.documentId, anchor) } : {}),
        ...(selected.question && mayEditSources(ctx) && !ctx.shared ? { onUseAsSource: (commentId: string) => void takeReply(selected.id, commentId) } : {}),
        onClose: () => {
          setError(null)
          store.select(null)
          // back to where the thread was opened: its line in the list, or its mark in the text
          const at = CSS.escape(selected.id)
          focusSoon(() => document.querySelector<HTMLElement>(`[data-comment-thread-item="${at}"] button`) ?? document.querySelector<HTMLElement>(`[data-comment-marker="${at}"], [data-finding-chip="${at}"]`))
        },
        onRetry: () => error?.retry(),
        sendAgain,
        ...(ask ? { ask } : {}),
        finding: {
          name: numberOf(selected),
          hasSheet: !ctx.shared && !ctx.guest,
          onKind: (kind: FindingKind | null) => void write(async () => store.upsert(await client.call('specs.comments.setKind', { params: { ...params, threadId: selected.id }, body: { kind } }))),
          onNotAProblem: (reason: string) => dismiss(selected.id, reason),
          offers,
          ...(isFlagged(selected) && readers.mention.length > 0 && !ctx.guest ? { onAskSomebody: (person: MentionCandidate, note: string) => askAbout(selected, person, note) } : {}),
        },
      }
    : null

  // kept with the words of the new comment, as who reads it is
  const newKind = FINDING_KINDS.find((one) => one === drafts.get(kindKey(ctx.documentId))) ?? null
  const keepKind = (kind: FindingKind | null) => {
    drafts.set(kindKey(ctx.documentId), kind ?? '')
    tickChanged()
  }

  const post = async (d: NewThreadDraft, body: string) => {
    if (!(await named())) return false
    const made = await write(() => client.call('specs.comments.createThread', { params: { ...params, documentId: ctx.documentId }, body: { anchor: d.anchor, body, ...(membersOnly ? { membersOnly } : {}), ...(newKind ? { kind: newKind } : {}) } }, postKey(ctx.documentId, d.anchor, body, membersOnly, newKind)), membersOnly)
    if (!made) return false
    lastPost.current = null
    keepNew(false)
    keepKind(null)
    store.upsert(made)
    store.startNewThread(null)
    store.select(made.id)
    setSaid('posted')
    if (asksAgent(body)) ask?.onAsk(made.id)
    return true
  }

  const open = (id: string) => {
    setError(null)
    store.setNotice(null)
    store.startNewThread(null)
    store.select(id)
    void showThreadText(ctx.editor, store, id)
  }
  /** From the list, which may be long: the open comment stands above it, or beside its line. */
  const openFromList = (id: string) => {
    open(id)
    focusSoon(() => document.querySelector<HTMLElement>(`[data-comment-thread-view="${CSS.escape(id)}"] h3`))
  }
  const existing = error?.existing
  // RVW-5: the questions stand in the place of everything else, as long as the person goes through them
  if (walk?.state.isOpen && offers) return <WalkPanel ctx={ctx} client={client} comments={store} walk={walk} offers={offers} people={readers} placeAt={placeAt} plain={plainSnippet} />
  const view = (
    <CommentsPanelView
      status={store.loaded() ? 'ready' : store.failed() ? 'error' : 'loading'}
      shown={shown}
      filter={filter}
      counts={counts}
      placed={placed}
      changed={changed}
      canComment={ctx.allowed.includes('document.comment')}
      notice={store.notice()}
      thread={threadProps}
      newComment={
        draft
          ? {
              documentId: ctx.documentId,
              draft,
              people: membersOnly ? members : people,
              guestsRead: readers.guestsRead,
              unread: readers.unread,
              membersOnly,
              onMembersOnly: keepNew,
              drafts,
              busy,
              error: error?.key ?? null,
              errorValues: error?.values,
              mac: isMac,
              onPost: (body) => post(draft, body),
              onCancel: () => {
                setError(null)
                store.startNewThread(null)
              },
              onRetry: () => error?.retry(),
              sendAgain,
              hasAgent: ask !== null,
              kind: { value: newKind, onKind: keepKind },
              ...(existing
                ? {
                    onExisting: () => {
                      open(existing)
                      void store.refresh()
                    },
                  }
                : {}),
            }
          : null
      }
      onFilter={setFilter}
      onOpen={openFromList}
      findings={
        {
            threads,
            counts: found.counts,
            view: found.view,
            positions,
            reviewedAt: store.reviewedAt(),
            active: store.selected(),
            placeAt,
            mayReply: ctx.allowed.includes('document.comment'),
            mayDecide,
            offers,
            ...(ctx.guest ? { mayFollow: (href: string) => guestMayFollow(href, ctx.orgId, window.location.origin) } : {}),
            // a document that is shared with the person has no page of a project around it, which the sheet stands in
            hasSheet: !ctx.shared && !ctx.guest,
            onView: (change) => ('kind' in change ? showKind(ctx, store, change.kind ?? null, positions) : store.setView(change)),
            onOpen: openFromList,
            onReply: (id) => {
              open(id)
              focusSoon(() => document.querySelector<HTMLElement>(`[data-comment-thread-view="${CSS.escape(id)}"] textarea`))
            },
            onNotAProblem: dismiss,
            ...(ask ? { ask } : {}),
            onAsk: (id) => {
              open(id)
              ask?.onAsk(id)
              focusSoon(() => document.querySelector<HTMLElement>(`[data-comment-thread-view="${CSS.escape(id)}"] [data-ask-agent]`))
            },
          }
      }
      walk={
        walk
          ? {
              left: leftToAsk(walk.state.walk, userId),
              isUnderWay: isUnderWay(walk.state.walk),
              isBusy: walk.state.busy !== null,
              problem: walk.state.said?.kind === 'failed' ? walk.state.said.reason : null,
              onStart: () => void walk.store.start(),
            }
          : undefined
      }
      askAll={ask ? { ask, open: threads.filter((x) => x.status === 'open') } : undefined}
      place={(what) => <BesideTheLine ctx={ctx} store={store}>{what}</BesideTheLine>}
      onRetry={() => void store.refresh()}
      onFromWord={offersWord ? () => setFromWord(true) : undefined}
    />
  )
  return (
    <>
      {view}
      <Said>{said ? t(SAID[said]) : ''}</Said>
      {nameDialog}
      {fromWord && <ReturnedFileDialog orgId={ctx.orgId} documentId={ctx.documentId} client={client} onClose={() => setFromWord(false)} onAdded={() => void store.refresh()} />}
    </>
  )
}
