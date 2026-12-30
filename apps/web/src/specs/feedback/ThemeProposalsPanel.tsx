/**
 * Suggest themes' panel on the inbox (SAG-05 step 6): the newest run (working, its counts, or why it ended without
 * proposals) and its proposals grouped by theme, with Accept, Reject and Accept all for people who may triage.
 * Nothing changes until someone accepts; a proposal whose item was triaged after the run started is Stale and offers
 * no Accept. Viewers and Commenters see the proposals without the buttons (the server refuses them anyway). Once every
 * proposal is decided the list is folded: up to 200 rows would keep everybody from the inbox below it until the next run.
 *
 * The agent named the new themes: their titles and descriptions are plain text, as every item's title is.
 */
import { useTranslation } from 'react-i18next'
import type { AgentJob, ThemeProposal } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useJobInLine, waitingJob } from '../../cloud/line/JobInLine'
import { JobTrouble } from '../agent/JobTrouble'
import { jobErrorKey } from '../agent/model'
import { ShellLink } from '../components/parts'
import { feedbackItemPath, themePath } from '../paths'
import { groupProposals, openProposals, suggestCounts, suggestEndKey, type ProposalGroup } from './model'
import { FeedbackProblemNotice, StatusBadge } from './parts'
import type { SuggestState } from './suggest-store'

export interface ThemeProposalsPanelProps {
  orgSlug: string
  projectKey: string
  state: SuggestState
  canTriage: boolean
  /** The person may stop the run (the person who asked, or an Admin). */
  canCancel: boolean
  onAccept(proposalId: string): void
  onReject(proposalId: string): void
  onAcceptAll(): void
  onCancel(): void
}

const STATE_KEYS: Readonly<Record<ThemeProposal['state'], string>> = {
  open: 'specs.feedback.proposals.state.open',
  accepted: 'specs.feedback.proposals.state.accepted',
  rejected: 'specs.feedback.proposals.state.rejected',
  stale: 'specs.feedback.proposals.state.stale',
}

function RunLine({ job, decided }: { job: AgentJob; decided: boolean }) {
  const { t } = useTranslation()
  const counts = suggestCounts(job)
  if (job.status === 'queued' || job.status === 'dispatched' || job.status === 'running') {
    return <p role="status" className="text-label-sm" data-suggest-running="">{counts ? t('specs.feedback.suggest.runningCount', { count: counts.items }) : t('specs.feedback.suggest.running')}</p>
  }
  if (job.status !== 'succeeded') {
    const key = suggestEndKey(job) ?? jobErrorKey(job) ?? 'specs.feedback.suggest.failed'
    return (
      <>
        <p role="status" className="text-label-sm" data-suggest-ended={job.errorCode ?? job.status}>{t(key)}</p>
        {job.status === 'failed' && <JobTrouble projectId={job.projectId} errorCode={job.errorCode} at={job.createdAt} />}
      </>
    )
  }
  return (
    <div role="status" className="flex flex-col gap-0.5 text-label-sm" data-suggest-done="">
      <p>{t(decided ? 'specs.feedback.suggest.decided' : 'specs.feedback.suggest.done', { count: counts?.proposals ?? job.suggestionCount, themes: counts?.newThemes ?? 0 })}</p>
      {(counts?.skipped ?? job.skippedCount) > 0 && <p className="text-foreground/70">{t('specs.feedback.suggest.skipped', { count: counts?.skipped ?? job.skippedCount })}</p>}
      {counts && counts.more > 0 && <p className="text-foreground/70" data-suggest-more="">{t('specs.feedback.suggest.more', { count: counts.more })}</p>}
    </div>
  )
}

function ProposalRow({ orgSlug, projectKey, proposal, canTriage, busy, onAccept, onReject }: { orgSlug: string; projectKey: string; proposal: ThemeProposal; canTriage: boolean; busy: boolean; onAccept(id: string): void; onReject(id: string): void }) {
  const { t } = useTranslation()
  const label = `${proposal.item.key} ${proposal.item.title}`
  return (
    <li className="flex flex-col gap-1 border-t border-border py-2 first:border-t-0 sm:flex-row sm:items-center sm:justify-between" data-proposal={proposal.id} data-proposal-state={proposal.state}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <ShellLink href={feedbackItemPath(orgSlug, projectKey, proposal.item.key)} className="font-mono text-label-sm underline-offset-2 hover:underline">{proposal.item.key}</ShellLink>
        <span className="min-w-0 break-words text-label-sm">{proposal.item.title}</span>
        <StatusBadge status={proposal.item.status} />
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {proposal.state !== 'open' && <span className="text-label-sm text-foreground/70" data-proposal-state-label="">{t(STATE_KEYS[proposal.state])}</span>}
        {proposal.state === 'stale' && <span className="text-label-sm text-foreground/70">{t('specs.feedback.proposals.staleWhy')}</span>}
        {canTriage && proposal.state === 'open' && (
          <>
            <SecondaryButton onClick={() => onAccept(proposal.id)} disabled={busy} aria-label={t('specs.feedback.proposals.acceptOne', { item: label })} data-proposal-accept="">
              {t('specs.feedback.proposals.accept')}
            </SecondaryButton>
            <SecondaryButton onClick={() => onReject(proposal.id)} disabled={busy} aria-label={t('specs.feedback.proposals.rejectOne', { item: label })} data-proposal-reject="">
              {t('specs.feedback.proposals.reject')}
            </SecondaryButton>
          </>
        )}
      </div>
    </li>
  )
}

