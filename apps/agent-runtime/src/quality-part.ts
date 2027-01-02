/**
 * The judges of real work in the program (QUA-2): every area has a loop of its own, which takes the sample of the day before and has its runs
 * judged, a few at once, and others for the runs that people have judged at once (EVA-4). No run waits for it. docs/agents/quality.md is the page.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import type { CodeDesk } from '@nexgile/agent-runtime/code'
import type { Clock, ContentChecks, ModelClient, Stops } from '@nexgile/agent-runtime/contracts'
import { StoredChatTurns } from '@nexgile/agent-runtime/conversations'
import { createDocumentReader, type OpensOldFiles } from '@nexgile/agent-runtime/documents'
import { type PicturesOfCases, StoredCaseFiles } from '@nexgile/agent-runtime/people'
import { type AgentNow, QualityDesk, ROUND_AT_ONCE, RoundDesk } from '@nexgile/agent-runtime/quality'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import type { Store, WorkInRun } from '@nexgile/agent-runtime/store'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
import { agentsInUse, agentsWithin } from './agents/in-use.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { judgingPrices } from './judging-prices.ts'
import { errorWords, type Log } from './log.ts'
import { modelChangesIn } from './model-versions.ts'
import { workWhereOn } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

export interface QualityTimes {
  /** How often it looks whether a day is over, or something waits again. */
  everyMs: number
  /** For so long a run belongs to the program that judges it. */
  leaseMs?: number
  /** How often it looks whether something of a round waits that somebody has asked another program for. */
  roundEveryMs?: number
  /** For so long a piece of a round belongs to the program that judges it. */
  roundLeaseMs?: number
}
/** In one area. The model that judges can be the one of a role that works, and then they share what its vendor lets through. Four are through with the sample of a busy day in the same night. */
const AT_ONCE = 4

export interface QualityBase {
  settings: Pick<Settings, 'areas' | 'encryptionKeys'>
  areaSettings: AreaSettingsNow
  store: Store
  record: Pick<StoredRunRecord, 'each'>
  releases: StoredReleases
  stops: Pick<Stops, 'covering'>
  content: ContentChecks
  /** Nobody judges a case with a class whose texts stay in it: a judgement goes to people who may not see the case, and its numbers to Studio (GRD-3). */
  classes: Pick<ClassDesk, 'openOnly'>
  models: Pick<ModelClient, 'call' | 'highestCost'>
  code: CodeDesk
  files: PicturesOfCases & { office: OpensOldFiles | null }
  programId: string
  clock: Clock
  log: Log
}

