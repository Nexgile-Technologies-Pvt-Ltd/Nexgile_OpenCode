/** Each kind of file has its words: without them the list of files and the choice for a new file show the key itself. */
import { expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json'
import { filePath, PART_NAMES } from '@nexgile/agent-spec/schema'
import { LISTED_PARTS } from '../../edit/new-things'
import { groupsOf } from '../file-groups'

const missing = (keys: readonly string[]) => keys.filter((key) => !(en as Record<string, string>)[key])

test('a kind that a person can choose for a new file has a name, and says what it is', () => {
  expect(missing([...LISTED_PARTS, 'skillFiles'].flatMap((part) => [`studio.code.newFile.kinds.${part}`, `studio.code.newFile.about.${part}`]))).toEqual([])
})

test('so has each group of files', () => {
  const files = new Map([...PART_NAMES.map((part) => filePath(part, 'one')), 'notes.txt'].map((path) => [path, new Uint8Array()]))
  const groups = groupsOf(files, new Map())
  expect(groups.length).toBeGreaterThan(10)
  expect(missing(groups.map(({ name }) => `studio.code.kinds.${name}`))).toEqual([])
})
