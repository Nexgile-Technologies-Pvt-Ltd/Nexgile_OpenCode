/**
 * **Check against code** on a project's work item list (SAG-08 step 6): the spec to check, the button that starts the
 * check (people who may change work items), its status as a polite live region, and the proposals of the spec's newest
 * check: the repository and the commit it read, and per item the verdict (Done or Partly done), the agent's evidence
 * (shown as text), and Accept, Reject and Accept all done. A proposal whose item changed since the check is stale: its
 * Accept shows disabled, with the reason. Viewers see the same results without the buttons.
 *
 * Nothing here changes a work item until a person accepts a proposal; the list then reads its rows again.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentJob, PlatformClient, WorkItemStatusProposal } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { JobInLine, waitingJob } from '../../cloud/line/JobInLine'
import { ShellLink } from '../components/parts'
import { workItemPath, type AskedCheck } from '../paths'
import { acceptableCount, acceptState, checkSummary, isCheckReport, PROPOSAL_STATE_KEYS, rejectShown, shortCommit, VERDICT_KEYS } from './checks-model'
import { createCheckStore, type CheckState, type CheckStore } from './check-store'
import { JobTrouble } from './JobTrouble'
import { isActive, jobErrorKey, STATUS_KEYS, type AgentProblem } from './model'

export interface CheckPanelViewProps {
  orgSlug: string
  projectKey: string
  specs: ReadonlyArray<{ id: string; name: string }>
  specId: string | null
  /** The spec's newest check; undefined while it is read. */
  job: AgentJob | null | undefined
  proposals: readonly WorkItemStatusProposal[]
  /** The person may start a check and decide (`workItem.write`). */
  canDecide: boolean
  busy: boolean
  deciding: string | null
  problem: AgentProblem | null
  acceptedAll: number | null
  onSpec(specId: string): void
  onStart(): void
  onAccept(proposalId: string): void
  onReject(proposalId: string): void
  onAcceptAll(): void
  onClose(): void
}

type T = (key: string, values?: Record<string, unknown>) => string

/** The polite status line: none yet, queued or running, the numbers of a finished check, or why it failed. */
export function checkStatusLine(job: AgentJob | null | undefined, t: T): string {
  if (job === undefined) return t('specs.agent.check.loading')
  if (job === null) return t('specs.agent.check.none')
  if (isActive(job)) return t('specs.agent.check.statusLine', { status: t(STATUS_KEYS[job.status]) })
  const error = jobErrorKey(job)
  if (error) return t('specs.agent.check.failed', { reason: t(error) })
  const report = isCheckReport(job.result) ? job.result : null
  if (!report) return t('specs.agent.check.cleared')
  const s = checkSummary(report)
  return t('specs.agent.check.summary', { count: s.items, done: s.done ?? 0, partial: s.partial ?? 0, notDone: s.notDone ?? 0 })
}

