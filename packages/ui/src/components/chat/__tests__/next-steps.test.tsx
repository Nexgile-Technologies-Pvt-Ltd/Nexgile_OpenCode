/** The buttons under the newest answer: only where the app says an answer can go on, and only for an answer worth it. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AnswerHandoffsContext, HANDOFF_CHARS, NextSteps, PassageHint, type AnswerHandoff } from '../next-steps'

const SPEC: AnswerHandoff = { id: 'specs', label: 'Turn into a spec', icon: <svg />, run: () => {} }
const show = (text: string, handoffs: readonly AnswerHandoff[], onSave?: () => void) =>
  renderToStaticMarkup(<AnswerHandoffsContext.Provider value={handoffs}><NextSteps text={text} onSave={onSave} /></AnswerHandoffsContext.Provider>)
const steps = (shown: string) => [...shown.matchAll(/data-next-step="(\w+)"/g)].map(([, id]) => id)
const LONG = 'a'.repeat(HANDOFF_CHARS)

describe('what to do with an answer', () => {
  test('keep it, and go on with it where the app says', () => {
    expect(steps(show(LONG, [SPEC, { ...SPEC, id: 'studio' }], () => {}))).toEqual(['save', 'specs', 'studio'])
    expect(steps(show(LONG, [SPEC]))).toEqual(['specs'])
    expect(show(LONG, [SPEC])).toContain('Turn into a spec')
  })
  test('nothing on the desktop, and nothing below a short answer', () => {
    expect(show(LONG, [], () => {})).toBe('')
    expect(show('Hello! How can I help?', [SPEC], () => {})).toBe('')
    expect(show(`${' '.repeat(HANDOFF_CHARS)}Hello!`, [SPEC], () => {})).toBe('')
  })
})

test('an answer that names the words of a document says that they can be read there', () => {
  expect(renderToStaticMarkup(<PassageHint text="It ends [then](<a.pdf#quote=ends on 30 June>)." />)).toContain('data-passage-hint')
  expect(renderToStaticMarkup(<PassageHint text="See [the notes](notes.md)." />)).toBe('')
})
