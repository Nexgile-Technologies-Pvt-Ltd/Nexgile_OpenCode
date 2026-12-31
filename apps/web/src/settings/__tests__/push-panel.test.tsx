/** EVR-1: what an organisation allows on the phones of its members, in the General settings: who may change it, and what each choice says. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { OrgPushView, type OrgPushViewProps } from '../OrgPushPanel'

const view = (over: Partial<OrgPushViewProps> = {}) => render(createElement(OrgPushView, { shows: 'line', canEdit: true, busy: false, done: false, problem: null, wording: {}, onSave: () => undefined, ...over }))

describe('Messages on phones', () => {
  test('two choices, each with what it means; the stored one is chosen', () => {
    const markup = view({ shows: 'waits' })
    expect(markup).toMatch(/<input[^>]*checked=""[^>]*value="waits"|<input[^>]*value="waits"[^>]*checked=""/)
    expect(markup.match(/type="radio"/g)).toHaveLength(2)
    expect(textOf(markup)).toContain('Nobody can turn more on.')
    expect(textOf(markup)).not.toContain('Saved')
  })
  test('nothing can be pressed while it is saved, and then it says so', () => {
    expect(view({ busy: true })).toMatch(/<fieldset[^>]*disabled=""/)
    expect(textOf(view({ done: true }))).toContain('Saved. It counts from the next message on.')
  })
  test('who may not change it reads it', () => {
    const markup = view({ canEdit: false, shows: 'waits' })
    expect(markup).not.toContain('<input')
    expect(textOf(markup)).toContain('A message says that something waits, and the name of the organisation.')
  })
  test('a personal space has no other members', () => {
    expect(textOf(view({ wording: { context: 'personalSpace' } }))).not.toMatch(/member|organisation/)
  })
})
