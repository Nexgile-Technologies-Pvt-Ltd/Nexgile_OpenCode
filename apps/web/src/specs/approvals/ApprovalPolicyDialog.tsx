/**
 * A spec's approval policy (SPC-07 step 1, SGN-1), for the project's owners and admins: who approves (roles and named
 * people, as one list or as steps in an order, for every phase or one alone), how many of them, and what blocks an
 * approval (`PolicyFields`); RPL-2: for a spec that moves data, also whether its last approval waits for a rehearsal in
 * which every check held (one whose table of checks was taken out can still turn it off). It can start from one of the organisation's approval templates. Save sends only what
 * changed. A policy the project's people cannot fulfil says so before it is saved, and is not sent. Lowering the number
 * approves nothing by itself (Finish approval does); open approvals a changed policy no longer counts are withdrawn,
 * and the dialog names them before it closes.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEFAULT_APPROVAL_POLICY, type ApprovalPolicy, type ApprovalPolicyResult, type ApprovalTemplate, type SpecApprovals, type SpecPhase, type UpdateApprovalPolicyBody } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { settingsNow } from '../../settings/merge-settings'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { NotRead, notRead, useChoices } from '../components/choices'
import { SpecsProblemNotice } from '../components/parts'
import { useNameWords } from '../hooks/useDocumentNames'
import type { SpecsProblem } from '../specs-errors'
import { useToldApart } from '../use-told-apart'
import type { ApprovalCallTarget } from './ApproveDialog'
import { approvalProblem, approverName, type ApprovalProblem } from './model'
import { draftComplete, draftOf, policyChanges, policyOfBoth, policyOfDraft, shortOf, stepIdsOf, type PolicyCandidate, type PolicyDraft } from './policy-draft'
import { PolicyFields } from './PolicyFields'

export { policyChanges }

/** The value of "Standard" in the choice of a template (a template's own value is its id). */
const STANDARD = 'standard'

