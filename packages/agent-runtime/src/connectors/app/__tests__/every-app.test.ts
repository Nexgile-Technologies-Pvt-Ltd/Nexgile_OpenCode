/** Every system of the catalogue passes the common list. A new one is in it with its folder, without a line here. */
import { describe, expect, test } from 'bun:test'
import { appIds, readApp, readExamples } from '@nexgile/agent-connectors/files'
import { exampleSettings } from '@nexgile/agent-connectors/settings'
import { appTests } from '../../../testing/app-tests.ts'
import { appSettingsProblem } from '../index.ts'

for (const id of appIds()) {
  const app = readApp(id)
  describe(id, () => appTests(app, readExamples(id)))
  // `nexgile-agents dev` prints them, and the page of the system shows them
  test(`${id}: the settings that people get as an example are right`, () => expect(appSettingsProblem(exampleSettings(app), { [id]: app })).toBeNull())
}
