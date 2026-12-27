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
 */
import { serverNow } from '../../server-clock'
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { isMac } from '@/lib/platform'
import type { PlatformClient, SpecComment, SpecCommentThread } from '@nexgile/platform-client'
import { useNameFirst } from '../../guest/GuestName'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { useSession } from '../../shell/session'
import { ReturnedFileDialog } from '../doc-files/ReturnedFileDialog'
import { RETURNED_FILES_FLAG } from '../doc-files/returned-model'
import type { SpecDocumentContext } from '../editor/registries'
import { attachmentFailureKey } from '../editor/attachments/upload'
import { guestMayFollow } from '../editor/guest-links'
import { shownText } from '../editor/shown-text'
import { questionProblem } from '../source-questions/model'
import { mayEditSources } from '../sources/rights'
import { sourcesStoreFor } from '../sources/store'
import { showSourcesOf } from '../sources/useRequirementSources'
import { showThreadText } from './attach'
import { attachFilesToComment, ownLastComment, withAttachments } from './attach-files'
import { parseCommentInline } from './markdown'
import { audienceKey, COMMENT_FILTERS, commentAuthor, commentErrorKey, FILTER_KEYS, inDocumentOrder, inFilter, membersOf, sessionDrafts, threadLink, withAuthors, type CommentFilter, type DraftStore } from './model'
import { NewCommentPopover } from './NewCommentPopover'
import { useCommentPeople } from './people'
import { commentStoreFor, type CommentStore, type NewThreadDraft } from './store'
import { MembersOnlyBadge, ThreadView, type ThreadViewProps } from './ThreadView'
import { commentRead } from './read-event'

/** A body as one line of plain text (mentions as names, no Markdown), for the list. */
export function plainSnippet(body: string, max = 140): string {
  const text = parseCommentInline(body)
    .map((p) => (p.type === 'mention' ? `@${p.name}` : p.type === 'break' ? ' ' : p.type === 'image' ? p.alt : p.text))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

export interface CommentsPanelViewProps {
  status: 'loading' | 'ready' | 'error'
  /** The threads of the filter, in document order. */
  shown: readonly SpecCommentThread[]
  filter: CommentFilter
  counts: Readonly<Record<CommentFilter, number>>
  /** Threads whose text is placed in the document. */
  placed: ReadonlySet<string>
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
  /** SGN-3.3: opens the dialog that brings comments back from a Word file; absent where that is not offered. */
  onFromWord?: (() => void) | undefined
}

/** One thread of the list. Its button is named by all that it shows: who wrote, that it is unread, the words it is about and the comment. */
function ThreadItem({ thread, placed, onOpen }: { thread: SpecCommentThread; placed: boolean; onOpen(id: string): void }) {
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
          <span className="min-w-0 break-words font-medium" data-comment-thread-author="">
            {author}
          </span>
          {thread.membersOnly && <MembersOnlyBadge />}
          {replies > 0 && <span className="shrink-0 text-foreground/70">{t('specs.comments.panel.replies', { count: replies })}</span>}
          {removed && <span className="shrink-0 text-foreground/70">{t('specs.comments.panel.textRemoved')}</span>}
          {!removed && thread.anchor.type === 'document' && <span className="shrink-0 text-foreground/70">{t('specs.comments.panel.onDocument')}</span>}
          {!removed && thread.anchor.type === 'range' && thread.status === 'open' && !placed && <span className="shrink-0 text-foreground/70">{t('specs.comments.panel.notPlaced')}</span>}
        </span>
        {thread.anchor.type === 'range' && <span className="min-w-0 truncate text-label-sm italic text-foreground/70">{shownText(thread.anchor.quote.exact, t)}</span>}
        <span className="min-w-0 break-words text-label-sm">{snippet}</span>
      </button>
    </li>
  )
}

