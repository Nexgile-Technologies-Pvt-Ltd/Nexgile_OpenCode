/**
 * Where a workspace runs, when that is a machine of its organisation (MCH-9, docs/cloud/own-machines.md): in one line, and that the machine is away or was
 * removed. One in our cloud has no line. Owners and admins read which machine it is.
 */
import { useTranslation } from 'react-i18next'
import { Server } from 'lucide-react'
import type { Workspace } from '@nexgile/platform-client'
import { formatRelative } from '../../format'
import { serverNow } from '../../server-clock'
import { apart } from '../../shell/display'

type Place = NonNullable<Workspace['runsOn']>

/** "Last heard of now" says nothing: the first minute has words of its own. */
const JUST_NOW_MS = 60_000
const KEYS: Readonly<Record<Place['state'] | 'awayNow' | 'removedNow', { named: string; some: string }>> = {
  works: { named: 'cloud.workspace.machine.works', some: 'cloud.workspace.machine.worksSome' },
  away: { named: 'cloud.workspace.machine.away', some: 'cloud.workspace.machine.awaySome' },
  awayNow: { named: 'cloud.workspace.machine.awayNow', some: 'cloud.workspace.machine.awayNowSome' },
  removed: { named: 'cloud.workspace.machine.removed', some: 'cloud.workspace.machine.removedSome' },
  removedNow: { named: 'cloud.workspace.machine.removedNow', some: 'cloud.workspace.machine.removedNowSome' },
}

export function runsOnWords(place: Place, now: number, locale: string): { key: string; values: Record<string, string> } {
  const isJustNow = place.state !== 'works' && place.since !== null && now - Date.parse(place.since) < JUST_NOW_MS
  const keys = KEYS[isJustNow ? `${place.state}Now` as const : place.state]
  const when = place.since ? formatRelative(place.since, now, { locale }) : ''
  return place.machine ? { key: keys.named, values: { name: apart(place.machine.name), when } } : { key: keys.some, values: { when } }
}

export function RunsOn({ ws, className = '' }: { ws: Pick<Workspace, 'runsOn'>; className?: string }) {
  const { t, i18n } = useTranslation()
  if (!ws.runsOn) return null
  const { key, values } = runsOnWords(ws.runsOn, serverNow(), i18n.language || 'en')
  return (
    <span className={`inline-flex min-w-0 items-start gap-1.5 text-label-sm font-normal wrap-anywhere ${ws.runsOn.state === 'works' ? 'text-secondary' : 'text-destructive'} ${className}`} data-runs-on={ws.runsOn.state}>
      <Server aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0">{t(key, values)}</span>
    </span>
  )
}
