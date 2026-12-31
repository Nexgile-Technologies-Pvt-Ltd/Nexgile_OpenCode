/** The sizes that the sentences of the Knowledge pages name are those that the service takes (KNOWLEDGE_FILE_MAX_BYTES and KNOWLEDGE_LARGE_FILE_MAX_BYTES, docs/specs/knowledge.md). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { KNOWLEDGE_FILES_AT_ONCE, KNOWLEDGE_FOLDER_MAX_DEPTH } from '@nexgile/platform-client'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { sizeChoices } from '../filters-model'

describe('how large a file may be', () => {
  test.each(['specs.knowledge.add.types', 'specs.knowledge.errors.tooLarge', 'specs.knowledge.places.form.sizeHint', 'specs.knowledge.sources.reasons.tooLarge'] as const)('%s names the larger limit of a PDF and a Word file too', (key) => {
    expect(en[key]).toMatch(/\bPDF\b.*\.docx|\.docx.*\bPDF\b/)
    expect(en[key]).toContain('200 MB')
    expect(en[key]).toContain('50 MB')
  })

  test('a source can leave out files over 50 and 100 MB, now that it copies larger ones', () => {
    expect(sizeChoices(null).map((bytes) => bytes / 1024 / 1024)).toEqual([1, 5, 10, 25, 50, 100])
  })
})

test('EAS-4: how many files can be added at once, and how deep a folder is kept, is the same in the guide as on the server and the page', () => {
  const guide = readFileSync(new URL('../../../../../../docs/specs/knowledge.md', import.meta.url), 'utf8')
  const most = [...guide.matchAll(/(?:up to|the first) (\d+)(?= files at once|; the next ones)/g)].map((match) => Number(match[1]))
  expect(most.length).toBeGreaterThanOrEqual(3)
  expect(new Set(most)).toEqual(new Set([KNOWLEDGE_FILES_AT_ONCE]))
  expect(Number(/ up to (\d+) levels deep/.exec(guide)?.[1])).toBe(KNOWLEDGE_FOLDER_MAX_DEPTH)
})
