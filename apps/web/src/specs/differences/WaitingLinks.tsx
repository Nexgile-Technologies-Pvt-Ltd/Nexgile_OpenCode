/**
 * DFT-6: the ways to the list "Code and documents" with how many differences wait: a line at the project's home, and a link under the tree
 * of the requirements and of the designs. The number comes from one place (`counts.ts`), so it is the same everywhere and in the list.
 */
import { useTranslation } from 'react-i18next'
import { GitCompareArrows } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useFlag } from '../../shell/flags'
import { CountChip } from '../components/CountChip'
import { ShellLink } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { differencesPath } from '../paths'
import { seesLess } from '../permissions'
import { useDifferenceCounts, useIsCounting } from './counts'

/** Whether the list and what leads to it are there: while differences are written down. */
export function useShowsDifferences(orgId: string): boolean {
  return useFlag('specs.drift_differences', orgId)
}

/** How many wait in the project; null while nobody knows, where the list is not there, and for no project. */
export function useWaitingDifferences(client: SpecsClient, orgId: string, project: Pick<SpecProjectDetail, 'id'> | null): number | null {
  const isThere = useShowsDifferences(orgId)
  return useDifferenceCounts(client, orgId, isThere && project ? project.id : null)?.waiting ?? null
}

export function WaitingChip({ waiting }: { waiting: number | null }) {
  const { t } = useTranslation()
  const count = waiting ?? 0
  return <CountChip count={count} words={t('specs.differences.list.waitingCount', { count, n: formatNumber(count) })} tone="waiting" />
}

/** Under the tree. Who has a part of the project, or is a guest, has it only while something is in it for them. */
export function WaitingTreeLink({ client, orgId, orgSlug, project }: { client: SpecsClient; orgId: string; orgSlug: string; project: SpecProjectDetail }) {
  const { t } = useTranslation()
  const isThere = useShowsDifferences(orgId)
  const waiting = useWaitingDifferences(client, orgId, project)
  if (!isThere || (seesLess(project) && !waiting)) return null
  return (
    <ShellLink href={differencesPath(orgSlug, project.key)} className="document-tree-more" data-differences-link="tree" data-count={waiting ?? undefined}>
      <GitCompareArrows aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0">{t('specs.differences.title')}</span>
      <WaitingChip waiting={waiting} />
    </ShellLink>
  )
}

/** "Code and documents say different things in 15 places." under what waits for the person: some of them wait for others. */
export function WaitingLine({ client, org, project }: { client: SpecsClient; org: { orgId: string; slug: string }; project: SpecProjectDetail }) {
  const { t } = useTranslation()
  const waiting = useWaitingDifferences(client, org.orgId, project)
  const isCounting = useIsCounting(org.orgId, project.id)
  const isThere = useShowsDifferences(org.orgId)
  if (isThere && isCounting) return <div data-answer-waits="" />
  if (!waiting) return null
  return (
    <p className="flex min-w-0 items-center gap-2 border-t border-border py-3 text-label-sm" data-differences-line={waiting}>
      <GitCompareArrows aria-hidden="true" className="size-4 shrink-0 text-foreground/70" />
      <ShellLink href={differencesPath(org.slug, project.key)} className={`${SPECS_LINK} min-w-0 wrap-anywhere max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`} data-differences-link="home" data-count={waiting}>
        {t('specs.differences.list.line', { count: waiting, n: formatNumber(waiting) })}
      </ShellLink>
    </p>
  )
}
