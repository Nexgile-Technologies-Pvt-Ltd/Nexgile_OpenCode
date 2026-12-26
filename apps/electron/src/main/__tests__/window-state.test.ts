/**
 * The windows that are open are remembered while the app runs, not only when it quits: a crash, a killed process or a
 * power cut never reaches `before-quit`, and the next start opened the chat of the last proper quit.
 */
import { afterAll, afterEach, describe, expect, it, mock } from 'bun:test'

const log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const actualLogger = { ...(await import('../logger')) }
mock.module('../logger', () => ({ ...actualLogger, mainLog: log, default: log }))
// Put the real module back for the files that run after this one in the same `bun test` (DSK-13)
afterAll(() => {
  mock.module('../logger', () => actualLogger)
})

const { keepWindowStateSaved } = await import('../window-state')
type WindowState = Parameters<Parameters<typeof keepWindowStateSaved>[1] & object>[0]

const windowAt = (route: string): WindowState => ({
  windows: [{ type: 'main', workspaceId: 'ws', bounds: { x: 0, y: 0, width: 800, height: 600 }, url: `file:///index.html?route=${route}` }],
})
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

let end: (() => void) | null = null
afterEach(() => {
  end?.()
  end = null
})

describe('keepWindowStateSaved', () => {
  it('writes the open windows when they changed, and only then', async () => {
    const saved: WindowState[] = []
    let now: WindowState | null = windowAt('chat-1')
    end = keepWindowStateSaved(() => now, state => { saved.push(state) }, 5)
    await sleep(60)
    expect(saved).toEqual([windowAt('chat-1')])

    now = windowAt('chat-2')
    await sleep(60)
    expect(saved).toEqual([windowAt('chat-1'), windowAt('chat-2')])
  })

  it('keeps the last windows when none is open or the app is closing', async () => {
    const saved: WindowState[] = []
    let now: WindowState | null = windowAt('chat-1')
    end = keepWindowStateSaved(() => now, state => { saved.push(state) }, 5)
    await sleep(40)
    now = { windows: [] }
    await sleep(40)
    now = null
    await sleep(40)
    expect(saved).toEqual([windowAt('chat-1')])
  })
})
