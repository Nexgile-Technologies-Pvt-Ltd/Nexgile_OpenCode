/** CTL-10 (#2390): the guide names everybody outside whom an installation talks to, as the code has the list; and the settings that it names exist. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { OUTGOING_KINDS } from '@nexgile/platform-client'
import { OUTGOING } from '../../apps/platform-api/src/modules/installation/outgoing.ts'
import { GUIDE, table, withTable } from '../outgoing.ts'

test('the table of the guide is the list of the code: after a change run `bun scripts/outgoing.ts`', async () => {
  const guide = await Bun.file(GUIDE).text()
  expect(withTable(guide) === guide).toBe(true)
  expect(table().split('\n')).toHaveLength(OUTGOING_KINDS.length + 2)
  expect(() => withTable('# A guide without a place for it')).toThrow('has no place for the table')
})

test('each setting that the list names stands in the table of settings of the platform', async () => {
  const rows = (await Bun.file(join(import.meta.dir, '..', '..', 'docs', 'cloud', 'platform-api.md')).text()).split('\n').flatMap((line) => (line.startsWith('| `') ? [line.split(' | ')[0]!] : []))
  for (const setting of new Set(OUTGOING_KINDS.flatMap((kind) => OUTGOING[kind].settings))) expect([setting, rows.some((name) => name.includes(`\`${setting}\``))]).toEqual([setting, true])
})
