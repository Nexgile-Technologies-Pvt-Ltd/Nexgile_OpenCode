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

  it('takes a workspace\'s saved breakpoints, and none that are not ones', () => {
    debugStore.toggleBreakpoint('/other/a.js', 1)
    debugStore.restoreBreakpoints({ '/w/a.js': [{ line: 5 }, { line: 0 }, null, 'x'], '/w/b.js': 'x', '/w/c.js': [{ line: 2, condition: 'i > 3' }] })
    expect(debugStore.breakpointMap()).toEqual({ '/w/a.js': [{ line: 5 }], '/w/c.js': [{ line: 2, condition: 'i > 3' }] })
    debugStore.restoreBreakpoints(null)
    expect(debugStore.breakpointMap()).toEqual({})
  })

  it('forgets how the last run ended when another configuration is chosen, not a running session', () => {
    debugStore.applyState({ key: 'failed', status: 'terminated', config: null, threadId: null, frames: [], error: 'no debugpy' })
    debugStore.applyState({ key: 'going', status: 'running', config: null, threadId: null, frames: [] })
    debugStore.selectConfig('Another')
    expect(debugStore.getState('failed')).toBeNull()
    expect(debugStore.getState('going')?.status).toBe('running')
    debugStore.applyState({ key: 'going', status: 'terminated', config: null, threadId: null, frames: [] })
    debugStore.selectConfig(null)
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

  it('starts the chosen configuration as launch.json has it now, and keeps the list when a read gets no answer (#1244)', async () => {
    const debug = (window as unknown as { electronAPI: { debug: Record<string, unknown> } }).electronAPI.debug
    debug.launchConfigs = async () => ({ configs: [{ name: 'Price', type: 'node', program: '/w/price.js', args: ['old'] }], skipped: ['Catalog'] })
    await debugStore.loadLaunchConfigs('/w')
    debugStore.selectConfig('Price')
    expect(debugStore.getLaunchConfigs('/w').skipped).toEqual(['Catalog'])
    debug.launchConfigs = async () => ({ configs: [{ name: 'Price', type: 'node', program: '/w/price.js', args: ['new'] }] })
    expect(await debugStore.launchNow('/w', null)).toMatchObject({ args: ['new'] })
    debug.launchConfigs = async () => { throw new Error('connection lost') }
    await debugStore.loadLaunchConfigs('/w')
    expect(debugStore.getLaunchConfigs('/w').configs).toHaveLength(1)
    debugStore.selectConfig(null)
  })
})
