/** The areas for tests in which code can run now, for whoever tries a script or a judge that is a program: they are looked for again as long as there is none. */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioRuntime } from '@nexgile/platform-client'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { FIELD, LABEL } from '../tests/parts'
import { areasFor, type OutOfUse, type TryArea } from './start'
import { NOT_READY } from './words'

export const keyOfArea = ({ runtimeId, area }: Pick<TryArea, 'runtimeId' | 'area'>): string => `${runtimeId} ${area}`

export interface CodeAreas {
  /** Those with a sealed box in which somebody allowed code. */
  areas: TryArea[]
  ready: readonly TryArea[]
  notReady: readonly OutOfUse[]
  /** False: nobody has heard yet where there is one. */
  isKnown: boolean
  isReading: boolean
  error: unknown
  again(): void
}

/** `isOwnOnly`: what is tried is no try of a draft, and the test Runtime of ours takes nothing else. */
export function useCodeAreas(client: StudioClient, orgId: string, isApart?: (runtime: StudioRuntime) => boolean, isOwnOnly = false): CodeAreas {
  const places = useRead(useCallback((signal: AbortSignal) => client.call('studio.runtimes.list', { params: { orgId } }, { signal }), [client, orgId]))
  // What was there stays while it is looked for again
  const last = useRef(places.value)
  last.current = places.value ?? last.current
  const known = last.current
  const { ready, notReady } = useMemo(() => areasFor({ runtimes: known?.runtimes ?? [], ours: isOwnOnly ? null : (known?.ours ?? null) }, isApart), [known, isApart, isOwnOnly])
  const areas = useMemo(() => ready.filter(({ code }) => code === 'on'), [ready])
  const hasPlace = areas.length > 0
  const { again } = places
  // Somebody allows code in the Console, in another tab or window, and comes back
  useEffect(() => {
    if (hasPlace) return
    const look = () => { if (document.visibilityState === 'visible') again() }
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [hasPlace, again])
  return { areas, ready, notReady, isKnown: known !== null, isReading: places.reading && known === null, error: places.error, again }
}

/** Why nothing can be tried here now, and what to do about it. */
export function NoCodePlace({ ready, notReady }: Pick<CodeAreas, 'ready' | 'notReady'>) {
  const { t } = useTranslation()
  const isOff = ready.filter(({ code }) => code === 'off')
  const why = isOff.length > 0 ? t('studio.script.try.off', { area: isOff[0]!.area, runtime: isOff[0]!.runtime })
    : t(ready.length > 0 ? 'studio.script.try.notHere' : 'studio.try.where.none')
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary wrap-anywhere" data-no-place={isOff.length > 0 ? 'off' : ready.length > 0 ? 'not_here' : 'none'}>
      <p>{why}</p>
      {ready.length === 0 && notReady.length > 0 && (
        <ul className="flex list-disc flex-col gap-1 ps-5">{notReady.map(({ runtime, why: one }) => <li key={runtime.id} dir="auto" data-why-not={one}>{t(NOT_READY[one], { name: runtime.name })}</li>)}</ul>
      )}
    </div>
  )
}

/** Where it runs, when there is more than one place. */
export function CodeAreaField({ id, areas, area, disabled, onChoose }: { id: string; areas: readonly TryArea[]; area: TryArea; disabled: boolean; onChoose(key: string): void }) {
  const { t } = useTranslation()
  if (areas.length < 2) return null
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{t('studio.try.start.where')}</label>
      <select id={id} value={keyOfArea(area)} disabled={disabled} onChange={(event) => onChoose(event.target.value)} className={`${FIELD} h-9 w-full`} data-try-where="">
        {areas.map((one) => <option key={keyOfArea(one)} value={keyOfArea(one)}>{t(one.isOurs ? 'studio.try.start.placeOfOurs' : 'studio.try.start.place', { runtime: one.runtime, area: one.area })}</option>)}
      </select>
    </div>
  )
}
