import { afterEach, describe, expect, test } from 'bun:test'
import { whenIdle } from '../when-idle'

const before = Object.getOwnPropertyDescriptor(globalThis, 'window')
afterEach(() => {
  if (before) Object.defineProperty(globalThis, 'window', before)
  else Reflect.deleteProperty(globalThis, 'window')
})

/** A browser that has time when `rest` is called, and can say so. */
function browser() {
  const waiting = new Map<number, () => void>()
  let last = 0
  const window = {
    requestIdleCallback: (step: () => void, { timeout }: { timeout: number }) => {
      expect(timeout).toBe(2_000)
      waiting.set(++last, step)
      return last
    },
    cancelIdleCallback: (idle: number) => void waiting.delete(idle),
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: window })
  const rest = () => {
    const [idle, step] = [...waiting][0]!
    waiting.delete(idle)
    step()
  }
  return { waiting, rest }
}

describe('what waits until the browser has time', () => {
  test('one step after the other, each in a moment of its own', () => {
    const { waiting, rest } = browser()
    const done: string[] = []
    whenIdle([() => done.push('read'), () => done.push('draw')])
    expect([done, waiting.size]).toEqual([[], 1])
    rest()
    expect([done, waiting.size]).toEqual([['read'], 1])
    rest()
    expect([done, waiting.size]).toEqual([['read', 'draw'], 0])
  })
  test('called off before the first step and between two', () => {
    const { waiting, rest } = browser()
    const done: string[] = []
    whenIdle([() => done.push('never')])()
    expect(waiting.size).toBe(0)
    const callOff = whenIdle([() => done.push('read'), () => done.push('draw')])
    rest()
    callOff()
    expect([done, waiting.size]).toEqual([['read'], 0])
  })
  test('a step that fails does not keep the next one from its turn', () => {
    const { rest } = browser()
    const done: string[] = []
    whenIdle([() => { throw new Error('cannot be read') }, () => done.push('draw')])
    expect(rest).toThrow('cannot be read')
    rest()
    expect(done).toEqual(['draw'])
  })
  test('soon where the browser cannot say that it has time', async () => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {} })
    const done: string[] = []
    const callOff = whenIdle([() => done.push('read'), () => done.push('draw')])
    expect(done).toEqual([])
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(done).toEqual(['read'])
    callOff()
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(done).toEqual(['read'])
  })
})
