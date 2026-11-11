/**
 * Supervised mode (#35, KR-35): the agent pauses after each step that edits
 * files, and continues only after the user has reviewed the changes.
 *
 * A "step" is one model response and the tool calls it makes. The gate sits in
 * the PreToolUse pipeline of both backends: when the next step's first tool
 * call arrives and an earlier step of this run edited files, the user is asked
 * to review those edits (per file and per hunk, with the review from #34)
 * before any further tool runs.
 *
 * - "Accept and continue" accepts what the user left undecided and lets the
 *   agent go on. If the user rejected or changed anything, the waiting tool
 *   call is turned away with an explanation, so the model re-reads the files
 *   instead of building on edits that are gone.
 * - "Stop" turns the waiting tool call away and the UI stops the run.
 *
 * A run that ends right after editing has nothing to gate: the agent has
 * already stopped, and the turn's "Review changes" button reviews it.
 */

import { readFile } from 'node:fs/promises'
import { applyReviewAction, getTurnReview, type ReviewFile, type TurnReview } from '../../review/turn-review.ts'

/** Permission prompt type of a Supervised-mode review (rendered as its own card). */
export const SUPERVISED_REVIEW_PERMISSION_TYPE = 'supervised_review' as const

/** Tool name shown for the review prompt (it is not a real tool). */
export const SUPERVISED_REVIEW_TOOL_NAME = 'Supervised review'

export interface SupervisedReviewPrompt {
  /** Every Write/Edit tool call of this run so far, in order (the review's scope). */
  reviewToolCallIds: string[]
  /** Files with changes waiting for review. */
  reviewFiles: string[]
  description: string
}

export type SupervisedReviewOutcome =
  | { type: 'continue' }
  | { type: 'block'; reason: string }

interface RecordedEdit {
  toolCallId: string
  step: string
}

/** Per-agent state of Supervised mode: which edits of the current run still need a review. */
export class SupervisedReviewGate {
  private enabled = false
  /** Every file edit of the current run, in order. */
  private runEdits: string[] = []
  /** Edits not reviewed yet, with the step that made them. */
  private unreviewed: RecordedEdit[] = []
  /** A review in progress, shared by tool calls of the same step that arrive together. */
  private inFlight: { step: string; promise: Promise<SupervisedReviewOutcome> } | null = null

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
  }

  isEnabled(): boolean {
    return this.enabled
  }

  /** A new user turn: edits of earlier runs are reviewed from the turn's own "Review changes". */
  startRun(): void {
    this.runEdits = []
    this.unreviewed = []
    this.inFlight = null
  }

  /** A Write/Edit tool call was allowed in `step`. */
  recordEdit(toolCallId: string, step: string): void {
    if (!this.runEdits.includes(toolCallId)) this.runEdits.push(toolCallId)
    if (!this.unreviewed.some(edit => edit.toolCallId === toolCallId)) this.unreviewed.push({ toolCallId, step })
  }

  /** True when a tool call of `step` has to wait for a review of earlier steps' edits. */
  needsReview(step: string): boolean {
    return this.enabled && this.unreviewed.some(edit => edit.step !== step)
  }

  /** The review's scope: all edits of this run, so accepted changes stay accepted in the turn's review. */
  reviewToolCallIds(): string[] {
    return [...this.runEdits]
  }

  /** Edits made before `step` have been reviewed. */
  markReviewedBefore(step: string): void {
    this.unreviewed = this.unreviewed.filter(edit => edit.step === step)
  }

  /** Run `review` once for `step`; concurrent tool calls of the same step share the answer. */
  shared(step: string, review: () => Promise<SupervisedReviewOutcome>): Promise<SupervisedReviewOutcome> {
    if (this.inFlight?.step === step) return this.inFlight.promise
    const promise = review().finally(() => {
      if (this.inFlight?.promise === promise) this.inFlight = null
    })
    this.inFlight = { step, promise }
    return promise
  }
}

function hasPendingChanges(file: ReviewFile): boolean {
  return file.reviewable && (file.hunks.length > 0 || file.baselineExisted !== file.currentExists)
}

