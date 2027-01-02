/**
 * Approve, Finish approval and Withdraw (SPC-07 step 9). The Approve dialog shows the revision being approved (the
 * document's text as the page shows it), how many approvals the phase has and needs, and the document's pending
 * suggestions, open comments, sources that changed (TRC-2), requirements without a source (TRC-7) and the open points that concern the spec (REG-1.3,
 * `PointsToDecide`), the first of these comments by their words (`OpenComments`), and what the checks still find in the text (`LeftInText`), saying when the policy blocks on them; an optional note (at most 2,000 characters).
 * The revision is the one of the read of the approvals that the workflow bar makes as the dialog opens (a save of the text
 * moves the revision without a project event), also when the page reads them again behind the dialog. When the document
 * changed since (409 `stale_revision`), the dialog says so and its button approves the newer revision the refusal names,
 * once the person has looked again; an API contract that changed is said the same way. Finish completes a phase whose open approvals already
 * reach a lowered `required`. A design also says what it does with the company's standards (DSI-2, `ApproveNotice`),
 * and requirements which cases of them have no answer (DPH-6, `CasesApproveNotice`), what they say about quality targets (SCP-5, `QualityApproveNotice`) and which topics the project's
 * documents miss (SCP-12, `TopicsApproveNotice`), which never keeps anyone from approving, which open specs change
 * the same rule without an agreement (IMP-6), and that the agent still works on the document (`AgentAtWorkNotice`). What the spec touches is said as on its
 * Impact tab (IMP-1, `ImpactApproveNotice`). Headings that were never on the person's screen are named (`NotOnScreen`). Every refusal keeps the dialog open with its sentence (`approvalProblem`).
 *
 * DSI-1: the Design phase takes the spec's API contracts with it. The dialog says how many of their changes break a
 * client, asks for a reason for each where the policy does, and sends the revision of each contract it compared. IMP-4 adds
 * whom the changes touch and the plan for them (`ApisApproveNotice`), which the policy can ask for too.
 * SGN-1: for a phase with steps the dialog says for which step the approval counts, and asks someone who belongs to more
 * than one open step (SGN-8: and for whom, when they stand in for somebody); someone who approved an earlier text sees what changed since (`ChangesSinceApproval`).
 * SGN-11: where the policy asks for a signature, the person chooses what it means, and the button leads to a new sign-in; back on the
 * page `SignReturn` asks for the signature itself.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_LIMITS, type ApprovalPolicy, type RehearsalState, type SpecApprovals, type SpecPhaseApprovalResult } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { useOpenedWith } from '../components/SavedMeanwhile'
import { unlessGone } from '../specs-errors'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ContractsToApprove, useContractComparisons } from './ContractsToApprove'
import { approveContracts, missingReasons, otherContract, reasonAsks, type Reasons } from './contracts-model'
import { ChangesSinceApproval } from './ChangesSinceApproval'
import { PointsToDecide, type PointsPlace } from './PointsToDecide'
import { LeftInText, leftInText, type TextLeft } from './LeftInText'
import { OpenComments, type CommentsPlace } from './OpenComments'
import { AgentAtWorkNotice } from '../agent/AgentAtWorkNotice'
import { BegunWork } from './BegunWork'
import { useSpecChecksView } from '../checks/store'
import { CasesApproveNotice } from '../depth/CasesApproveNotice'
import { dayWords } from '../deputies/model'
import { ApproveNotice } from '../standards/ApproveNotice'
import { QualityApproveNotice } from '../quality/QualityApproveNotice'
import { ApisApproveNotice } from '../api-callers/SpecApis'
import { ImpactApproveNotice } from '../impact/ImpactApproveNotice'
import { OverlapsApproveNotice } from '../overlaps/OverlapsApproveNotice'
import { TopicsApproveNotice } from '../topics/TopicsApproveNotice'
import { codeOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { leaveToSignIn, signingBody } from '../signatures/model'
import { MeaningField, meaningFor } from '../signatures/SignatureFields'
import { NothingLeft } from './NothingLeft'
import { NotOnScreen } from './NotOnScreen'
import { type OnScreen, onScreen } from './on-screen'
import { approvalProblem, approveRevision, completesPhase, nameOf, REHEARSAL_MISSING_KEYS, restsOnLines, standingRefusal, stepsToApprove, unwritten, waitingOf, type ApprovalProblem, type StepView } from './model'
import { useStillOpen } from './still-open'

export interface ApprovalCallTarget {
  client: SpecsClient
  orgId: string
  specId: string
}

/** The open points that concern the spec, and where their pages are. */
export type PointsOfSpec = NonNullable<SpecApprovals['openPoints']> & { at: PointsPlace }

