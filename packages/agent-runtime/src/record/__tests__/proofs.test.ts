/** What proves the rules of the ready sets for laws (SAF-8) is really written into the record, under these names. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { PROOFS } from '@nexgile/agent-spec/content-rules'
import { EVENT_FORMS } from '../index.ts'

const ROOT = join(import.meta.dir, '../../../../..')
/** The events of an area have no list of their own: here is who writes them. */
const WRITTEN_IN = {
  'stop.set': 'packages/agent-runtime/src/stops/switches.ts', 'release.activated': 'packages/agent-runtime/src/releases/releases.ts', 'case.forgotten': 'packages/agent-runtime/src/record/deletion.ts',
  'role.given': 'apps/agent-runtime/src/routes/people.ts', 'role.taken': 'apps/agent-runtime/src/routes/people.ts',
}

test('every event that proves a rule of a set for a law is one that a run or an area really writes', async () => {
  const ofAreas: string[] = Object.values(PROOFS).flat().filter((type) => !Object.hasOwn(EVENT_FORMS, type))
  expect(ofAreas.toSorted()).toEqual(Object.keys(WRITTEN_IN).toSorted())
  for (const [type, file] of Object.entries(WRITTEN_IN)) expect([type, (await Bun.file(join(ROOT, file)).text()).includes(`'${type}'`)]).toEqual([type, true])
})
