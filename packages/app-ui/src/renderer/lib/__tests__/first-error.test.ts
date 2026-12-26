import { describe, expect, test } from 'bun:test'
import { showFirstError } from '../first-error'

/** "Create Mode" was pressed at the end of a long form, the message stood at the slug above, out of sight: nothing seemed to happen. */
describe('showFirstError', () => {
  test('puts the first message in sight and the keyboard in its field', () => {
    const done: string[] = []
    const field = { focus: () => done.push('focus') }
    const message = { parentElement: { querySelector: (what: string) => (what.includes('input') ? field : null) }, scrollIntoView: () => done.push('scroll') }
    showFirstError({ querySelector: (what: string) => (what === '[role="alert"]' ? message : null) } as unknown as HTMLElement)
    expect(done).toEqual(['focus', 'scroll'])
  })

  test('does nothing in a form without a message, or without a form', () => {
    expect(() => { showFirstError({ querySelector: () => null } as unknown as HTMLElement); showFirstError(null) }).not.toThrow()
  })
})
