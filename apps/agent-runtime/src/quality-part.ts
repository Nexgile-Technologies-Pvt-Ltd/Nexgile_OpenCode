/**
 * The judges of real work in the program (QUA-2): every area has a loop of its own, which takes the sample of the day before and has its runs
 * judged, a few at once. No run waits for it. docs/agents/quality.md is the page.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock, ContentChecks, ModelClient, Stops } from '@nexgile/agent-runtime/contracts'
import { StoredChatTurns } from '@nexgile/agent-runtime/conversations'
import { createDocumentReader, type OpensOldFiles } from '@nexgile/agent-runtime/documents'
import { type PicturesOfCases, StoredCaseFiles } from '@nexgile/agent-runtime/people'
import { QualityDesk } from '@nexgile/agent-runtime/quality'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import { workWhereOn } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

export interface QualityTimes {
  /** How often it looks whether a day is over, or something waits again. */
  everyMs: number
  /** For so long a run belongs to the program that judges it. */
  leaseMs?: number
}
/** In one area. The model that judges can be the one of a role that works, and then they share what its vendor lets through. Four are through with the sample of a busy day in the same night. */
const AT_ONCE = 4

export interface QualityBase {
  settings: Pick<Settings, 'areas' | 'encryptionKeys'>
  areaSettings: AreaSettingsNow
  store: Store
  record: Pick<StoredRunRecord, 'each'>
  releases: Pick<StoredReleases, 'load'>
  stops: Pick<Stops, 'covering'>
  content: ContentChecks
  models: Pick<ModelClient, 'call' | 'highestCost'>
  files: PicturesOfCases & { office: OpensOldFiles | null }
  programId: string
  clock: Clock
  log: Log
}

export function createQuality({ settings, areaSettings, store, record, releases, stops, content, models, files, programId, clock, log }: QualityBase, { everyMs, leaseMs }: QualityTimes = { everyMs: 30_000 }): { quality: QualityDesk; part: Part } {
  const isOn = (area: string): boolean => hasFeature(settings, area, 'quality')
  const keys = settings.encryptionKeys
  const quality = new QualityDesk({
    store, keys, record, releases, stops, content, models, clock, program: programId, ...(leaseMs !== undefined && { leaseMs }),
    files: new StoredCaseFiles({ store, keys, pictures: files, reader: createDocumentReader({ office: files.office }) }),
    chats: new StoredChatTurns({ store, keys, clock }),
    qualityOf: (area) => (isOn(area) ? areaSettings.of(area, 'quality') : null),
    modelOf: (area, role) => areaSettings.of(area, 'models')[role]?.model ?? null,
    onError: (error, { areaId, runId, agent }) => log.warn('quality_not_judged', { area: areaId, run: runId, agent, ...errorWords(error) }),
  })

  const run = async (area: string, signal: AbortSignal): Promise<void> => {
    while (!signal.aborted) {
      try {
        const { sampled, warned } = await quality.round(area)
        for (const { package: name, agent, day, kind, runs, chosen } of sampled) if (runs > 0) log.info('quality_sampled', { area, package: name, agent, day, kind, runs, chosen })
        for (const { package: name, agent, kind, tool, warning } of warned) log.info('quality_warned', { area, package: name, agent, kind, ...(tool !== undefined && { tool }), why: warning.why, version: warning.version })
        const began = clock.now().getTime()
        const judge = async (): Promise<void> => {
          // a new day, a new setting: from time to time it looks again, also in the middle of a long sample
          while (!signal.aborted && clock.now().getTime() - began < Math.max(everyMs, 1_000) && (await quality.judgeNext(area, signal)) !== 'nothing');
        }
        await Promise.all(Array.from({ length: AT_ONCE }, judge))
      } catch (err) {
        if (!signal.aborted) log.warn('quality_stopped_here', { area, ...errorWords(err) })
      }
      await pause(clock, everyMs, signal).catch(() => {})
    }
  }
  const work = workWhereOn({ areas: settings.areas, isOn, areaSettings, work: run })
  return { quality, part: { name: 'quality', start: async () => work.start(), stop: () => work.stop() } }
}
