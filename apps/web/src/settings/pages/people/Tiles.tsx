/** The numbers above the list of the members (SEE-5). Each is a filter: pressed, the list shows only them, and pressed again, all. */
import { useTranslation } from 'react-i18next'
import type { PeopleGroup, PeopleTiles } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'

export function Tiles({ tiles, group, onGroup }: { tiles: PeopleTiles; group: PeopleGroup | null; onGroup(group: PeopleGroup | null): void }) {
  const { t } = useTranslation()
  const { members, active, never, endsSoon, seats } = tiles
  const all: ReadonlyArray<[name: PeopleGroup, value: string | null, label: string]> = [
    ['members', formatNumber(members), t('web.settings.people.tile.members', { count: members })],
    ['active', active === null ? null : formatNumber(active), t('web.settings.people.tile.active')],
    ['never', never === null ? null : formatNumber(never), t('web.settings.people.tile.never')],
    ['ends_soon', formatNumber(endsSoon), t('web.settings.people.tile.endsSoon')],
    ['seats', seats.most === null ? formatNumber(seats.used) : t('web.settings.people.tile.seatsOf', { used: formatNumber(seats.used), most: formatNumber(seats.most) }), t('web.settings.people.tile.seats')],
  ]
  return (
    <div role="group" aria-label={t('web.settings.people.tiles')} className="grid min-w-0 grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" data-people-tiles="">
      {all.map(([name, value, label]) => value !== null && (
        <button
          key={name} type="button" aria-pressed={group === name} onClick={() => onGroup(group === name ? null : name)} data-people-tile={name}
          className="flex min-w-0 flex-col items-start gap-0.5 rounded-lg border border-border bg-raised p-4 text-start shadow-lift-1 hover:border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-pressed:border-accent aria-pressed:bg-accent-tint max-md:last:odd:col-span-2"
        >
          <span className="text-xl font-semibold tabular-nums wrap-anywhere" data-number="">{value}</span>{' '}
          <span className="text-label-sm text-secondary wrap-anywhere">{label}</span>
        </button>
      ))}
    </div>
  )
}
