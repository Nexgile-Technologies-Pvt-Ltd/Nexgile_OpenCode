import { describe, it, expect } from 'bun:test'
import { createStore } from 'jotai'
import {
  panelStackAtom,
  focusedPanelIdAtom,
  pushPanelAtom,
  movePanelAtom,
  movePanel,
  getPanelMoveTarget,
} from '../panel-stack'

function setup() {
  const store = createStore()
  store.set(pushPanelAtom, { route: 'allSessions/session/a' })
  store.set(pushPanelAtom, { route: 'allSessions/session/b' })
  store.set(pushPanelAtom, { route: 'allSessions/session/c' })
  return store
}

const routes = (store: ReturnType<typeof createStore>) => store.get(panelStackAtom).map(p => p.route)

describe('moving panels in the stack', () => {
  it('moves a panel one place left or right and keeps it focused', () => {
    const store = setup()
    const [a, b] = store.get(panelStackAtom)
    store.set(focusedPanelIdAtom, b.id)

    expect(store.set(movePanelAtom, { id: a.id, direction: 1 })).toBe(true)
    expect(routes(store)).toEqual(['allSessions/session/b', 'allSessions/session/a', 'allSessions/session/c'])
    expect(store.get(focusedPanelIdAtom)).toBe(a.id)

    expect(store.set(movePanelAtom, { id: a.id, direction: -1 })).toBe(true)
    expect(routes(store)).toEqual(['allSessions/session/a', 'allSessions/session/b', 'allSessions/session/c'])
  })

  it('does nothing past either end or for an unknown panel', () => {
    const store = setup()
    const stack = store.get(panelStackAtom)
    expect(store.set(movePanelAtom, { id: stack[0].id, direction: -1 })).toBe(false)
    expect(store.set(movePanelAtom, { id: stack[2].id, direction: 1 })).toBe(false)
    expect(store.set(movePanelAtom, { id: 'nope', direction: 1 })).toBe(false)
    expect(store.get(panelStackAtom)).toBe(stack)
  })

  it('moves to a target index and keeps ids and proportions', () => {
    const store = setup()
    const before = store.get(panelStackAtom)
    store.set(movePanelAtom, { id: before[2].id, toIndex: 0 })
    const after = store.get(panelStackAtom)
    expect(after.map(p => p.id)).toEqual([before[2].id, before[0].id, before[1].id])
    expect(after.map(p => p.proportion)).toEqual([before[2].proportion, before[0].proportion, before[1].proportion])
  })

  it('pure helpers: target index and clamped move', () => {
    const store = setup()
    const stack = store.get(panelStackAtom)
    expect(getPanelMoveTarget(stack, stack[1].id, -1)).toBe(0)
    expect(getPanelMoveTarget(stack, stack[1].id, 1)).toBe(2)
    expect(getPanelMoveTarget(stack, stack[0].id, -1)).toBeNull()
    expect(getPanelMoveTarget(stack, 'missing', 1)).toBeNull()
    expect(movePanel(stack, stack[0].id, 99).map(p => p.id)).toEqual([stack[1].id, stack[2].id, stack[0].id])
    expect(movePanel(stack, stack[0].id, 0)).toBe(stack)
  })
})
