/** Every system of the catalogue passes the common list. A new one is in it with its folder, without a line here. */
import { describe } from 'bun:test'
import { appIds, readApp, readExamples } from '@nexgile/agent-connectors/files'
import { appTests } from '../../../testing/app-tests.ts'

for (const id of appIds()) describe(id, () => appTests(readApp(id), readExamples(id)))