export function CommentsPanelView(props: CommentsPanelViewProps) {
  const { t } = useTranslation()
  return (
    <section className="flex flex-col gap-2" aria-labelledby="spec-comments-heading" aria-busy={props.status === 'loading'} data-comments-panel="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="spec-comments-heading" className="text-label-lg font-semibold">
          {t('specs.comments.panel.heading', { count: props.counts.open })}
        </h2>
        {props.onFromWord && (
          <SecondaryButton className="h-7 px-2 text-label-sm" aria-haspopup="dialog" onClick={props.onFromWord} data-comments-from-word="">
            {t('specs.docFiles.returned.button')}
          </SecondaryButton>
        )}
      </div>
      {props.notice && (
        <div data-comments-notice={props.notice}>
          <Notice tone="info">{t(props.notice)}</Notice>
        </div>
      )}
      {props.newComment && <NewCommentPopover {...props.newComment} />}
      {props.thread && <ThreadView {...props.thread} />}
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
              <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onRetry} data-comments-retry="">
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
            <ThreadItem key={thread.id} thread={thread} placed={props.placed.has(thread.id)} onOpen={props.onOpen} />
          ))}
        </ol>
      )}
    </section>
  )
}

export interface CommentsPanelDeps {
  client: Pick<PlatformClient, 'call'>
  store?: CommentStore
  drafts?: DraftStore
}

type Run = <T>(action: () => Promise<T>, problemOf?: (error: unknown) => { key: string; values?: Record<string, string | number> }, retry?: () => void) => Promise<T | null>

