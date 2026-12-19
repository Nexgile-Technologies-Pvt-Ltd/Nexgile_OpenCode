/**
 * KB-5: `suggest_spec_change` with `at: 'end'` refuses an addition that would take the document past its kind's size
 * (`documentByteLimit`): accepted, it could not be stored. The sizes are counted in UTF-8 bytes, with the blank line
 * between the document and the addition; the refusal names sizes, never the text.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_DOCUMENT_MAX_BYTES, SPECS_MAX_DOCUMENT_BYTES } from '@nexgile/spec-editor'
import { McpToolFailure } from '../errors.ts'
import { checkRoomAtEnd } from '../tools/suggest-spec-change.ts'

const refusal = (fn: () => void): { code: string; message: string } | null => {
  try {
    fn()
    return null
  } catch (err) {
    if (!(err instanceof McpToolFailure)) throw err
    return { code: err.code, message: err.message }
  }
}

describe('KB-5: room at the end of a document', () => {
  test('a knowledge note: up to 200 KB with the blank line is room; one byte past it is too_large, and says the note is full', () => {
    expect(refusal(() => checkRoomAtEnd('knowledge', KNOWLEDGE_DOCUMENT_MAX_BYTES - 12, 'x'.repeat(10)))).toBeNull()
    const past = refusal(() => checkRoomAtEnd('knowledge', KNOWLEDGE_DOCUMENT_MAX_BYTES - 12, 'x'.repeat(11)))
    expect(past?.code).toBe('too_large')
    expect(past?.message).toBe('The note has 200 KB and the addition would take it to 201 KB, past the 200 KB a knowledge note may hold, so nothing was suggested. Say that the note is full: rename it and make a new note with its name for the next entries.')
  })

  test('characters of other scripts and emoji count as their UTF-8 bytes', () => {
    // '決' is 3 bytes, '😀' 4: 100 of each is 700 bytes, not 200 characters
    const text = '決😀'.repeat(100)
    expect(refusal(() => checkRoomAtEnd('knowledge', KNOWLEDGE_DOCUMENT_MAX_BYTES - 702, text))).toBeNull()
    expect(refusal(() => checkRoomAtEnd('knowledge', KNOWLEDGE_DOCUMENT_MAX_BYTES - 701, text))?.code).toBe('too_large')
  })

  test('another kind has its own limit (512 KB for requirements); the text never reaches the message', () => {
    expect(refusal(() => checkRoomAtEnd('requirements', KNOWLEDGE_DOCUMENT_MAX_BYTES, 'x'.repeat(1000)))).toBeNull()
    const past = refusal(() => checkRoomAtEnd('requirements', SPECS_MAX_DOCUMENT_BYTES, 'SECRET-WORDS'))
    expect(past?.code).toBe('too_large')
    expect(past?.message).toContain('past the 512 KB a requirements document may hold')
    expect(past?.message).not.toContain('SECRET-WORDS')
  })

  test('an empty document has room for the longest text a suggestion takes', () => {
    expect(refusal(() => checkRoomAtEnd('knowledge', 0, 'x'.repeat(20_000)))).toBeNull()
  })
})
