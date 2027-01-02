/** Not at night (docs/agents/night-rest.md): the rule of each area, and runs that wait for the morning while an administrator changes it. */
import { type ContentChecks, type DurableEngine, KINDS_FOR_WORK } from '@nexgile/agent-runtime/contracts'
import { MorningWaits, NightRests, NO_NIGHT_REST } from '@nexgile/agent-runtime/night-rest'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Pick<Settings, 'areas'>
  areaSettings: Pick<AreaSettingsNow, 'of' | 'onChange'>
  store: Store
  engine: Pick<DurableEngine, 'signal'>
  record: Pick<StoredRunRecord, 'appendIn'>
  content: Pick<ContentChecks, 'reveal'>
  /** The tests of a package: a test gives the same result at every hour and in every area. */
  isInTests: boolean
  log: Log
}

export function createNightRests({ settings, areaSettings, store, engine, record, content, isInTests, log }: Base): { nightRests: NightRests; morningWaits: MorningWaits; part: Part } {
  const zones = new Map(settings.areas.map(({ id, timeZone }) => [id, timeZone]))
  const nightRests = new NightRests({
    store,
    of: (areaId) => ({ said: isInTests ? NO_NIGHT_REST : areaSettings.of(areaId, 'nightRest'), timeZone: zones.get(areaId) ?? 'UTC', holidays: areaSettings.of(areaId, 'workingTime').holidays }),
    reveal: async ({ areaId, caseId }, value) => (await content.reveal({ areaId, caseId, value, kinds: KINDS_FOR_WORK })).value,
  })
  const waits = new MorningWaits({ store, engine, record })
  const asking = new Set<Promise<void>>()
  // they look at the clock again in the morning anyway, so what goes wrong here costs only the time until then
  const askAgain = (areaId: string): void => {
    const one = waits.askAgain(areaId).then((count) => void (count > 0 && log.info('night_rest_asked_again', { area: areaId, count })), (err: unknown) => log.warn('night_rest_not_asked_again', { area: areaId, ...errorWords(err) }))
    asking.add(one)
    void one.finally(() => asking.delete(one))
  }
  let forget = (): void => {}
  return {
    nightRests,
    morningWaits: waits,
    part: {
      name: 'night_rest',
      async start() {
        forget = areaSettings.onChange(({ areaId, names }) => {
          // the public holidays of an area without a number of a country are those of its people
          if (names.includes('nightRest') || names.includes('workingTime')) askAgain(areaId)
        })
        // the file of the settings may have changed while the program was off
        for (const { id } of settings.areas) askAgain(id)
      },
      async stop() {
        forget()
        await Promise.all(asking)
      },
    },
  }
}
