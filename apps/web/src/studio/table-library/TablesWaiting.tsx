/** On the start page of Studio, for whoever may approve a table of the library (FLW-4): how many wait. Nobody misses this line when it could not be read. */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Hourglass } from 'lucide-react'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { studioTableLibraryPath } from '../paths'

export function TablesWaiting({ client, orgId, orgSlug }: { client: StudioClient; orgId: string; orgSlug: string }) {
  const { t } = useTranslation()
  const { value } = useRead(useCallback((signal: AbortSignal) => client.call('studio.decisionTables.list', { params: { orgId } }, { signal }), [client, orgId]))
  const count = value?.tables.filter(({ waiting }) => waiting !== null).length ?? 0
  if (count === 0) return null
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-sunken px-4 py-3 text-label-sm sm:px-5" data-tables-wait={count}>
      <Hourglass aria-hidden="true" className="size-4 shrink-0 text-accent" />
      <span className="min-w-0">{t('studio.tableLibrary.home.waiting', { count, number: formatNumber(count) })}</span>
      <ShellLink href={studioTableLibraryPath(orgSlug, null, { waits: '1' })} className={`${LINK} inline-flex min-h-6 items-center`}>{t('studio.skills.home.look')}</ShellLink>
    </p>
  )
}
