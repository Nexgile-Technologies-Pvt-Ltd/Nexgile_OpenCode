/**
 * CLI-7: the person's own computers in the list of a chat's sources (docs/desktop/share-a-folder.md): which one, and whether it can be reached now. A row leads to
 * the page where the computer is stopped. Nothing shows where there is none, or while it could not be read: the list is about the sources.
 */
import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Laptop } from 'lucide-react'
import type { HostOwnComputers } from '@/host/types'
import { useLoaded } from '../../settings/components/use-loaded'
import { shortName } from '../../shell/display'
import { ShellLink } from '../../shell/ShellLink'
import type { VisitClient } from '../published/visit'
import { computersForSources, ownComputersPath, SYSTEM_KEYS } from './computers-model'

export interface ComputersPlace {
  client: VisitClient
  orgId: string
  slug: string
}

const ROW = 'flex w-full min-w-0 items-center rounded-[6px] px-3 text-left hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-focus'

export default function SourceRows({ place, isTouch, onLeave }: { place: ComputersPlace } & ComponentProps<HostOwnComputers['Rows']>) {
  const { t } = useTranslation()
  const { state } = useLoaded(`computers:${place.orgId}`, () => place.client.call('computers.list', { params: { orgId: place.orgId } }))
  if (state.status !== 'ready') return null
  const { shown, more } = computersForSources(state.data)
  if (shown.length === 0) return null
  const [row, icon] = isTouch ? [`${ROW} min-h-11 gap-3 py-2`, 'size-6'] : [`${ROW} gap-3 py-1.5`, 'size-4']
  const to = ownComputersPath(place.slug)
  return (
    <section aria-label={t('web.titles.ownComputers')} className={isTouch ? 'mt-1 border-t border-border/50 pt-1' : 'border-b border-border/50 pb-1 mb-1'} data-source-computers={shown.length + more}>
      <p aria-hidden="true" className="px-3 pt-1 pb-0.5 text-caption text-secondary">{t('web.titles.ownComputers')}</p>
      <ul className="flex min-w-0 flex-col">
        {shown.map((one) => (
          <li key={one.id} className="min-w-0">
            <ShellLink href={to} onClick={onLeave} className={row} data-source-computer={one.id} data-there={one.isThere ? '' : undefined}>
              <Laptop aria-hidden="true" className={`${icon} shrink-0 text-secondary`} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={`truncate text-foreground ${isTouch ? 'text-sm font-medium' : 'text-[0.8125rem]'}`}>{shortName(one.name, 60)}</span>
                <span className="text-caption text-secondary wrap-anywhere">{t(one.isThere ? 'cloud.computers.there' : 'cloud.computers.away', { system: t(SYSTEM_KEYS[one.system]) })}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-secondary" />
            </ShellLink>
          </li>
        ))}
        {more > 0 && <li><ShellLink href={to} onClick={onLeave} className={`${row} text-[0.8125rem] text-secondary`}>{t('cloud.computers.more', { count: more })}</ShellLink></li>}
      </ul>
    </section>
  )
}
