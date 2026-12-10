import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createStore } from 'jotai'

// The layout atoms read localStorage when the module loads (getOnInit): install a fake window
// storage first, seeded with a saved "right" sidebar and an invalid editor position.
const backing = new Map<string, string>()
const fakeStorage = {
  getItem: (key: string) => backing.get(key) ?? null,
  setItem: (key: string, value: string) => { backing.set(key, value) },
  removeItem: (key: string) => { backing.delete(key) },
}
const globals = globalThis as unknown as { window?: unknown; localStorage?: unknown }
const originalWindow = globals.window
const originalLocalStorage = globals.localStorage

let layout: typeof import('../layout')

beforeAll(async () => {
  backing.set('craft-sidebar-position', JSON.stringify('right'))
  backing.set('craft-editor-position', JSON.stringify('middle'))
  globals.localStorage = fakeStorage
  globals.window = { localStorage: fakeStorage, addEventListener: () => {}, removeEventListener: () => {} }
  // A fresh instance of the module: another test file of the same `bun test` process may have loaded it
  // already, with its atoms initialised from no storage (the failure on Linux packages' Arm unit job)
  layout = (await import(`../layout.ts?fresh=${Date.now()}`)) as typeof import('../layout')
})

afterAll(() => {
  globals.window = originalWindow
  globals.localStorage = originalLocalStorage
})

describe('layout position atoms', () => {
  it('reads the saved sidebar side, and falls back to the default for an invalid value', () => {
    const store = createStore()
    expect(store.get(layout.sidebarPositionAtom)).toBe('right')
    expect(store.get(layout.editorPositionAtom)).toBe('right')
  })

  it('toggles each side and persists it', () => {
    const store = createStore()
    store.set(layout.toggleSidebarPositionAtom)
    expect(store.get(layout.sidebarPositionAtom)).toBe('left')
    expect(backing.get('craft-sidebar-position')).toBe(JSON.stringify('left'))

    store.set(layout.toggleEditorPositionAtom)
    expect(store.get(layout.editorPositionAtom)).toBe('left')
    expect(backing.get('craft-editor-position')).toBe(JSON.stringify('left'))

    store.set(layout.editorPositionAtom, 'right')
    expect(store.get(layout.editorPositionAtom)).toBe('right')
    expect(backing.get('craft-editor-position')).toBe(JSON.stringify('right'))
  })
})