export function CommentsPanel({ ctx, deps }: { ctx: SpecDocumentContext; deps: CommentsPanelDeps }) {
  const { client } = deps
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
  const [error, setError] = useState<{ key: string; values?: Record<string, string | number>; files?: { name: string; key: string }[]; retryable?: boolean; retry: () => void } | null>(null)
  const [copied, setCopied] = useState(false)
  const [now, setNow] = useState(serverNow)
  const [fromWord, setFromWord] = useState(false)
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
  useEffect(() => {
    const timer = setInterval(() => setNow(serverNow()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const threads = store.list()
  const people = useMemo(() => withAuthors(readers.mention, threads), [readers, threads])
  const members = useMemo(() => withAuthors(membersOf(readers), threads.filter((x) => x.membersOnly)), [readers, threads])
  const placedMap = store.placed()
  const positions = useMemo(() => new Map([...placedMap].map(([id, r]) => [id, r.from])), [placedMap])
  const placed = useMemo(() => new Set(placedMap.keys()), [placedMap])
  const counts = useMemo(() => Object.fromEntries(COMMENT_FILTERS.map((f) => [f, threads.filter((x) => inFilter(x, f, userId)).length])) as Record<CommentFilter, number>, [threads, userId])
  const shown = useMemo(() => inDocumentOrder(threads.filter((x) => inFilter(x, filter, userId)), positions), [filter, positions, threads, userId])
  const selected = store.selected() ? (store.get(store.selected()!) ?? null) : null
  const draft = store.newThread()
  const params = { orgId: ctx.orgId }
  // a comment shows who wrote it: a guest who signed up by email has no name yet
  const { named, dialog: nameDialog } = useNameFirst('web.guest.name.comment', client)

  // opening a thread clears its dot, on the server too
  useEffect(() => {
    if (!selected?.unread) return
    store.upsert({ ...selected, unread: false })
    void client.call('specs.comments.markRead', { params: { ...params, threadId: selected.id } }).then(commentRead, () => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per thread opened unread
  }, [selected?.id, selected?.unread])

  const run: Run = useCallback(
    async (action, problemOf = (err) => ({ key: commentErrorKey(err) }), retry) => {
      setBusy(true)
      setError(null)
      try {
        return await action()
      } catch (err) {
        if (alive.current) setError({ ...problemOf(err), retry: retry ?? (() => void run(action, problemOf)) })
        return null
      } finally {
        if (alive.current) setBusy(false)
      }
    },
    [],
  )

  // Retry of words that did not go through is the box's own sending: it sends what stands in it now, and empties it after,
  // so that the same words are not posted twice
  const sendAgain = useRef<(() => void) | null>(null)
  const write = <T,>(action: () => Promise<T>, forMembers = false) => run(action, (err) => ({ key: commentErrorKey(err, forMembers) }), () => (sendAgain.current ? sendAgain.current() : setError(null)))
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
    if (!alive.current) return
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
        people: selected.membersOnly ? members : people,
        guestsRead: readers.guestsRead,
        ...(selected.membersOnly || (readers.guestsRead && !selected.comments.some((c) => c.authorUserId !== null && readers.guests.has(c.authorUserId)))
          ? { onAudience: (only: boolean) => void run(async () => store.upsert(await client.call('specs.comments.setAudience', { params: { ...params, threadId: selected.id }, body: { membersOnly: only } }))) }
          : {}),
        drafts,
        busy,
        error: error?.key ?? null,
        errorValues: error?.values,
        errorFiles: error?.files,
        errorRetry: error?.retryable,
        copied,
        mac: isMac,
        onReply: async (body, reopen, files) => {
          if (!(await named())) return false
          const next = await write(() => client.call('specs.comments.reply', { params: { ...params, threadId: selected.id }, body: { body, ...(reopen ? { reopen: true } : {}) } }, postKey(selected.id, reopen, body)), selected.membersOnly)
          if (!next) return false
          lastPost.current = null
          store.upsert(next)
          const commentId = files.length > 0 ? ownLastComment(next, userId) : null
          if (commentId) await attachFiles(next.id, commentId, files)
          return true
        },
        onEdit: async (commentId, body) => {
          const comment = await write(() => client.call('specs.comments.edit', { params: { ...params, commentId }, body: { body } }), selected.membersOnly)
          if (comment) store.upsert(withComment(store.get(selected.id) ?? selected, comment))
          return comment !== null
        },
        onDelete: (commentId) =>
          void run(async () => {
            const comment = await client.call('specs.comments.delete', { params: { ...params, commentId } })
            store.upsert(withComment(store.get(selected.id) ?? selected, comment))
          }),
        onResolve: (rating) => void run(async () => store.upsert(await client.call('specs.comments.resolve', { params: { ...params, threadId: selected.id }, ...(rating ? { body: { rating } } : {}) }))),
        onReopen: () => void run(async () => store.upsert(await client.call('specs.comments.reopen', { params: { ...params, threadId: selected.id } }))),
        onCopyLink: () => {
          const link = threadLink(window.location, ctx.kind, selected.id)
          void navigator.clipboard?.writeText(link).then(
            () => {
              setCopied(true)
              setTimeout(() => alive.current && setCopied(false), 2000)
            },
            () => undefined,
          )
        },
        onShow: () => void showThreadText(ctx.editor, store, selected.id),
        ...(selected.question && !ctx.shared && !ctx.guest ? { onShowSource: (anchor: string) => showSourcesOf(client, ctx.orgId, ctx.documentId, anchor) } : {}),
        ...(selected.question && mayEditSources(ctx) && !ctx.shared ? { onUseAsSource: (commentId: string) => void takeReply(selected.id, commentId) } : {}),
        onClose: () => {
          setError(null)
          store.select(null)
        },
        onRetry: () => error?.retry(),
        sendAgain,
      }
    : null

  const post = async (d: NewThreadDraft, body: string) => {
    if (!(await named())) return false
    const made = await write(() => client.call('specs.comments.createThread', { params: { ...params, documentId: ctx.documentId }, body: { anchor: d.anchor, body, ...(membersOnly ? { membersOnly } : {}) } }, postKey(ctx.documentId, d.anchor, body, membersOnly)), membersOnly)
    if (!made) return false
    lastPost.current = null
    keepNew(false)
    store.upsert(made)
    store.startNewThread(null)
    store.select(made.id)
    return true
  }

  const view = (
    <CommentsPanelView
      status={store.loaded() ? 'ready' : store.failed() ? 'error' : 'loading'}
      shown={shown}
      filter={filter}
      counts={counts}
      placed={placed}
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
              membersOnly,
              onMembersOnly: keepNew,
              drafts,
              busy,
              error: error?.key ?? null,
              mac: isMac,
              onPost: (body) => post(draft, body),
              onCancel: () => {
                setError(null)
                store.startNewThread(null)
              },
              onRetry: () => error?.retry(),
              sendAgain,
            }
          : null
      }
      onFilter={setFilter}
      onOpen={(id) => {
        setError(null)
        store.setNotice(null)
        store.startNewThread(null)
        store.select(id)
        void showThreadText(ctx.editor, store, id)
      }}
      onRetry={() => void store.refresh()}
      onFromWord={offersWord ? () => setFromWord(true) : undefined}
    />
  )
  return (
    <>
      {view}
      {nameDialog}
      {fromWord && <ReturnedFileDialog orgId={ctx.orgId} documentId={ctx.documentId} client={client} onClose={() => setFromWord(false)} onAdded={() => void store.refresh()} />}
    </>
  )
}
