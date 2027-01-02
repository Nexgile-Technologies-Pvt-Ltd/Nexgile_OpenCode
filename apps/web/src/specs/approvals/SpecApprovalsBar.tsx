/**
 * The workflow bar on the spec page with its dialogs (SPC-07 step 9): reads the spec's approvals (`useSpecApprovals`,
 * shared with the Approvals panel), opens Approve, Finish approval, Withdraw, Reopen, Request review or the approval
 * policy for the step chosen, and after an action reads the approvals and the spec again (the page's phase line, the
 * lock and the banner follow). Opening Approve reads the approvals again too, and the dialog follows that read: typing
 * moves the document's revision, and no project event says so. Someone else's approval, reopen, suggestion, comment or open point (SPC-02's project
 * event stream) reads the approvals again too. The review bar's Approve, once nothing is left to review, opens the same dialog
 * (`useApproveRequest`). On a page with the menu of a document (PGE-2) the actions are entries of it, and what waits for this
 * person is a card over the panel. An approval brings the bar into sight: it says what comes next. A failed read shows its sentence with Retry above the steps; the rest of the page works without it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDate as formatDateIn } from '../../format'
import { WORK_ITEM_STATUSES, type ApprovalPolicy, type SpecApprovals, type SpecPhase, type SpecPhaseApprovalResult, type WorkItemStatus } from '@nexgile/platform-client'
import { subscribeProjectEvents } from '@nexgile/spec-editor/collab/events'
import { Settings2 } from 'lucide-react'
import { toast } from '@/lib/host-toast'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { SpecsProblemNotice } from '../components/parts'
import { useDocumentAlerts } from '../editor/DocumentAlerts'
import { Said } from '../editor/DocumentFrame'
import { useInDocumentMenu } from '../editor/document-menu'
import { useNameWords } from '../hooks/useDocumentNames'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectSettingsPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { useToldApart } from '../use-told-apart'
import { ApprovalPolicyDialog } from './ApprovalPolicyDialog'
import { ApproveDialog, PhaseConfirmDialog, type ApprovalCallTarget, type PointsOfSpec } from './ApproveDialog'
import { dropLeftToApprove, useLeftToApprove } from './left-to-approve'
import { isMyTurn, nameOf, nextToWrite, readyToApprove, rehearsalOf, shortWords, stepsOf, textChangeShows, unwritten, withNobodyElse, type SpecItems, type StepAction, type StepView } from './model'
import { alsoReopened, contractsReopened, ReopenDialog } from './ReopenDialog'
import { RequestReviewDialog } from './RequestReviewDialog'
import { dayWords } from '../deputies/model'
import { SignReturn } from '../signatures/SignReturn'
import { SendBackDialog } from './SendBackDialog'
import { useApproveRequest, useSpecApprovals } from './store'
import type { PlanPlace } from './SpecSteps'
import { stepEntry, WorkflowBar } from './WorkflowBar'

/** `isRead`: the approvals were read since it was opened. */
type Open = { action: StepAction; step: StepView; isRead?: boolean } | { action: 'policy' } | null

const SAID = {
  approved: 'specs.approvals.said.approved',
  withdrawn: 'specs.approvals.said.withdrawn',
  sentBack: 'specs.approvals.said.sentBack',
  reopened: 'specs.approvals.said.reopened',
  asked: 'specs.approvals.said.asked',
} as const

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

