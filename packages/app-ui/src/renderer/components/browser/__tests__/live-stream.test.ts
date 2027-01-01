/**
 * WEB-08: the live view's pictures with a fake client. Each frame is acknowledged once drawn; hiding the tab
 * unwatches and showing it watches again; a stream that brings no frame when one is due starts again once
 * (`browser_stream_restart`) and then offers Retry; another member's sign-in clears the picture without counting
 * as stalled; the runner's refusals become states the view shows.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { BROWSER_LIVE_VIEW_MESSAGES, type BrowserPanelFrame, type BrowserPanelWatchOptions } from '@nexgile/shared/protocol'
import { setWorkspaceBreadcrumbSink, type WorkspaceBreadcrumb } from '../../../../shared/workspace-breadcrumbs'
import { LIVE_STREAM_STALL_MS, createLiveStream, shownState, type LiveStreamState } from '../live-stream'

const frame = (seq: number): BrowserPanelFrame => ({ seq, data: 'AAAA', width: 1280, height: 800, at: seq })

function setup(options: { watch?: (options: BrowserPanelWatchOptions) => Promise<unknown>; draw?: (frame: BrowserPanelFrame) => Promise<void> } = {}) {
  const calls: string[] = []
  const drawn: number[] = []
  let cleared = 0
  const states: LiveStreamState['kind'][] = []
  let frameListener: ((id: string, frame: BrowserPanelFrame) => void) | null = null
  let reconnected: (() => void) | null = null
  const timers = new Map<number, { ms: number; callback: () => void }>()
  let next = 1
  const stream = createLiveStream({
    api: {
      watch: async (id, asked) => {
        calls.push(`watch ${id} ${asked.maxWidth}x${asked.maxHeight}`)
        if (options.watch) await options.watch(asked)
        return { ok: true, width: 1280, height: 800 }
      },
      unwatch: async (id) => { calls.push(`unwatch ${id}`) },
      frameAck: async (id, seq) => { calls.push(`ack ${id} ${seq}`) },
      onFrame: (callback) => { frameListener = callback; return () => { frameListener = null } },
    },
    instanceId: 'b1',
    draw: async (f) => {
      calls.push(`draw ${f.seq}`)
      if (options.draw) await options.draw(f)
      drawn.push(f.seq)
    },
    clear: () => { cleared++ },
    onState: state => { states.push(state.kind) },
    onReconnected: (callback) => { reconnected = callback; return () => { reconnected = null } },
    setTimer: (callback, ms) => { const id = next++; timers.set(id, { ms, callback }); return id },
    clearTimer: id => { timers.delete(id as number) },
  })
  const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }
  return {
    stream,
    calls,
    drawn,
    states,
    timers,
    get cleared() { return cleared },
    push: (f: BrowserPanelFrame, id = 'b1') => frameListener?.(id, f),
    reconnect: () => reconnected?.(),
    get listening() { return frameListener !== null },
    /** Runs the timers now set (that long passed with no frame) */
    fire: async () => { const due = [...timers.values()]; timers.clear(); for (const t of due) t.callback(); await settle() },
    settle,
  }
}

let removeSink: (() => void) | null = null
afterEach(() => { removeSink?.(); removeSink = null })
function recordCrumbs(): WorkspaceBreadcrumb[] {
  const crumbs: WorkspaceBreadcrumb[] = []
  removeSink = setWorkspaceBreadcrumbSink(crumb => { crumbs.push(crumb) })
  return crumbs
}