/** The dialog's facts, apart from the request (unit tests render it with `react-dom/server`). */
export function ApproveSummary({ step, policy, revision, stepId, rehearsal = null, points = null, assumptions = null, proposed = null, left = null, away = null, comments = null, onLeave }: { step: StepView; policy: Pick<ApprovalPolicy, 'required' | 'blockOnPendingSuggestions' | 'blockOnOpenComments' | 'blockOnOpenPoints' | 'blockOnChangedSources' | 'blockOnAssumptions'>; revision: number | null; stepId?: string | undefined; rehearsal?: RehearsalState | null; points?: PointsOfSpec | null; assumptions?: PointsOfSpec | null; proposed?: PointsOfSpec | null; left?: TextLeft | null; /** What of the text was never on the screen (`NotOnScreen`). */ away?: ReactNode; comments?: CommentsPlace | null; onLeave?: () => void }) {
  const { t, i18n } = useTranslation()
  const group = step.steps.find((s) => s.id === stepId)
  // SGN-8: in a phase with steps each of them says for whom the approval would be
  const forPerson = group ? (group.standsInFor ?? null) : step.standsInFor
  const blocked = (rehearsal !== null && rehearsal !== 'held') || (policy.blockOnPendingSuggestions && step.pendingSuggestions > 0) || (policy.blockOnOpenComments && step.openComments > 0) || (policy.blockOnOpenPoints === true && (points?.count ?? 0) > 0) || (policy.blockOnChangedSources === true && step.changedSources > 0) || (policy.blockOnAssumptions === true && (assumptions?.count ?? 0) > 0)
  return (
    <div className="flex flex-col gap-2 text-label-sm" data-approve-summary="">
      <p data-approve-revision={revision ?? ''}>
        {revision === null ? t('specs.approvals.approve.noRevision', { file: step.file }) : t('specs.approvals.approve.revision', { file: step.file, revision })}
      </p>
      {unwritten(step) && <p data-approve-unwritten="">{t('specs.approvals.approve.unwritten', { file: step.file })}</p>}
      {forPerson && (
        <p data-approve-for={forPerson.userId}>
          {t(group ? 'specs.deputies.approve.explainInStep' : 'specs.deputies.approve.explain', { name: nameOf(forPerson.displayName, t('specs.approvals.someone')), until: dayWords(forPerson.until, i18n.language || 'en'), step: group?.name ?? '' })}
        </p>
      )}
      {group && <p data-approve-step={group.id}>{t('specs.approvals.approve.inStep', { step: group.name, done: group.count, required: group.required })}</p>}
      {policy.required > 1 && <p data-approve-count="">{t('specs.approvals.approve.count', { done: step.count, required: policy.required })}</p>}
      {step.earlierNames.length > 0 && <p className="break-words" data-approve-earlier={step.earlierNames.length}>{t('specs.approvals.step.earlierText', { names: step.earlierNames.join(', ') })}</p>}
      <ul className="flex flex-col gap-1">
        <li data-approve-suggestions={step.pendingSuggestions}>
          {t('specs.approvals.approve.pendingSuggestions', { count: step.pendingSuggestions })}
          {policy.blockOnPendingSuggestions && step.pendingSuggestions > 0 && <span className="text-destructive"> {t('specs.approvals.approve.blocks')}</span>}
        </li>
        <OpenComments at={comments} count={step.openComments} blocks={policy.blockOnOpenComments} onLeave={onLeave} />
        {/* a document that is all template says so above */}
        {left && !unwritten(step) && <LeftInText left={left} documentId={step.documentId} onLeave={onLeave} />}
        {away}
        {/* TRC-2: said when there are any; it stops the approval only where the policy says so */}
        {step.changedSources > 0 && (
          <li data-approve-changed-sources={step.changedSources}>
            {t('specs.approvals.approve.changedSources', { count: step.changedSources })}
            {policy.blockOnChangedSources && <span className="text-destructive"> {t('specs.approvals.approve.blocks')}</span>}
          </li>
        )}
        {/* TRC-7: where the project wants a source for every requirement; it does not keep anyone from approving */}
        {step.withoutSource > 0 && <li data-approve-without-source={step.withoutSource}>{t('specs.approvals.approve.withoutSource', { count: step.withoutSource })}</li>}
        {/* REG-3: it does not keep anyone from approving */}
        {restsOnLines(step).map(({ state, key, count }) => (
          <li key={state} className="text-info" data-approve-rests-on={state}>
            {t(key, { count })}
          </li>
        ))}
        {/* REG-1.3: what is not settled about the spec. No "0 open points" beside the ones an agent proposed, nor beside the assumptions, which are open points too */}
        {points && (points.count > 0 || (!proposed?.count && !assumptions?.count)) && <PointsToDecide points={points} at={points.at} blocks={policy.blockOnOpenPoints === true} />}
        {/* REG-4: what it rests on that nobody confirmed; working with assumptions is allowed, so only a policy makes it block */}
        {assumptions && assumptions.count > 0 && <PointsToDecide kind="assumption" points={assumptions} at={assumptions.at} blocks={policy.blockOnAssumptions === true} />}
        {/* an agent asked what nobody has decided: whoever approves should know, and may go on */}
        {proposed && proposed.count > 0 && <PointsToDecide kind="proposed" points={proposed} at={proposed.at} blocks={false} />}
        {/* RPL-2: the policy asks for a rehearsal in which every check held */}
        {rehearsal && (
          <li data-approve-rehearsal={rehearsal} className={rehearsal === 'held' ? '' : 'text-destructive'}>
            {t(rehearsal === 'held' ? 'specs.migration.approve.held' : REHEARSAL_MISSING_KEYS[rehearsal])}
          </li>
        )}
      </ul>
      {!blocked && <p className="text-foreground/70">{t(completesPhase({ ...step, required: policy.required }, stepId) ? (step.phase === 'tasks' ? 'specs.approvals.approve.locksLast' : 'specs.approvals.approve.locks') : 'specs.approvals.approve.needsMore', { file: step.file })}</p>}
    </div>
  )
}

