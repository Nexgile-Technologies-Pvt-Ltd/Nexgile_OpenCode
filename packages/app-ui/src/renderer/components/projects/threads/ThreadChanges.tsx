/**
 * **Review changes** (THR-11, issue #152), after the Coding Agent's "Reviewing a thread's
 * changes": what a thread changed, at the top of its pane, in place of its steps. Esc closes it
 * and never stops the thread.
 *
 * - For a thread with a worktree: everything it changed since its branch left its base, committed
 *   or not. For one in the person's folder: the folder's uncommitted changes (can include theirs).
 * - **Show**: all changes or **Last turn**, and one file of the set. Each line has its numbers
 *   before and after the change; the note under it says which set is listed.
 * - **Compared with**: what all changes are counted from: the thread's base, or another branch.
 * - **Refresh changes** reads them again; they are also read again at the end of each turn.
 * - A comment on a line (its comment button, or Tab to a file's lines, arrows, Enter) is sent now
 *   (**Send**, Ctrl+Enter) or kept (**Add to review**) and sent with the others
 *   (**Send all comments**, which stays in sight below the lines), as the person's message, file and
 *   line quoted. Kept comments stay with their thread while the review is closed; they are forgotten
 *   when the window reloads.
 *
 * On a phone (EVR-2) the number of the pull request and the counts stand under the title, long lines wrap, each line
 * has the one number that it is known by, and a press on a line shows its comment button.
 *
 * The pane only reads: nothing in it changes a file.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, MessageSquarePlus, RefreshCw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FilePath } from '@/components/ui/file-path'
import { Textarea } from '@/components/ui/textarea'
import { SettingsMenuSelect } from '@/components/settings'
import {
  REVIEW_BRANCH_FILTER_AT,
  reviewCommentsMessage,
  reviewRows,
  threadChangesNote,
  type ReviewComment,
  type ReviewRow,
  type ThreadChangedFile,
  type ThreadChanges as Changes,
  type ThreadChangesShow,
} from '@nexgile/shared/threads/review'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { cn } from '@/lib/utils'
import { toastWithUndo, withItemBack } from '@/lib/undo-toast'
import { keepComments, keptComments, type KeptComment } from './kept-comments'
import { typedCommentsOf, type TypedComments } from './review-drafts'

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const lineKey = (path: string, row: Pick<ReviewRow, 'oldNo' | 'newNo' | 'kind'>) => `${path}\u0000${row.kind === 'removed' ? `o${row.oldNo}` : `n${row.newNo}`}`

export function ThreadChanges({ workspaceId, projectSlug, thread, onClose, onSum }: {
  workspaceId: string
  projectSlug: string
  thread: ThreadRecord
  onClose: () => void
  /** What is listed, in one line ("#1 · 2 files, +61 −1"), for a phone's header; undefined while it is not known. */
  onSum?: (sum: string | undefined) => void
}) {
  const { t, i18n } = useTranslation()
  const [show, setShow] = useState<ThreadChangesShow>('all')
  const [file, setFile] = useState<string>('')
  const [compareWith, setCompareWith] = useState<string | undefined>(undefined)
  const [missing, setMissing] = useState<string | undefined>(undefined)
  const [changes, setChanges] = useState<Changes | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [kept, setKept] = useState<KeptComment[]>(() => keptComments(workspaceId, projectSlug, thread.id))
  useEffect(() => keepComments(workspaceId, projectSlug, thread.id, kept), [workspaceId, projectSlug, thread.id, kept])
  const [sendingAll, setSendingAll] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const next = await window.electronAPI.threads.getThreadChanges(workspaceId, projectSlug, thread.id, { show, compareWith })
      if (next.missingBranch) {
        // The branch went: this compares with the base, and the note stays until another is picked.
        setMissing(next.missingBranch)
        setCompareWith(undefined)
      }
      setChanges(next)
      setError(null)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setLoading(false)
    }
  }, [workspaceId, projectSlug, thread.id, show, compareWith])

  // Read again when the choice changes and at the end of each of the thread's turns.
  useEffect(() => { void load() }, [load, thread.running, thread.lastReport?.at])

  const files = changes?.files ?? []
  const shownFiles = file ? files.filter(f => f.path === file) : files
  const lastTurnDisabled = changes ? !changes.lastTurnAt : true
  const lastTurnWhy = changes?.lastTurnUnavailable === 'too_large' ? t('threads.review.lastTurnTooLarge') : t('threads.review.lastTurnNone')
  const note = changes ? threadChangesNote({ ...changes, lastTurnAt: changes.lastTurnAt ? new Date(changes.lastTurnAt).toLocaleString(i18n.language) : undefined }) : null
  const canCompare = changes?.kind === 'worktree' && !!changes.base && !!changes.branches

  const compareOptions = useMemo(() => [
    { value: '', label: t('threads.review.base', { branch: changes?.base ?? '' }) },
    ...(changes?.branches ?? []).map(b => ({ value: b, label: b })),
  ], [changes?.base, changes?.branches, t])
  const fileOptions = [{ value: '', label: t('threads.review.allFiles', { count: files.length }) }, ...files.map(f => ({ value: f.path, label: f.path }))]

  const counts = t('threads.review.sum', { count: files.length, added: files.reduce((all, f) => all + f.added, 0), removed: files.reduce((all, f) => all + f.removed, 0) })
  const sum = files.length === 0 ? undefined : thread.pr ? t('threads.pr.line', { pr: thread.pr.number, status: counts }) : counts
  useEffect(() => { onSum?.(sum) }, [onSum, sum])

  const send = async (comments: ReviewComment[]): Promise<string | null> => {
    try {
      await window.electronAPI.threads.sendToThread(workspaceId, projectSlug, thread.id, reviewCommentsMessage(comments))
      return null
    } catch (err) {
      return errorText(err)
    }
  }
  const sendOne = async (comment: ReviewComment): Promise<boolean> => {
    const why = await send([comment])
    if (why) {
      setKept(prev => [...prev, { id: `${Date.now()}-${prev.length}`, comment, error: why }])
      return false
    }
    return true
  }
  const dropKept = (id: string) => {
    const at = kept.findIndex(k => k.id === id)
    const gone = kept[at]
    if (!gone) return
    setKept(prev => prev.filter(k => k.id !== id))
    toastWithUndo(t('threads.review.dropped'), () => setKept(prev => withItemBack(prev, gone, at)), { id: `review-comment:${id}` })
  }
  const sendAll = async () => {
    if (kept.length === 0 || sendingAll) return
    setSendingAll(true)
    const why = await send(kept.map(k => k.comment))
    setSendingAll(false)
    if (why) setKept(prev => prev.map(k => ({ ...k, error: why })))
    else setKept([])
  }

  return (
    <div
      className="space-y-2 has-[.pane-empty]:flex has-[.pane-empty]:flex-1 has-[.pane-empty]:flex-col"
      data-testid="thread-review"
      onKeyDown={(event) => {
        // Esc closes the review, and never stops the thread (the pane's Esc).
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        onClose()
      }}
    >
      <div className="flex flex-wrap items-center gap-2 px-3">
        <h3 className="text-label font-semibold in-data-compact:hidden">{t('threads.review.title')}</h3>
        <div className="flex gap-1" role="group" aria-label={t('threads.review.show')}>
          <Button size="sm" variant={show === 'all' ? 'secondary' : 'ghost'} aria-pressed={show === 'all'} onClick={() => setShow('all')} data-testid="review-show-all">
            {t('threads.review.allChanges')}
          </Button>
          <span title={lastTurnDisabled ? lastTurnWhy : undefined}>
            <Button
              size="sm"
              variant={show === 'last_turn' ? 'secondary' : 'ghost'}
              aria-pressed={show === 'last_turn'}
              disabled={lastTurnDisabled && show !== 'last_turn'}
              onClick={() => { setShow('last_turn'); setFile('') }}
              data-testid="review-show-last-turn"
            >
              {t('threads.review.lastTurn')}
            </Button>
          </span>
        </div>
        {files.length > 1 && (
          <SettingsMenuSelect
            aria-label={t('threads.review.file')}
            value={file}
            options={fileOptions}
            onValueChange={setFile}
          />
        )}
        {canCompare && (
          <span title={show === 'last_turn' ? t('threads.review.compareDisabled') : undefined} data-testid="review-compare">
            <SettingsMenuSelect
              aria-label={t('threads.review.comparedWith')}
              value={compareWith ?? ''}
              options={compareOptions}
              disabled={show === 'last_turn'}
              searchable={(changes?.branches?.length ?? 0) > REVIEW_BRANCH_FILTER_AT}
              onValueChange={(value) => { setMissing(undefined); setCompareWith(value || undefined) }}
            />
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={() => void load()} disabled={loading} aria-label={t('threads.review.refresh')} title={t('threads.review.refresh')} data-testid="review-refresh">
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </Button>
          {/* On a phone the way back to its chat stands above */}
          <Button size="sm" variant="ghost" className="in-data-compact:hidden" onClick={onClose} aria-label={t('threads.review.close')} title={t('threads.review.close')} data-testid="review-close">
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
      {note && (
        <div
          // A phone has no height to say what the choice above it says already: everything, compared with its base
          className={cn('px-3 text-label-sm text-tertiary', show === 'all' && !compareWith && !missing && 'in-data-compact:hidden')}
          data-testid="review-note"
          data-kind={changes?.kind}
          data-show={changes?.show}
        >
          {t(note.key, note.values)}
          {missing && <> {t('threads.review.branchGone', { branch: missing, base: changes?.base ?? '' })}</>}
        </div>
      )}
      {error && <div className="px-3 text-label text-destructive" role="alert">{error}</div>}
      {changes === null && !error ? (
        <div className="flex items-center gap-2 px-3 py-2 text-label text-tertiary" role="status">
          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          {t('threads.review.loading')}
        </div>
      ) : changes?.noCommonHistory ? (
        <div className="pane-empty px-3 py-2 text-label text-tertiary" data-testid="review-no-history">{t('threads.review.noCommonHistory', { branch: changes.comparedWith ?? '' })}</div>
      ) : changes && files.length === 0 ? (
        <div className="pane-empty px-3 py-2 text-label text-tertiary" data-testid="review-empty">{t('threads.review.empty')}</div>
      ) : (
        <ul className="space-y-2" data-testid="review-files">
          {shownFiles.map(f => (
            <ReviewFile
              key={f.path}
              file={f}
              kept={kept.filter(k => k.comment.path === f.path)}
              typed={typedCommentsOf(workspaceId, projectSlug, thread.id)}
              onSend={sendOne}
              onKeep={(comment) => setKept(prev => [...prev, { id: `${Date.now()}-${prev.length}`, comment }])}
              onDrop={dropKept}
            />
          ))}
          {changes?.more && <li className="px-3 text-label-sm text-tertiary">{t('threads.review.more')}</li>}
        </ul>
      )}
      {kept.length > 0 && (
        // In sight wherever the person is in the lines: at the top it was out of view after the first file. On a phone it is a bar of its own: over the
        // narrow lines it covered the words
        <div className="pointer-events-none sticky bottom-2 z-[1] flex justify-end px-3 in-data-compact:-bottom-3 in-data-compact:border-t in-data-compact:px-0 in-data-compact:border-subtle in-data-compact:bg-background in-data-compact:py-3">
          <Button size="sm" className="pointer-events-auto shadow-elev-1 in-data-compact:w-full" onClick={() => void sendAll()} disabled={sendingAll} data-testid="review-send-all">
            {t('threads.review.sendAll', { count: kept.length })}
          </Button>
        </div>
      )}
    </div>
  )
}

/** One changed file: its name, counts and lines, with a comment button on each line. */
function ReviewFile({ file, kept, typed, onSend, onKeep, onDrop }: {
  file: ThreadChangedFile
  kept: KeptComment[]
  /** The text of each file's open comment box, kept while the review is closed. */
  typed: TypedComments
  onSend: (comment: ReviewComment) => Promise<boolean>
  onKeep: (comment: ReviewComment) => void
  onDrop: (id: string) => void
}) {
  const { t } = useTranslation()
  const rows = useMemo(() => (file.binary || file.tooLarge ? [] : reviewRows(file.before, file.after)), [file])
  const lines = rows.filter(r => r.kind !== 'gap')
  const [active, setActive] = useState(0)
  const [open, setOpenLine] = useState<string | null>(typed.get(file.path)?.line ?? null)
  const setOpen = (line: string | null) => {
    if (line !== typed.get(file.path)?.line) typed.delete(file.path)
    setOpenLine(line)
  }
  const listRef = useRef<HTMLDivElement>(null)

  const commentFor = (row: ReviewRow, text: string): ReviewComment => ({
    path: file.path,
    line: (row.kind === 'removed' ? row.oldNo : row.newNo) ?? 0,
    side: row.kind === 'removed' ? 'old' : 'new',
    quote: row.text,
    text,
  })

  return (
    <li className="rounded-md inset-ring inset-ring-border" data-review-file={file.path} data-status={file.status}>
      <div className="flex items-center gap-2 border-b border-border/50 px-3 py-1.5 text-label">
        <FilePath path={file.path} className="flex-1 font-mono text-label-sm" />
        <span className="text-label-sm text-tertiary">{t(`threads.review.status.${file.status}`)}</span>
        <span className="tabular-nums text-label-sm text-success">+{file.added}</span>
        <span className="tabular-nums text-label-sm text-destructive">−{file.removed}</span>
      </div>
      {file.binary || file.tooLarge ? (
        <div className="px-3 py-2 text-label-sm text-tertiary">{t(file.binary ? 'threads.review.binary' : 'threads.review.tooLarge')}</div>
      ) : (
        <div
          ref={listRef}
          className="overflow-x-auto py-1 font-mono text-label-sm focus:outline-none focus-visible:ring-1 focus-visible:ring-accent"
          tabIndex={0}
          role="list"
          aria-label={t('threads.review.lines', { file: file.path })}
          data-testid="review-file-lines"
          onKeyDown={(event) => {
            if ((event.target as HTMLElement).closest('textarea, button')) return
            if (event.key === 'ArrowDown') { event.preventDefault(); setActive(i => Math.min(lines.length - 1, i + 1)) }
            else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(i => Math.max(0, i - 1)) }
            else if (event.key === 'Enter' && lines[active]) { event.preventDefault(); setOpen(lineKey(file.path, lines[active]!)) }
          }}
        >
          {rows.map((row, index) => {
            if (row.kind === 'gap') return <div key={`gap-${index}`} className="px-3 text-tertiary" aria-hidden="true">⋯</div>
            const key = lineKey(file.path, row)
            const lineIndex = lines.indexOf(row)
            const here = kept.filter(k => lineKey(k.comment.path, { kind: k.comment.side === 'old' ? 'removed' : 'added', oldNo: k.comment.line, newNo: k.comment.line }) === key)
            return (
              <div key={key} role="listitem" data-line-kind={row.kind} data-old={row.oldNo} data-new={row.newNo}>
                <div
                  className={`group relative flex items-start whitespace-pre in-data-compact:whitespace-pre-wrap ${row.kind === 'added' ? 'bg-success/10' : row.kind === 'removed' ? 'bg-destructive/10' : ''} ${lineIndex === active ? 'outline outline-1 -outline-offset-1 outline-accent/40' : ''}`}
                  onClick={() => setActive(lineIndex)}
                >
                  <span className={cn('w-10 shrink-0 select-none pr-1 text-right text-tertiary tabular-nums', row.kind !== 'removed' && 'in-data-compact:hidden')}>{row.oldNo ?? ''}</span>
                  <span className={cn('w-10 shrink-0 select-none pr-1 text-right text-tertiary tabular-nums', row.kind === 'removed' && 'in-data-compact:hidden')}>{row.newNo ?? ''}</span>
                  <span className="w-4 shrink-0 select-none text-tertiary">{row.kind === 'added' ? '+' : row.kind === 'removed' ? '−' : ' '}</span>
                  <span className="min-w-0 flex-1 in-data-compact:pr-2 in-data-compact:wrap-anywhere">{row.text}</span>
                  <button
                    type="button"
                    tabIndex={-1}
                    // On the line that was tapped or moved to as well: a finger does not hover, and a long line runs below the button
                    // A finger's button is higher than three lines: it stands over the line, and only over that one
                    className={cn(
                      'mr-1 shrink-0 rounded bg-background px-1 text-tertiary hover:text-foreground pointer-coarse:absolute pointer-coarse:top-1/2 pointer-coarse:right-0 pointer-coarse:z-[1] pointer-coarse:inline-grid pointer-coarse:-translate-y-1/2 pointer-coarse:place-items-center pointer-coarse:shadow-elev-1',
                      lineIndex !== active && 'opacity-0 group-hover:opacity-100 pointer-coarse:hidden',
                    )}
                    onClick={(event) => { event.stopPropagation(); setActive(lineIndex); setOpen(key) }}
                    aria-label={t('threads.review.commentOn', { line: row.kind === 'removed' ? row.oldNo : row.newNo })}
                    data-testid="review-comment-line"
                  >
                    <MessageSquarePlus className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
                {here.map(k => (
                  <div key={k.id} className="ml-24 in-data-compact:ml-3 mr-3 my-1 rounded bg-fill-hover px-2 py-1 font-sans text-label whitespace-pre-wrap break-words" data-testid="review-kept-comment">
                    <div className="flex items-start gap-2">
                      <span className="flex-1">{k.comment.text}</span>
                      <button type="button" className="text-tertiary hover:text-foreground" onClick={() => onDrop(k.id)} aria-label={t('threads.review.dropComment')}>
                        <X className="size-3" aria-hidden="true" />
                      </button>
                    </div>
                    {k.error && <div className="text-label-sm text-destructive">{t('threads.review.notSent', { reason: k.error })}</div>}
                  </div>
                ))}
                {open === key && (
                  <CommentBox
                    key={key}
                    initial={typed.get(file.path)?.text ?? ''}
                    onChange={(text) => typed.set(file.path, { line: key, text })}
                    onCancel={() => { setOpen(null); listRef.current?.focus() }}
                    onKeep={(text) => { onKeep(commentFor(row, text)); setOpen(null); listRef.current?.focus() }}
                    onSend={async (text) => {
                      const ok = await onSend(commentFor(row, text))
                      setOpen(null)
                      listRef.current?.focus()
                      return ok
                    }}
                  />
                )}
              </div>
            )
          })}
        </div>
      )}
    </li>
  )
}

