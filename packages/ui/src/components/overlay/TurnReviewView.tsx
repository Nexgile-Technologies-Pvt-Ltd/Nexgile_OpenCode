/**
 * TurnReviewView - supervised review of the file changes an agent turn made.
 *
 * Shown inside MultiDiffPreviewOverlay when the host can review the turn
 * (the desktop app passes `review` controls). One card per file compares the
 * file before the turn with the file on disk now. Each change block (hunk)
 * gets Accept / Reject / Ask controls right under it, each file gets Accept /
 * Reject, and the overlay header has Accept all / Reject all.
 *
 * The component is presentational: the host performs the actions (rejecting
 * writes the old lines back to disk) and passes the refreshed review back in.
 */

import * as React from 'react'
import { useCallback, useMemo, useState } from 'react'
import { Check, FilePlus, FileText, MessageSquare, Undo2, X } from 'lucide-react'
import type { DiffLineAnnotation } from '@pierre/diffs/react'
import { ShikiDiffViewer } from '../code-viewer/ShikiDiffViewer'
import { usePlatform } from '../../context/PlatformContext'
import { sendsMessage } from '../../lib/send-key'
import { cn } from '../../lib/utils'
import { useTranslation } from 'react-i18next'

/** One contiguous block of changed lines. Line indexes are 0-based. */
export interface TurnReviewHunk {
  id: string
  oldStart: number
  oldLines: string[]
  newStart: number
  newLines: string[]
}

export interface TurnReviewFile {
  filePath: string
  status: 'added' | 'modified' | 'deleted' | 'unchanged'
  reviewable: boolean
  notReviewableReason?: string
  baselineExisted: boolean
  baselineContent: string
  currentExists: boolean
  currentContent: string
  hunks: TurnReviewHunk[]
  additions: number
  deletions: number
}

export interface TurnReview {
  files: TurnReviewFile[]
  untrackedToolCallIds: string[]
  pendingHunks: number
}

export type TurnReviewAction =
  | { type: 'accept' | 'reject'; scope: 'all' }
  | { type: 'accept' | 'reject'; scope: 'file'; filePath: string }
  | { type: 'accept' | 'reject'; scope: 'hunk'; filePath: string; hunkId: string }

export interface AskAboutHunkRequest {
  filePath: string
  hunk: TurnReviewHunk
  question: string
}

/** What a host passes to MultiDiffPreviewOverlay to turn on review mode. */
export interface TurnReviewControls {
  /** null while the first load is in flight */
  review: TurnReview | null
  loading?: boolean
  /** Last load or action error, shown above the files */
  error?: string | null
  /** Perform an action and refresh `review`. */
  onAction: (action: TurnReviewAction) => Promise<void> | void
  /** Ask the agent about one change (the inline chat on a hunk). */
  onAskAboutHunk?: (request: AskAboutHunkRequest) => Promise<void> | void
}

/** True when a file still has something to accept or reject. */
export function fileHasPendingChanges(file: TurnReviewFile): boolean {
  return file.reviewable && (file.hunks.length > 0 || file.baselineExisted !== file.currentExists)
}

/** True when the review has at least one reviewable file (otherwise hosts show the read-only diff). */
export function isTurnReviewUsable(review: TurnReview | null | undefined): boolean {
  return !!review && review.files.length > 0
}

function hunkLineLabel(hunk: TurnReviewHunk): string {
  if (hunk.newLines.length === 0) {
    const start = hunk.oldStart + 1
    const end = hunk.oldStart + hunk.oldLines.length
    return start === end ? `removed line ${start}` : `removed lines ${start}–${end}`
  }
  const start = hunk.newStart + 1
  const end = hunk.newStart + hunk.newLines.length
  return start === end ? `line ${start}` : `lines ${start}–${end}`
}

/** Where the hunk's controls go: under its last added line, or its last removed line. */
function hunkAnnotation(hunk: TurnReviewHunk): DiffLineAnnotation<string> {
  if (hunk.newLines.length > 0) {
    return { side: 'additions', lineNumber: hunk.newStart + hunk.newLines.length, metadata: hunk.id }
  }
  return { side: 'deletions', lineNumber: hunk.oldStart + hunk.oldLines.length, metadata: hunk.id }
}

