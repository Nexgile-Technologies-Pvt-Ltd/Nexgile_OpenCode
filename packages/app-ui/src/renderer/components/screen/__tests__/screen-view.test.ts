import { describe, expect, it } from 'bun:test'
import type { ScreenState } from '@nexgile/shared/protocol'
import { forLinuxKeys, megabytes, screenDriver } from '../screen-view'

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