export function createQuality({ settings, areaSettings, store, record, releases, stops, content, classes, models, code, files, programId, clock, log }: QualityBase, { everyMs, leaseMs, roundEveryMs = 5_000, roundLeaseMs }: QualityTimes = { everyMs: 30_000 }): { quality: QualityDesk; rounds: RoundDesk; part: Part } {
  const isOn = (area: string): boolean => hasFeature(settings, area, 'quality')
  const keys = settings.encryptionKeys
  const base = {
    store, keys, record, releases, stops, content, models, code, clock, program: programId,
    files: new StoredCaseFiles({ store, keys, pictures: files, reader: createDocumentReader({ office: files.office }) }),
    chats: new StoredChatTurns({ store, keys, clock }),
    modelOf: (area: string, role: string) => areaSettings.of(area, 'models')[role]?.model ?? null,
  }
  const quality = new QualityDesk({
    ...base, ...(leaseMs !== undefined && { leaseMs }),
    modelChanges: (area) => modelChangesIn({ areaSettings, store, releases }, area),
    qualityOf: (area) => (isOn(area) ? areaSettings.of(area, 'quality') : null),
    onError: (error, { areaId, runId, agent }) => log.warn('quality_not_judged', { area: areaId, run: runId, agent, ...errorWords(error) }),
  })
  const rounds = new RoundDesk({
    ...base, ...(roundLeaseMs !== undefined && { leaseMs: roundLeaseMs }),
    moneyOf: (area) => areaSettings.of(area, 'qualityRounds').money,
    settingsOf: (area) => quality.settingsOf(area),
    pricesOf: (area) => judgingPrices(areaSettings, area),
    agentsOf: (area, works) => agentsOfWork({ store, releases }, area, works),
    onError: (error, { areaId, runId, agent }) => log.warn('quality_round_not_judged', { area: areaId, run: runId, agent, ...errorWords(error) }),
    onEnd: ({ id, state, judged, noResult, leftOver }, area) => log.info('quality_round_ended', { area, round: id, state, judged, noResult, leftOver }),
  })

  const run = async (area: string, signal: AbortSignal): Promise<void> => {
    while (!signal.aborted) {
      try {
        const { sampled, warned } = await classes.openOnly([area], () => quality.round(area))
        for (const { package: name, agent, day, kind, runs, chosen } of sampled) if (runs > 0) log.info('quality_sampled', { area, package: name, agent, day, kind, runs, chosen })
        for (const { package: name, agent, kind, tool, warning } of warned) log.info('quality_warned', { area, package: name, agent, kind, ...(tool !== undefined && { tool }), why: warning.why, version: warning.version })
        const began = clock.now().getTime()
        const judge = async (): Promise<void> => {
          // a new day, a new setting: from time to time it looks again, also in the middle of a long sample
          while (!signal.aborted && clock.now().getTime() - began < Math.max(everyMs, 1_000) && (await classes.openOnly([area], () => quality.judgeNext(area, signal))) !== 'nothing');
        }
        await Promise.all(Array.from({ length: AT_ONCE }, judge))
      } catch (err) {
        if (!signal.aborted) log.warn('quality_stopped_here', { area, ...errorWords(err) })
      }
      await pause(clock, everyMs, signal).catch(() => {})
    }
  }
  const where = whereWaits({ store, clock }, 'quality.where', ['qualityRounds'])
  /** What people have asked for is judged beside the sample, and does not wait for it. */
  const runRounds = async (area: string, signal: AbortSignal): Promise<void> => {
    while (!signal.aborted) {
      const became = (await where.isIn(area)) && await classes.openOnly([area], () => rounds.work(area, signal)).catch((error: unknown) => void (signal.aborted || log.warn('quality_rounds_wait', { area, ...errorWords(error) })))
      if (became !== 'worked') await rounds.waitFor(area, roundEveryMs, signal)
    }
  }
  const work = workWhereOn({ areas: settings.areas, isOn, areaSettings, work: (area, signal) => Promise.all([run(area, signal), ...Array.from({ length: ROUND_AT_ONCE }, () => runRounds(area, signal))]) })
  return { quality, rounds, part: { name: 'quality', start: async () => work.start(), stop: () => work.stop() } }
}

/** The agents that did this work, as they are now. One that the releases in use do not have any more is as it was when it did the first of it. */
async function agentsOfWork(runtime: { store: Store; releases: StoredReleases }, area: string, works: readonly WorkInRun[]): Promise<AgentNow[]> {
  if (works.length === 0) return []
  const inUse = await agentsInUse(runtime, area)
  const its = [...Map.groupBy(works, (work) => JSON.stringify([work.package, work.agent])).values()]
  return (await Promise.all(its.map(async ([work]): Promise<AgentNow[]> => {
    const { package: name, agent, releaseDigest } = work!
    const now = inUse.find((one) => one.release.package === name && one.agent.id === agent)
    if (now) return [{ package: name, agent, title: now.agent.title, pkg: now.pkg, digest: now.release.digest, workflows: now.workflows.map(({ id }) => id) }]
    const pkg = await runtime.releases.load(area, releaseDigest)
    const then = pkg && agentsWithin(pkg).find((one) => one.agent.id === agent)
    return pkg && then ? [{ package: name, agent, title: then.agent.title, pkg, digest: releaseDigest, workflows: then.workflows.map(({ id }) => id) }] : []
  }))).flat()
}
