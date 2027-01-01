/** Tests out of real cases in the program (QUA-3): from which areas they may go to Studio. docs/agents/case-tests.md is the page. */
import { CaseSetDesk, CaseTestDesk, type CaseTestDeskOptions } from '@nexgile/agent-runtime/case-tests'
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import { type PicturesOfCases, StoredCaseFiles } from '@nexgile/agent-runtime/people'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import { workWhereOn } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

/** `off`: a setting of the area says so. `no_studio`: the Runtime has none, so nobody could take one over. */
export type CaseTestsAre = 'on' | 'off' | 'no_studio'

export interface CaseTestsBase extends Omit<CaseTestDeskOptions, 'keys' | 'files' | 'isOn' | 'classes'> {
  classes: Pick<ClassDesk, 'openOnly' | 'closedRuns'>
  settings: Pick<Settings, 'areas' | 'encryptionKeys' | 'studio'>
  areaSettings: AreaSettingsNow
  files: PicturesOfCases
}

export function caseTestsAre({ settings, areaSettings }: Pick<CaseTestsBase, 'settings' | 'areaSettings'>, area: string): CaseTestsAre {
  if (settings.studio === null) return 'no_studio'
  return hasFeature(settings, area, 'quality') && areaSettings.of(area, 'testsFromCases') ? 'on' : 'off'
}

export interface CaseSetTimes {
  /** How often a program looks whether somebody has asked another one for a set, or one waits again. */
  everyMs?: number
  /** For so long a set belongs to the program that makes it. */
  leaseMs?: number
}

/** One case at a time, and many in one go (EVA-6): a program makes the tests of a set in the background, one set of an area after the other. */
export function createCaseTests({ settings, areaSettings, files, log, programId, ...rest }: CaseTestsBase & { log: Log; programId: string }, { everyMs = 5_000, leaseMs }: CaseSetTimes = {}): { caseTests: CaseTestDesk; caseSets: CaseSetDesk; part: Part } {
  const keys = settings.encryptionKeys
  const base = { ...rest, keys, files: new StoredCaseFiles({ store: rest.store, keys, pictures: files }), isOn: (area: string) => caseTestsAre({ settings, areaSettings }, area) === 'on' }
  const caseTests = new CaseTestDesk(base)
  const caseSets = new CaseSetDesk({
    ...base, tests: caseTests, program: programId, ...(leaseMs !== undefined && { leaseMs }),
    onError: (error, { areaId, set, runId }) => log.warn('case_set_not_made', { area: areaId, set, ...(runId !== undefined && { run: runId }), ...errorWords(error) }),
    onMade: ({ set, ...counts }, area) => log.info('case_set_made', { area, set, ...counts }),
  })
  const where = whereWaits(rest, 'case_sets.where', ['caseSets'])
  const run = async (area: string, signal: AbortSignal): Promise<void> => {
    while (!signal.aborted) {
      const became = (await where.isIn(area)) && await rest.classes.openOnly([area], () => caseSets.work(area, signal)).catch((error: unknown) => void (signal.aborted || log.warn('case_sets_wait', { area, ...errorWords(error) })))
      if (became !== 'worked') await caseSets.waitFor(area, everyMs, signal)
    }
  }
  const work = workWhereOn({ areas: settings.areas, isOn: (area) => hasFeature(settings, area, 'quality'), areaSettings, work: run })
  return { caseTests, caseSets, part: { name: 'case-sets', start: async () => work.start(), stop: () => work.stop() } }
}
