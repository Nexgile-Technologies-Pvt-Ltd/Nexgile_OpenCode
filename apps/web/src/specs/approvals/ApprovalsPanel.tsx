/**
 * The Approvals tab of the spec page's side panel (SPC-07 step 9, SPC-03's `registerSpecSidePanel`): the spec's
 * approval policy in one sentence, then its history, newest first: approvals (with the note and, for a program, its
 * source), withdrawals (by the approver, or because the approver may no longer approve), reopens (with the reason and
 * the later phases they reopened, or "by accepting a suggestion") and review requests (whom they asked). Approvals are
 * never deleted, so the history is the whole record, the newest 200 of each kind: with so many it says that older ones are in the activity of the organisation.
 */
import { useTranslation } from 'react-i18next'
import { APPROVAL_LIMITS, type ApprovalPolicy, type ApprovalStep, type ApprovedContract, type SpecApprovals, type SpecPhase } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDateTime, formatNumber } from '../../format'
import { PlanWords } from '../api-callers/ChangePlan'
import { ROLE_KEYS, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecDocumentContext } from '../editor/registries'
import { useDocumentNames, useNameWords } from '../hooks/useDocumentNames'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { changePath, projectOfPath, specImpactPath, specOfPath, urgentFixPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { historyOf, type HistoryEntry } from './model'
import { printedMoment } from '../signatures/model'
import { useSpecApprovals } from './store'
import { serverNow } from '../../server-clock'

const ENTRY_KEYS: Record<HistoryEntry['kind'], string> = {
  approved: 'specs.approvals.history.approved',
  approvedInStep: 'specs.approvals.history.approvedInStep',
  sentBack: 'specs.approvals.history.sentBack',
  policyChanged: 'specs.approvals.history.policyChanged',
  textChanged: 'specs.approvals.history.textChanged',
  sentBackWithdrawn: 'specs.approvals.history.sentBackWithdrawn',
  withdrawn: 'specs.approvals.history.withdrawn',
  withdrewForThem: 'specs.deputies.approve.withdrewForThem',
  approverRemoved: 'specs.approvals.history.approverRemoved',
  reopenedWithdrawn: 'specs.approvals.history.withdrawn',
  reopened: 'specs.approvals.history.reopened',
  reopenedBySuggestion: 'specs.approvals.history.reopenedBySuggestion',
  requested: 'specs.approvals.history.requested',
}

const SOURCE_KEYS: Partial<Record<HistoryEntry['source'], string>> = {
  api: 'specs.approvals.history.sourceApi',
  mcp: 'specs.approvals.history.sourceMcp',
  import: 'specs.approvals.history.sourceImport',
}

/** The policy in one sentence: who may approve and how many approvals a phase needs, or its steps in their order. */
export function PolicySummary({ policy, phases = [] }: { policy: ApprovalPolicy; phases?: readonly SpecPhase[] }) {
  const { t } = useTranslation()
  const documentName = useDocumentNames()
  const own = phases.filter((phase) => policy.phases?.[phase])
  if (policy.steps || own.length > 0) {
    // the phases that go by the same rule share a line
    const same = own.length > 0 ? phases.filter((phase) => !own.includes(phase)) : []
    const lines = [...(same.length > 0 || own.length === 0 ? [{ files: same, rule: policy }] : []), ...own.map((phase) => ({ files: [phase], rule: policy.phases![phase]! }))]
    return (
      <ul className="flex flex-col gap-1 text-label-sm text-foreground/70" data-policy-summary="">
        {lines.map(({ files, rule }) => (
          <li key={files.join() || 'all'} className="break-words">
            {files.length > 0 && `${files.map(documentName).join(', ')}: `}
            {rule.steps ? stepsInWords(rule.steps, t) : t('specs.approvals.panel.list', { count: rule.required })}
          </li>
        ))}
        {policy.signature && <li data-policy-signed="">{t('specs.signatures.policy.summary')}</li>}
      </ul>
    )
  }
  const roles = policy.approverRoles.map((role) => t(ROLE_KEYS[role]))
  return (
    <p className="text-label-sm text-foreground/70" data-policy-summary="">
      {roles.length > 0 ? t('specs.approvals.panel.policy', { count: policy.required, roles: roles.join(', ') }) : t('specs.approvals.panel.policyNamedOnly', { count: policy.required })}
      {policy.approvers.length > 0 && <> {t('specs.approvals.panel.named', { count: policy.approvers.length })}</>}
      {policy.requireRehearsal && <> {t('specs.migration.summary.required')}</>}
      {policy.requireBreakingChangeReasons && <> {t('specs.contracts.approval.policySummary')}</>}
      {policy.requireImpactLookedAt && <> {t('specs.impact.policy.summary')}</>}
      {policy.signature && <span data-policy-signed=""> {t('specs.signatures.policy.summary')}</span>}
      {policy.requireBreakingChangePlans && <> {t('specs.apiCallers.policy.summary')}</>}
    </p>
  )
}

/** "Legal (1), then Security (2) and Privacy (1), then Business (1)": the steps by turn, with the approvals each needs. */
export function stepsInWords(steps: readonly ApprovalStep[], t: (key: string, values?: Record<string, string | number>) => string): string {
  const orders = [...new Set(steps.map((s) => s.order))].sort((a, b) => a - b)
  return orders
    .map((order) => steps.filter((s) => s.order === order).map((s) => t('specs.approvals.panel.step', { step: s.name, required: s.required })).reduce((a, b) => t('specs.approvals.panel.sameTime', { a, b })))
    .reduce((before, after) => t('specs.approvals.panel.then', { before, after }))
}

/** The history list itself (unit tests render it with `react-dom/server`). */
export function ApprovalsHistory({ approvals, now, impactHref }: { approvals: SpecApprovals; now: number; /** IMP-1: the page with the report of an approval. */ impactHref?: ((approvalId: string) => string) | undefined }) {
  const { t, i18n } = useTranslation()
  const entries = historyOf(approvals, useNameWords())
  if (entries.length === 0) return <p className="text-label-sm text-foreground/70" data-approvals-empty="">{t('specs.approvals.panel.empty')}</p>
  const { approvals: given, reopens, sendBacks = [] } = approvals.history
  const isPart = [given, reopens, sendBacks].some((list) => list.length >= APPROVAL_LIMITS.historyListed)
  return (<>
    <ol className="flex flex-col divide-y divide-border" data-approvals-history="">
      {entries.map((entry) => (
        <li key={entry.id} className="flex flex-col gap-0.5 py-2 text-label-sm" data-history-kind={entry.kind}>
          <p>
            {t(ENTRY_KEYS[entry.kind], { actor: entry.actor, file: entry.file, files: entry.also.join(', '), names: entry.also.join(', '), step: entry.step ?? '' })}
            {SOURCE_KEYS[entry.source] && <span className="text-foreground/70"> ({t(SOURCE_KEYS[entry.source]!)})</span>}
          </p>
          {entry.signature && <p className="wrap-anywhere" data-history-signature={entry.signature.id}>{t('specs.signatures.history', { meaning: entry.signature.meaning, time: printedMoment(entry.signature) })}</p>}
          {entry.kind === 'reopened' && entry.also.length > 1 && <p className="text-foreground/70">{t('specs.approvals.history.alsoReopened', { files: entry.also.slice(1).join(', ') })}</p>}
          <ReopenedFor entry={entry} />
          {entry.impact && <KeptImpact impact={entry.impact} href={impactHref?.(entry.impact.approvalId) ?? null} />}
          {entry.contracts?.map((contract) => <ApprovedContractLine key={contract.documentId} contract={contract} />)}
          {entry.text && <p className="whitespace-pre-wrap break-words text-foreground/80" data-history-text="">“{entry.text}”</p>}
          <time dateTime={entry.at} title={formatDateTime(entry.at, { locale: i18n.language || 'en' })} className="text-foreground/65">{relativeTime(entry.at, now, i18n.language || 'en') ?? ''}</time>
        </li>
      ))}
    </ol>
    {isPart && <p className="text-label-sm text-foreground/70" data-approvals-part="">{t('specs.approvals.panel.newest', { number: formatNumber(APPROVAL_LIMITS.historyListed) })}</p>}
  </>)
}

/** What the spec touched when an approval was given (IMP-1): how many entries nobody had looked at, with a link to the report of that day. */
function KeptImpact({ impact, href }: { impact: NonNullable<HistoryEntry['impact']>; href: string | null }) {
  const { t } = useTranslation()
  return (
    <p className="min-w-0 wrap-anywhere text-foreground/70" data-history-impact={impact.open}>
      {t(impact.open === 0 ? 'specs.approvals.history.impactLookedAt' : 'specs.approvals.history.impactOpen', { count: impact.open })}
      {impact.isOld && ` ${t('specs.approvals.history.impactOld')}`}
      {href && <>{' '}<ShellLink href={href} className="underline underline-offset-2" data-history-impact-link="">{t('specs.approvals.history.impactShow')}</ShellLink></>}
    </p>
  )
}

/** What a phase was reopened for (SCP-3): the change request or the urgent fix, with a link to it. */
function ReopenedFor({ entry }: { entry: Pick<HistoryEntry, 'changeRequest' | 'urgentFix'> }) {
  const { t } = useTranslation()
  const { changeRequest: request, urgentFix: fix } = entry
  if (!request && !fix) return null
  const at = typeof window === 'undefined' ? null : projectOfPath(window.location.pathname)
  const name = request ? `${request.key}: ${request.title}` : fix!.text
  const href = at ? (request ? changePath(at.orgSlug, at.key, request.number) : urgentFixPath(at.orgSlug, at.key, fix!.id)) : null
  return (
    <p className="min-w-0 wrap-anywhere" data-history-for={request?.key ?? 'urgent-fix'}>
      {t(request ? 'specs.approvals.history.forRequest' : 'specs.approvals.history.forUrgentFix')}{' '}
      {href ? <ShellLink href={href} className="underline underline-offset-2"><span dir="auto">{name}</span></ShellLink> : <span dir="auto">{name}</span>}
    </p>
  )
}

/** An API contract as an approval took it (DSI-1): how many of its changes broke a client, and the reasons given. */
function ApprovedContractLine({ contract }: { contract: ApprovedContract }) {
  const { t } = useTranslation()
  return (
    <div className="break-words" data-history-contract={contract.name} data-breaking={contract.breaking}>
      <p>
        <span className="font-mono">{contract.name}</span>
        <span className="text-foreground/70"> · {contract.state === 'compared' ? (contract.breaking === 0 ? t('specs.contracts.approval.noBreaking') : t('specs.contracts.approval.breaking', { count: contract.breaking })) : contract.state === 'never_approved' ? t('specs.contracts.approval.first') : t('specs.contracts.approval.notCompared')}</span>
      </p>
      {contract.plan && <p className="text-foreground/70" data-history-plan=""><PlanWords plan={contract.plan} /></p>}
      {contract.reasons.map((given, i) => (
        <div key={i} className="mt-1 border-s-2 border-border ps-2" data-history-reason="">
          <ul className="text-foreground/70">
            {given.changes.map((change, n) => <li key={n}>{change}</li>)}
            {given.count > given.changes.length && <li>{t('specs.contracts.approval.moreChanges', { count: given.count - given.changes.length })}</li>}
          </ul>
          <p className="whitespace-pre-wrap text-foreground/90">{t('specs.contracts.approval.reasonGiven', { reason: given.reason })}</p>
        </div>
      ))}
    </div>
  )
}

export function ApprovalsPanel({ ctx, deps }: { ctx: SpecDocumentContext; deps: { client: SpecsClient } }) {
  const { t } = useTranslation()
  const { state, reload } = useSpecApprovals(deps.client, ctx.orgId, ctx.specId)
  const impactOn = useFlag('specs.impact', ctx.orgId)
  const at = typeof window === 'undefined' ? null : specOfPath(window.location.pathname)
  const impactHref = impactOn && at ? (approvalId: string) => specImpactPath(at.orgSlug, at.key, at.slug, approvalId) : undefined
  if (!state || state.status === 'loading') return <SkeletonRows rows={3} label={t('specs.approvals.panel.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void reload()} />
  return (
    <section aria-label={t('specs.approvals.panel.title')} className="flex flex-col gap-2" data-approvals-panel="">
      {state.value.gated ? <PolicySummary policy={state.value.policy} phases={state.value.phases.map((p) => p.phase)} /> : <p className="text-label-sm text-foreground/70">{t('specs.approvals.bar.noGates')}</p>}
      <ApprovalsHistory approvals={state.value} now={serverNow()} impactHref={impactHref} />
    </section>
  )
}