function Group({ group, ...rest }: { group: ProposalGroup } & Omit<Parameters<typeof ProposalRow>[0], 'proposal'>) {
  const { t } = useTranslation()
  return (
    <section className="flex flex-col gap-1 rounded-md border border-border p-3" data-proposal-group={group.id} aria-labelledby={`proposal-group-${group.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 id={`proposal-group-${group.id}`} className="min-w-0 break-words text-label font-medium">{group.title}</h4>
        {group.themeKey ? (
          <ShellLink href={themePath(rest.orgSlug, rest.projectKey, group.themeKey)} className="font-mono text-label-sm underline-offset-2 hover:underline">{group.themeKey}</ShellLink>
        ) : (
          <span className="rounded-full border border-accent/50 bg-accent/10 px-2 py-0.5 text-label-sm" data-new-theme="">{t('specs.feedback.proposals.newTheme')}</span>
        )}
      </div>
      {group.isNew && group.description && <p className="whitespace-pre-line break-words text-label-sm text-foreground/70">{group.description}</p>}
      <ul className="flex flex-col">
        {group.proposals.map((p) => (
          <ProposalRow key={p.id} {...rest} proposal={p} busy={rest.busy} />
        ))}
      </ul>
    </section>
  )
}

export function ThemeProposalsPanel({ orgSlug, projectKey, state, canTriage, canCancel, onAccept, onReject, onAcceptAll, onCancel }: ThemeProposalsPanelProps) {
  const { t } = useTranslation()
  const job = state.job
  const waits = useJobInLine({ projectId: job?.projectId ?? '', jobId: waitingJob(job) })
  if (!job) return state.problem ? <FeedbackProblemNotice problem={state.problem} /> : null
  const active = job.status === 'queued' || job.status === 'dispatched' || job.status === 'running'
  const proposals = state.proposals ?? []
  const open = openProposals(proposals)
  const groups = groupProposals(proposals)
  const all = state.deciding.has('all')
  const decided = !active && proposals.length > 0 && open.length === 0
  const list = (
    <div className="flex flex-col gap-2" data-proposal-groups="">
      {groups.map((group) => (
        <Group key={group.id} group={group} orgSlug={orgSlug} projectKey={projectKey} canTriage={canTriage} busy={all || state.deciding.size > 0} onAccept={onAccept} onReject={onReject} />
      ))}
    </div>
  )
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border p-4" aria-labelledby="suggest-themes-title" data-theme-proposals={job.id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h3 id="suggest-themes-title" className="text-label-lg font-semibold">{t('specs.feedback.suggest.title')}</h3>
          {waits.card ?? <RunLine job={job} decided={decided} />}
          {waits.live}
        </div>
        <div className="flex flex-wrap gap-2">
          {active && canCancel && !waits.card && (
            <SecondaryButton onClick={onCancel} disabled={state.busy} data-suggest-cancel="">{t('specs.feedback.suggest.cancel')}</SecondaryButton>
          )}
          {canTriage && open.length > 0 && (
            <PrimaryButton onClick={onAcceptAll} disabled={all || state.deciding.size > 0} data-proposals-accept-all="">
              {all ? t('specs.feedback.proposals.accepting') : t('specs.feedback.proposals.acceptAll', { count: open.length })}
            </PrimaryButton>
          )}
        </div>
      </div>
      {!decided && <p className="text-label-sm text-foreground/70">{t('specs.feedback.suggest.nothingUntil')}</p>}
      <div aria-live="polite">
        <FeedbackProblemNotice problem={state.problem} />
      </div>
      {decided ? (
        <details className="min-w-0" data-proposals-decided={proposals.length}>
          <summary className="w-fit cursor-pointer text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.feedback.suggest.showDecided', { count: proposals.length })}</summary>
          <div className="mt-2">{list}</div>
        </details>
      ) : (
        groups.length > 0 && list
      )}
    </section>
  )
}
