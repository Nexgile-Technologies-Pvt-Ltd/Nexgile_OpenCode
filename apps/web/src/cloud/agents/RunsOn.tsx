/**
 * Where a workspace runs, when that is a machine of its organisation (MCH-9, docs/cloud/own-machines.md): in one line, and that the machine is away or was
 * removed, or that it has none of its pool yet (MCH-10), and when an administrator empties it (MCH-11). One in our cloud has no line. Owners and admins read which machine it is, everybody which pool.
 */
import { useTranslation } from 'react-i18next'
import { Server } from 'lucide-react'
import type { Workspace } from '@nexgile/platform-client'
import { formatDateTime, formatRelative } from '../../format'
import { serverNow } from '../../server-clock'
import { apart } from '../../shell/display'
import { useDrawnEachMinute } from '../../shell/use-now'

type Place = NonNullable<Workspace['runsOn']>

/** "Last heard of now" says nothing: the first minute has words of its own. */
const JUST_NOW_MS = 60_000
const KEYS: Readonly<Record<Place['state'] | 'awayNow' | 'removedNow' | 'worksInPool' | 'starts', { named: string; some: string }>> = {
  works: { named: 'cloud.workspace.machine.works', some: 'cloud.workspace.machine.worksSome' },
  worksInPool: { named: 'cloud.workspace.machine.worksInPool', some: 'cloud.workspace.machine.worksInPoolSome' },
  waits: { named: 'cloud.workspace.machine.waits', some: 'cloud.workspace.machine.waits' },
  starts: { named: 'cloud.workspace.machine.starts', some: 'cloud.workspace.machine.starts' },
  no_pool: { named: 'cloud.workspace.machine.noPool', some: 'cloud.workspace.machine.noPool' },
  away: { named: 'cloud.workspace.machine.away', some: 'cloud.workspace.machine.awaySome' },
  awayNow: { named: 'cloud.workspace.machine.awayNow', some: 'cloud.workspace.machine.awayNowSome' },
  removed: { named: 'cloud.workspace.machine.removed', some: 'cloud.workspace.machine.removedSome' },
  removedNow: { named: 'cloud.workspace.machine.removedNow', some: 'cloud.workspace.machine.removedNowSome' },
}

/** `isInLine`: it asked for its start, and waits. One that nobody started has no machine either. */
export function runsOnWords(place: Place, now: number, locale: string, isInLine = false): { key: string; values: Record<string, string> } {
  const isJustNow = place.since !== null && now - Date.parse(place.since) < JUST_NOW_MS
  const { state } = place
  const which = (state === 'away' || state === 'removed') && isJustNow ? (`${state}Now` as const) : state === 'works' && place.pool ? 'worksInPool' : state === 'waits' && !isInLine ? 'starts' : state
  const values = { when: place.since ? formatRelative(place.since, now, { locale }) : '', pool: apart(place.pool ?? '') }
  return place.machine ? { key: KEYS[which].named, values: { ...values, name: apart(place.machine.name) } } : { key: KEYS[which].some, values }
}

export function RunsOn({ ws, className = '' }: { ws: Pick<Workspace, 'runsOn' | 'line'>; className?: string }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  if (!ws.runsOn) return null
  const { key, values } = runsOnWords(ws.runsOn, serverNow(), i18n.language || 'en', ws.line !== undefined)
  return (
    <span className={`inline-flex min-w-0 items-start gap-1.5 text-label-sm font-normal wrap-anywhere ${ws.runsOn.state === 'works' || ws.runsOn.state === 'waits' ? 'text-secondary' : 'text-destructive'} ${className}`} data-runs-on={ws.runsOn.state}>
      <Server aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0">{t(key, values)}{ws.runsOn.endsAt && <> · {t('cloud.workspace.machine.ends', { when: formatDateTime(ws.runsOn.endsAt, { locale: i18n.language || 'en' }) })}</>}</span>
    </span>
  )
}
