/** Whom an area for tests reaches for real (docs/agents/only-a-test.md), by what an administrator has said of it. */
import { RealPeopleInTests, type RealPeopleParts } from '@nexgile/agent-runtime/for-tests'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { Settings } from './settings.ts'

interface Base extends Pick<RealPeopleParts, 'recipients'> {
  settings: Pick<Settings, 'areas'>
  areaSettings: Pick<AreaSettingsNow, 'of'>
}
export function createRealPeople({ settings, areaSettings, recipients }: Base): RealPeopleInTests {
  const forTests = new Set(settings.areas.flatMap(({ id, forTests }) => (forTests ? [id] : [])))
  return new RealPeopleInTests({ of: (areaId) => (forTests.has(areaId) ? areaSettings.of(areaId, 'testsReach') : null), recipients })
}