function splitPath(filePath: string): { name: string; dir: string } {
  const normalized = filePath.replace(/\\/g, '/')
  const index = normalized.lastIndexOf('/')
  if (index < 0) return { name: filePath, dir: '' }
  return { name: normalized.slice(index + 1), dir: normalized.slice(0, index) }
}

const actionButton =
  'inline-flex shrink-0 whitespace-nowrap items-center gap-1 h-6 px-2 rounded-[6px] text-xs font-medium transition-colors disabled:opacity-50 disabled:cursor-default cursor-pointer'

function ReviewButton({
  kind,
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind: 'accept' | 'reject' | 'neutral' }) {
  return (
    <button
      type="button"
      className={cn(
        actionButton,
        kind === 'accept' && 'bg-success/10 text-success hover:bg-success/20',
        kind === 'reject' && 'bg-destructive/10 text-destructive hover:bg-destructive/20',
        kind === 'neutral' && 'bg-foreground/5 text-foreground/80 hover:bg-foreground/10',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}

// ============================================
// Per-hunk controls (rendered inside the diff)
// ============================================

function HunkControls({
  file,
  hunk,
  busy,
  onAction,
  onAskAboutHunk,
}: {
  file: TurnReviewFile
  hunk: TurnReviewHunk
  busy: boolean
  onAction: (action: TurnReviewAction) => void
  onAskAboutHunk?: (request: AskAboutHunkRequest) => Promise<void> | void
}) {
  const { t } = useTranslation()
  const { sendMessageKey } = usePlatform()
  const [asking, setAsking] = useState(false)
  const [question, setQuestion] = useState('')
  const [sent, setSent] = useState(false)
  const label = hunkLineLabel(hunk)

  const submitQuestion = useCallback(async () => {
    const text = question.trim()
    if (!text || !onAskAboutHunk) return
    await onAskAboutHunk({ filePath: file.filePath, hunk, question: text })
    setQuestion('')
    setAsking(false)
    setSent(true)
  }, [question, onAskAboutHunk, file.filePath, hunk])

  return (
    <div
      role="group"
      aria-label={t('turnReview.changeAt', { label })}
      className="flex flex-col gap-2 px-3 py-1.5 border-y border-foreground/5 bg-foreground/[0.02]"
      style={{ fontFamily: 'var(--font-sans, system-ui, sans-serif)' }}
    >
      <div className="flex items-center gap-1.5">
        <span className="text-[0.6875rem] text-foreground/65 mr-1">{label}</span>
        <ReviewButton
          kind="accept"
          disabled={busy}
          aria-label={t('turnReview.acceptChangeAt', { label })}
          onClick={() => onAction({ type: 'accept', scope: 'hunk', filePath: file.filePath, hunkId: hunk.id })}
        >
          <Check className="w-3 h-3" /> {t('turnReview.accept')}
        </ReviewButton>
        <ReviewButton
          kind="reject"
          disabled={busy}
          aria-label={t('turnReview.rejectChangeAt', { label })}
          onClick={() => onAction({ type: 'reject', scope: 'hunk', filePath: file.filePath, hunkId: hunk.id })}
        >
          <Undo2 className="w-3 h-3" /> {t('turnReview.reject')}
        </ReviewButton>
        {onAskAboutHunk && (
          <ReviewButton
            kind="neutral"
            aria-label={t('turnReview.askAboutChangeAt', { label })}
            aria-expanded={asking}
            onClick={() => { setAsking(v => !v); setSent(false) }}
          >
            <MessageSquare className="w-3 h-3" /> {t('turnReview.ask')}
          </ReviewButton>
        )}
        {sent && <span className="text-[0.6875rem] text-foreground/65">{t('turnReview.sentToTheChat')}</span>}
      </div>
      {asking && (
        <form
          className="flex items-start gap-2"
          onSubmit={(event) => { event.preventDefault(); void submitQuestion() }}
        >
          <textarea
            autoFocus
            rows={2}
            enterKeyHint={sendMessageKey === 'cmd-enter' ? 'enter' : 'send'}
            value={question}
            aria-label={t('turnReview.questionAboutChangeAt', { label })}
            placeholder={t('turnReview.askTheAgentAboutThisChange')}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (sendsMessage(event, sendMessageKey)) {
                event.preventDefault()
                void submitQuestion()
              } else if (event.key === 'Escape') {
                event.stopPropagation()
                setAsking(false)
              }
            }}
            className="flex-1 min-w-0 resize-none rounded-[6px] border border-[color:var(--border-control)] bg-background px-2 py-1.5 text-[0.8125rem] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent placeholder:text-foreground/65"
          />
          <ReviewButton kind="neutral" type="submit" disabled={!question.trim()} aria-label={t('turnReview.sendQuestion')}>
            {t('turnReview.send')}
          </ReviewButton>
        </form>
      )}
    </div>
  )
}

// ============================================
// File card
// ============================================

const STATUS_LABEL: Record<TurnReviewFile['status'], string> = {
  added: 'turnReview.added',
  modified: 'turnReview.modified',
  deleted: 'turnReview.deleted',
  unchanged: 'turnReview.unchanged',
}

function ReviewFileCard({
  file,
  busy,
  diffStyle,
  disableBackground,
  theme,
  onAction,
  onAskAboutHunk,
  onOpenFile,
  registerRef,
}: {
  file: TurnReviewFile
  busy: boolean
  diffStyle: 'unified' | 'split'
  disableBackground: boolean
  theme: 'light' | 'dark'
  onAction: (action: TurnReviewAction) => void
  onAskAboutHunk?: (request: AskAboutHunkRequest) => Promise<void> | void
  onOpenFile?: (filePath: string) => void
  registerRef?: (filePath: string, el: HTMLElement | null) => void
}) {
  const { t } = useTranslation()
  const { name, dir } = splitPath(file.filePath)
  const pending = fileHasPendingChanges(file)
  const hunksById = useMemo(() => new Map(file.hunks.map(h => [h.id, h])), [file.hunks])
  const annotations = useMemo(() => file.hunks.map(hunkAnnotation), [file.hunks])
  const renderAnnotation = useCallback((annotation: DiffLineAnnotation<string>) => {
    const hunk = hunksById.get(annotation.metadata)
    if (!hunk) return null
    return (
      <HunkControls file={file} hunk={hunk} busy={busy} onAction={onAction} onAskAboutHunk={onAskAboutHunk} />
    )
  }, [hunksById, file, busy, onAction, onAskAboutHunk])

  return (
    <section
      ref={(el) => registerRef?.(file.filePath, el)}
      aria-label={t('turnReview.changesIn', { name })}
      data-review-file={file.filePath}
      className="rounded-xl overflow-hidden bg-background shadow-minimal"
    >
      <header className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-foreground/5">
        <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-2">
          {file.status === 'added' ? <FilePlus className="w-4 h-4 text-success shrink-0" /> : <FileText className="w-4 h-4 text-foreground/65 shrink-0" />}
          <button
            type="button"
            className="max-w-[calc(100%-1.5rem)] shrink-0 text-[0.8125rem] font-semibold text-foreground truncate hover:underline cursor-pointer"
            title={file.filePath}
            onClick={() => onOpenFile?.(file.filePath)}
          >
            {name}
          </button>
          {dir && <span className="text-xs text-foreground/65 truncate min-w-0" title={dir}>{dir}</span>}
        </div>
        <span className="text-[0.6875rem] px-1.5 py-0.5 rounded-[4px] bg-foreground/5 text-foreground/65 shrink-0">
          {t(pending ? STATUS_LABEL[file.status] : 'turnReview.reviewed')}
        </span>
        {file.reviewable && (file.additions > 0 || file.deletions > 0) && (
          <span className="flex items-center gap-1.5 text-xs font-mono shrink-0">
            <span className="text-destructive">-{file.deletions}</span>
            <span className="text-success">+{file.additions}</span>
          </span>
        )}
        {pending && (
          <>
            <ReviewButton
              kind="reject"
              disabled={busy}
              aria-label={t('turnReview.rejectAllChangesIn', { name })}
              onClick={() => onAction({ type: 'reject', scope: 'file', filePath: file.filePath })}
            >
              <Undo2 className="w-3 h-3" /> {t('turnReview.rejectFile')}
            </ReviewButton>
            <ReviewButton
              kind="accept"
              disabled={busy}
              aria-label={t('turnReview.acceptAllChangesIn', { name })}
              onClick={() => onAction({ type: 'accept', scope: 'file', filePath: file.filePath })}
            >
              <Check className="w-3 h-3" /> {t('turnReview.acceptFile')}
            </ReviewButton>
          </>
        )}
      </header>
      {!file.reviewable ? (
        <p className="px-4 py-4 text-sm text-foreground/65">{file.notReviewableReason ?? t('turnReview.thisFileCannotBeReviewed')}</p>
      ) : file.hunks.length > 0 ? (
        <ShikiDiffViewer
          original={file.baselineContent}
          modified={file.currentContent}
          filePath={file.filePath}
          diffStyle={diffStyle}
          disableBackground={disableBackground}
          disableFileHeader
          theme={theme}
          lineAnnotations={annotations}
          renderAnnotation={renderAnnotation}
          className="h-auto"
        />
      ) : (
        <p className="px-4 py-4 text-sm text-foreground/65">
          {pending
            ? (file.currentExists ? t('turnReview.theTurnCreatedThisEmptyFile') : t('turnReview.theTurnDeletedThisFile'))
            : t('turnReview.allChangesInThisFileHave')}
        </p>
      )}
    </section>
  )
}

// ============================================
// Header (Accept all / Reject all)
// ============================================

export function TurnReviewHeaderActions({
  controls,
  busy,
  onAction,
}: {
  controls: TurnReviewControls
  busy: boolean
  onAction: (action: TurnReviewAction) => void
}) {
  const { t } = useTranslation()
  const review = controls.review
  const pendingFiles = review?.files.filter(fileHasPendingChanges).length ?? 0
  const pendingHunks = review?.pendingHunks ?? 0
  const anyPending = pendingFiles > 0
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="whitespace-nowrap text-xs text-foreground/65 mr-1" aria-live="polite">
        {anyPending
          ? `${pendingHunks} change${pendingHunks === 1 ? '' : 's'} to review`
          : t('turnReview.allChangesReviewed')}
      </span>
      <ReviewButton
        kind="reject"
        disabled={busy || !anyPending}
        aria-label={t('turnReview.rejectAllChanges')}
        onClick={() => onAction({ type: 'reject', scope: 'all' })}
      >
        <X className="w-3 h-3" /> {t('turnReview.rejectAll')}
      </ReviewButton>
      <ReviewButton
        kind="accept"
        disabled={busy || !anyPending}
        aria-label={t('turnReview.acceptAllChanges')}
        onClick={() => onAction({ type: 'accept', scope: 'all' })}
      >
        <Check className="w-3 h-3" /> {t('turnReview.acceptAll')}
      </ReviewButton>
    </div>
  )
}

