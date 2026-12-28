/** Tests out of real cases in the program (QUA-3): from which areas they may go to Studio. docs/agents/case-tests.md is the page. */
import { CaseTestDesk, type CaseTestDeskOptions } from '@nexgile/agent-runtime/case-tests'
import { type PicturesOfCases, StoredCaseFiles } from '@nexgile/agent-runtime/people'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import type { Settings } from './settings.ts'

/** `off`: a setting of the area says so. `no_studio`: the Runtime has none, so nobody could take one over. */
export type CaseTestsAre = 'on' | 'off' | 'no_studio'

export interface CaseTestsBase extends Omit<CaseTestDeskOptions, 'keys' | 'files' | 'isOn'> {
  settings: Pick<Settings, 'areas' | 'encryptionKeys' | 'studio'>
  areaSettings: AreaSettingsNow
  files: PicturesOfCases
}

export function caseTestsAre({ settings, areaSettings }: Pick<CaseTestsBase, 'settings' | 'areaSettings'>, area: string): CaseTestsAre {
  if (settings.studio === null) return 'no_studio'
  return hasFeature(settings, area, 'quality') && areaSettings.of(area, 'testsFromCases') ? 'on' : 'off'
}

export function createCaseTests({ settings, areaSettings, files, ...rest }: CaseTestsBase): CaseTestDesk {
  const keys = settings.encryptionKeys
  return new CaseTestDesk({ ...rest, keys, files: new StoredCaseFiles({ store: rest.store, keys, pictures: files }), isOn: (area) => caseTestsAre({ settings, areaSettings }, area) === 'on' })
}
