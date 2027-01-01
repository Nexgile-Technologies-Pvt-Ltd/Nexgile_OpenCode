import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, MessageSquare, X } from 'lucide-react'
import { cn } from '../../lib/utils'

/**
 * The answers to a plan that Plan mode ended with `plan_exit` (MSH-02), as the Coding Agent's plan
 * review offers them:
 *
 * - Review: the waiting comments on the plan (select text in the plan and add a note) and a box
 *   for overall feedback; Submit sends them and the agent revises the plan (keep planning).
 * - Proceed: implement the plan here; the session switches to Code. The waiting comments go with it.
 * - Start a new session: a new Code session reads the plan file.
 *
 * Once answered, the card says what was decided and shows the words sent with it.
 */

export type PlanExitChoice = 'implement' | 'refine' | 'fresh'

/** A comment on selected plan text, waiting to be sent (an annotation note on the plan message). */
export interface PlanExitComment {
  /** The annotation that holds it, so the chat can mark it sent */
  id: string
  quote: string
  comment: string
  applied?: boolean
}

/** Preview edits stay with the document, including errors and retries, rather than starting a chat. */
export function PlanDocumentReview({ storageKey, comments, onEdit, onRemoveComment, onFeedbackChange, externalBusy = false, toolbar, open = true, onClose, documentLabel = 'plan' }: {
  storageKey: string
  comments: PlanExitComment[]
  onEdit: (action: 'apply' | 'undo' | 'cancel' | 'status', entry?: { quote: string; instruction: string; id?: string }) => Promise<import('@nexgile/shared/protocol').PlanPreviewEditResult>
  onRemoveComment?: (id: string) => void
  onFeedbackChange?: (value: string) => void
  externalBusy?: boolean
  toolbar?: React.ReactNode
  open?: boolean
  onClose?: () => void
  documentLabel?: 'plan' | 'document'
}) {
  const { t } = useTranslation()
  const [feedback, setFeedback] = React.useState(() => {
    try { return localStorage.getItem(storageKey) ?? '' } catch { return '' }
  })
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  React.useEffect(() => { onFeedbackChange?.(feedback) }, [feedback, onFeedbackChange])
  const [active, setActive] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState('')
  const [historyOpen, setHistoryOpen] = React.useState(false)
  React.useEffect(() => { if (!open) setHistoryOpen(false) }, [open])
  const [canUndo, setCanUndo] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const running = React.useRef(false)
  const cancelled = React.useRef(false)
  const editRef = React.useRef(onEdit)
  editRef.current = onEdit
  React.useEffect(() => {
    let mounted = true
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => void editRef.current('status').then(result => {
      if (!mounted) return
      setCanUndo(result.canUndo)
      if (!running.current) setBusy(result.busy)
      if (result.busy || open) timer = setTimeout(refresh, 1000)
    }).catch(() => { if (mounted) timer = setTimeout(refresh, 1000) })
    refresh()
    return () => { mounted = false; clearTimeout(timer) }
  }, [storageKey, open])
  const updateFeedback = (value: string) => {
    setFeedback(value)
    try { value ? localStorage.setItem(storageKey, value) : localStorage.removeItem(storageKey) } catch { /* The draft still works in memory when browser storage is unavailable. */ }
  }
  const apply = async (entries: Array<{ quote: string; instruction: string; id?: string }>) => {
    if (running.current || busy || externalBusy) return
    running.current = true
    cancelled.current = false
    setBusy(true)
    setNotice('')
    let failures = 0
    try {
      for (const entry of entries) {
        if (cancelled.current) break
        const key = entry.id ?? 'feedback'
        setActive(key)
        setErrors(current => { const next = { ...current }; delete next[key]; return next })
        try {
          const result = await editRef.current('apply', entry)
          setCanUndo(result.canUndo)
          if (!entry.id) updateFeedback('')
        } catch (error) {
          failures++
          if (error instanceof Error && /cancelled|timed out/i.test(error.message)) cancelled.current = true
          setErrors(current => ({ ...current, [key]: error instanceof Error ? error.message : String(error) }))
        }
      }
      setNotice(cancelled.current ? t('planReview.editCancelledUnappliedCommentsAreKept') : failures ? t('planReview.someEditsCouldNotBeApplied') : t(documentLabel === 'plan' ? 'planReview.appliedPlan' : 'planReview.appliedDocument'))
    } finally {
      setActive(null)
      try {
        const status = await editRef.current('status')
        setCanUndo(status.canUndo)
        setBusy(status.busy)
      } catch { setBusy(true) }
      finally { running.current = false }
    }
  }
  const pending = comments.filter(comment => !comment.applied)
  const applied = comments.filter(comment => comment.applied)
  const locked = busy || externalBusy
  const submit = () => {
    onClose?.()
    void apply([
    ...pending.map(comment => ({ id: comment.id, quote: comment.quote, instruction: comment.comment })),
    ...(feedback.trim() ? [{ quote: '', instruction: feedback.trim() }] : []),
    ])
  }
  return (
    <div className="relative" onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); onClose?.() } }}>
      <div className="flex flex-wrap items-center justify-end gap-1 px-3 py-2" data-plan-preview-toolbar>
        {toolbar}
        <button type="button" disabled={!canUndo || locked} className="rounded px-2 py-1 text-label disabled:opacity-50" data-plan-preview-undo onClick={async () => {
          if (running.current) return
          running.current = true
          setBusy(true)
          try { const result = await onEdit('undo'); setCanUndo(result.canUndo); setNotice(t('planReview.lastPreviewEditUndone')); setErrors({}) }
          catch (error) { setNotice(error instanceof Error ? error.message : String(error)) }
          finally { running.current = false; setBusy(false) }
        }}>{t('planReview.undoEdit')}</button>
      </div>
      <div hidden={!open} className="absolute right-2 top-full z-floating-menu w-[360px] max-w-[calc(100%_-_1rem)] rounded-lg border border-subtle bg-background shadow-modal-small" data-plan-review-card>
      <div className="flex max-h-[min(360px,50vh)] flex-col gap-2 overflow-hidden p-3" data-plan-exit-review aria-label={t(documentLabel === 'plan' ? 'planReview.reviewPlan' : 'planReview.reviewDocument')} role="group">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <span className="text-label font-medium">{t(documentLabel === 'plan' ? 'planReview.reviewPlan' : 'planReview.reviewDocument')}</span>
        {onClose && <button type="button" aria-label={t('planReview.closeReview')} onClick={onClose} className="rounded p-1 text-secondary"><X aria-hidden className="size-3.5" /></button>}
      </div>
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto">
      {notice && (notice !== t(documentLabel === 'plan' ? 'planReview.appliedPlan' : 'planReview.appliedDocument') || (!pending.length && !feedback.trim())) && <p role="status" className="m-0 text-label-sm">{notice}</p>}
      {active && <p role="status" className="m-0 text-label-sm">{active === 'feedback' ? t('planReview.applyingOverallFeedback') : t('planReview.updatingTheSelectedPassage')}</p>}
      <p className="m-0 text-label-sm text-secondary">{t(documentLabel === 'plan' ? 'planReview.howPlan' : 'planReview.howDocument')}</p>
      {applied.length > 0 && <details open={historyOpen} onToggle={event => setHistoryOpen(event.currentTarget.open)} className="shrink-0 text-label-sm" data-plan-comment-history>
        <summary className="cursor-pointer text-secondary">{t('planReview.appliedComments', { number: applied.length })}</summary>
        <div className="mt-2 max-h-24 space-y-2 overflow-y-auto">
          {applied.map(entry => <div key={entry.id} data-plan-exit-comment={entry.id} className="rounded-md bg-fill-hover p-2.5">
            <blockquote className="m-0 max-h-16 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-subtle pl-2 text-tertiary">{entry.quote}</blockquote>
            <p className="my-1 whitespace-pre-wrap">{entry.comment}</p>
            <span data-plan-comment-applied>{t('planReview.applied')}</span>
          </div>)}
        </div>
      </details>}
      <div className="max-h-28 shrink-0 space-y-2 overflow-y-auto">
      {pending.map((entry, index) => (
        <div key={entry.id} data-plan-exit-comment={entry.id} className="rounded-md bg-fill-hover p-2.5 text-label-sm">
          <blockquote className="m-0 max-h-16 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-subtle pl-2 text-tertiary">{entry.quote}</blockquote>
          <p className="my-1 whitespace-pre-wrap">{entry.comment}</p>
            {errors[entry.id] && <p role="alert" className="my-1 text-destructive">{errors[entry.id]}</p>}
            <div className="flex justify-end gap-2">
              {errors[entry.id] && <button type="button" disabled={locked} className="rounded border border-subtle px-2 py-1" onClick={() => void apply([{ id: entry.id, quote: entry.quote, instruction: entry.comment }])}>{t('planReview.retryComment')}</button>}
              {onRemoveComment && <button type="button" aria-label={t('planReview.deleteComment', { index: index + 1 })} disabled={locked} onClick={() => onRemoveComment(entry.id)}>{t('planReview.delete')}</button>}
            </div>
        </div>
      ))}
      </div>
      <label className="text-label-sm" htmlFor={`${storageKey}-feedback`}>{t('planReview.overallFeedbackOptional')}</label>
      <textarea id={`${storageKey}-feedback`} data-plan-exit-feedback aria-label={t('planReview.overallFeedback')} rows={2} value={feedback} disabled={locked}
        placeholder={t(documentLabel === 'plan' ? 'planReview.wholePlan' : 'planReview.wholeDocument')}
        onChange={event => updateFeedback(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !locked) { event.preventDefault(); submit() } }}
        className="min-h-[56px] max-h-28 w-full shrink-0 resize-y rounded-md border border-[color:var(--border-control)] bg-background px-2.5 py-2 text-label" />
      {errors.feedback && <p role="alert" className="m-0 text-label-sm text-destructive">{errors.feedback}</p>}
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2">
        <span className="text-label-sm text-tertiary">{pending.length ? t('planReview.waiting', { count: pending.length }) : t('planReview.selectTextToAddAComment')}</span>
        {locked ? <button type="button" className="rounded border border-subtle px-3 py-1.5 text-label" onClick={() => {
          cancelled.current = true
          void onEdit('cancel').catch(error => setNotice(error instanceof Error ? error.message : String(error)))
        }}>{t('planReview.cancelEdit')}</button> : <button type="button" data-plan-exit-submit disabled={!pending.length && !feedback.trim()} onClick={submit}
          className="rounded-md bg-accent-solid px-3 py-1.5 text-label text-on-accent disabled:opacity-60">{t('planReview.submit')}</button>}
      </div>
      </div>
      </div>
    </div>
  )
}

