import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, MessageSquare } from 'lucide-react'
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
}

export interface PlanExitReview {
  feedback: string
  comments: PlanExitComment[]
}

interface PlanExitChoicesProps {
  /** The answer already given, if any */
  decision?: PlanExitChoice
  /** Whether the buttons are offered (only the last plan of the session) */
  active: boolean
  /** Comments on the plan not sent yet */
  comments?: PlanExitComment[]
  /** Whether the review box is open (it shows under the footer: `PlanExitReviewPanel`) */
  reviewOpen?: boolean
  onToggleReview?: () => void
  onChoose?: (choice: PlanExitChoice, review?: PlanExitReview) => void | Promise<void>
  className?: string
}

export function PlanExitChoices({ decision, active, comments = [], reviewOpen = false, onToggleReview, onChoose, className }: PlanExitChoicesProps) {
  const { t } = useTranslation()
  const [pending, setPending] = React.useState<PlanExitChoice | null>(null)

  if (decision) return null
  if (!active || !onChoose) return null

  const choose = (choice: PlanExitChoice, review?: PlanExitReview) => {
    setPending(choice)
    Promise.resolve(onChoose(choice, review)).finally(() => setPending(null))
  }
  const button = 'motion-press state-overlay inline-flex h-control shrink-0 items-center gap-1.5 rounded-md px-2.5 text-label select-none disabled:opacity-60'

  return (
    <div role="group" aria-label={t('plan.exit.label')} className={cn('flex flex-wrap items-center justify-end gap-1.5', className)}>
      <button
        type="button"
        data-plan-exit-choice="fresh"
        disabled={pending !== null}
        onClick={() => choose('fresh')}
        className={cn(button, 'text-secondary hover:bg-fill-hover')}
      >
        {t('plan.exit.fresh')}
      </button>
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
      <button
        type="button"
        data-plan-exit-choice="implement"
        disabled={pending !== null}
        onClick={() => choose('implement', comments.length > 0 ? { feedback: '', comments } : undefined)}
        className={cn(button, 'bg-accent-solid font-medium text-on-accent')}
        title={comments.length > 0 ? t('plan.exit.commentsWithProceed', { count: comments.length }) : undefined}
      >
        {t('plan.exit.proceed')}
        {comments.length > 0 && <CommentCount count={comments.length} label={t('plan.exit.commentsWithProceed', { count: comments.length })} />}
      </button>
    </div>
  )
}

function CommentCount({ count, label }: { count: number; label: string }) {
  return (
    <span aria-label={label} title={label} className="inline-flex items-center gap-0.5 text-label-sm opacity-90" data-plan-exit-comment-count={count}>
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
}: {
  comments?: PlanExitComment[]
  onSubmit: (review: PlanExitReview) => void | Promise<void>
}) {
  const { t } = useTranslation()
  const [feedback, setFeedback] = React.useState('')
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
          {comments.map(entry => (
            <li key={entry.id} className="rounded-md bg-fill-hover px-2.5 py-2" data-plan-exit-comment={entry.id}>
              {entry.quote && <div className="line-clamp-2 border-l-2 border-subtle pl-2 text-label-sm text-tertiary">{entry.quote}</div>}
              {entry.comment && <div className="mt-1 whitespace-pre-wrap text-label text-foreground">{entry.comment}</div>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="m-0 text-label-sm text-tertiary">{t('plan.exit.commentHint')}</p>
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
        className="min-h-[64px] w-full resize-y rounded-md border border-subtle bg-background px-2.5 py-2 text-label text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
