/** What stands over the list of the members (SEE-5): the search, a filter for each column, and on a phone, where no heads are, the order. */
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { ORG_ROLES, type OrgRole, type PeopleColumn, type PeopleFilter } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { ListSearch } from '../../components/SettingsList'
import { isFiltered, ruleOf, sortBy, withFilter, type Asked, type PeopleSort } from './asked'
import { COLUMN_NAMES, rulesOf, ruleWords } from './words'

const SELECT = 'h-9 min-w-0 max-w-full rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:h-11'

export interface ToolbarProps {
  asked: Asked
  onAsked(next: Asked): void
  /** What stands in the field, before the list follows. */
  typed: string
  onTyped(text: string): void
  /** All members and open invitations. */
  all: number | null
  /** Those that can be filtered and sorted by. */
  there: readonly PeopleColumn[]
  daysSince: string | null
  /** Who invited those that were read so far. */
  inviters: ReadonlyMap<string, string>
  roleLabel(role: OrgRole): string
  /** The choice of the columns. */
  children: ReactNode
}

export function Toolbar({ asked, onAsked, typed, onTyped, all, there, daysSince, inviters, roleLabel, children }: ToolbarProps) {
  const { t } = useTranslation()
  const words = useMemo(() => ({ daysSince, inviters, roleLabel: (role: string) => roleLabel(role as OrgRole) }), [daysSince, inviters, roleLabel])
  const nameOf = (column: PeopleColumn): string => t(COLUMN_NAMES.words[column][0])
  /** These two have a field of their own, as most people look for them. */
  const own = (['role', 'signed_in'] as const).filter((column) => there.includes(column))
  const optionsOf = (column: PeopleColumn): PeopleFilter[] => {
    const rules = column === 'role' ? ORG_ROLES : column === 'invited_by' ? [...inviters.keys(), ...rulesOf(column)] : rulesOf(column)
    return rules.filter((rule) => rule !== 'unknown' || daysSince !== null).map((rule) => ({ column, rule }))
  }
  const others = COLUMN_NAMES.groups.flatMap(({ columns }) => columns).filter((column) => there.includes(column) && !own.some((one) => one === column))
  const chips = asked.filters.filter(({ column }) => !own.some((one) => one === column))
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="flex min-w-0 max-lg:basis-full"><ListSearch label={t('web.settings.people.search')} value={typed} onChange={onTyped} /></div>
        <button
          type="button" aria-pressed={!isFiltered(asked)} onClick={() => { onTyped(''); onAsked({ ...asked, q: '', group: null, filters: [] }) }} data-people-all={all ?? ''}
          className="inline-flex min-h-8 items-center rounded-full border border-border px-3 text-label-sm text-foreground hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-pressed:border-transparent aria-pressed:bg-accent-tint aria-pressed:font-medium aria-pressed:text-accent pointer-coarse:min-h-11"
        >{all === null ? t('web.settings.people.allPlain') : t('web.settings.people.all', { number: formatNumber(all) })}</button>
        {own.map((column) => (
          <select key={column} aria-label={t('web.settings.people.filterBy', { column: nameOf(column) })} value={ruleOf(asked, column)} onChange={({ target }) => onAsked(withFilter(asked, column, target.value || null))} className={SELECT} data-people-filter={column}>
            <option value="">{nameOf(column)}</option>
            {optionsOf(column).map((one) => <option key={one.rule} value={one.rule}>{ruleWords(t, one, words)}</option>)}
          </select>
        ))}
        {/* What is chosen here stands below as a filter that can be taken off; the field goes back to its name */}
        <select
          aria-label={t('web.settings.people.moreFilters')} value="" className={SELECT} data-people-filter="more"
          onChange={({ target }) => {
            const at = target.value.indexOf(':')
            if (at > 0) onAsked(withFilter(asked, target.value.slice(0, at) as PeopleColumn, target.value.slice(at + 1)))
          }}
        >
          <option value="">{t('web.settings.people.moreFilters')}</option>
          {others.map((column) => (
            <optgroup key={column} label={nameOf(column)}>
              {optionsOf(column).map((one) => <option key={one.rule} value={`${column}:${one.rule}`}>{ruleWords(t, one, words)}</option>)}
            </optgroup>
          ))}
        </select>
        <SortHere asked={asked} onAsked={onAsked} there={there} nameOf={nameOf} />
        <span className="flex min-w-0 flex-wrap items-center gap-2 lg:ms-auto">{children}</span>
      </div>
      {chips.length > 0 && (
        <div role="group" aria-label={t('web.settings.people.filteredBy')} className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm" data-people-chips={chips.map(({ column }) => column).join(' ')}>
          <span className="text-secondary">{t('web.settings.people.filteredBy')}</span>
          {chips.map((one) => {
            const name = `${nameOf(one.column)}: ${ruleWords(t, one, words)}`
            return (
              <button
                key={one.column} type="button" onClick={() => onAsked(withFilter(asked, one.column, null))} aria-label={t('web.settings.people.removeFilter', { name })} data-people-unfilter={one.column}
                className="inline-flex min-h-8 min-w-0 max-w-full items-center gap-1.5 rounded-full bg-accent-tint px-3 text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11"
              ><span dir="auto" className="min-w-0 truncate">{name}</span><X aria-hidden="true" className="size-3.5 shrink-0" /></button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Where the list has no heads to press. */
function SortHere({ asked, onAsked, there, nameOf }: Pick<ToolbarProps, 'asked' | 'onAsked' | 'there'> & { nameOf(column: PeopleColumn): string }) {
  const { t } = useTranslation()
  const Arrow = asked.down ? ArrowDown : ArrowUp
  return (
    <span className="flex min-w-0 items-center gap-1 lg:hidden">
      <select aria-label={t('web.settings.people.sortBy')} value={asked.sort} onChange={({ target }) => onAsked(sortBy(asked, target.value as PeopleSort))} className={SELECT} data-people-sort="">
        <option value="name">{t('web.settings.people.sortedBy', { column: t('web.settings.people.column.name') })}</option>
        {there.map((column) => <option key={column} value={column}>{t('web.settings.people.sortedBy', { column: nameOf(column) })}</option>)}
      </select>
      <SecondaryButton onClick={() => onAsked({ ...asked, down: !asked.down })} aria-label={t(asked.down ? 'web.settings.people.turnUp' : 'web.settings.people.turnDown')} className="!px-2.5 h-9 pointer-coarse:h-11 pointer-coarse:min-w-11"><Arrow aria-hidden="true" className="size-4" /></SecondaryButton>
    </span>
  )
}
