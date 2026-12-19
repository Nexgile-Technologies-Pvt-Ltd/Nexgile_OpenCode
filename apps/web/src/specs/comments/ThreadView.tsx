/**
 * One comment thread (SPC-05 step 5): the text it is on (or "The text this comment was on was removed" with the quote,
 * or "On the whole document"), its comments in the order they arrived with who wrote each (a badge for an agent, an
 * automation, an MCP client or an API token; "Deleted user" once an account is gone), edit and delete on one's own
 * comments (edit for 7 days), delete for moderators, a reply box with mentions, Resolve and Reopen for the thread's
 * author and moderators, and **Copy link** (`…/<doc>?thread=<id>`).
 *
 * Bodies are drawn by `CommentMarkdown` (no raw HTML, links only to safe targets, no images). A comment's attachments
 * (SPC-17) show under it as thumbnails and file links, and the reply box has **Attach** (`CommentAttachments.tsx`).
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { COMMENT_LIMITS, type SpecComment, type SpecCommentThread } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { AttachPicker, CommentAttachmentList } from './CommentAttachments'
import { CommentMarkdown } from './markdown'
import { CommentComposer } from './MentionPicker'
import { commentAuthor, commentBadge, draftKey, type DraftStore, type MentionCandidate } from './model'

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
  people: readonly MentionCandidate[]
  drafts: DraftStore
  busy: boolean
  /** The sentence of the last failure (an i18n key), shown with Retry. */
  error: string | null
  copied: boolean
  mac?: boolean
  /** Files may be attached to a reply (SPC-17); not on a document shared with the person (EDT-7). True when absent. */
  canAttach?: boolean
  /** Posts the reply, then attaches `files` to it (SPC-17). */
  onReply(body: string, reopen: boolean, files: File[]): Promise<boolean>
  onEdit(commentId: string, body: string): Promise<boolean>
  onDelete(commentId: string): void
  onResolve(): void
  onReopen(): void
  onCopyLink(): void
  onShow(): void
  onClose(): void
  onRetry(): void
}

function When({ at, now }: { at: string; now: number }) {
  const { i18n } = useTranslation()
  return (
    <time dateTime={at} className="shrink-0 text-label-sm text-foreground/70">
      {relativeTime(at, now, i18n.language || 'en') ?? ''}
    </time>
  )
}