export function CheckPanelView(p: CheckPanelViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const job = p.job
  const active = isActive(job ?? null)
  const commit = job?.baseCommit ?? p.proposals[0]?.baseCommit ?? null
  const repository = job && isCheckReport(job.result) ? job.result.repository : undefined
  const acceptable = acceptableCount(p.proposals)
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-2 rounded-lg border border-border p-3" data-check-panel="">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`${id}-heading`} className="text-label-lg font-semibold">
          {t('specs.agent.check.heading')}
        </h3>
        <SecondaryButton className="ml-auto" onClick={p.onClose} data-check-close="">
          {t('specs.agent.check.close')}
        </SecondaryButton>
      </div>
      <p className="text-label-sm text-foreground/70">{t('specs.agent.check.intro')}</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-spec`} className="text-label-sm font-medium">
            {t('specs.agent.check.spec')}
          </label>
          <select
            id={`${id}-spec`}
            value={p.specId ?? ''}
            onChange={(e) => p.onSpec(e.target.value)}
            className="rounded-md border border-border bg-background px-2 py-1 text-label-sm"
            data-check-spec=""
          >
            <option value="" disabled>
              {t('specs.agent.check.chooseSpec')}
            </option>
            {p.specs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        {p.canDecide && (
          <PrimaryButton onClick={p.onStart} disabled={!p.specId || p.busy || active} data-check-start="">
            {t('specs.agent.check.run')}
          </PrimaryButton>
        )}
      </div>
      <p role="status" aria-live="polite" className="text-label-sm" data-check-status={job === undefined ? 'loading' : (job?.status ?? 'none')}>
        {p.specId ? checkStatusLine(job, t) : t('specs.agent.check.chooseSpecFirst')}
        {commit && !active && job ? (
          <>
            {' '}
            <span data-check-commit={commit}>
              {repository ? t('specs.agent.check.commitOf', { repository, commit: shortCommit(commit) }) : t('specs.agent.check.commit', { commit: shortCommit(commit) })}
            </span>
          </>
        ) : null}
      </p>
      {p.specId && job && <JobInLine projectId={job.projectId} jobId={waitingJob(job)} />}
      {p.specId && job?.status === 'failed' && <JobTrouble projectId={job.projectId} errorCode={job.errorCode} at={job.createdAt} />}
      {p.problem && (
        <div data-check-problem={p.problem.key}>
          <Notice>{t(p.problem.key, p.problem.values)}</Notice>
        </div>
      )}
      {p.acceptedAll !== null && (
        <p className="text-label-sm" data-check-accepted-all={p.acceptedAll}>
          {t('specs.agent.check.acceptedAll', { count: p.acceptedAll })}
        </p>
      )}
      {p.proposals.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <h4 id={`${id}-proposals`} className="text-label-sm font-medium">
              {t('specs.agent.check.proposals', { count: p.proposals.length })}
            </h4>
            {p.canDecide && acceptable > 0 && (
              <PrimaryButton className="ml-auto" onClick={p.onAcceptAll} disabled={p.deciding !== null} data-check-accept-all={acceptable}>
                {t('specs.agent.check.acceptAll', { count: acceptable })}
              </PrimaryButton>
            )}
          </div>
          <ul aria-labelledby={`${id}-proposals`} className="flex flex-col gap-2" data-check-proposals="">
            {p.proposals.map((proposal) => (
              <ProposalRow key={proposal.id} proposal={proposal} p={p} />
            ))}
          </ul>
        </>
      )}
      {job && !active && job.status === 'succeeded' && p.proposals.length === 0 && (
        <p className="text-label-sm text-foreground/70" data-check-no-proposals="">
          {t('specs.agent.check.noProposals')}
        </p>
      )}
    </section>
  )
}

function ProposalRow({ proposal, p }: { proposal: WorkItemStatusProposal; p: CheckPanelViewProps }) {
  const { t } = useTranslation()
  const id = useId()
  const accept = acceptState(proposal, p.canDecide)
  const busy = p.deciding !== null
  return (
    <li tabIndex={-1} className="flex flex-col gap-1 rounded-md border border-border p-2 focus:outline-none focus:ring-2 focus:ring-accent" data-proposal-id={proposal.id} data-proposal-state={proposal.state} data-proposal-verdict={proposal.verdict}>
      <div className="flex flex-wrap items-baseline gap-2">
        <ShellLink href={workItemPath(p.orgSlug, p.projectKey, proposal.workItemKey)} className="font-mono underline-offset-2 hover:underline" data-proposal-item={proposal.workItemKey}>
          {proposal.workItemKey}
        </ShellLink>
        <span className="min-w-0 flex-1 truncate text-left text-label-sm" dir="auto">{proposal.workItemTitle}</span>
        <span className="rounded bg-foreground/[0.06] px-1.5 text-label-sm" data-proposal-verdict-label="">
          {t(VERDICT_KEYS[proposal.verdict])}
        </span>
        <span className="text-label-sm text-foreground/70">{t(PROPOSAL_STATE_KEYS[proposal.state])}</span>
      </div>
      {proposal.evidence ? (
        <p className="whitespace-pre-wrap break-words text-label-sm text-foreground/80" data-proposal-evidence="">
          {proposal.evidence}
        </p>
      ) : (
        <p className="text-label-sm text-foreground/70">{t('specs.agent.check.noEvidence')}</p>
      )}
      {proposal.state === 'stale' && (
        <p id={`${id}-stale`} className="text-label-sm text-foreground/70" data-proposal-stale="">
          {t('specs.agent.check.staleReason')}
        </p>
      )}
      {proposal.state === 'accepted' && proposal.decidedByName && <p className="text-label-sm text-foreground/70">{t('specs.agent.check.acceptedBy', { name: proposal.decidedByName })}</p>}
      {(accept !== 'hidden' || rejectShown(proposal, p.canDecide)) && (
        <div className="flex flex-wrap gap-2">
          {accept !== 'hidden' && (
            <PrimaryButton
              onClick={() => p.onAccept(proposal.id)}
              disabled={accept === 'disabled' || busy}
              aria-label={t('specs.agent.check.acceptItem', { key: proposal.workItemKey })}
              {...(accept === 'disabled' ? { 'aria-describedby': `${id}-stale` } : {})}
              data-proposal-accept={accept}
            >
              {t('specs.agent.check.accept')}
            </PrimaryButton>
          )}
          {rejectShown(proposal, p.canDecide) && (
            <SecondaryButton onClick={() => p.onReject(proposal.id)} disabled={busy} aria-label={t('specs.agent.check.rejectItem', { key: proposal.workItemKey })} data-proposal-reject="">
              {t('specs.agent.check.reject')}
            </SecondaryButton>
          )}
        </div>
      )}
    </li>
  )
}

export interface CheckAgainstCodeProps {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  specs: ReadonlyArray<{ id: string; name: string }>
  /** The spec the list is filtered to, chosen first. */
  initialSpecId: string | null
  /** The check that the page's address asks for, and its proposal to bring into view (SHL-3). */
  asked?: AskedCheck | null
  canDecide: boolean
  onDecided(): void
  onClose(): void
  /** Tests: the store (with a fake client). */
  store?: CheckStore
}

const NO_STORE_STATE: CheckState = { specId: null, job: undefined, proposals: [], busy: false, deciding: null, problem: null, acceptedAll: null }
const noSubscribe = () => () => {}
const noSnapshot = (): CheckState => NO_STORE_STATE

/** The panel with its store, for the work item list (the store is made when the panel opens and stopped when it closes). */
export function CheckAgainstCode(props: CheckAgainstCodeProps) {
  const { client, orgId, projectId, onDecided } = props
  const [store, setStore] = useState<CheckStore | null>(null)
  const askedJob = props.asked?.jobId ?? null
  const askedProposal = props.asked?.proposalId ?? null
  const first = askedJob ? null : (props.initialSpecId ?? (props.specs.length === 1 ? props.specs[0]!.id : null))
  useEffect(() => {
    const made = props.store ?? createCheckStore({ client, orgId, projectId, onDecided })
    setStore(made)
    if (askedJob) void made.open(askedJob)
    return () => made.stop()
  }, [props.store, client, orgId, projectId, onDecided, askedJob])
  // the spec the list is filtered to (or the only one) is chosen once it is known, unless the person chose one
  useEffect(() => {
    if (store && first && store.snapshot().specId === null) void store.select(first)
  }, [store, first])
  const snap = useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.snapshot ?? noSnapshot, store?.snapshot ?? noSnapshot)
  // once: the person may scroll on, and the list is read again after each decision
  const shown = useRef<string | null>(null)
  useEffect(() => {
    if (!askedProposal || shown.current === askedProposal || !snap.proposals.some((p) => p.id === askedProposal)) return
    shown.current = askedProposal
    const row = document.querySelector<HTMLElement>(`[data-proposal-id="${askedProposal}"]`)
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'center' })
  }, [askedProposal, snap.proposals])
  return (
    <CheckPanelView
      orgSlug={props.orgSlug}
      projectKey={props.projectKey}
      specs={props.specs}
      specId={snap.specId ?? first}
      job={snap.job}
      proposals={snap.proposals}
      canDecide={props.canDecide}
      busy={snap.busy}
      deciding={snap.deciding}
      problem={snap.problem}
      acceptedAll={snap.acceptedAll}
      onSpec={(specId) => void store?.select(specId)}
      onStart={() => void store?.start()}
      onAccept={(id) => void store?.accept(id)}
      onReject={(id) => void store?.reject(id)}
      onAcceptAll={() => void store?.acceptAll()}
      onClose={props.onClose}
    />
  )
}