describe('watching and acknowledging', () => {
  test('show watches with the asked size; each frame is drawn, then acknowledged', async () => {
    const t = setup()
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    expect(t.calls).toEqual(['unwatch b1', 'watch b1 1280x800'])
    t.push(frame(1))
    await t.settle()
    t.push(frame(2))
    await t.settle()
    expect(t.calls.slice(2)).toEqual(['draw 1', 'ack b1 1', 'draw 2', 'ack b1 2'])
    expect(t.states).toEqual(['starting', 'live'])
  })

  test('another browser\'s frames are not drawn or acknowledged here', async () => {
    const t = setup()
    t.stream.show({ maxWidth: 640, maxHeight: 400 })
    await t.settle()
    t.push(frame(1), 'b2')
    await t.settle()
    expect(t.drawn).toEqual([])
    expect(t.calls.filter(c => c.startsWith('ack'))).toEqual([])
  })

  test('a picture that does not decode is still acknowledged, so the next one comes', async () => {
    const t = setup({ draw: async () => { throw new Error('bad JPEG') } })
    t.stream.show({ maxWidth: 10, maxHeight: 10 })
    await t.settle()
    t.push(frame(7))
    await t.settle()
    expect(t.calls.slice(2)).toEqual(['draw 7', 'ack b1 7'])
    expect(t.drawn).toEqual([])
  })

  test('the ack waits for the drawing: a slow link gets the next frame only once this one is on screen', async () => {
    let finish: () => void = () => {}
    const t = setup({ draw: () => new Promise<void>((resolve) => { finish = resolve }) })
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    t.push(frame(1))
    await t.settle()
    expect(t.calls.slice(2)).toEqual(['draw 1'])
    finish()
    await t.settle()
    expect(t.calls.slice(2)).toEqual(['draw 1', 'ack b1 1'])
  })

  test('hiding the tab unwatches and no frame is drawn while hidden; showing it watches again as a new watcher', async () => {
    const t = setup()
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    t.push(frame(1))
    await t.settle()
    t.calls.length = 0
    t.stream.hide()
    await t.settle()
    expect(t.calls).toEqual(['unwatch b1'])
    t.push(frame(2))
    await t.settle()
    expect(t.drawn).toEqual([1])
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    expect(t.calls).toEqual(['unwatch b1', 'unwatch b1', 'watch b1 1280x800'])
    expect(t.timers.size).toBe(1)
    t.push(frame(3))
    await t.settle()
    expect(t.drawn).toEqual([1, 3])
    expect(t.states).toEqual(['starting', 'live', 'hidden', 'starting', 'live'])
  })

  test('a resize watches again with the new size, without starting over', async () => {
    const t = setup()
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    t.push(frame(1))
    await t.settle()
    t.calls.length = 0
    t.stream.resize({ maxWidth: 800, maxHeight: 500 })
    await t.settle()
    expect(t.calls).toEqual(['watch b1 800x500'])
    expect(t.timers.size).toBe(0)
    // The same size again asks nothing
    t.stream.resize({ maxWidth: 800, maxHeight: 500 })
    await t.settle()
    expect(t.calls).toEqual(['watch b1 800x500'])
  })

  test('dispose unwatches and stops listening', async () => {
    const t = setup()
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    t.stream.dispose()
    await t.settle()
    expect(t.calls.at(-1)).toBe('unwatch b1')
    expect(t.listening).toBe(false)
    expect(t.timers.size).toBe(0)
  })
})

describe('a stream that stalls', () => {
  test('no frame within 5 s of watching: one restart, noted; still none: stalled, and Retry watches again', async () => {
    const crumbs = recordCrumbs()
    const t = setup()
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    expect([...t.timers.values()].map(timer => timer.ms)).toEqual([LIVE_STREAM_STALL_MS])
    await t.fire()
    expect(t.states).toEqual(['starting', 'restarting'])
    expect(t.calls).toEqual(['unwatch b1', 'watch b1 1280x800', 'unwatch b1', 'watch b1 1280x800'])
    expect(crumbs).toEqual([{ message: 'browser_stream_restart', data: { reason: 'stalled' } }])
    await t.fire()
    expect(t.states).toEqual(['starting', 'restarting', 'stalled'])
    expect(t.calls.length).toBe(4)
    t.stream.retry()
    await t.settle()
    expect(t.calls.length).toBe(6)
    t.push(frame(1))
    await t.settle()
    expect(t.states.at(-1)).toBe('live')
  })

  test('a still page (no frame after the first) is not stalled; a navigation makes one due', async () => {
    const t = setup()
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    t.push(frame(1))
    await t.settle()
    expect(t.timers.size).toBe(0)
    t.stream.expectFrame()
    expect(t.timers.size).toBe(1)
    t.push(frame(2))
    await t.settle()
    expect(t.timers.size).toBe(0)
  })

  test('after a reconnect the stream starts again, noted with its reason', async () => {
    const crumbs = recordCrumbs()
    const t = setup()
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    t.push(frame(1))
    await t.settle()
    t.calls.length = 0
    t.reconnect()
    await t.settle()
    expect(t.calls).toEqual(['unwatch b1', 'watch b1 1280x800'])
    expect(crumbs).toEqual([{ message: 'browser_stream_restart', data: { reason: 'reconnect' } }])
    expect(t.states.at(-1)).toBe('restarting')
  })

  test('what fails because the connection is away says that it connects again, without Retry, and the picture comes back with it', async () => {
    let isAway = false
    const s = setup({ watch: async () => { if (isAway) throw new Error('The connection was lost') } })
    s.stream.show({ maxWidth: 800, maxHeight: 600 })
    await s.settle()
    s.push(frame(1))
    isAway = true
    // the offline banner takes some of the height
    s.stream.resize({ maxWidth: 800, maxHeight: 547 })
    await s.settle()
    expect(s.states.at(-1)).toBe('failed')
    const failed: LiveStreamState = { kind: 'failed', message: 'The connection was lost' }
    expect([shownState(failed, true), shownState(failed, false)]).toEqual(['restarting', 'failed'])
    isAway = false
    s.reconnect()
    await s.settle()
    s.push(frame(2))
    expect(s.states.slice(-2)).toEqual(['restarting', 'live'])
  })

  test('only what the connection explains is told by it', () => {
    const kinds = ['live', 'stalled', 'starting', 'withheld', 'closed', 'too-many', 'hidden', 'restarting'] as const
    expect(kinds.map(kind => shownState({ kind }, true))).toEqual(['restarting', 'restarting', 'starting', 'withheld', 'closed', 'too-many', 'hidden', 'restarting'])
    expect(kinds.map(kind => shownState({ kind }, false))).toEqual([...kinds])
  })
})

