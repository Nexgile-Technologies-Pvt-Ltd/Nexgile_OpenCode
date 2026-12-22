/** What the urgent fixes' pages share (IMP-5): the state's badge, the link of a pull request, a labelled field. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { UrgentFixSummary } from '@nexgile/platform-client'
import { safeGitHubUrl } from '../drift/model'
import { pullRequestLabel, STATE_KEYS, stateOf, type UrgentFixFilter } from './model'

export const FIELD = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'
export const TEXT_AREA = 'w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background p-2 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'

const TONES: Readonly<Record<UrgentFixFilter, { mark: string; tone: string }>> = {
  open: { mark: '●', tone: 'border-warning/50 bg-warning/10' },
  overdue: { mark: '!', tone: 'border-destructive bg-destructive/15 font-semibold' },
  done: { mark: '✓', tone: 'border-border bg-foreground/[0.04]' },
  withdrawn: { mark: '⊘', tone: 'border-border bg-foreground/[0.04]' },
}

/** Where a fix stands, never by colour alone. */
export function StateBadge({ fix }: { fix: Pick<UrgentFixSummary, 'state' | 'overdue'> }) {
  const { t } = useTranslation()
  const state = stateOf(fix)
  return (
    <span className={`inline-flex w-fit shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-label-sm ${TONES[state].tone}`} data-urgent-state={state}>
      <span aria-hidden="true">{TONES[state].mark}</span>
      {t(STATE_KEYS[state])}
    </span>
  )
}

export function PullRequestLink({ pullRequest }: { pullRequest: NonNullable<UrgentFixSummary['pullRequest']> }) {
  const url = safeGitHubUrl(pullRequest.url)
  const label = pullRequestLabel(pullRequest)
  if (!url) return <span className="wrap-anywhere">{label}</span>
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1 underline underline-offset-2 wrap-anywhere" title={pullRequest.repository ?? undefined} data-urgent-pull-request={pullRequest.number}>
      {label}
      <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
    </a>
  )
}

/** A label over its control, with a hint the control names (`aria-describedby={`${id}-hint`}`). */
export function Labelled({ id, label, hint, children }: { id: string; label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      {children}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
    </div>
  )
}
