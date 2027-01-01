/** Who uses an entry of the company map (CMP-7, docs/cloud/company-map-versions.md, "Who uses it"). What this person may not see is said without its name. */
import { useState } from 'react'
import { COMPANY_MAP_USE_PARTS, type CompanyMapUse, type CompanyMapUses } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { written } from '@nexgile/agent-spec/signs'
import type { Read } from '../../cloud/use-answer'
import { formatDate, formatNumber } from '../../format'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { useMapText } from '../../studio/ontology/map-text'
import { Problem } from '../../studio/ontology/parts'
import { CHIP } from '../Chips'
import { PLACE_OF, shortVersion, USE_PLACES } from './words'

/** More places than this are folded in. */
const SHOWN = 10

/** How many places there are, with those that the person may not see, where that is said. */
export const placesIn = ({ uses, more, others }: CompanyMapUses): number => uses.length + more + (others ?? 0)

const placeAt = ({ part }: CompanyMapUse): number => USE_PLACES.indexOf(PLACE_OF[part]) * COMPANY_MAP_USE_PARTS.length + COMPANY_MAP_USE_PARTS.indexOf(part)
/** In the order of the parts, and those that are behind first, because somebody has to do something about them. */
export const inOrder = (uses: readonly CompanyMapUse[]): CompanyMapUse[] => [...uses].sort((a, b) => placeAt(a) - placeAt(b) || Number(b.isBehind) - Number(a.isBehind) || a.title.localeCompare(b.title))

const HEAD = 'hidden @[40rem]:table-cell px-2.5 py-2 text-start font-medium text-secondary'
const CELL = 'block min-w-0 wrap-anywhere @[40rem]:table-cell @[40rem]:px-2.5 @[40rem]:py-2.5 @[40rem]:align-middle'

export function Uses({ read: { value, isOther, error, reading, again }, hrefOf }: { read: Read<CompanyMapUses>; /** The address of a place, which is given from `/o/<slug>` on. */ hrefOf(path: string): string }) {
  const t = useMapText()
  const [isWhole, setWhole] = useState(false)
  if (error !== null) return <Problem error={error} onRetry={again} reading={reading} />
  if (!value || isOther) return <LoadingRows label={t('companyMap.uses.loading')} />
  const all = inOrder(value.uses)
  const shown = isWhole ? all : all.slice(0, SHOWN)
  const { more, hasOthers, others } = value
  const beside = more > 0 ? t('companyMap.uses.more', { count: more, number: formatNumber(more) })
    : hasOthers ? (others === null ? t('companyMap.uses.others') : t('companyMap.uses.othersCount', { count: others, number: formatNumber(others) })) : null
  return (
    <div className="@container flex min-w-0 flex-col gap-2 text-label-sm" data-uses={all.length}>
      {all.length === 0 ? <p className="text-secondary" data-uses-none="">{t(hasOthers ? 'companyMap.uses.noneHere' : 'companyMap.uses.none')}</p> : (
        <table role="table" className="block w-full @[40rem]:table">
          <thead role="rowgroup" className="hidden @[40rem]:table-header-group">
            <tr role="row">{(['where', 'what', 'version'] as const).map((name) => <th key={name} role="columnheader" scope="col" className={HEAD}>{t(`companyMap.uses.${name}`)}</th>)}<td role="cell" className={HEAD} /></tr>
          </thead>
          <tbody role="rowgroup" className="flex flex-col divide-y divide-border @[40rem]:table-row-group">
            {shown.map((use, at) => <UseRow key={`${use.part} ${use.id}`} use={use} hrefOf={hrefOf} isFirstNew={isWhole && at === SHOWN} />)}
          </tbody>
        </table>
      )}
      {shown.length < all.length && (
        <SecondaryButton className="self-start" onClick={(event) => { const root = event.currentTarget.closest('[data-uses]'); setWhole(true); focusSoon(() => root?.querySelector<HTMLElement>('[data-use-new]') ?? null) }} data-uses-all="">
          {t('companyMap.uses.all', { count: all.length, number: formatNumber(all.length) })}
        </SecondaryButton>
      )}
      {beside !== null && <p className="text-secondary" data-uses-others={others ?? ''}>{beside}</p>}
    </div>
  )
}

function UseRow({ use: { part, title, about, path, version, isBehind, lastUsedAt }, hrefOf, isFirstNew }: { use: CompanyMapUse; hrefOf(path: string): string; isFirstNew: boolean }) {
  const t = useMapText()
  const name = written(title)
  const says = [about && written(about), lastUsedAt && t('companyMap.uses.lastUsed', { day: formatDate(lastUsedAt) })].filter(Boolean).join(', ')
  return (
    <tr role="row" tabIndex={isFirstNew ? -1 : undefined} className="flex min-w-0 flex-col gap-1.5 py-3 outline-none @[40rem]:table-row @[40rem]:border-t @[40rem]:border-border" data-use={part} {...(isFirstNew && { 'data-use-new': '' })}>
      <td role="cell" className={`${CELL} @[40rem]:w-32`}><span className={`${CHIP} bg-sunken text-secondary`}>{t(`companyMap.uses.place.${PLACE_OF[part]}`)}</span></td>
      <th role="rowheader" scope="row" className={`${CELL} text-start font-normal`}>
        <span className="text-secondary">{t(`companyMap.uses.part.${part}`)}</span> <bdi className="font-medium">{name}</bdi>{says !== '' && <span dir="auto" className="block text-secondary">{says}</span>}
      </th>
      <td role="cell" className={`${CELL} tabular-nums @[40rem]:w-52`}>
        <span className="text-secondary @[40rem]:hidden">{t('companyMap.uses.version')} </span>
        {version === null ? t('companyMap.uses.newest') : shortVersion(version)}
        {isBehind && <> <span className={`${CHIP} ms-1 bg-info-tint text-info`} data-use-behind="">{t('companyMap.uses.behind')}</span></>}
      </td>
      <td role="cell" className={`${CELL} @[40rem]:w-24 @[40rem]:text-end empty:hidden @[40rem]:empty:table-cell`}>
        {path !== null && <ShellLink href={hrefOf(path)} aria-label={t('companyMap.uses.lookAt', { name })} className={`${SECONDARY_BUTTON_CLASS} min-h-8 pointer-coarse:min-h-11`} data-use-look="">{t('companyMap.uses.look')}</ShellLink>}
      </td>
    </tr>
  )
}
