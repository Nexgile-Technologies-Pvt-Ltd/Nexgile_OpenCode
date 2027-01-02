/** Whether what agents send has arrived (#2215, docs/agents/came-back.md). An area that has the part `organization_rules` switched off has nothing of it. */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Gateway } from '@nexgile/agent-runtime/gateway'
import type { PostgresLedger } from '@nexgile/agent-runtime/ledger'
import { LettersDesk, LettersOut, LettersRound } from '@nexgile/agent-runtime/letters-out'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import { workWhereOn } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

interface Needs {
  settings: Pick<Settings, 'areas' | 'encryptionKeys' | 'development'>
  store: Store
  clock: Clock
}

const isOnIn = (settings: Needs['settings']) => (area: string): boolean => settings.areas.some(({ id }) => id === area) && hasFeature(settings, area, 'organization_rules')

export function createLettersOut({ settings, store, clock }: Needs): { lettersOut: LettersOut; desk: LettersDesk } {
  const options = { store, clock, keys: settings.encryptionKeys }
  return { lettersOut: new LettersOut({ ...options, isOn: isOnIn(settings), countsTests: settings.development !== null }), desk: new LettersDesk(options) }
}

interface RoundNeeds extends Needs {
  areaSettings: AreaSettingsNow
  record: StoredRunRecord
  ledger: PostgresLedger
  gateway: Pick<Gateway, 'cameBack'>
  log: Log
}
/** Asks the systems. `everyMs`: how often a program looks whether one is to be asked. */
export function lettersOutPart({ settings, areaSettings, store, clock, record, ledger, gateway, log }: RoundNeeds, { everyMs = 60_000 }: { everyMs?: number } = {}): Part {
  const failed = (error: unknown, area: string): void => log.warn('letters_not_looked_for', { area, ...errorWords(error) })
  const round = new LettersRound({ store, clock, keys: settings.encryptionKeys, record, ledger, look: (attempts, signal) => gateway.cameBack(attempts, signal), onError: failed })
  const run = async (area: string, signal: AbortSignal): Promise<void> => {
    while (!signal.aborted) {
      const done = await round.work(area, signal).catch((error: unknown) => void (signal.aborted || failed(error, area)))
      if (done && done.back + done.late > 0) log.info('letters_came_back', { area, ...done })
      await pause(clock, everyMs, signal).catch(() => {})
    }
  }
  const work = workWhereOn({ areas: settings.areas, isOn: isOnIn(settings), areaSettings, work: run })
  return { name: 'letters-out', start: async () => work.start(), stop: () => work.stop() }
}