const isHere = (href: string): boolean => new URL(href, window.location.href).pathname === window.location.pathname

/** The refusals after which the page reads the approvals again: the step is over, or stands otherwise than the dialog says. */
export const STEP_CHANGED: ReadonlySet<string | undefined> = new Set(['open_points', 'already_approved', 'phase_approved', 'phase_not_approved', 'not_current_phase', 'step_not_open', 'not_found', 'forbidden'])

export function ApproveDialog({ target, at, step, isRead = true, isOver = false, policy, rehearsal, points, assumptions, proposed, documentHref, impactHref, contractHref, onClose, onDone, onStale }: {
  target: ApprovalCallTarget
  /** The project's pages. */
  at: { projectId: string; orgSlug: string; projectKey: string }
  step: StepView
  /** False while the approvals are read for the dialog that just opened. */
  isRead?: boolean
  /** The person can no longer approve the step (they did in another tab, or it is approved). */
  isOver?: boolean
  policy: ApprovalPolicy
  rehearsal: RehearsalState | null
  /** Null while open points are switched off. */
  points: PointsOfSpec | null
  /** REG-4: the assumptions, the same way. */
  assumptions: PointsOfSpec | null
  /** What an agent proposed to decide, the same way. */
  proposed: PointsOfSpec | null
  /** The page of the document that is approved. */
  documentHref: string
  /** IMP-1: the page that says what the spec touches. */
  impactHref: string
  /** IMP-4: the page with the changes of an API contract. */
  contractHref(documentId: string): string
  onClose(): void
  onDone(result: SpecPhaseApprovalResult): void
  /** An API contract changed, came or went since, an open point came, the policy asks for other signatures, or the step is over: the page reads the approvals again. */
  onStale?(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [note, setNote] = useState('')
  const [calling, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const busy = calling || leaving
  // as it was when they pressed Approve. A page that shows the document without its editor knows nothing about it
  const [seen] = useState<OnScreen | 'not_said' | null>(() => (step.documentId === null ? 'not_said' : (onScreen(step.documentId) ?? (isHere(documentHref) ? 'not_said' : null))))
  const left = leftInText(useSpecChecksView(step.documentId ?? ''))
  const waiting = waitingOf(step, points?.count ?? null, assumptions?.count ?? null)
  // a refusal, and what stood in the way when it was given
  const [refusal, setProblem] = useState<ApprovalProblem | null>(null)
  const [refusedAt, setRefusedAt] = useState(waiting)
  const problem = standingRefusal(refusal, refusedAt, waiting)
  const running = useRef(false)
  const { open, tellLeft } = useStillOpen(target.orgId, step.file, t('specs.approvals.approve.title', { file: step.file }), { label: t('specs.approvals.approve.note'), text: note })
  const tooLong = note.length > APPROVAL_LIMITS.noteChars
  // the text that was there when the dialog opened: the bar behind it reads on, and nobody approves what they did not see
  const text = useOpenedWith(step.revision, isRead)
  const revision = approveRevision(text.seen, problem?.revision)
  const contracts = useOpenedWith(step.contracts.map(({ documentId, name, revision: at }) => ({ documentId, name, revision: at })), isRead)
  const [round, setRound] = useState(0)
  const [reasons, setReasons] = useState<Reasons>({})
  const [touched, setTouched] = useState(false)
  const comparisons = useContractComparisons(target.client, target.orgId, step.contracts, round)
  const comparing = step.contracts.some((c) => (comparisons[c.documentId]?.status ?? 'loading') === 'loading')
  const reasonsMissing = policy.requireBreakingChangeReasons === true && step.contracts.some((c) => missingReasons(reasonAsks(comparisons[c.documentId] ?? { status: 'loading' }), reasons[c.documentId]).length > 0)
  // the steps the person may approve in: the first unless they choose another
  const choices = stepsToApprove(step)
  const [chosen, setChosen] = useState<string | null>(null)
  const stepId = choices.find((s) => s.id === chosen)?.id ?? choices[0]?.id
  // SGN-11: what the signature means, where the policy asks for one
  const signing = policy.signature
  const signingOn = useFlag('specs.signatures', target.orgId)
  const [picked, setPicked] = useState<string | null>(null)
  const meaning = meaningFor(signing, picked)
  const signingOff = signing !== undefined && !signingOn

  async function approve() {
    if (running.current || revision === null || tooLong || comparing || signingOff) return
    setTouched(true)
    if (reasonsMissing || (signing && meaning === null)) return
    const other = otherContract(contracts.seen, step.contracts)
    if (other !== null) {
      contracts.refused()
      return setProblem({ key: 'specs.contracts.approval.stale', values: { name: other }, contract: true })
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    setRefusedAt(waiting)
    try {
      const trimmed = note.trim()
      const params = { orgId: target.orgId, specId: target.specId, phase: step.phase }
      const body = { revision, ...(trimmed ? { note: trimmed } : {}), ...(choices.length > 1 && stepId ? { stepId } : {}), ...(step.contracts.length > 0 ? { contracts: approveContracts(step.contracts, comparisons, reasons, policy.requireBreakingChangeReasons === true) } : {}) }
      if (signing && meaning !== null) {
        const request = await target.client.call('specs.signing.start', { params, body: { ...body, ...signingBody(meaning, window.location) } })
        if (!open.current) return
        // the button says so until the browser is gone
        setLeaving(true)
        leaveToSignIn(request, () => setLeaving(false))
        return
      }
      const result = await target.client.call('specs.phases.approve', { params, body })
      if (open.current) onDone(result)
    } catch (error) {
      if (!open.current) return tellLeft(error)
      // the newer text is on the page: approving again approves the revision a stale refusal names
      const next = approvalProblem(error)
      setProblem(next)
      if (next.revision !== undefined) {
        text.refused()
        onStale?.()
      }
      if (next.contract) {
        contracts.refused()
        // the dialog compares the contracts as they are now; the person looks again
        setRound((n) => n + 1)
        onStale?.()
      }
      if (next.signature || STEP_CHANGED.has(codeOf(error))) onStale?.()
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }

  if (isOver && !busy) return <NothingLeft step={step} action="approve" written={note} onClose={onClose} />
  return (
    <SettingsDialog
      name="approve-phase"
      title={t(step.myOutdated ? 'specs.approvals.approve.againTitle' : 'specs.approvals.approve.title', { file: step.file })}
      busy={busy}
      wide={step.myOutdated ? 'lg' : step.contracts.length > 0}
      scrollBody={step.myOutdated !== null || step.contracts.length > 0 || undefined}
      onClose={onClose}
      onSubmit={() => void approve()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || revision === null || tooLong || comparing || signingOff} aria-disabled={busy || comparing || signingOff} data-approve-confirm="">
            {signing ? t(busy ? 'specs.signatures.approve.leaving' : 'specs.signatures.approve.action') : busy ? t('specs.approvals.approve.approving') : problem?.revision !== undefined ? t('specs.approvals.approve.approveRevision', { revision: problem.revision }) : t('specs.approvals.actions.approve')}
          </PrimaryButton>
        </>
      }
    >
      {choices.length > 1 && (
        <fieldset className="flex flex-col gap-1.5" data-approve-steps={choices.length}>
          <legend className="mb-1 text-label-sm font-medium">{t('specs.approvals.approve.chooseStep')}</legend>
          {choices.map((s) => (
            <label key={s.id} className="flex items-start gap-2 text-label-sm">
              <input type="radio" name={`${id}-step`} className="mt-0.5 shrink-0" checked={s.id === stepId} disabled={busy} onChange={() => setChosen(s.id)} data-approve-choice={s.id} />
              <span className="min-w-0 break-words">{s.name}</span>
            </label>
          ))}
        </fieldset>
      )}
      <ApproveSummary step={step} policy={{ ...policy, required: step.required }} revision={revision} stepId={stepId} rehearsal={rehearsal} points={points} assumptions={assumptions} proposed={proposed} left={left} away={step.documentId && seen !== 'not_said' && !step.myOutdated && !unwritten(step) ? <NotOnScreen seen={seen} documentId={step.documentId} file={step.file} href={documentHref} onLeave={onClose} /> : null} comments={step.documentId ? { client: target.client, orgId: target.orgId, documentId: step.documentId, href: documentHref } : null} onLeave={onClose} />
      {step.contracts.length > 0 && <ContractsToApprove contracts={step.contracts} states={comparisons} policy={policy} reasons={reasons} touched={touched} busy={busy} onReasons={setReasons} />}
      {step.myOutdated && step.documentId && (
        <ChangesSinceApproval client={target.client} orgId={target.orgId} documentId={step.documentId} versionId={step.myOutdated.versionId} revision={revision} />
      )}
      <BegunWork client={target.client} orgId={target.orgId} projectId={at.projectId} specId={target.specId} phase={step.phase} at="approve" />
      {step.documentId && <AgentAtWorkNotice client={target.client} orgId={target.orgId} projectId={at.projectId} documentId={step.documentId} file={step.file} />}
      {step.phase === 'requirements' && step.documentId && <CasesApproveNotice client={target.client} orgId={target.orgId} documentId={step.documentId} href={documentHref} onLeave={onClose} />}
      {step.phase === 'requirements' && step.documentId && <QualityApproveNotice client={target.client} orgId={target.orgId} documentId={step.documentId} />}
      <ImpactApproveNotice client={target.client} orgId={target.orgId} specId={target.specId} phase={step.phase} required={policy.requireImpactLookedAt === true} href={impactHref} />
      {step.contracts.length > 0 && <ApisApproveNotice client={target.client} orgId={target.orgId} specId={target.specId} required={policy.requireBreakingChangePlans === true} hrefOf={contractHref} refreshKey={round} />}
      {step.phase === 'requirements' && <TopicsApproveNotice client={target.client} orgId={target.orgId} projectId={at.projectId} at={at} />}
      <OverlapsApproveNotice client={target.client} orgId={target.orgId} specId={target.specId} />
      {step.phase === 'design' && step.documentId && <ApproveNotice client={target.client} orgId={target.orgId} projectId={at.projectId} documentId={step.documentId} />}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-note`} className="text-label-sm font-medium">{t('specs.approvals.approve.note')}</label>
        <textarea
          id={`${id}-note`}
          rows={3}
          value={note}
          disabled={busy}
          maxLength={APPROVAL_LIMITS.noteChars + 100}
          aria-invalid={tooLong ? true : undefined}
          aria-describedby={`${id}-note-hint`}
          onChange={(event) => setNote(event.target.value)}
          className={`rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${tooLong ? 'border-destructive' : 'border-border'}`}
          data-approve-note=""
        />
        <p id={`${id}-note-hint`} className={`text-label-sm ${tooLong ? 'text-destructive' : 'text-foreground/70'}`}>
          {t('specs.approvals.approve.noteHint', { used: note.length, max: APPROVAL_LIMITS.noteChars })}
        </p>
      </div>
      {signing && (signingOff ? <Notice tone="info">{t('specs.signatures.approve.off')}</Notice> : <MeaningField rule={signing} value={meaning} onChange={setPicked} touched={touched} busy={busy} />)}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** Finish approval and Withdraw: one sentence and one button. */
export function PhaseConfirmDialog({ target, step, isOver = false, kind, onClose, onDone, onStale }: { target: ApprovalCallTarget; step: StepView; isOver?: boolean; kind: 'finish' | 'withdraw'; onClose(): void; onDone(result: SpecPhaseApprovalResult): void; onStale?(): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ApprovalProblem | null>(null)
  const running = useRef(false)
  const words = kind === 'finish'
    ? { title: 'specs.approvals.finish.title', description: 'specs.approvals.finish.description', action: 'specs.approvals.actions.finish', busy: 'specs.approvals.finish.busy' }
    : step.approvedForMe !== null
      ? { title: 'specs.deputies.approve.withdrawTitle', description: 'specs.deputies.approve.withdrawDescription', action: 'specs.deputies.approve.withdraw', busy: 'specs.approvals.withdraw.busy' }
      : { title: 'specs.approvals.withdraw.title', description: 'specs.approvals.withdraw.description', action: 'specs.approvals.actions.withdraw', busy: 'specs.approvals.withdraw.busy' }
  const name = step.approvedForMe ?? ''
  const title = t(words.title, { file: step.file, name })
  const { open, tellLeft } = useStillOpen(target.orgId, step.file, title)

  async function confirm() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const params = { orgId: target.orgId, specId: target.specId, phase: step.phase }
      const result = kind === 'finish' ? await target.client.call('specs.phases.finish', { params }) : await unlessGone(target.client.call('specs.phases.withdrawApproval', { params }))
      if (!open.current) return
      if (result) return onDone(result)
      // taken back already, in another window or by the deputy who gave it
      onStale?.()
      onClose()
    } catch (error) {
      if (!open.current) return tellLeft(error)
      setProblem(approvalProblem(error))
      if (STEP_CHANGED.has(codeOf(error))) onStale?.()
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }

  const Button = kind === 'withdraw' ? DangerButton : PrimaryButton
  if (isOver && !busy) return <NothingLeft step={step} action={kind} onClose={onClose} />
  return (
    <SettingsDialog
      name={kind === 'finish' ? 'finish-phase' : 'withdraw-approval'}
      title={title}
      description={<p>{t(words.description, { file: step.file, name, done: step.count, left: Math.max(0, step.count - 1), required: step.required })}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void confirm()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.cancel')}</SecondaryButton>
          <Button type="submit" disabled={busy} aria-disabled={busy} data-phase-confirm={kind}>
            {t(busy ? words.busy : words.action)}
          </Button>
        </>
      }
    >
      {kind === 'finish' && step.earlierNames.length > 0 && <p className="break-words text-label-sm" data-approve-earlier={step.earlierNames.length}>{t('specs.approvals.step.earlierText', { names: step.earlierNames.join(', ') })}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
