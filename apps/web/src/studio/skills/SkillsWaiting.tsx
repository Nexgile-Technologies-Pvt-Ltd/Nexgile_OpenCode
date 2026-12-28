/** On the start page of Studio, for whoever may approve a skill (LIB-2): how many wait. Nobody misses this line when it could not be read. */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Hourglass } from 'lucide-react'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { studioSkillsPath } from '../paths'

export function SkillsWaiting({ client, orgId, orgSlug }: { client: StudioClient; orgId: string; orgSlug: string }) {
  const { t } = useTranslation()
  const { value } = useRead(useCallback((signal: AbortSignal) => client.call('studio.skills.list', { params: { orgId } }, { signal }), [client, orgId]))
  const count = value?.skills.filter(({ waiting }) => waiting !== null).length ?? 0
  if (count === 0) return null
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-sunken px-4 py-3 text-label-sm sm:px-5" data-skills-wait={count}>
      <Hourglass aria-hidden="true" className="size-4 shrink-0 text-accent" />
      <span className="min-w-0">{t('studio.skills.home.waiting', { count, number: formatNumber(count) })}</span>
      <ShellLink href={studioSkillsPath(orgSlug, { waits: '1' })} className={`${LINK} inline-flex min-h-6 items-center`}>{t('studio.skills.home.look')}</ShellLink>
    </p>
  )
}
