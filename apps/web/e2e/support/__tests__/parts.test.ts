/** Which switches are left to a test while every part is on (parts.ts): those that its file or a helper names, and no others. */
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { partsNamedBy } from '../parts.ts'

const dir = mkdtempSync(join(tmpdir(), 'parts-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
mkdirSync(join(dir, 'support'))
const PARTS = ['cloud.look_back', 'cloud.side_services', 'cloud.stacked_prs', 'cloud.thread_machines']
const file = (name: string, text: string): string => { writeFileSync(join(dir, name), text); return join(dir, name) }

test('what the file names, what its helpers name, and what theirs do', () => {
  file('support/look-back.ts', "import { shown } from './deeper.ts'\nexport const FLAG = 'cloud.look_back'\n")
  file('support/deeper.ts', "import { FLAG } from './look-back.ts'\nexport const shown = 'cloud.side_services'\n")
  const own = file('own.e2e.ts', "import { FLAG } from './support/look-back.ts'\nconst SWITCH = 'cloud.stacked_prs'\n")
  expect(partsNamedBy(own, PARTS)).toEqual(['cloud.look_back', 'cloud.side_services', 'cloud.stacked_prs'])
})
test('not what every file imports, not a text that only looks like a switch, and nothing for a file about something else', () => {
  file('support/workspace.ts', "await setFlag('cloud.thread_machines', '--remove-allow-org', org.slug)\n")
  const other = file('other.e2e.ts', "import { openWorkspace } from './support/workspace.ts'\nen('cloud.look_back.title')\nconst word = 'cloud.unknown'\n")
  expect(partsNamedBy(other, PARTS)).toEqual([])
  expect(partsNamedBy(join(dir, 'not-there.e2e.ts'), PARTS)).toEqual([])
})
test('a switch that the client of the platform names for everybody, by its word', () => {
  const own = file('words.e2e.ts', "import { PERSONAL_SECRETS_FLAG } from '@nexgile/platform-client'\nconst OTHER_FLAG = en('cloud.look_back.title')\n")
  expect(partsNamedBy(own, [...PARTS, 'cloud.personal_secrets'])).toEqual(['cloud.personal_secrets'])
})
test('a file that asks whether the parts are on is about none of them, whatever `parts.ts` has as its example', () => {
  file('support/parts.ts', readFileSync(join(import.meta.dir, '../parts.ts'), 'utf8'))
  expect(partsNamedBy(file('asks.e2e.ts', "import { COWORK_PARTS_ON } from './support/parts.ts'\n"), [...PARTS, 'cloud.personal_secrets'])).toEqual([])
})
test('nothing at all in an ordinary run', () => {
  delete process.env.NEXGILE_TEST_PARTS_ON
  expect(partsNamedBy(join(dir, 'own.e2e.ts'))).toEqual([])
})
