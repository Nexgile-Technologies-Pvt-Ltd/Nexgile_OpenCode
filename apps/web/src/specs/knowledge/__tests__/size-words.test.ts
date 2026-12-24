/** The sizes that the sentences of the Knowledge pages name are those that the service takes (KNOWLEDGE_FILE_MAX_BYTES and KNOWLEDGE_LARGE_FILE_MAX_BYTES, docs/specs/knowledge.md). */
import { describe, expect, test } from 'bun:test'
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
