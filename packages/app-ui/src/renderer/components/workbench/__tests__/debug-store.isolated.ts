import { beforeEach, describe, expect, it, mock } from 'bun:test'
import type { DebugSessionState } from '@nexgile/shared/protocol'

const setBreakpoints = mock(async (_key: string, _path: string, list: Array<{ line: number }>) => list.map(b => ({ line: b.line, verified: true })))
;(globalThis as { window?: unknown }).window = { electronAPI: { debug: { setBreakpoints } } }

const { debugKeyFor, debugStore } = await import('../debug-store')

const stopped = (key: string, frames: DebugSessionState['frames']): DebugSessionState => ({
  key, status: 'stopped', config: null, threadId: 1, stopReason: 'breakpoint', frames,
})

describe('debug store', () => {
  beforeEach(() => {
    debugStore.removeAllBreakpoints()
    setBreakpoints.mockClear()
  })

  it('keys sessions by chat session', () => {
    expect(debugKeyFor('s1')).toBe('s1')
    expect(debugKeyFor(null)).toBe('default')
  })

  it('toggles breakpoints, kept sorted and unique', () => {
    debugStore.toggleBreakpoint('/w/a.js', 5)
    debugStore.toggleBreakpoint('/w/a.js', 2)
    debugStore.setBreakpoints('/w/a.js', [{ line: 2 }, { line: 5 }, { line: 5 }])
    expect(debugStore.getBreakpoints('/w/a.js').map(b => b.line)).toEqual([2, 5])
    debugStore.toggleBreakpoint('/w/a.js', 2)
    expect(debugStore.allBreakpoints()).toEqual([{ path: '/w/a.js', line: 5 }])
    expect(debugStore.breakpointMap()).toEqual({ '/w/a.js': [{ line: 5 }] })
  })

  it('sends breakpoint changes to running sessions only', () => {
    debugStore.applyState({ key: 'live', status: 'running', config: null, threadId: null, frames: [] })
    debugStore.applyState({ key: 'done', status: 'terminated', config: null, threadId: null, frames: [] })
    debugStore.toggleBreakpoint('/w/b.py', 3)
    expect(setBreakpoints.mock.calls.map(c => c[0])).toEqual(['live'])
    expect(setBreakpoints.mock.calls[0]![2]).toEqual([{ line: 3 }])
  })

  it('selects the first frame with a file on a stop and reports where it stopped', () => {
    debugStore.setActiveKey('k')
    const before = debugStore.getStopSerial('k')
    debugStore.applyState(stopped('k', [
      { id: 7, name: 'native', path: null, line: 1, column: 1 },
      { id: 8, name: 'add', path: '/w/a.js', line: 3, column: 1 },
    ]))
    expect(debugStore.getStopSerial('k')).toBe(before + 1)
    expect(debugStore.getSelectedFrame('k')?.id).toBe(8)
    expect(debugStore.getStoppedLocation()).toEqual({ path: '/w/a.js', line: 3, isTopFrame: false })
    debugStore.applyState({ key: 'k', status: 'running', config: null, threadId: null, frames: [] })
    expect(debugStore.getSelectedFrame('k')).toBeNull()
    expect(debugStore.getStoppedLocation()).toBeNull()
  })

  it('joins chunked program output into lines and drops color codes', () => {
    debugStore.clearConsole('c')
    debugStore.appendConsole('c', 'stdout', 'sum is ')
    debugStore.appendConsole('c', 'stdout', '\x1b[33m5\x1b[39m\n')
    debugStore.appendConsole('c', 'stdout', 'next\n')
    expect(debugStore.getConsole('c').map(e => e.text)).toEqual(['sum is 5\n', 'next\n'])
  })

  it('runs the active file, or the chosen launch configuration with ${file} filled in', async () => {
    expect(debugStore.resolveLaunch(null, '/w/app.py')).toMatchObject({ type: 'python', program: '/w/app.py' })
    expect(debugStore.resolveLaunch(null, '/w/notes.md')).toBeNull()
    ;(window as unknown as { electronAPI: { debug: Record<string, unknown> } }).electronAPI.debug.launchConfigs = async () => ({
      configs: [{ name: 'Current', type: 'node', program: '${file}', args: ['--x'] }],
    })
    await debugStore.loadLaunchConfigs('/w')
    debugStore.selectConfig('Current')
    expect(debugStore.resolveLaunch('/w', '/w/src/main.mjs')).toMatchObject({ name: 'Current', program: '/w/src/main.mjs', args: ['--x'] })
    debugStore.selectConfig(null)
  })
})
