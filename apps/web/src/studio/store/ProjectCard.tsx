/** One project of the app store as a card (LIB-4): what it does, how many tests it has and who made it, with "Use it" and "Look inside". */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioGivenProject } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import type { StudioClient } from '../home-store'
import { UnitMark } from '../units/parts'
import { AreaMark, IndustryMark, StateMark, TalksWith } from './parts'
import { pathOf, type OnShelf } from './shelf'
import { personWords, testsWords } from './store-words'
import { UseButton } from './UseDialog'

export const GRID = 'grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'

/** Who made one that another organisation gave, and when somebody at Nexgile read it. */
export function MadeBy({ given: { maker, isOurs, checkedAt } }: { given: Pick<StudioGivenProject, 'maker' | 'isOurs' | 'checkedAt'> }) {
  const { t } = useTranslation()
  return <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-given-maker=""><span className="font-medium text-foreground">{isOurs ? t('studio.gift.madeByUs', { name: written(maker) }) : t('studio.gift.madeBy', { name: written(maker) })}</span> {t('studio.gift.checkedOn', { date: formatDate(checkedAt) })}</p>
}

/** One project. `mayUse`: whoever may make projects begins with it at once; the others look. */
export function ProjectCard({ client, one, orgSlug, mayUse }: { client: StudioClient; one: OnShelf; orgSlug: string; mayUse: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { title, description, area, industry, summary, from } = one
  const needs = summary?.needs.connections.map((connection) => written(connection.title)) ?? []
  const canUse = mayUse && (!('entry' in from) || (from.version.state === 'approved' && !from.entry.withdrawn))
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 shadow-lift-1 sm:p-5" data-store-card={one.key}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">{industry ? <IndustryMark industry={industry} /> : <AreaMark area={area} />}<StateMark of={one} />{'entry' in from && <UnitMark unit={from.entry.unit} />}</div>
        {summary && <p className="text-label-sm text-secondary" data-store-tests={summary.holds.tests}>{testsWords(t, summary.holds.tests)}</p>}
      </div>
      <h3 id={`${id}-title`} dir="auto" className="text-label-lg font-semibold wrap-anywhere">{written(title)}</h3>
      <p dir="auto" className="line-clamp-5 text-label-sm text-secondary wrap-anywhere">{written(description)}</p>
      {summary?.talks && <TalksWith agents={summary.talks} />}
      {needs.length > 0 && <p dir="auto" className="text-label-sm wrap-anywhere"><span className="font-medium">{t('studio.store.needs.label')}</span> <span className="text-secondary">{needs.join(', ')}</span></p>}
      {'given' in from && <MadeBy given={from.given} />}
      {'entry' in from && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.store.putInBy', { name: personWords(t, from.version.putInBy), date: formatDate(from.version.putInAt), number: formatNumber(from.version.number) })}{from.entry.uses > 0 && ` ${t('studio.store.uses', { count: from.entry.uses, number: formatNumber(from.entry.uses) })}`}</p>}
      <div className="mt-auto flex min-w-0 flex-wrap items-center gap-2 pt-1">
        {canUse && summary && <UseButton client={client} one={one} summary={summary} about={`${id}-title`} className="max-sm:min-h-10" />}
        <ShellLink id={`${id}-look`} aria-labelledby={`${id}-look ${id}-title`} href={pathOf(orgSlug, one)} className={`${SECONDARY_BUTTON_CLASS} max-sm:min-h-10`} data-store-look-inside="">{t('studio.store.look')}</ShellLink>
      </div>
    </li>
  )
}
