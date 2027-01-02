/** IMP-9: the parts that both pages about upgrades have: badges, what was read of each repository, and what is at work. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Check, CircleHelp, CircleSlash, type LucideIcon } from 'lucide-react'
import type { PlatformRepository, PlatformRisk, PlatformState, UpgradeList } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { isAtWork, LIST_KEYS, READ_NOTE_KEYS, RISK_KEYS } from './model'

export const BADGE = 'inline-flex w-fit min-w-0 items-center gap-1 rounded border px-1.5 py-0.5 text-label-sm'
export const LINK = 'rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

const RISK_LOOK = { high: 'border-destructive/40 bg-destructive/10', medium: 'border-info/50 bg-info-tint', low: 'border-border' } as const satisfies Record<PlatformRisk, string>
/** Always in words, never by colour alone. */
export function RiskBadge({ risk }: { risk: PlatformRisk }) {
  const { t } = useTranslation()
  return <span className={`${BADGE} ${RISK_LOOK[risk]}`} data-platform-risk={risk}>{t(RISK_KEYS[risk])}</span>
}

const VERDICT_LOOK: Record<UpgradeList, readonly [LucideIcon, string]> = {
  touched: [AlertTriangle, 'border-destructive/40 bg-destructive/10'],
  maybe: [CircleHelp, 'border-info/50 bg-info-tint'],
  // no tick: nobody looked at it
  not_named: [CircleSlash, 'border-border'],
  nothing_to_do: [Check, 'border-border'],
}
export function VerdictBadge({ list }: { list: UpgradeList }) {
  const { t } = useTranslation()
  const [Icon, look] = VERDICT_LOOK[list]
  return (
    <span className={`${BADGE} ${look}`} data-upgrade-verdict={list}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {t(LIST_KEYS[list])}
    </span>
  )
}

/** Repositories that are not in the list, or not whole: without this a missing component would look like none. */
export function UnreadRepositories({ repositories }: { repositories: readonly PlatformRepository[] }) {
  const { t } = useTranslation()
  const open = repositories.filter((r) => r.note !== null)
  if (open.length === 0) return null
  return (
    <Notice tone="info">
      <p>{t('specs.upgrades.repository.title')}</p>
      <ul className="mt-1 flex min-w-0 list-disc flex-col gap-0.5 ps-5">
        {open.map((r) => (
          <li key={r.repositoryId} className="wrap-anywhere" data-unread-repository={r.note}>
            <span dir="auto">{r.fullName}</span>: {t(READ_NOTE_KEYS[r.note!])}
          </li>
        ))}
      </ul>
    </Notice>
  )
}

/** What the repositories came to: components in how many files. */
export function RepositoryLine({ repositories }: { repositories: readonly PlatformRepository[] }) {
  const { t } = useTranslation()
  const files = repositories.reduce((n, r) => n + r.files, 0)
  const others = repositories.reduce((n, r) => n + r.others, 0)
  return (
    <p className="text-label-sm text-foreground/70 wrap-anywhere">
      {t('specs.upgrades.inventory.from', { count: files, formatted: formatNumber(files), repositories: formatList(repositories.map((r) => r.fullName)) })}
      {others > 0 && ` ${t('specs.upgrades.inventory.others', { count: others, formatted: formatNumber(others) })}`}
    </p>
  )
}

/** A job that reads or compares, or one that failed. `failed`: what to say then. */
export function AtWork({ state, atWork, failed }: { state: PlatformState; atWork: string; failed: string }) {
  return (
    <div role="status" data-press-result="" className="empty:hidden" data-platform-state={state}>
      {isAtWork(state) && <p className="rounded-md border border-border bg-accent-tint px-3 py-2 text-label-sm">{atWork}</p>}
      {state === 'failed' && <Notice tone="error">{failed}</Notice>}
    </div>
  )
}

export function Panel({ title, children, action, ...rest }: { title: string; children: ReactNode; action?: ReactNode; id: string }) {
  return (
    <section aria-labelledby={rest.id} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id={rest.id} className="text-lg font-semibold tracking-tight">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}
