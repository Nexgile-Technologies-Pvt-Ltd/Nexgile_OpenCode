/**
 * Whether the service that opens files of old Office programs answers (FIL-3). The operators hear at the start that it does not, and not with the
 * first old file, and it goes from their list when the service is back.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { OfficeAway, type RemoteOffice } from '@nexgile/agent-runtime/documents'
import { settleTroubles, type Store } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from './log.ts'

const EVERY_MS = 30_000
const OFFICE_AWAY = 'files.office_away'

export interface OfficeWatched {
  /** Null: the settings name no such service. */
  office: Pick<RemoteOffice, 'state'> | null
  store: Store
  clock: Clock
  log: Log
  areas: readonly string[]
  /** Whether this area reads such files. */
  isOn(areaId: string): boolean
  everyMs?: number
}

const whyAway = (office: OfficeWatched['office']): Promise<string | null> =>
  office === null ? Promise.resolve(null) : office.state().then(() => null, (err: unknown) => (err instanceof OfficeAway ? err.why : 'the service for it cannot be asked.'))

/** Looks again and again until the signal ends it. */
export async function watchOffice({ office, store, clock, log, areas, isOn, everyMs = EVERY_MS }: OfficeWatched, signal: AbortSignal): Promise<void> {
  /** What the operators have heard. Undefined: nothing yet, and something can stand there from before. */
  let told: string | null | undefined
  const look = async (): Promise<void> => {
    const why = await whyAway(office)
    if (why === told || signal.aborted) return
    const now = why === null ? [] : [{ about: {}, message: `Files of old Office programs, such as ".doc" and ".xls", cannot be opened now: ${why} Whoever reads such a file waits until it is back.` }]
    for (const area of areas) await store.inArea(area, (tx) => settleTroubles(tx, OFFICE_AWAY, isOn(area) ? now : [], clock.now()), 'files.office')
    if (why !== null) log.warn('office_away', { why })
    else if (told) log.info('office_back')
    told = why
  }
  while (!signal.aborted) {
    await look().catch((err: unknown) => log.error('office_look_failed', errorWords(err)))
    // nothing can change without such a service
    if (office === null && told === null) return
    await pause(clock, everyMs, signal).catch(() => {})
  }
}