async function readOnDisk(filePath: string): Promise<{ exists: boolean; content: string }> {
  try {
    return { exists: true, content: await readFile(filePath, 'utf-8') }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return { exists: false, content: '' }
    throw error
  }
}

function describeReview(review: TurnReview, files: ReviewFile[]): string {
  const names = files.map(file => file.filePath.split(/[\\/]/).pop() ?? file.filePath)
  const shown = names.slice(0, 3).join(', ')
  const more = names.length > 3 ? ` and ${names.length - 3} more` : ''
  return `The agent edited ${shown}${more} (${review.pendingHunks} change${review.pendingHunks === 1 ? '' : 's'} to review) and waits for your review before it continues.`
}

/** Message the model gets when the user changed its edits during the review. */
export function formatRejectedEditsReason(filePaths: string[]): string {
  return [
    'Supervised mode: before this step ran, the user reviewed your file changes and rejected or changed some of them.',
    'These files are no longer as you left them:',
    ...filePaths.map(path => `- ${path}`),
    'Read these files again before you rely on or edit them, and do not re-apply rejected changes unless the user asks. Then continue with the task.',
  ].join('\n')
}

export const SUPERVISED_STOP_REASON =
  'Supervised mode: the user stopped the task after reviewing your file changes. Do not continue or call more tools; wait for the user\'s next message.'

export interface SupervisedReviewOptions {
  gate: SupervisedReviewGate
  /** The step of the tool call that is about to run. */
  step: string
  /** The session folder (where file baselines and review state live). */
  sessionPath: string | undefined
  /** Ask the user; resolves true for "Accept and continue", false for "Stop". */
  ask: (prompt: SupervisedReviewPrompt) => Promise<boolean>
  onDebug?: (message: string) => void
}

/**
 * Wait for the user's review when earlier steps of this run edited files.
 * Returns `continue` right away when Supervised mode is off or nothing is pending.
 */
export async function runSupervisedReview(options: SupervisedReviewOptions): Promise<SupervisedReviewOutcome> {
  const { gate, step, sessionPath, ask, onDebug } = options
  if (!gate.needsReview(step)) return { type: 'continue' }
  if (!sessionPath) {
    gate.markReviewedBefore(step)
    return { type: 'continue' }
  }
  return gate.shared(step, async () => {
    const toolCallIds = gate.reviewToolCallIds()
    let review: TurnReview
    try {
      review = await getTurnReview({ sessionPath, toolCallIds })
    } catch (error) {
      onDebug?.(`supervised review: could not load the review: ${error instanceof Error ? error.message : String(error)}`)
      gate.markReviewedBefore(step)
      return { type: 'continue' }
    }
    const pending = review.files.filter(hasPendingChanges)
    if (pending.length === 0) {
      // The edits changed nothing (or failed): nothing to review.
      gate.markReviewedBefore(step)
      return { type: 'continue' }
    }

    // The agent's version of every file in scope, to tell afterwards what the user changed.
    const agentVersion = new Map(review.files.map(file => [file.filePath, { exists: file.currentExists, content: file.currentContent }]))

    onDebug?.(`supervised review: pausing before step ${step} (${pending.length} file(s), ${review.pendingHunks} hunk(s))`)
    const proceed = await ask({
      reviewToolCallIds: toolCallIds,
      reviewFiles: pending.map(file => file.filePath),
      description: describeReview(review, pending),
    })
    gate.markReviewedBefore(step)
    if (!proceed) return { type: 'block', reason: SUPERVISED_STOP_REASON }

    // "Accept and continue": whatever the user left undecided is accepted.
    try {
      await applyReviewAction({ sessionPath, toolCallIds }, { type: 'accept', scope: 'all' })
    } catch (error) {
      onDebug?.(`supervised review: accept remaining failed: ${error instanceof Error ? error.message : String(error)}`)
    }

    const changedByUser: string[] = []
    for (const [filePath, before] of agentVersion) {
      try {
        const now = await readOnDisk(filePath)
        if (now.exists !== before.exists || now.content !== before.content) changedByUser.push(filePath)
      } catch {
        changedByUser.push(filePath)
      }
    }
    if (changedByUser.length > 0) return { type: 'block', reason: formatRejectedEditsReason(changedByUser) }
    return { type: 'continue' }
  })
}
