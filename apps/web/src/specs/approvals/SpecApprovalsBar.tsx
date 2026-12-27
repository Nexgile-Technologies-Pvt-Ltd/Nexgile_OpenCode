/**
 * The workflow bar on the spec page with its dialogs (SPC-07 step 9): reads the spec's approvals (`useSpecApprovals`,
 * shared with the Approvals panel), opens Approve, Finish approval, Withdraw, Reopen, Request review or the approval
 * policy for the step chosen, and after an action reads the approvals and the spec again (the page's phase line, the
 * lock and the banner follow). Opening Approve reads the approvals again too, and the dialog follows that read: typing
 * moves the document's revision, and no project event says so. Someone else's approval, reopen, suggestion, comment or open point (SPC-02's project
 * event stream) reads the approvals again too. The review bar's Approve, once nothing is left to review, opens the same dialog
 * (`useApproveRequest`). An approval brings the bar into sight: it says what comes next. A failed read shows its sentence with Retry above the steps; the rest of the page works without it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDate as formatDateIn } from '../../format'
import { WORK_ITEM_STATUSES, type SpecPhase, type WorkItemStatus } from '@nexgile/platform-client'
import { subscribeProjectEvents } from '@nexgile/spec-editor/collab/events'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'
import { ApprovalPolicyDialog } from './ApprovalPolicyDialog'
import { ApproveDialog, PhaseConfirmDialog, type ApprovalCallTarget } from './ApproveDialog'
import { rehearsalOf, stepsOf, textChangeShows, type SpecItems, type StepAction, type StepView } from './model'
import { nameWords } from './name-words'
import { alsoReopened, contractsReopened, ReopenDialog } from './ReopenDialog'
import { RequestReviewDialog } from './RequestReviewDialog'
import { SignReturn } from '../signatures/SignReturn'
import { SendBackDialog } from './SendBackDialog'
import { useApproveRequest, useSpecApprovals } from './store'
import type { PlanPlace } from './SpecSteps'
import { WorkflowBar } from './WorkflowBar'

type Open = { action: StepAction; step: StepView } | { action: 'policy' } | null

/** The project events that change the bar: approvals and reopens, and the counts the Approve dialog shows. */
const WATCHED = new Set(['approval.changed', 'suggestion.changed', 'comment.changed', 'spec.changed', 'open_point.changed', 'requirement_source.changed'])
const SETTLE_MS = 300

const OPEN_STATUSES = WORK_ITEM_STATUSES.filter(status => status !== 'done' && status !== 'canceled')

/** How many of the spec's work items are done, read while `wanted`; null until it is known, and when the read fails. */
function useSpecItems(client: SpecsClient, at: { orgId: string; projectId: string; specId: string }, wanted: boolean, refreshKey: number): SpecItems | null {
  const { orgId, projectId, specId } = at
  const [items, setItems] = useState<SpecItems | null>(null)
  useEffect(() => {
    if (!wanted) return
    let gone = false
    const count = async (status: WorkItemStatus[]) => (await client.call('specs.workItems.groups', { params: { orgId, projectId }, query: { specId: [specId], status, groupBy: 'type' } })).total
    void Promise.all([count(['done']), count(OPEN_STATUSES)]).then(
      ([done, open]) => {
        if (!gone) setItems({ done, total: done + open })
      },
      () => {},
    )
    return () => {
      gone = true
    }
  }, [client, orgId, projectId, specId, wanted, refreshKey])
  return wanted ? items : null
}

