/**
 * WEB-08: a workspace viewer's terminal reads RUN-07's `getOutput` every second (a viewer may not open, type into or
 * restart a terminal, and gets no live output): the screen is drawn afresh only when the text changed, a terminal
 * nobody opened says so, a failed read is told and the next one comes, and nothing is ever sent.
 */
import { describe, expect, test } from 'bun:test'
import type { TerminalOutput } from '../../../../shared/types'
import { TERMINAL_WATCH_INTERVAL_MS, TERMINAL_WATCH_MAX_LINES, screenText, watchTerminalOutput, type TerminalWatchState } from '../terminal-watch'

const output = (text: string, over: Partial<TerminalOutput> = {}): TerminalOutput => ({
  terminalId: 's1',
  name: 'Terminal',
  sessionId: 's1',
  cwd: '/workspace/repo',
  shell: '/bin/bash',
  running: true,
  exitCode: null,
  text,
  lineCount: text.split('\n').length,
  truncated: false,
  ...over,
})

function setup(answers: Array<TerminalOutput | null | Error>) {
  const timers = new Map<number, () => void>()
  let next = 1
  const reads: Array<{ id: string; maxLines?: number }> = []
  const screen: string[] = []
  const states: TerminalWatchState[] = []
  const failures: unknown[] = []
  let index = 0
  const watch = watchTerminalOutput({
    api: {
      getOutput: async (id, options) => {
        reads.push({ id, maxLines: options?.maxLines })
        const answer = answers[Math.min(index++, answers.length - 1)]
        if (answer instanceof Error) throw answer
        return answer ?? null
      },
    },
    terminalId: 's1',
    screen: { reset: () => { screen.push('<reset>') }, write: (data) => { screen.push(data) } },
    onState: (state) => { states.push(state) },
    onFailed: (error) => { failures.push(error) },
    setTimeout: (fn, ms) => { expect(ms).toBe(TERMINAL_WATCH_INTERVAL_MS); const id = next++; timers.set(id, fn); return id },
    clearTimeout: (id) => { timers.delete(id as number) },
  })
  const settle = () => new Promise(resolve => setTimeout(resolve, 0))
  /** Runs the one pending read timer, then lets its read finish */
  const tick = async () => {
    const [id, fn] = [...timers.entries()][0] ?? []
    if (id === undefined || !fn) throw new Error('no read is due')
    timers.delete(id)
    fn()
    await settle()
  }
  return { watch, reads, screen, states, failures, timers, settle, tick }
}

describe('a viewer\'s terminal', () => {
  test('reads the output at once and every second; draws it only when it changed, each line from the left', async () => {
    const t = setup([output('$ ls\nREADME.md'), output('$ ls\nREADME.md'), output('$ ls\nREADME.md\n$ echo hi\nhi')])
    await t.settle()
    expect(t.reads).toEqual([{ id: 's1', maxLines: TERMINAL_WATCH_MAX_LINES }])
    expect(t.screen).toEqual(['<reset>', '$ ls\r\nREADME.md'])
    expect(t.states).toEqual([{ open: true, running: true, exitCode: null, cwd: '/workspace/repo', shell: '/bin/bash' }])
    await t.tick()
    expect(t.screen).toHaveLength(2)
    await t.tick()
    expect(t.screen.slice(2)).toEqual(['<reset>', '$ ls\r\nREADME.md\r\n$ echo hi\r\nhi'])
    // The state did not change: said once
    expect(t.states).toHaveLength(1)
    expect(t.reads).toHaveLength(3)
  })

  test('a panel that changed its width draws the same text again, without another read', async () => {
    const t = setup([output('$ ls'), null])
    t.watch.redraw()
    expect(t.screen).toEqual([])
    await t.settle()
    t.watch.redraw()
    expect(t.screen).toEqual(['<reset>', '$ ls', '<reset>', '$ ls'])
    expect(t.reads).toHaveLength(1)
    // Nothing once the terminal is gone, or the panel
    await t.tick()
    t.watch.redraw()
    t.watch.dispose()
    t.watch.redraw()
    expect(t.screen).toHaveLength(5)
  })

  test('one read at a time: the next is due only once the last answered', async () => {
    const t = setup([output('a')])
    expect(t.timers.size).toBe(0)
    await t.settle()
    expect(t.timers.size).toBe(1)
  })

  test('a terminal nobody opened says so and clears what was shown; it shows once someone opens it', async () => {
    const t = setup([output('x'), null, null, output('y', { running: false, exitCode: 0 })])
    await t.settle()
    await t.tick()
    expect(t.states.at(-1)).toEqual({ open: false })
    expect(t.screen).toEqual(['<reset>', 'x', '<reset>'])
    await t.tick()
    expect(t.states).toHaveLength(2)
    await t.tick()
    expect(t.states.at(-1)).toEqual({ open: true, running: false, exitCode: 0, cwd: '/workspace/repo', shell: '/bin/bash' })
    expect(t.screen.slice(3)).toEqual(['<reset>', 'y'])
  })

  test('a failed read is told and the next one comes; the screen keeps what it showed', async () => {
    const t = setup([output('kept'), new Error('Connection lost'), output('kept')])
    await t.settle()
    await t.tick()
    expect(t.failures).toHaveLength(1)
    expect(t.timers.size).toBe(1)
    await t.tick()
    expect(t.screen).toEqual(['<reset>', 'kept'])
  })

  test('dispose stops reading; an answer after it draws nothing', async () => {
    const t = setup([output('late')])
    t.watch.dispose()
    await t.settle()
    expect(t.screen).toEqual([])
    expect(t.timers.size).toBe(0)
  })

  test('screenText starts each line at the left edge', () => {
    expect(screenText('a\nb\r\nc')).toBe('a\r\nb\r\nc')
  })
})