/** A comment on one line: **Send** (Ctrl+Enter) now, or **Add to review** to send with the others. */
function CommentBox({ initial, onChange, onSend, onKeep, onCancel }: { initial: string; onChange: (text: string) => void; onSend: (text: string) => Promise<boolean>; onKeep: (text: string) => void; onCancel: () => void }) {
  const { t } = useTranslation()
  const [text, setText] = useState(initial)
  const [sending, setSending] = useState(false)
  const words = text.trim()
  const send = async () => {
    if (!words || sending) return
    setSending(true)
    await onSend(words)
    setSending(false)
  }
  return (
    <div className="ml-24 in-data-compact:ml-3 mr-3 my-1 space-y-1 font-sans" data-testid="review-comment-box">
      <Textarea
        autoFocus
        rows={2}
        value={text}
        onChange={(event) => { setText(event.target.value); onChange(event.target.value) }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void send() }
          else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel() }
        }}
        placeholder={t('threads.review.commentPlaceholder')}
        aria-label={t('threads.review.comment')}
        className="min-h-11 resize-none text-label"
      />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={!words || sending} onClick={() => void send()} title={t('threads.review.sendHint')} data-testid="review-comment-send">
          {t('threads.review.send')}
        </Button>
        <Button size="sm" variant="ghost" disabled={!words} onClick={() => onKeep(words)} data-testid="review-comment-keep">
          {t('threads.review.addToReview')}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
      </div>
    </div>
  )
}