export interface PlanExitReview {
  feedback: string
  comments: PlanExitComment[]
}

interface PlanExitChoicesProps {
  busy?: boolean
  /** The answer already given, if any */
  decision?: PlanExitChoice
  /** Whether the buttons are offered (only the last plan of the session) */
  active: boolean
  /** Comments on the plan not sent yet */
  comments?: PlanExitComment[]
  feedback?: string
  /** Whether the review box is open (it shows under the footer: `PlanExitReviewPanel`) */
  reviewOpen?: boolean
  onToggleReview?: () => void
  onChoose?: (choice: PlanExitChoice, review?: PlanExitReview) => void | Promise<void>
  /** False for a person who may answer with a review, but not let the plan be carried out: only Review is offered */
  mayProceed?: boolean
  className?: string
}

export function PlanExitChoices({ decision, active, comments = [], feedback = '', reviewOpen = false, onToggleReview, onChoose, mayProceed = true, className, busy = false }: PlanExitChoicesProps) {
  const { t } = useTranslation()
  const [pending, setPending] = React.useState<PlanExitChoice | null>(null)

  if (decision) return null
  if (!active || !onChoose) return null

  const choose = (choice: PlanExitChoice, review?: PlanExitReview) => {
    setPending(choice)
    Promise.resolve(onChoose(choice, review)).finally(() => setPending(null))
  }
  const button = 'motion-press state-overlay inline-flex h-control shrink-0 items-center gap-1.5 rounded-md px-2.5 text-label select-none disabled:opacity-60'
  const review = feedback.trim() || comments.length > 0 ? { feedback: feedback.trim(), comments } : undefined

  return (
    <div role="group" aria-label={t('plan.exit.label')} className={cn('flex flex-wrap items-center justify-end gap-1.5', className)}>
      {mayProceed && <button
        type="button"
        data-plan-exit-choice="fresh"
        disabled={pending !== null || busy}
        onClick={() => choose('fresh', review)}
        className={cn(button, 'text-secondary hover:bg-fill-hover')}
      >
        {t('plan.exit.fresh')}
      </button>}
      <button
        type="button"
        data-plan-exit-choice="refine"
        aria-expanded={reviewOpen}
        disabled={pending !== null}
        onClick={onToggleReview}
        className={cn(button, 'bg-fill-hover text-secondary')}
      >
        {t('plan.exit.review')}
        {comments.length > 0 && <CommentCount count={comments.length} label={t('plan.exit.commentsWaiting', { count: comments.length })} />}
        <ChevronDown aria-hidden className={cn('size-3.5 opacity-80 transition-transform', reviewOpen && 'rotate-180')} />
      </button>
      {mayProceed && <button
        type="button"
        data-plan-exit-choice="implement"
        disabled={pending !== null || busy}
        onClick={() => choose('implement', review)}
        className={cn(button, 'bg-accent-solid font-medium text-on-accent')}
        title={comments.length > 0 ? t('plan.exit.commentsWithProceed', { count: comments.length }) : undefined}
      >
        {t('plan.exit.proceed')}
        {comments.length > 0 && <CommentCount count={comments.length} label={t('plan.exit.commentsWithProceed', { count: comments.length })} />}
      </button>}
    </div>
  )
}