function CommentItem({ comment, props, editing, onEditing }: { comment: SpecComment; props: ThreadViewProps; editing: boolean; onEditing(on: boolean): void }) {
  const { t } = useTranslation()
  const author = commentAuthor(comment, t)
  const badge = commentBadge(comment)
  const deleted = comment.deletedAt !== null
  const mine = comment.authorUserId !== null && comment.authorUserId === props.userId
  const editable = mine && !deleted && props.canComment && props.now - Date.parse(comment.createdAt) <= COMMENT_LIMITS.editDays * 86_400_000
  const deletable = !deleted && ((mine && props.canComment) || props.canModerate)
  return (
    <li className="flex flex-col gap-1 px-2 py-2" data-comment-id={comment.id} data-comment-source={comment.source} data-comment-deleted={deleted ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-label-sm">
        <span className="min-w-0 truncate font-medium" data-comment-author="">
          {author}
        </span>
        {badge && (
          <span className="shrink-0 rounded border border-border bg-foreground/[0.04] px-1 text-label-sm font-medium" data-comment-badge={comment.source}>
            {t(badge)}
          </span>
        )}
        <When at={comment.createdAt} now={props.now} />
        {comment.editedAt && !deleted && <span className="text-label-sm text-foreground/60">{t('specs.comments.thread.edited')}</span>}
      </div>
      {deleted ? (
        <p className="text-label-sm italic text-foreground/60">{t('specs.comments.thread.deleted')}</p>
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
        />
      ) : (
        <>
          <CommentMarkdown body={comment.body} mentionLabel={(name) => t('specs.comments.thread.mention', { name })} />
          <CommentAttachmentList attachments={comment.attachments ?? []} />
        </>
      )}
      {!deleted && !editing && (editable || deletable) && (
        <div className="flex gap-1.5">
          {editable && (
            <SecondaryButton className="h-6 px-1.5 text-label-sm" disabled={props.busy} onClick={() => onEditing(true)} aria-label={t('specs.comments.thread.editOne', { name: author })} data-comment-edit="">
              {t('specs.comments.thread.edit')}
            </SecondaryButton>
          )}
          {deletable && (
            <SecondaryButton className="h-6 px-1.5 text-label-sm" disabled={props.busy} onClick={() => props.onDelete(comment.id)} aria-label={t('specs.comments.thread.deleteOne', { name: author })} data-comment-delete="">
              {t('specs.comments.thread.delete')}
            </SecondaryButton>
          )}
        </div>
      )}
    </li>
  )
}

export function ThreadView(props: ThreadViewProps) {
  const { t } = useTranslation()
  const { thread } = props
  const [editing, setEditing] = useState<string | null>(null)
  const [reopen, setReopen] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const resolved = thread.status === 'resolved'
  const canStatus = props.canComment && (thread.createdBy === props.userId || props.canModerate)
  const quote = thread.anchor.type === 'range' ? thread.anchor.quote.exact : null
  const headingId = `spec-comment-thread-${thread.id}`
  return (
    <section className="flex flex-col gap-2 rounded-md border border-border p-2" aria-labelledby={headingId} data-comment-thread-view={thread.id} data-comment-status={thread.status} data-comment-orphaned={thread.orphanedAt ? '' : undefined}>
      <div className="flex items-start justify-between gap-2">
        <h3 id={headingId} className="text-label-sm font-semibold">
          {resolved ? t('specs.comments.thread.resolvedHeading') : t('specs.comments.thread.heading')}
        </h3>
        <SecondaryButton className="h-6 px-1.5 text-label-sm" onClick={props.onClose} data-comment-close="">
          {t('specs.comments.thread.close')}
        </SecondaryButton>
      </div>
      {thread.orphanedAt ? (
        <div className="flex flex-col gap-0.5 text-label-sm" data-comment-orphaned-note="">
          <p className="font-medium">{t('specs.comments.thread.orphaned')}</p>
          {quote && <blockquote className="border-l-2 border-border pl-2 italic text-foreground/80">{quote}</blockquote>}
        </div>
      ) : quote !== null ? (
        <button type="button" className="rounded-sm border-l-2 border-accent pl-2 text-left text-label-sm italic text-foreground/80 outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default" onClick={props.onShow} disabled={!props.placed} data-comment-quote="">
          <span className="sr-only">{t('specs.comments.thread.showInDocument')} </span>
          {quote}
        </button>
      ) : (
        <p className="text-label-sm text-foreground/70">{t('specs.comments.thread.wholeDocument')}</p>
      )}
      {resolved && (
        <p className="text-label-sm text-foreground/80" data-comment-resolved-by="">
          {t('specs.comments.thread.resolvedBy', { name: thread.resolvedByName ?? t('specs.comments.deletedUser') })} {thread.resolvedAt && <When at={thread.resolvedAt} now={props.now} />}
        </p>
      )}
      {props.error !== null && (
        <div data-comment-error={props.error}>
          <Notice>
            <span className="flex flex-col items-start gap-1.5">
              <span>{t(props.error)}</span>
              <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onRetry} disabled={props.busy} data-comment-retry="">
                {t('specs.comments.panel.retry')}
              </SecondaryButton>
            </span>
          </Notice>
        </div>
      )}
      <ol className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.comments.thread.comments')} data-comment-list="">
        {thread.comments.map((c) => (
          <CommentItem key={c.id} comment={c} props={props} editing={editing === c.id} onEditing={(on) => setEditing(on ? c.id : null)} />
        ))}
      </ol>
      {props.canComment && (
        <div className="flex flex-col gap-1">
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
      <div className="flex flex-wrap gap-1.5">
        {canStatus &&
          (resolved ? (
            <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={props.onReopen} data-comment-reopen="">
              {t('specs.comments.thread.reopen')}
            </SecondaryButton>
          ) : (
            <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={props.onResolve} data-comment-resolve="">
              {t('specs.comments.thread.resolve')}
            </SecondaryButton>
          ))}
        <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onCopyLink} data-comment-copy-link="">
          {props.copied ? t('specs.comments.thread.linkCopied') : t('specs.comments.thread.copyLink')}
        </SecondaryButton>
      </div>
    </section>
  )
}
