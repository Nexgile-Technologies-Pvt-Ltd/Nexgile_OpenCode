/**
 * SPC-08 step 4: how much of a product or steering document reaches a chat. An `always` or `fileMatch` document whose
 * body passes 16,000 characters is cut there by the desktop; `manual` and `auto` documents are not added unasked. The
 * count is the desktop's (`steeringPromptChars`: leading blank lines and trailing white space do not count).
 */
import { describe, expect, test } from 'bun:test'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { STEERING_FILE_MAX_CHARS } from '@nexgile/spec-model/project-docs'
import { promptSizeOf } from '../prompt-size'

const doc = (inclusion: string, bodyChars: number) => `---\ninclusion: ${inclusion}\n---\n\n${'x'.repeat(bodyChars)}\n\n`

describe('how much reaches a chat', () => {
  test('a 20,000-character always document is cut; so is a fileMatch one', () => {
    expect(promptSizeOf(doc('always', 20_000))).toEqual({ inclusion: 'always', chars: 20_000, cut: true })
    expect(promptSizeOf(doc('fileMatch', 20_000)).cut).toBe(true)
  })

  test('16,000 characters exactly is not cut; one more is', () => {
    expect(promptSizeOf(doc('always', STEERING_FILE_MAX_CHARS)).cut).toBe(false)
    expect(promptSizeOf(doc('always', STEERING_FILE_MAX_CHARS + 1)).cut).toBe(true)
  })

  test('manual and auto documents are read only when asked for: never cut that way', () => {
    expect(promptSizeOf(doc('manual', 20_000)).cut).toBe(false)
    expect(promptSizeOf(doc('auto', 20_000)).cut).toBe(false)
  })

  test('no front matter reads as always; the front matter itself does not count', () => {
    expect(promptSizeOf(`${'y'.repeat(16_001)}\n`)).toEqual({ inclusion: 'always', chars: 16_001, cut: true })
    expect(promptSizeOf(`---\ninclusion: always\ndescription: "${'d'.repeat(10_000)}"\n---\n# T\n`).chars).toBe('# T'.length)
  })

  test('a hostile front matter answers at once', () => {
    const lines = ['inclusion: always', 'a0: &a0 [x, x, x, x, x, x, x, x, x, x]']
    for (let i = 1; i < 10; i++) lines.push(`a${i}: &a${i} [${Array(10).fill(`*a${i - 1}`).join(', ')}]`)
    const started = performance.now()
    expect(promptSizeOf(`---\n${lines.join('\n')}\n---\n${'z'.repeat(17_000)}\n`).cut).toBe(true)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  test('the sentence', () => {
    expect((LOCALE_REGISTRY.en.messages as Record<string, string>)['specs.productDocs.promptTooLong']).toBe('Only the first {{max}} characters reach the agent in a chat. This document has {{count}}.')
  })
})