// ============================================
// Body
// ============================================

export interface TurnReviewViewProps {
  controls: TurnReviewControls
  busy: boolean
  onAction: (action: TurnReviewAction) => void
  diffStyle: 'unified' | 'split'
  disableBackground: boolean
  theme: 'light' | 'dark'
  onOpenFile?: (filePath: string) => void
  registerFileRef?: (filePath: string, el: HTMLElement | null) => void
}

export function TurnReviewView({
  controls,
  busy,
  onAction,
  diffStyle,
  disableBackground,
  theme,
  onOpenFile,
  registerFileRef,
}: TurnReviewViewProps) {
  const { t } = useTranslation()
  const review = controls.review
  return (
    <div className="flex flex-col gap-4">
      {controls.error && (
        <div role="alert" className="px-4 py-3 rounded-[8px] text-sm text-destructive bg-destructive/5">
          {controls.error}
        </div>
      )}
      {review && review.untrackedToolCallIds.length > 0 && (
        <p className="px-1 text-xs text-foreground/65">
          {t('turnReview.someEditsInThisTurnWere')}
        </p>
      )}
      {review?.files.map(file => (
        <ReviewFileCard
          key={file.filePath}
          file={file}
          busy={busy}
          diffStyle={diffStyle}
          disableBackground={disableBackground}
          theme={theme}
          onAction={onAction}
          onAskAboutHunk={controls.onAskAboutHunk}
          onOpenFile={onOpenFile}
          registerRef={registerFileRef}
        />
      ))}
    </div>
  )
}