export function SpecApprovalsBar({ client, orgId, orgSlug, projectId, projectKey, specId, userId, hrefOf, impactHref, contractPageHref, contractHref, buildHref, plan, plain, sourcesHref, shown, mayWrite = false, refreshKey = 0, onChanged, subscribe = subscribeProjectEvents }: {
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
  /** DSI-1: the page of an API contract (`WorkflowBar`). */
  contractPageHref?(documentId: string): string
  /** IMP-4: the page with the changes of an API contract. */
  contractHref(documentId: string): string
  /** The spec's work items (`WorkflowBar`). */
  buildHref?: string
  /** The person may write in the documents of the spec. */
  mayWrite?: boolean
  /** The page of the spec's plan, the type and the features, and the steps of a Quick spec (`WorkflowBar`). */
  plan?: PlanPlace | null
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
  const words = useNameWords()
  const { state: read, reload } = useSpecApprovals(client, orgId, specId)
  const alone = useOptionalCurrentOrg()?.personal === true
  const toldApart = useToldApart(client, orgId, { id: projectId }, read)
  const state = useMemo(() => (alone && toldApart?.status === 'ready' ? { ...toldApart, value: withNobodyElse(toldApart.value) } : toldApart), [alone, toldApart])
  const [open, setOpen] = useState<Open>(null)
  /** The policy that was just saved here, until the approvals are read again: the dialog opened again shows it. */
  const [saved, setSaved] = useState<{ policy: ApprovalPolicy; meanwhile: typeof read } | null>(null)
  /** What became of it, for who only hears the page: the button that opened the dialog is mostly gone. */
  const [said, setSaid] = useState('')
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
      atOnce: (event) => event.type === 'approval.changed' && event.objectId === specId,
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
  }, [orgId, projectId, specId, subscribe])
  const request = useApproveRequest()
  const seenRequest = useRef(request?.seq ?? 0)
  /** Opens Approve, and reads the approvals once more: what is there then is what the person approves. */
  const openApprove = useCallback((step: StepView) => {
    const asked = { action: 'approve' as const, step }
    setOpen(asked)
    void latest.current.reload().then(() => setOpen((now) => (now === asked ? { ...asked, isRead: true } : now)))
  }, [])
  const stateNow = useRef(state)
  stateNow.current = state
  useEffect(() => {
    if (!request || request.seq <= seenRequest.current) return
    seenRequest.current = request.seq
    const now = stateNow.current
    const step = request.specId === specId && now?.status === 'ready' ? stepsOf(now.value, words).find(s => s.phase === request.phase) : undefined
    if (!step?.actions.includes('approve')) return
    openApprove(step)
  }, [openApprove, request, specId, words])
  const bar = useRef<HTMLDivElement>(null)
  const items = useSpecItems(client, { orgId, projectId, specId }, buildHref !== undefined && state?.status === 'ready' && state.value.gated && !state.value.currentPhase, refreshKey)
  const target: ApprovalCallTarget = { client, orgId, specId }
  const formatDate = (iso: string) => formatDateIn(iso, { locale: i18n.language || 'en' })
  const act = (action: StepAction, step: StepView) => {
    setSaid('')
    if (action === 'approve') return openApprove(step)
    setOpen({ action, step })
  }
  const openPolicy = () => {
    setSaid('')
    setOpen({ action: 'policy' })
  }
  const steps = state?.status === 'ready' ? stepsOf(state.value, words, userId) : []
  const isManager = state?.status === 'ready' && state.value.gated && state.value.mayManagePolicy
  const isInMenu = useInDocumentMenu('approvals', [
    ...steps.flatMap((step) => step.actions.map((action) => stepEntry(action, step, step.phase === shown, t, () => act(action, step)))),
    isManager && { id: 'approval-settings', group: 'work', order: 130, icon: Settings2, label: t('specs.approvals.policy.open'), data: { 'data-approval-policy-open': '' }, onSelect: openPolicy },
  ])
  const short = state?.status === 'ready' ? (state.value.shortSteps ?? []) : []
  // the work items are made from the tasks a moment after the last approval; who only skipped the tasks gets none
  const [hasApproved, setHasApproved] = useState(false)
  const last = steps.at(-1)
  const isAgreed = hasApproved && state?.status === 'ready' && state.value.gated && !state.value.currentPhase && last?.phase === 'tasks' && !unwritten(last)
  const next = mayWrite && state?.status === 'ready' && state.value.gated ? nextToWrite(steps, shown) : null
  // the review of this page ended with Approve, and the bar that offered it went with another page (`left-to-approve.ts`)
  const shownStep = state?.status === 'ready' ? steps.find((step) => step.phase === shown) : undefined
  const shownId = state?.status === 'ready' ? (state.value.phases.find((phase) => phase.phase === shown)?.documentId ?? null) : null
  const isLeft = useLeftToApprove(shownId)
  const canApprove = shownStep?.actions.includes('approve') === true
  useEffect(() => {
    if (isLeft && shownId !== null && !canApprove) dropLeftToApprove(shownId)
  }, [canApprove, isLeft, shownId])
  useDocumentAlerts('approvals', [
    isLeft && canApprove && readyToApprove(shownStep) && state?.status === 'ready' && !isMyTurn(state.value, shownStep, userId) && {
      id: `approve-${shownStep.phase}`,
      weight: 61.2,
      kind: 'question',
      title: t('specs.frame.alert.left.title', { file: shownStep.file }),
      text: t('specs.frame.alert.left.text'),
      main: { label: t('specs.approvals.actions.approve'), onPress: () => act('approve', shownStep), data: { 'data-alert-approve': '' } },
      quiet: { label: t('specs.frame.alert.notNow'), onPress: () => shownId !== null && dropLeftToApprove(shownId) },
    },
    ...steps.filter((step) => state?.status === 'ready' && isMyTurn(state.value, step, userId)).map((step) => ({
      id: `approve-${step.phase}`,
      weight: 90,
      kind: 'question' as const,
      title: t('specs.frame.alert.approve.title', { file: step.file }),
      text: step.standsInFor ? t('specs.deputies.approve.bar', { name: nameOf(step.standsInFor.displayName, t('specs.approvals.someone')), until: dayWords(step.standsInFor.until, i18n.language || 'en') }) : t('specs.frame.alert.approve.text'),
      main: { label: t('specs.approvals.actions.approve'), onPress: () => act('approve', step) },
      quiet: step.actions.includes('sendBack') ? { label: t('specs.approvals.actions.sendBack'), onPress: () => act('sendBack', step) } : undefined,
    })),
    ...steps.filter((step) => step.sentBack !== null && step.actions.includes('requestReview')).map((step) => ({
      id: `sent-back-${step.phase}`,
      weight: 70,
      kind: 'warning' as const,
      title: t('specs.frame.alert.sentBack.title', { file: step.file }),
      text: t('specs.approvals.step.sentBack', { name: step.sentBack!.name, date: formatDate(step.sentBack!.at) }),
      main: { label: t('specs.approvals.actions.requestReview'), onPress: () => act('requestReview', step) },
    })),
    next && {
      id: 'approval-next',
      weight: 62.5,
      kind: 'done',
      title: t('specs.frame.alert.next.title', { file: next.file }),
      text: t('specs.frame.alert.next.text', { file: next.file }),
      main: { label: t('specs.frame.alert.next.open', { file: next.file }), href: hrefOf(next.phase) },
    },
    isAgreed && buildHref !== undefined && {
      id: 'approval-last',
      weight: 60,
      kind: 'done',
      title: t('specs.frame.alert.agreed.title'),
      text: items && items.total > 0 ? t('specs.frame.alert.agreed.text', { count: items.total }) : t('specs.frame.alert.agreed.soon'),
      main: { label: t('specs.approvals.build.open'), href: buildHref },
      quiet: { label: t('specs.frame.alert.understood'), onPress: () => setHasApproved(false) },
    },
    isManager && short[0] && {
      id: 'approval-short',
      weight: 80,
      kind: 'warning',
      title: t('specs.frame.alert.short.title'),
      text: t(shortWords(short[0]), { file: words.document(short[0].phase), step: short[0].name, people: short[0].people, required: short[0].required }),
      main: { label: t('specs.approvals.policy.open'), onPress: openPolicy },
    },
  ])
  if (!state || state.status === 'loading') return <>{plain}<span role="status" className="sr-only">{t('specs.approvals.bar.loading')}</span></>
  if (state.status === 'error') return <><SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void reload()} />{plain}</>
  const approvals = state.value
  const pointsOf = (points: SpecApprovals['openPoints']): PointsOfSpec | null => points ? { ...points, at: { orgSlug, projectKey, specId } } : null
  const done = (what: string) => {
    setOpen(null)
    setSaid(what)
    void reload()
    onChanged(true)
  }
  const readAgain = () => void reload()
  /** The step of an open dialog as it is now, and whether what the dialog does is over: done in another tab, on another device, or by somebody else. */
  const stepNow = (asked: { action: StepAction; step: StepView }) => {
    const step = steps.find((one) => one.phase === asked.step.phase)
    return { step: step ?? asked.step, isOver: step !== undefined && !step.actions.includes(asked.action) }
  }
  const doneTo = (step: StepView, what: keyof typeof SAID) => () => done(t(SAID[what], { file: step.file }))
  const approved = (result: Pick<SpecPhaseApprovalResult, 'phase' | 'approved' | 'count' | 'required'>) => {
    const file = words.document(result.phase)
    done(result.approved ? '' : t('specs.approvals.said.counted', { file, given: result.count, required: result.required }))
    // for the eye too: the page may go on to the next document at once, and that one can be empty
    if (result.approved) toast.success(t(SAID.approved, { file }), { id: 'phase-approved' })
    setHasApproved(true)
    // the page may be far down the document that was just approved
    bar.current?.scrollIntoView({ block: 'start' })
  }
  return (
    <div ref={bar} className="scroll-mt-4">
      <Said>{said}</Said>
      <WorkflowBar
        approvals={approvals}
        userId={userId}
        hrefOf={hrefOf}
        contractHref={contractPageHref}
        buildHref={buildHref}
        plan={plan}
        sourcesHref={sourcesHref}
        items={items}
        shown={shown}
        busy={open ? 'dialog' : null}
        formatDate={formatDate}
        isInMenu={isInMenu}
        onAction={act}
        onManagePolicy={openPolicy}
      />
      {open?.action === 'approve' && <ApproveDialog target={target} at={{ projectId, orgSlug, projectKey }} {...stepNow(open)} isRead={open.isRead === true} policy={approvals.policy} rehearsal={rehearsalOf(approvals, open.step.phase)} points={pointsOf(approvals.openPoints)} assumptions={pointsOf(approvals.assumptions)} proposed={pointsOf(approvals.proposedPoints)} onClose={() => setOpen(null)} onDone={approved} documentHref={hrefOf(open.step.phase)} impactHref={impactHref} contractHref={contractHref} onStale={readAgain} />}
      {/* SGN-11: back from the sign-in of a signature */}
      <SignReturn client={client} orgId={orgId} onSigned={approved} />
      {(open?.action === 'finish' || open?.action === 'withdraw') && <PhaseConfirmDialog target={target} {...stepNow(open)} kind={open.action} onClose={() => setOpen(null)} onDone={doneTo(open.step, open.action === 'finish' ? 'approved' : 'withdrawn')} onStale={readAgain} />}
      {open?.action === 'sendBack' && <SendBackDialog target={target} {...stepNow(open)} earlier={approvals.policy.earlierApprovals ?? 'again_if_changed'} onClose={() => setOpen(null)} onDone={doneTo(open.step, 'sentBack')} onStale={readAgain} />}
      {open?.action === 'reopen' && <ReopenDialog target={target} projectId={projectId} {...stepNow(open)} also={alsoReopened(stepsOf(approvals, words), open.step)} contracts={contractsReopened(stepsOf(approvals, words), open.step)} onClose={() => setOpen(null)} onDone={doneTo(open.step, 'reopened')} onStale={readAgain} />}
      {open?.action === 'requestReview' && <RequestReviewDialog target={target} {...stepNow(open)} approvers={approvals.approvers} selfId={userId} membersHref={approvals.mayManagePolicy ? projectSettingsPath(orgSlug, projectKey, 'members') : null} onClose={() => setOpen(null)} onDone={doneTo(open.step, 'asked')} onStale={readAgain} />}
      {open?.action === 'policy' && <ApprovalPolicyDialog target={target} projectId={projectId} policy={saved?.meanwhile === read ? saved.policy : approvals.policy} phases={approvals.phases.map((p) => p.phase)} approvers={approvals.approvers} movesData={approvals.rehearsal !== null} hasContracts={approvals.phases.some((p) => (p.contracts?.length ?? 0) > 0)} onClose={() => setOpen(null)} onDone={(policy) => {
        setSaved({ policy, meanwhile: read })
        done(t('specs.approvals.said.policy'))
      }} />}
    </div>
  )
}
