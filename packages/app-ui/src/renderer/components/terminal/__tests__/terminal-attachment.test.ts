/**
 * WEB-08: the terminal view opens its terminal again once the output pauses after the runner dropped some over its
 * rate cap (RUN-07's notice), and notes each reopen as a `terminal_reattach` breadcrumb with its reason only.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { droppedOutputNotice } from '@nexgile/server-core/terminal/terminal-manager'
import { setWorkspaceBreadcrumbSink, type WorkspaceBreadcrumb } from '../../../../shared/workspace-breadcrumbs'
import type { TerminalInfo } from '../../../../shared/types'
import { DROPPED_OUTPUT_NOTICE, REOPEN_AFTER_DROP_QUIET_MS, attachTerminal } from '../terminal-attachment'

function info(buffer: string): TerminalInfo {
  return { terminalId: 't1', running: true, exitCode: null, cwd: '/w', shell: 'bash', buffer } as unknown as TerminalInfo
}

function setup(buffers: string[]) {
  const opens: number[] = []
  const written: string[] = []
  let resets = 0
  let dataListener: ((id: string, data: string) => void) | null = null
  let reconnected: (() => void) | null = null
  const timers = new Map<number, { callback: () => void; ms: number }>()
  let nextTimer = 1
  const attached: Array<{ again: boolean }> = []
  const attachment = attachTerminal({
    api: {
      open: async () => { opens.push(opens.length); return info(buffers[Math.min(opens.length - 1, buffers.length - 1)]!) },
      restart: async () => info(''),
      onData: (callback) => { dataListener = callback; return () => { dataListener = null } },
      onExit: () => () => {},
    },
    terminalId: 't1',
    screen: { reset: () => { resets++; written.length = 0 }, write: data => { written.push(data) }, size: () => ({ cols: 80, rows: 24 }) },
    events: { attached: (_info, how) => { attached.push(how) }, failed: () => {}, exited: () => {} },
    onReconnected: (callback) => { reconnected = callback; return () => { reconnected = null } },
    setTimer: (callback, ms) => { const id = nextTimer++; timers.set(id, { callback, ms }); return id },
    clearTimer: (id) => { timers.delete(id as number) },
  })
  const settle = () => new Promise(resolve => setTimeout(resolve, 0))
  return {
    attachment,
    opens,
    written,
    attached,
    get resets() { return resets },
    timers,
    send: (data: string, id = 't1') => dataListener?.(id, data),
    reconnect: () => reconnected?.(),
    /** Runs the timers now set (the output paused for that long) */
    fire: () => { const pending = [...timers.values()]; timers.clear(); for (const timer of pending) timer.callback() },
    settle,
  }
}

let removeSink: (() => void) | null = null
afterEach(() => {
  removeSink?.()
  removeSink = null
})

function recordCrumbs(): WorkspaceBreadcrumb[] {
  const crumbs: WorkspaceBreadcrumb[] = []
  removeSink = setWorkspaceBreadcrumbSink(crumb => { crumbs.push(crumb) })
  return crumbs
}

describe('the dropped-output notice', () => {
  test.each([1, 999, 500_000, 1_200_000, 54_321_000])('the runner\'s notice for %d bytes is recognised', (bytes) => {
    expect(DROPPED_OUTPUT_NOTICE.test(droppedOutputNotice(bytes))).toBe(true)
  })
  test.each(['138458\r\n138459\r\n', 'output not shown', '[some text] of output not shown: ', ''])('%j is not', (data) => {
    expect(DROPPED_OUTPUT_NOTICE.test(data)).toBe(false)
  })
})

describe('reopening after dropped output', () => {
  test('once the output pauses after a notice, the terminal is opened again and its screen replaced', async () => {
    const crumbs = recordCrumbs()
    const t = setup(['$ ', '199998\r\n199999\r\n200000\r\n$ '])
    await t.settle()
    expect(t.opens.length).toBe(1)
    t.send('1\r\n2\r\n')
    expect(t.timers.size).toBe(0)
    t.send(droppedOutputNotice(492_000))
    expect([...t.timers.values()].map(timer => timer.ms)).toEqual([REOPEN_AFTER_DROP_QUIET_MS])
    t.fire()
    await t.settle()
    expect(t.opens.length).toBe(2)
    expect(t.written).toEqual(['199998\r\n199999\r\n200000\r\n$ '])
    expect(t.attached).toEqual([{ again: false }, { again: true }])
    expect(crumbs).toEqual([{ message: 'terminal_reattach', data: { reason: 'dropped-output' } }])
  })

  test('output after the notice restarts the wait; a stream that never pauses is not reopened', async () => {
    const t = setup(['$ '])
    await t.settle()
    t.send(droppedOutputNotice(1_200_000))
    for (let second = 0; second < 5; second++) {
      t.send('y\r\n'.repeat(1000))
      t.send(droppedOutputNotice(800_000))
      expect(t.timers.size).toBe(1)
    }
    expect(t.opens.length).toBe(1)
    t.fire()
    await t.settle()
    expect(t.opens.length).toBe(2)
  })

  test('output while the reopen is on its way is in its answer, and is not shown twice', async () => {
    const t = setup(['$ ', 'a\r\nb\r\n$ '])
    await t.settle()
    t.send(droppedOutputNotice(10_000))
    t.fire()
    // The reopen is on its way: output now is dropped (the answer's copy of the screen has it)
    t.send('b\r\n')
    await t.settle()
    expect(t.written).toEqual(['a\r\nb\r\n$ '])
  })

  test('a reconnect is noted with its own reason; other terminals\' notices change nothing', async () => {
    const crumbs = recordCrumbs()
    const t = setup(['$ '])
    await t.settle()
    t.send(droppedOutputNotice(10_000), 'other')
    expect(t.timers.size).toBe(0)
    t.reconnect()
    await t.settle()
    expect(t.opens.length).toBe(2)
    expect(crumbs).toEqual([{ message: 'terminal_reattach', data: { reason: 'reconnect' } }])
  })

  test('a notice before the first open is answered changes nothing, and dispose cancels a waiting reopen', async () => {
    const t = setup(['$ '])
    t.send(droppedOutputNotice(10_000))
    expect(t.timers.size).toBe(0)
    await t.settle()
    t.send(droppedOutputNotice(10_000))
    expect(t.timers.size).toBe(1)
    t.attachment.dispose()
    expect(t.timers.size).toBe(0)
    expect(t.opens.length).toBe(1)
  })

  test('without a sink (the desktop) a reopen notes nothing and still works', async () => {
    const t = setup(['$ ', 'x'])
    await t.settle()
    t.send(droppedOutputNotice(10_000))
    t.fire()
    await t.settle()
    expect(t.written).toEqual(['x'])
  })
})
