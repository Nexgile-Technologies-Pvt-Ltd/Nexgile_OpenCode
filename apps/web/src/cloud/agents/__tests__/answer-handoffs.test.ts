/** An answer goes on in Specs or Studio: who gets which button, and how the words travel. In the browser: apps/web/e2e/start-chat.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { STUDIO_ASSISTANT_LIMITS } from '@nexgile/platform-client'
import { addDocuments } from '../../../specs/start/documents'
import { SPEC_DESCRIPTION_MAX } from '../../../specs/new-spec-form'
import { pickProblem } from '../../../studio/assistant/attached'
import { draftOfAnswer, placesFor } from '../answer-handoffs'

describe('an answer goes on in another product', () => {
  test('where it is on and the person may begin something; a viewer only reads', () => {
    const on = { specsOn: true, studioOn: true }
    for (const role of ['owner', 'admin', 'editor'] as const) expect(placesFor({ role }, on)).toEqual(['specs', 'studio'])
    expect(placesFor({ role: 'viewer' }, on)).toEqual([])
    expect(placesFor({ role: 'editor' }, { specsOn: true, studioOn: false })).toEqual(['specs'])
    expect(placesFor({ role: 'editor' }, { specsOn: false, studioOn: false })).toEqual([])
  })
  test('the words are in the box, and an answer that is longer than the box comes as a document that the page takes', async () => {
    expect(draftOfAnswer('specs', '\n# Refunds\n\nUp to 100 euros.\n', 'Answer')).toEqual({ text: '# Refunds\n\nUp to 100 euros.' })
    expect(draftOfAnswer('specs', 'x'.repeat(SPEC_DESCRIPTION_MAX), 'Answer').files).toBeUndefined()
    const long = 'y'.repeat(STUDIO_ASSISTANT_LIMITS.messageChars + 1)
    for (const place of ['specs', 'studio'] as const) {
      const { text, files } = draftOfAnswer(place, long, 'Answer from a chat')
      expect(text).toBe('')
      expect(files!.map(({ name }) => name)).toEqual(['Answer from a chat.md'])
      expect(await files![0]!.text()).toBe(long)
    }
    const { files } = draftOfAnswer('studio', long, 'Answer')
    expect(pickProblem(files![0]!)).toBeNull()
    expect(addDocuments([], files!)).toMatchObject({ problem: null, files: [{ name: 'Answer.md' }] })
  })
})