export function SpecApprovalsBar({ client, orgId, orgSlug, projectId, projectKey, specId, userId, hrefOf, impactHref, contractHref, buildHref, plan, details, plain, without, sourcesHref, shown, refreshKey = 0, onChanged, subscribe = subscribeProjectEvents }: {
  client: SpecsClient
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  specId: string
  userId: string
  hrefOf(phase: SpecPhase): string
  /** IMP-1: the page that says what the spec touches. */
  impactHref: string
  /** IMP-4: the page with the changes of an API contract. */
  contractHref(documentId: string): string
  /** The spec's work items (`WorkflowBar`). */
  buildHref?: string
  /** The page of the spec's plan, the type and the features, and the steps of a Quick spec (`WorkflowBar`). */
  plan?: PlanPlace | null
  details?: ReactNode
  without?: ReactNode
  /** The header without the approvals, while they are read and when that failed. */
  plain?: ReactNode
  /** The page of the sources to check (`WorkflowBar`). */
  sourcesHref?(documentId: string | null): string
  /** The document on the screen (`WorkflowBar`). */
  shown?: SpecPhase | null
  /** Changes when something in the project did: the count of done work items is read again. */
  refreshKey?: number
  /** After an action here (`own`), or someone else's approval or reopen: the page reads the spec and the document's lock again. */
  onChanged(own: boolean): void
  /** SPC-02's `subscribeProjectEvents` (tests pass a fake). */
  subscribe?: typeof subscribeProjectEvents
}) {
  const { t, i18n } = useTranslation()
  const { state, reload } = useSpecApprovals(client, orgId, specId)
  const [open, setOpen] = useState<Open>(null)
  /** Whether a changed text of this document changes what the bar says about the approvals given so far. */
  const holdsText = (documentId: string | undefined) => state?.status === 'ready' && textChangeShows(state.value, documentId)
  const latest = useRef({ reload, onChanged, holdsText })
  latest.current = { reload, onChanged, holdsText }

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
        if (approval) latest.current.onChanged(false)
        approval = false
      }, SETTLE_MS)
    }
    const stream = subscribe(orgId, projectId, (event) => {
      if (WATCHED.has(event.type)) soon(event.type === 'approval.changed')
      // SGN-1, SGN-11: a changed text makes the approvals given so far ones for an earlier text, with steps and without
      else if (event.type === 'document.changed' && latest.current.holdsText(event.documentId)) soon(false)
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
  const request = useApproveRequest()
  const seenRequest = useRef(request?.seq ?? 0)
  const stateNow = useRef(state)
  stateNow.current = state
  useEffect(() => {
    if (!request || request.seq <= seenRequest.current) return
    seenRequest.current = request.seq
    const now = stateNow.current
    const step = request.specId === specId && now?.status === 'ready' ? stepsOf(now.value, nameWords(t)).find(s => s.phase === request.phase) : undefined
    if (!step?.actions.includes('approve')) return
    setOpen({ action: 'approve', step })
    void latest.current.reload()
  }, [request, specId, t])
  const bar = useRef<HTMLDivElement>(null)
  const items = useSpecItems(client, { orgId, projectId, specId }, buildHref !== undefined && state?.status === 'ready' && state.value.gated && !state.value.currentPhase, refreshKey)
  const target: ApprovalCallTarget = { client, orgId, specId }
  if (!state || state.status === 'loading') return <>{plain}<span role="status" className="sr-only">{t('specs.approvals.bar.loading')}</span></>
  if (state.status === 'error') return <><SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void reload()} />{plain}</>
  const approvals = state.value
  const done = () => {
    setOpen(null)
    void reload()
    onChanged(true)
  }
  const approved = () => {
    done()
    // the page may be far down the document that was just approved
    bar.current?.scrollIntoView({ block: 'start' })
  }
  const formatDate = (iso: string) => formatDateIn(iso, { locale: i18n.language || 'en' })
  return (
    <div ref={bar} className="scroll-mt-4">
      <WorkflowBar
        approvals={approvals}
        userId={userId}
        hrefOf={hrefOf}
        buildHref={buildHref}
        plan={plan}
        details={details}
        without={without}
        sourcesHref={sourcesHref}
        items={items}
        shown={shown}
        busy={open ? 'dialog' : null}
        formatDate={formatDate}
        onAction={(action, step) => {
          setOpen({ action, step })
          if (action === 'approve') void reload()
        }}
        onManagePolicy={() => setOpen({ action: 'policy' })}
      />
      {open?.action === 'approve' && <ApproveDialog target={target} at={{ projectId, orgSlug, projectKey }} step={stepsOf(approvals, nameWords(t), userId).find(s => s.phase === open.step.phase) ?? open.step} policy={approvals.policy} rehearsal={rehearsalOf(approvals, open.step.phase)} points={approvals.openPoints ? { ...approvals.openPoints, at: { orgSlug, projectKey, specId } } : null} assumptions={approvals.assumptions ? { ...approvals.assumptions, at: { orgSlug, projectKey, specId } } : null} onClose={() => setOpen(null)} onDone={approved} impactHref={impactHref} contractHref={contractHref} onStale={() => void reload()} />}
      {/* SGN-11: back from the sign-in of a signature */}
      <SignReturn client={client} orgId={orgId} onSigned={approved} />
      {(open?.action === 'finish' || open?.action === 'withdraw') && <PhaseConfirmDialog target={target} step={open.step} kind={open.action} onClose={() => setOpen(null)} onDone={done} />}
      {open?.action === 'sendBack' && <SendBackDialog target={target} step={open.step} earlier={approvals.policy.earlierApprovals ?? 'again_if_changed'} onClose={() => setOpen(null)} onDone={done} />}
      {open?.action === 'reopen' && <ReopenDialog target={target} step={open.step} also={alsoReopened(stepsOf(approvals, nameWords(t)), open.step)} contracts={contractsReopened(stepsOf(approvals, nameWords(t)), open.step)} onClose={() => setOpen(null)} onDone={done} />}
      {open?.action === 'requestReview' && <RequestReviewDialog target={target} step={open.step} approvers={approvals.approvers} selfId={userId} onClose={() => setOpen(null)} onDone={done} />}
      {open?.action === 'policy' && <ApprovalPolicyDialog target={target} policy={approvals.policy} phases={approvals.phases.map((p) => p.phase)} approvers={approvals.approvers} movesData={approvals.rehearsal !== null} hasContracts={approvals.phases.some((p) => (p.contracts?.length ?? 0) > 0)} onClose={() => setOpen(null)} onDone={done} />}
    </div>
  )
}
