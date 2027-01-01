/**
 * Tells Studio of the use of agents (SEE-4, docs/agents/all-runtimes.md), of the areas whose administrators have said so. Each day that changed goes out as a
 * whole and takes the place of what Studio had, so a message that came twice, or that got lost, leaves no wrong number.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { STUDIO_LINK_USE_LIMITS as L, type StudioLinkNumber, type StudioLinkSteps, type StudioLinkUseDay, type StudioLinkUseLine, type TellsUse } from '@nexgile/agent-spec/studio-link'
import { listUntoldUse, markUseTold, readToldUse, type SavedTime, setToldUse, type Store, type ToldTimes, type ToldUse, type UntoldDay } from '../store/index.ts'
import type { StudioClient } from './client.ts'

/** What an area lets Studio know, and how much time it says that agents save. */
export interface UseOfArea {
  tells: TellsUse
  saves: readonly SavedTime[]
}

const label = (text: string): string => startOf(text, 300)
const times = ({ sum, steps }: ToldTimes): StudioLinkSteps => ({ sum, steps })

/** The words of `studio.keepsBack` hold for these numbers too: whoever keeps back the cost keeps back the tokens, from which anybody could work it out. */
function lineOf(one: ToldUse, kept: ReadonlySet<StudioLinkNumber>): StudioLinkUseLine {
  const unless = <T>(by: StudioLinkNumber, value: T): T | null => (kept.has(by) ? null : value)
  return {
    of: one.of, name: label(one.name), package: one.package, costCentre: label(one.costCentre),
    ...(one.who && { who: { kind: one.who.kind, id: label(one.who.id), ...(one.who.name && { name: label(one.who.name) }), ...(one.who.email && { email: label(one.who.email) }) } }),
    runs: unless('runs', one.runs), allRuns: unless('runs', one.allRuns), talks: unless('runs', one.talks), worked: unless('runs', times(one.worked)), firstWord: unless('runs', times(one.firstWord)), savedMinutes: unless('runs', one.savedMinutes),
    failed: unless('failed', one.failed), waited: kept.has('runs') ? null : unless('waiting', one.waited),
    costUsd: unless('cost', one.costUsd), calls: unless('cost', one.calls), callsWithoutPrice: unless('cost', one.callsWithoutPrice),
    tokensIn: unless('cost', one.tokensIn), tokensCached: unless('cost', one.tokensCached), tokensOut: unless('cost', one.tokensOut), tokensThinking: unless('cost', one.tokensThinking),
    judged: unless('quality', one.judged), scoreSum: unless('quality', one.scoreSum),
  }
}

export interface UseTellerOptions {
  store: Store
  areas: readonly string[]
  useOf(area: string): UseOfArea
  keepsBack: ReadonlySet<StudioLinkNumber>
}

export class UseTeller {
  constructor(private readonly options: UseTellerOptions) {}

  tells(area: string): TellsUse {
    return this.options.useOf(area).tells
  }

  /** Tells every day that changed since Studio heard of it, the newest first. */
  async tell(client: Pick<StudioClient, 'tellUse'>, publicKey: string, signal: AbortSignal): Promise<void> {
    for (const area of this.options.areas) await this.tellArea(area, client, publicKey, signal)
  }

  private async tellArea(area: string, client: Pick<StudioClient, 'tellUse'>, publicKey: string, signal: AbortSignal): Promise<void> {
    const { store, useOf, keepsBack } = this.options
    const { tells, saves } = useOf(area)
    // whatever changes the numbers of days that are over: then all of them are told once more
    const to = JSON.stringify([publicKey, [...keepsBack].toSorted(), saves])
    await store.inArea(area, (tx) => setToldUse(tx, tells, to), 'studio.use_told_to')
    if (tells === 'no') return
    for (;;) {
      signal.throwIfAborted()
      const untold = await store.inArea(area, (tx) => listUntoldUse(tx, L.days), 'studio.use_untold')
      if (untold.length === 0) return
      const days: StudioLinkUseDay[] = []
      const read: UntoldDay[] = []
      let lines = 0
      for (const one of untold) {
        const day = await this.dayOf(area, one.day, tells, saves)
        if (days.length > 0 && lines + day.lines.length > L.linesOfMessage) break
        days.push(day)
        read.push(one)
        lines += day.lines.length
      }
      await client.tellUse({ days }, signal)
      await store.inArea(area, (tx) => markUseTold(tx, read, to), 'studio.told')
    }
  }

  private async dayOf(area: string, day: string, tells: 'numbers' | 'people', saves: readonly SavedTime[]): Promise<StudioLinkUseDay> {
    const { store, keepsBack } = this.options
    const read = (people: boolean) => store.inArea(area, (tx) => readToldUse(tx, day, { people, saves }), 'studio.use_of_day')
    let lines = await read(tells === 'people')
    if (lines.length > L.linesOfDay) lines = await read(false)
    // each agent is a name, and the settings can keep back what single agents did
    const shown = lines.filter(({ of }) => of !== 'agent' || !keepsBack.has('agents')).slice(0, L.linesOfDay)
    return { day, area, tells, keptBack: [...keepsBack], lines: shown.map((one) => lineOf(one, keepsBack)) }
  }
}
