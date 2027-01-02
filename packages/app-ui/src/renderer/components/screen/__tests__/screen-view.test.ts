import { afterEach, describe, expect, it } from 'bun:test'
import { createStore } from 'jotai'
import type { ScreenState } from '@nexgile/shared/protocol'
import { keepThreadScreenAtom, threadScreensAtom } from '../../../atoms/workspace-screen'
import { forLinuxKeys, keysTo, megabytes, screenDriver, SCREEN_VIEW_ID, screenSource } from '../screen-view'

const state = (over: Partial<ScreenState> = {}): ScreenState => ({ status: 'running', size: { width: 1440, height: 900 }, programs: [], ...over })

describe('who drives the screen', () => {
  const me = { sub: 'u1', sessionId: 's1' }
  it('is the person before the agent, and the agent of this chat apart from another chat’s', () => {
    expect(screenDriver(state(), me)).toEqual({ kind: 'nobody' })
    expect(screenDriver(state({ agentSessionId: 's1' }), me)).toEqual({ kind: 'agent' })
    expect(screenDriver(state({ agentSessionId: 's2' }), me)).toEqual({ kind: 'other-agent', sessionId: 's2' })
    expect(screenDriver(state({ agentSessionId: 's1', holder: { sub: 'u1', name: 'Eddie' } }), me)).toEqual({ kind: 'you' })
    expect(screenDriver(state({ holder: { sub: 'u2', name: ' Mia ' } }), me)).toEqual({ kind: 'member', name: 'Mia' })
  })
})

describe('a Mac’s keys on a Linux screen', () => {
  it('⌘ is Ctrl, alone and with another key; Ctrl, Alt and Shift stay', () => {
    expect(forLinuxKeys({ kind: 'key', action: 'down', key: 'Meta', code: 'MetaLeft', modifiers: 4 })).toEqual({ kind: 'key', action: 'down', key: 'Control', code: 'ControlLeft', modifiers: 2 })
    expect(forLinuxKeys({ kind: 'key', action: 'down', key: 'c', code: 'KeyC', modifiers: 4 | 8 })).toEqual({ kind: 'key', action: 'down', key: 'c', code: 'KeyC', modifiers: 2 | 8 })
    expect(forLinuxKeys({ kind: 'key', action: 'up', key: 'a', code: 'KeyA', modifiers: 3 })).toEqual({ kind: 'key', action: 'up', key: 'a', code: 'KeyA', modifiers: 3 })
    expect(forLinuxKeys({ kind: 'mouse', action: 'down', x: 1, y: 2, button: 'left', modifiers: 4 })).toEqual({ kind: 'mouse', action: 'down', x: 1, y: 2, button: 'left', modifiers: 2 })
  })
  it('text and the wheel go as they are', () => {
    expect(forLinuxKeys({ kind: 'text', text: '⌘' })).toEqual({ kind: 'text', text: '⌘' })
    expect(forLinuxKeys({ kind: 'wheel', x: 1, y: 1, deltaX: 0, deltaY: 5 })).toEqual({ kind: 'wheel', x: 1, y: 1, deltaX: 0, deltaY: 5 })
  })
})

it('says memory in whole megabytes', () => {
  expect(megabytes(57_671_680)).toBe(55)
})

describe('the keys between a person’s computer and the screen of an own machine (MCH-11)', () => {
  it('change only between a Mac and another system, in the direction that it needs', () => {
    for (const [screen, isMac] of [['macos', true], ['windows', false], [undefined, false]] as const) expect(keysTo(screen, isMac)).toBeNull()
    for (const screen of ['windows', undefined] as const) expect(keysTo(screen, true)).toBe(forLinuxKeys)
    const toMac = keysTo('macos', false)!
    expect(toMac({ kind: 'key', action: 'down', key: 'Control', code: 'ControlRight', modifiers: 2 })).toEqual({ kind: 'key', action: 'down', key: 'Meta', code: 'MetaRight', modifiers: 4 })
    expect(toMac({ kind: 'key', action: 'down', key: 'v', code: 'KeyV', modifiers: 2 | 8 })).toEqual({ kind: 'key', action: 'down', key: 'v', code: 'KeyV', modifiers: 4 | 8 })
    expect(toMac({ kind: 'mouse', action: 'down', x: 1, y: 2, button: 'left', modifiers: 2 })).toMatchObject({ modifiers: 4 })
    expect(toMac({ kind: 'text', text: 'Ctrl' })).toEqual({ kind: 'text', text: 'Ctrl' })
  })
})

describe('the screen of a thread that works on a machine of its own (MCH-2)', () => {
  const windowBefore = globalThis.window
  afterEach(() => { globalThis.window = windowBefore })

  it('every call names the chat beside which it is looked at, and of two pictures each panel takes its own', async () => {
    const calls: unknown[][] = []
    const listeners: Array<(frame: unknown, threadId?: string) => void> = []
    const screen = new Proxy({}, {
      get: (_, name: string) => (...args: unknown[]) => {
        if (name === 'onFrame') {
          listeners.push(args[0] as (typeof listeners)[number])
          return () => {}
        }
        calls.push([name, ...args])
        return Promise.resolve()
      },
    })
    globalThis.window = { electronAPI: { screen } } as unknown as typeof window
    const { api } = screenSource(false, { threadId: 'thr_1', sessionId: 's1' })
    const ofWorkspace = screenSource(false, { sessionId: 's2' }).api
    await api.watch(SCREEN_VIEW_ID, {})
    await api.frameAck(SCREEN_VIEW_ID, 4)
    await api.input(SCREEN_VIEW_ID, [{ kind: 'text', text: 'a' }])
    await api.unwatch(SCREEN_VIEW_ID)
    await ofWorkspace.unwatch(SCREEN_VIEW_ID)
    expect(calls).toEqual([['watch', {}, 's1'], ['frameAck', 4, 's1'], ['input', [{ kind: 'text', text: 'a' }], 's1'], ['unwatch', 's1'], ['unwatch', 's2']])

    const shown: string[] = []
    api.onFrame((_, frame) => { shown.push(`thread ${String(frame)}`) })
    ofWorkspace.onFrame((_, frame) => { shown.push(`workspace ${String(frame)}`) })
    for (const listener of listeners) {
      listener('a', 'thr_1')
      listener('b')
      listener('c', 'thr_2')
    }
    expect(shown).toEqual(['thread a', 'workspace b'])
  })

  it('a chat has its thread\'s screen for as long as the thread is there, none where it is switched off, and the workspace\'s else', () => {
    const store = createStore()
    const keep = (over: Partial<ScreenState>, ids: string[]) => { store.set(keepThreadScreenAtom, state(over), ids) }
    const known = () => [...store.get(threadScreensAtom)].map(([id, screen]) => [id, screen?.status ?? null])
    keep({}, ['s3'])
    expect(known()).toEqual([])
    keep({ threadId: 'thr_1' }, ['s1', 's2'])
    keep({ threadId: 'thr_2', status: 'off' }, ['s4'])
    expect(known()).toEqual([['s1', 'running'], ['s2', 'running'], ['s4', null]])
    keep({ threadId: 'thr_1', status: 'asleep' }, ['s1', 's2'])
    // Its work went on in the workspace
    keep({}, ['s2'])
    expect(known()).toEqual([['s1', 'asleep'], ['s4', null]])
  })
})