export function ApprovalPolicyDialog({ target, projectId, policy, phases, approvers, movesData, hasContracts = false, onClose, onDone }: { target: ApprovalCallTarget; projectId: string; policy: ApprovalPolicy; phases: readonly SpecPhase[]; approvers: SpecApprovals['approvers']; movesData: boolean; hasContracts?: boolean; onClose(): void; onDone(policy: ApprovalPolicy): void }) {
  const { t } = useTranslation()
  const words = useNameWords()
  const id = useId()
  const stepsAllowed = useFlag('specs.approval_steps', target.orgId)
  const openPoints = useFlag('specs.open_points', target.orgId)
  const impact = useFlag('specs.impact', target.orgId)
  const signatures = useFlag('specs.signatures', target.orgId)
  const callersOn = useFlag('specs.api_callers', target.orgId)
  const [draft, setDraft] = useState<PolicyDraft>(() => draftOf(policy))
  // the policy the draft is made from; another one once somebody else saved meanwhile
  const alone = useOptionalCurrentOrg()?.personal === true
  const [before, setBefore] = useState(policy)
  const [changedMeanwhile, setChangedMeanwhile] = useState(false)
  /** The people who can be named; null while they load. */
  const [read, setCandidates] = useState<PolicyCandidate[] | null>(null)
  const candidates = useToldApart(target.client, target.orgId, { id: projectId }, read)
  /** Whether `candidates` are all of them: without that nobody can say who is missing, and the server does. */
  const [complete, setComplete] = useState(false)
  /** They could not be read: who can be added is not known, and the dialog says so. */
  const [unread, setUnread] = useState<SpecsProblem | null>(null)
  const [round, setRound] = useState(0)
  // without the templates the dialog works as it did, and says that they are missing
  const templateList = useChoices('approvalTemplates', useCallback(async () => (await target.client.call('specs.approvalTemplates.list', { params: { orgId: target.orgId } })).items, [target.client, target.orgId]))
  const templates: readonly ApprovalTemplate[] = templateList.items ?? []
  const [template, setTemplate] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ApprovalProblem | null>(null)
  const [dropped, setDropped] = useState<{ policy: ApprovalPolicy; approvals: NonNullable<ApprovalPolicyResult['dropped']> } | null>(null)
  const running = useRef(false)
  const known = useRef(approvers)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    setUnread(null)
    target.client.call('specs.approvals.candidates', { params: { orgId: target.orgId, specId: target.specId } }).then(
      (answer) => {
        if (!alive) return
        setCandidates([...answer.items, ...(answer.gone ?? []).map(({ userId, displayName, guestDomain }) => ({ userId, displayName, gone: guestDomain ? { guestDomain } : {} }))])
        setComplete(!answer.more)
      },
      // the ones who may approve now are known by name; the list is for adding people
      (error: unknown) => {
        if (!alive) return
        setCandidates(known.current.map(({ userId, displayName }) => ({ userId, displayName })))
        setUnread(notRead('people', error))
      },
    )
    return () => {
      alive = false
    }
  }, [target.client, target.orgId, target.specId, round])

  const short = useMemo(() => (complete && candidates ? shortOf(draft, candidates, phases) : []), [draft, candidates, complete, phases])
  const savedStepIds = useMemo(() => stepIdsOf(before), [before])
  // DSI-1: for a spec with an API contract, and where the policy or the chosen template asks for reasons already
  const asksReasons = hasContracts || policy.requireBreakingChangeReasons === true || templates.find((x) => x.id === template)?.policy.requireBreakingChangeReasons === true
  // IMP-4: the same for a plan of the changes that break somebody
  const asksPlans = hasContracts || policy.requireBreakingChangePlans === true || templates.find((x) => x.id === template)?.policy.requireBreakingChangePlans === true
  const ready = draftComplete(draft) && short.length === 0

  function change(next: PolicyDraft) {
    setDraft(next)
    setProblem(null)
  }

  function startFrom(value: string) {
    setTemplate(value)
    const from = value === STANDARD ? DEFAULT_APPROVAL_POLICY : templates.find((x) => x.id === value)?.policy
    // whether this spec's data needs a rehearsal is not the template's to say
    if (from) change({ ...draftOf(from), requireRehearsal: draft.requireRehearsal })
  }

  async function save() {
    if (running.current || !ready) return
    const changes = policyChanges(before, policyOfDraft(draft))
    if (Object.keys(changes).length === 0) {
      onClose()
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    setChangedMeanwhile(false)
    try {
      const { dropped: gone, ...saved } = await target.client.call('specs.approvals.updatePolicy', { params: { orgId: target.orgId, specId: target.specId }, body: { ...changes, expected: before } as UpdateApprovalPolicyBody })
      if (!open.current) return
      if (gone && gone.length > 0) setDropped({ policy: saved, approvals: gone })
      else onDone(saved)
    } catch (error) {
      if (!open.current) return
      const now = settingsNow<ApprovalPolicy>(error)
      if (now) {
        setDraft(policyOfBoth(draft, before, now))
        setBefore(now)
        setChangedMeanwhile(true)
      } else setProblem(approvalProblem(error))
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }

  if (dropped) {
    return (
      <SettingsDialog
        key="dropped"
        name="approval-policy-dropped"
        title={t('specs.approvals.policy.dropped.title')}
        description={<p>{t('specs.approvals.policy.dropped.description', { count: dropped.approvals.length })}</p>}
        onClose={() => onDone(dropped.policy)}
        onSubmit={() => onDone(dropped.policy)}
        actions={<PrimaryButton type="submit" autoFocus data-approval-dropped-close="">{t('specs.approvals.policy.dropped.close')}</PrimaryButton>}
      >
        <ul className="flex flex-col gap-1 text-label-sm" data-approval-dropped={dropped.approvals.length}>
          {dropped.approvals.map((a) => (
            <li key={a.approvalId} className="break-words">
              {a.stepName
                ? t('specs.approvals.policy.dropped.inStep', { name: approverName(a, words), file: words.document(a.phase), step: a.stepName })
                : t('specs.approvals.policy.dropped.item', { name: approverName(a, words), file: words.document(a.phase) })}
            </li>
          ))}
        </ul>
      </SettingsDialog>
    )
  }

  return (
    <SettingsDialog
      name="approval-policy"
      title={t('specs.approvals.policy.title')}
      description={<p>{t('specs.approvals.policy.description')}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !ready} aria-disabled={busy} data-approval-policy-save="">
            {busy ? t('specs.approvals.policy.saving') : t('specs.approvals.policy.save')}
          </PrimaryButton>
        </>
      }
    >
      <NotRead choices={templateList} />
      {templates.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-template`} className="text-label-sm font-medium">{t('specs.approvals.policy.startFrom')}</label>
          <select
            id={`${id}-template`}
            value={template}
            disabled={busy}
            aria-describedby={`${id}-template-hint`}
            onChange={(event) => startFrom(event.target.value)}
            className="h-9 w-full max-w-sm rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-policy-template=""
          >
            <option value="" disabled>{t('specs.approvals.policy.startFromNone')}</option>
            <option value={STANDARD}>{t('specs.approvals.templates.standard')}</option>
            {templates.filter((x) => stepsAllowed || (!x.policy.steps && !x.policy.phases)).map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </select>
          <p id={`${id}-template-hint`} className="text-label-sm text-foreground/70">{t('specs.approvals.policy.startFromHint')}</p>
        </div>
      )}
      <NotRead choices={{ problem: unread, again: () => setRound((n) => n + 1) }} />
      <PolicyFields draft={draft} onChange={change} candidates={candidates} phases={phases} short={short} stepsAllowed={stepsAllowed} savedStepIds={savedStepIds} openPoints={openPoints} rehearsal={movesData || policy.requireRehearsal} contracts={asksReasons} impact={impact} signatures={signatures} plans={callersOn && asksPlans} busy={busy} peopleHint={t('specs.approvals.policy.peopleHint')} alone={alone} />
      {changedMeanwhile && <Notice tone="info">{t('web.settings.changedMeanwhile')}</Notice>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
