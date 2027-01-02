import { afterAll, describe, expect, mock, test } from 'bun:test'

const shown: Array<{ text: string; options: { id?: string; action: { label: string; onClick: () => void } } }> = []
const sonner = { ...(await import('sonner')) }
mock.module('sonner', () => ({ ...sonner, toast: Object.assign((text: string, options: (typeof shown)[number]['options']) => shown.push({ text, options }), sonner.toast) }))
afterAll(() => { mock.module('sonner', () => sonner) })

const { toastWithUndo, withItemBack } = await import('../undo-toast')

describe('what goes with one press and comes back with Undo', () => {
  test('the message has one button, and it runs the way back', () => {
    let back = 0
    toastWithUndo('The draft was deleted', () => { back++ }, { id: 'project-draft' })
    expect(shown).toHaveLength(1)
    expect(shown[0]?.options.id).toBe('project-draft')
    shown[0]?.options.action.onClick()
    expect(back).toBe(1)
  })

  test('it comes back at its place, at the end of a list that is shorter by now, and never twice', () => {
    const [a, b, c] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(withItemBack([a, c], b, 1)).toEqual([a, b, c])
    expect(withItemBack([a], c, 2)).toEqual([a, c])
    expect(withItemBack([], a, 4)).toEqual([a])
    expect(withItemBack([a, b], b, 0)).toEqual([a, b])
  })
})