describe('another member signs in', () => {
  test('the picture is cleared, nothing counts as stalled, and the frame after the hand-back is drawn', async () => {
    const t = setup()
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    t.push(frame(1))
    await t.settle()
    t.stream.setWithheld(true)
    expect(t.cleared).toBe(1)
    expect(t.states.at(-1)).toBe('withheld')
    t.stream.expectFrame()
    expect(t.timers.size).toBe(0)
    t.stream.setWithheld(false)
    expect(t.states.at(-1)).toBe('starting')
    expect(t.timers.size).toBe(1)
    t.push(frame(2))
    await t.settle()
    expect(t.drawn).toEqual([1, 2])
    expect(t.states.at(-1)).toBe('live')
  })

  test('a frame that comes before the hand-back\'s state is acknowledged, and drawn only once the hand-back arrives', async () => {
    const t = setup()
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    t.stream.setWithheld(true)
    t.push(frame(5))
    await t.settle()
    expect(t.drawn).toEqual([])
    expect(t.calls).toContain('ack b1 5')
    expect(t.states.at(-1)).toBe('withheld')
    t.stream.setWithheld(false)
    await t.settle()
    expect(t.drawn).toEqual([5])
    expect(t.states.at(-1)).toBe('live')
    expect(t.timers.size).toBe(0)
  })

  test('a held frame is dropped when the next sign-in starts', async () => {
    const t = setup()
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    t.stream.setWithheld(true)
    t.push(frame(5))
    await t.settle()
    t.stream.setWithheld(false)
    t.stream.setWithheld(true)
    t.stream.setWithheld(false)
    await t.settle()
    expect(t.drawn).toEqual([5])
    expect(t.states.at(-1)).toBe('starting')
  })
})

describe('refused watches', () => {
  test.each([
    [BROWSER_LIVE_VIEW_MESSAGES.tooManyWatchers, 'too-many'],
    [BROWSER_LIVE_VIEW_MESSAGES.closed, 'closed'],
    ['Not connected', 'failed'],
  ] as const)('%j is %s', async (message, kind) => {
    const t = setup({ watch: async () => { throw new Error(message) } })
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    expect(t.states).toEqual(['starting', kind])
    expect(t.timers.size).toBe(0)
  })

  test('Retry after too many watchers watches again', async () => {
    let refuse = true
    const t = setup({ watch: async () => { if (refuse) throw new Error(BROWSER_LIVE_VIEW_MESSAGES.tooManyWatchers) } })
    t.stream.show({ maxWidth: 1280, maxHeight: 800 })
    await t.settle()
    refuse = false
    t.stream.retry()
    await t.settle()
    t.push(frame(1))
    await t.settle()
    expect(t.states).toEqual(['starting', 'too-many', 'starting', 'live'])
  })
})
