/** What the Approve dialog says of other open specs that change the same rule and that nobody agreed about yet (IMP-6). It never keeps anyone from approving. */
import { useTranslation } from 'react-i18next'
import type { SpecOverlap } from '@nexgile/platform-client'
import { WarningNotRead } from '../components/choices'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { badgeKeyOf, openConflicts } from './model'
import { useOverlaps } from './useOverlaps'

export function OverlapsApproveView({ items }: { items: readonly SpecOverlap[] }) {
  const { t } = useTranslation()
  const conflicts = openConflicts(items)
  if (conflicts.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-approve-overlaps={conflicts.length}>
      <p>{t('specs.overlaps.approve', { count: conflicts.length })}</p>
      <ul className="ms-4 list-disc">
        {conflicts.map(o => <li key={o.id} className="wrap-anywhere">{o.other?.title ?? t('specs.overlaps.hiddenName')} ({t(badgeKeyOf(o))})</li>)}
      </ul>
    </div>
  )
}

export function OverlapsApproveNotice({ client, orgId, specId }: { client: Pick<SpecsClient, 'call'>; orgId: string; specId: string }) {
  const { list, error, isReading, reload } = useOverlaps(client, orgId, specId, 0)
  if (list) return <OverlapsApproveView items={list.items} />
  if (isReading) return <div data-answer-waits="" />
  return error ? <WarningNotRead of="overlaps" error={error} again={() => void reload()} /> : null
}
