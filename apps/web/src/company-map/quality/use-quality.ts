/** The page Quality (PRV-2): its numbers, read again while a measurement goes on, and the two things that somebody presses beside them. */
import { useEffect, useRef } from 'react'
import type { MAP_QUALITY_ROUTES, MapGate, MapQuality, PlatformClient } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { type Read, useAnswer } from '../../cloud/use-answer'
import { useStep } from '../../cloud/use-step'

export type QualityClient = Pick<PlatformClient<typeof MAP_QUALITY_ROUTES>, 'call'>

const MOVING_MS = 2_000
/** Something new waits, and is measured in a minute. */
const SOON_MS = 10_000
const QUIET_MS = 60_000

export interface QualityState extends Read<MapQuality> {
  step: ReturnType<typeof useStep>
  /** Changes whenever the results of questions did. */
  stamp: string
  measure(): void
  stop(): void
  /** What waits counts from now on, as it stood on the screen. Throws when it does not. */
  letCount(waits: MapGate): Promise<void>
}
export function useQuality(client: QualityClient, orgId: string): QualityState {
  const quality = useAnswer<MapQuality>(orgId, (signal) => client.call('companyMap.quality.get', { params: { orgId } }, { signal }))
  const step = useStep()
  const { value, again, reading } = quality
  const running = value?.running ?? null
  usePeriodicRefresh(() => { if (!reading) again() }, running ? MOVING_MS : value?.gate?.state === 'waits' ? SOON_MS : QUIET_MS)
  /** Sent once more after a lost line it is the same measurement. */
  const id = useRef<string | null>(null)
  useEffect(() => { if (running) id.current = null }, [running])
  const say = (act: () => Promise<unknown>) => step.run(async () => { try { await act() } finally { again() } })
  return {
    ...quality, step, stamp: `${running?.id}:${running?.done}:${value?.last?.id}:${value?.last?.state}`,
    measure: () => say(async () => {
      id.current ??= crypto.randomUUID()
      await client.call('companyMap.quality.measure', { params: { orgId }, body: { id: id.current, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } })
      id.current = null
    }),
    letCount: async ({ version, model }) => {
      try { await client.call('companyMap.quality.letCount', { params: { orgId }, body: { version: version?.at ?? null, model } }) } finally { again() }
    },
    stop: () => { if (running) say(() => client.call('companyMap.quality.stop', { params: { orgId, measureId: running.id }, body: {} })) },
  }
}