function CommentCount({ count, label }: { count: number; label: string }) {
  return (
    <span role="img" aria-label={label} title={label} className="inline-flex items-center gap-0.5 text-label-sm opacity-90" data-plan-exit-comment-count={count}>
      <MessageSquare aria-hidden className="size-3" />
      {count}
    </span>
  )
}

/**
 * The review box under the plan (the Coding Agent's Review): the comments waiting on the plan,
 * overall feedback, and Submit, which sends them all at once (keep planning).
 */
export function PlanExitReviewPanel({
  comments = [],
  onSubmit,
  feedback: controlledFeedback,
  onFeedbackChange,
  onRemoveComment,
  commentHint,
}: {
  comments?: PlanExitComment[]
  onSubmit: (review: PlanExitReview) => void | Promise<void>
  feedback?: string
  onFeedbackChange?: (feedback: string) => void
  onRemoveComment?: (id: string) => void
  commentHint?: string
}) {
  const { t } = useTranslation()
  const [localFeedback, setLocalFeedback] = React.useState('')
  const feedback = controlledFeedback ?? localFeedback
  const setFeedback = onFeedbackChange ?? setLocalFeedback
  const [sending, setSending] = React.useState(false)
  const hasDraft = feedback.trim().length > 0 || comments.length > 0
  const submit = () => {
    if (!hasDraft || sending) return
    setSending(true)
    Promise.resolve(onSubmit({ feedback: feedback.trim(), comments })).finally(() => setSending(false))
  }

  return (
    <div className="flex flex-col gap-2 border-t border-subtle px-4 py-3" data-plan-exit-review aria-label={t('plan.exit.reviewHeading')} role="group">
      <div className="text-label font-medium text-foreground">{t('plan.exit.reviewHeading')}</div>
      {comments.length > 0 ? (
        <ol className="m-0 flex max-h-[40vh] list-none flex-col gap-2 overflow-y-auto p-0">
          {comments.map((entry, index) => (
            <li key={entry.id} className="rounded-md bg-fill-hover px-2.5 py-2" data-plan-exit-comment={entry.id}>
              {onRemoveComment && (
                <button type="button" disabled={sending} onClick={() => onRemoveComment(entry.id)} aria-label={t('markdownReview.deleteCommentN', { n: index + 1 })} className="float-right ml-2 rounded p-1 text-tertiary hover:text-foreground">
                  <X aria-hidden className="size-3.5" />
                </button>
              )}
              {entry.quote && <div className="line-clamp-2 border-l-2 border-subtle pl-2 text-label-sm text-tertiary">{entry.quote}</div>}
              {entry.comment && <div className="mt-1 whitespace-pre-wrap text-label text-foreground">{entry.comment}</div>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="m-0 text-label-sm text-tertiary">{commentHint ?? t('plan.exit.commentHint')}</p>
      )}
      <textarea
        aria-label={t('plan.exit.feedbackLabel')}
        placeholder={t('plan.exit.feedbackPlaceholder')}
        value={feedback}
        rows={3}
        disabled={sending}
        data-plan-exit-feedback
        onChange={event => setFeedback(event.target.value)}
        onKeyDown={event => {
          // Ctrl/Cmd+Enter submits; plain Enter is a new line (a box for a paragraph)
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            submit()
          }
        }}
        className="min-h-[64px] w-full resize-y rounded-md border border-[color:var(--border-control)] bg-background px-2.5 py-2 text-label text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-label-sm text-tertiary">
          {comments.length > 0 && t('plan.exit.commentsPending', { count: comments.length })}
        </span>
        <button
          type="button"
          data-plan-exit-submit
          disabled={!hasDraft || sending}
          onClick={submit}
          className="motion-press state-overlay inline-flex h-control shrink-0 items-center rounded-md bg-accent-solid px-3 text-label font-medium text-on-accent select-none disabled:opacity-60"
        >
          {sending ? t('plan.exit.sending') : t('plan.exit.submit')}
        </button>
      </div>
    </div>
  )
}

/** What was decided, with the words sent with it (the Coding Agent's decision line and echo row). */
export function PlanExitDecision({
  decision,
  review,
  className,
}: {
  decision: PlanExitChoice
  review?: { feedback: string; comments: Array<{ quote: string; comment: string }> }
  className?: string
}) {
  const { t } = useTranslation()
  const comments = review?.comments ?? []
  const line = decision === 'implement'
    ? t('plan.exit.decidedImplement')
    : decision === 'fresh'
      ? t('plan.exit.decidedFresh')
      : comments.length > 0
        ? t('plan.exit.decidedRefineComments', { count: comments.length })
        : review?.feedback
          ? t('plan.exit.decidedRefineFeedback')
          : t('plan.exit.decidedRefine')
  return (
    <span data-plan-exit-decision={decision} className={cn('inline-flex items-center gap-1 text-label-sm text-tertiary', className)}>
      <Check aria-hidden className="size-3.5" />
      {line}
    </span>
  )
}

/** The words sent with an answer, under the plan: the feedback, then each comment under its excerpt. */
export function PlanExitReviewEcho({ review }: { review?: { feedback: string; comments: Array<{ quote: string; comment: string }> } }) {
  if (!review || (!review.feedback && review.comments.length === 0)) return null
  return (
    <div className="flex flex-col gap-2 border-t border-subtle px-4 py-3 text-label" data-plan-exit-echo>
      {review.feedback && <div className="whitespace-pre-wrap text-foreground">{review.feedback}</div>}
      {review.comments.map((entry, index) => (
        <div key={index}>
          {entry.quote && <div className="line-clamp-2 border-l-2 border-subtle pl-2 text-label-sm text-tertiary">{entry.quote}</div>}
          {entry.comment && <div className="mt-1 whitespace-pre-wrap text-foreground">{entry.comment}</div>}
        </div>
      ))}
    </div>
  )
}
