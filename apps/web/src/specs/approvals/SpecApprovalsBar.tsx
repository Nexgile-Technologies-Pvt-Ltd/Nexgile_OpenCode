/**
 * The workflow bar on the spec page with its dialogs (SPC-07 step 9): reads the spec's approvals (`useSpecApprovals`,
 * shared with the Approvals panel), opens Approve, Finish approval, Withdraw, Reopen, Request review or the approval
 * policy for the step chosen, and after an action reads the approvals and the spec again (the page's phase line, the
 * lock and the banner follow). Opening Approve reads the approvals again too, and the dialog follows that read: typing
 * moves the document's revision, and no project event says so. Someone else's approval, reopen, suggestion or comment (SPC-02's project event stream)
 * reads the approvals again too. A failed read shows its sentence with Retry; the rest of the page works without it.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDate as formatDateIn } from '../../format'
import type { SpecPhase } from '@nexgile/platform-client'
import { subscribeProjectEvents } from '@nexgile/spec-editor/collab/events'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'
import { ApprovalPolicyDialog } from './ApprovalPolicyDialog'
import { ApproveDialog, PhaseConfirmDialog, type ApprovalCallTarget } from './ApproveDialog'
import { rehearsalOf, stepsOf, type StepAction, type StepView } from './model'
import { nameWords } from './name-words'
import { alsoReopened, contractsReopened, ReopenDialog } from './ReopenDialog'
import { RequestReviewDialog } from './RequestReviewDialog'
import { SendBackDialog } from './SendBackDialog'
import { useSpecApprovals } from './store'
import { WorkflowBar } from './WorkflowBar'

type Open = { action: StepAction; step: StepView } | { action: 'policy' } | null

/** The project events that change the bar: approvals and reopens, and the counts the Approve dialog shows. */
const WATCHED = new Set(['approval.changed', 'suggestion.changed', 'comment.changed', 'spec.changed'])
const SETTLE_MS = 300

export function SpecApprovalsBar({ client, orgId, projectId, specId, userId, hrefOf, onChanged, subscribe = subscribeProjectEvents }: {
  client: SpecsClient
  orgId: string
  projectId: string
  specId: string
  userId: string
  hrefOf(phase: SpecPhase): string
  /** After an action, or someone else's approval or reopen: the page reads the spec and the document's lock again. */
  onChanged(): void
  /** SPC-02's `subscribeProjectEvents` (tests pass a fake). */
  subscribe?: typeof subscribeProjectEvents
}) {
  const { t, i18n } = useTranslation()
  const { state, reload } = useSpecApprovals(client, orgId, specId)
  const [open, setOpen] = useState<Open>(null)
  /** Whether a document is the one of a phase that has approvals in steps. */
  const stepped = (documentId: string | undefined) =>
    state?.status === 'ready' && state.value.phases.some((p) => p.state === 'current' && p.steps !== undefined && p.approvals.length > 0 && p.documentId === documentId)
  const latest = useRef({ reload, onChanged, stepped })
  latest.current = { reload, onChanged, stepped }

  useEffect(() => {
    if (typeof (globalThis as { EventSource?: unknown }).EventSource !== 'function') return
    let timer: ReturnType<typeof setTimeout> | null = null
    let approval = false
    let dropped = false
    const soon = (fromApproval: boolean) => {
      approval ||= fromApproval
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        void latest.current.reload()
        if (approval) latest.current.onChanged()
        approval = false
      }, SETTLE_MS)
    }
    const stream = subscribe(orgId, projectId, (event) => {
      if (WATCHED.has(event.type)) soon(event.type === 'approval.changed')
      // SGN-1: a changed text makes the approvals given in the steps so far ones for an earlier text
      else if (event.type === 'document.changed' && latest.current.stepped(event.documentId)) soon(false)
    }, {
      onStatus: (status) => {
        if (status === 'reconnecting') dropped = true
        if (status === 'open' && dropped) {
          dropped = false
          soon(true)
        }
      },
    })
    return () => {
      if (timer) clearTimeout(timer)
      stream.close()
    }
  }, [orgId, projectId, subscribe])
  const target: ApprovalCallTarget = { client, orgId, specId }
  if (!state || state.status === 'loading') return <SkeletonRows rows={2} label={t('specs.approvals.bar.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void reload()} />
  const approvals = state.value
  const done = () => {
    setOpen(null)
    void reload()
    onChanged()
  }
  const formatDate = (iso: string) => formatDateIn(iso, { locale: i18n.language || 'en' })
  return (
    <>
      <WorkflowBar
        approvals={approvals}
        userId={userId}
        hrefOf={hrefOf}
        busy={open ? 'dialog' : null}
        formatDate={formatDate}
        onAction={(action, step) => {
          setOpen({ action, step })
          if (action === 'approve') void reload()
        }}
        onManagePolicy={() => setOpen({ action: 'policy' })}
      />
      {open?.action === 'approve' && <ApproveDialog target={target} step={stepsOf(approvals, nameWords(t), userId).find(s => s.phase === open.step.phase) ?? open.step} policy={approvals.policy} rehearsal={rehearsalOf(approvals, open.step.phase)} onClose={() => setOpen(null)} onDone={done} onStale={() => void reload()} />}
      {(open?.action === 'finish' || open?.action === 'withdraw') && <PhaseConfirmDialog target={target} step={open.step} kind={open.action} onClose={() => setOpen(null)} onDone={done} />}
      {open?.action === 'sendBack' && <SendBackDialog target={target} step={open.step} earlier={approvals.policy.earlierApprovals ?? 'again_if_changed'} onClose={() => setOpen(null)} onDone={done} />}
      {open?.action === 'reopen' && <ReopenDialog target={target} step={open.step} also={alsoReopened(stepsOf(approvals, nameWords(t)), open.step)} contracts={contractsReopened(stepsOf(approvals, nameWords(t)), open.step)} onClose={() => setOpen(null)} onDone={done} />}
      {open?.action === 'requestReview' && <RequestReviewDialog target={target} step={open.step} approvers={approvals.approvers} selfId={userId} onClose={() => setOpen(null)} onDone={done} />}
      {open?.action === 'policy' && <ApprovalPolicyDialog target={target} policy={approvals.policy} phases={approvals.phases.map((p) => p.phase)} approvers={approvals.approvers} movesData={approvals.rehearsal !== null} hasContracts={approvals.phases.some((p) => (p.contracts?.length ?? 0) > 0)} onClose={() => setOpen(null)} onDone={done} />}
    </>
  )
}
