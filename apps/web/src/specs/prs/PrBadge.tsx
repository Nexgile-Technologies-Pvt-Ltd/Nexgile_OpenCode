/**
 * A work item's pull requests in one badge (SPC-12 step 8), for SPC-11's table column and board cards: the pull
 * request that most needs attention (failing checks or changes asked first, then open, draft, merged), its state, its
 * checks and review while it is open, and how many more are linked. "Not reachable" when its Git host no longer returns
 * it. The full words are the badge's accessible name; the title is the host's text, written as text.
 */
import { useTranslation } from 'react-i18next'
import type { PullRequestLink } from '@nexgile/platform-client'
import { badgeParts, pullRequestName, pullRequestNumber } from './model'

export function PrBadge({ refs }: { refs: readonly PullRequestLink['ref'][] }) {
  const { t } = useTranslation()
  const parts = badgeParts(refs)
  if (!parts) return null
  const words = [
    pullRequestName(parts.ref),
    parts.stateKey ? t(parts.stateKey) : t('specs.prs.notRead'),
    parts.checksKey ? t(parts.checksKey) : null,
    parts.reviewKey ? t(parts.reviewKey) : null,
    parts.stale ? t('specs.prs.badgeNotReachable') : null,
    parts.count > 1 ? t('specs.prs.badgeMore', { count: parts.count - 1 }) : null,
  ].filter((w): w is string => Boolean(w))
  const tone = parts.checksKey === 'specs.prs.checks.failing' || parts.reviewKey === 'specs.prs.review.changesRequested' ? 'border-destructive/60' : 'border-border'
  return (
    <span
      role="img"
      className={`inline-flex max-w-full items-center gap-1 truncate rounded-full border ${tone} px-2 py-0.5 text-label-sm`}
      aria-label={words.join(', ')}
      title={parts.ref.title ?? undefined}
      data-pr-badge={parts.ref.state ?? 'unread'}
      data-pr-badge-checks={parts.ref.checks ?? ''}
    >
      <span aria-hidden="true" className="font-mono">{pullRequestNumber(parts.ref)}</span>
      <span aria-hidden="true">{parts.stateKey ? t(parts.stateKey) : t('specs.prs.notRead')}</span>
      {parts.checksKey && <span aria-hidden="true" className="text-foreground/70">{t(parts.checksKey)}</span>}
      {parts.stale && <span aria-hidden="true" className="text-foreground/70">{t('specs.prs.badgeNotReachable')}</span>}
      {parts.count > 1 && <span aria-hidden="true" className="text-foreground/70">+{parts.count - 1}</span>}
    </span>
  )
}
