/** PGE-4: the same question again and again: never two at once, with time between two, and what was asked meanwhile is asked once more. */
import { describe, expect, test } from 'bun:test'
import { CallsApart } from '../calls-apart'

const GAP = 40
const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Counts its calls; each ends when `end` is called. */
function asker(gapMs = GAP) {
  const ends: Array<{ resolve(): void; reject(error: Error): void }> = []
  const calls = new CallsApart(() => new Promise<void>((resolve, reject) => ends.push({ resolve, reject })), gapMs)
  return { calls, started: () => ends.length, end: (i: number) => ends[i]!.resolve(), fail: (i: number) => ends[i]!.reject(new Error('no answer')) }
}

describe('calls that are apart', () => {
  test('the first is made at once; ten while it runs are one more, a while after its answer', async () => {
    const { calls, started, end } = asker()
    calls.ask()
    expect(started()).toBe(1)
    for (let i = 0; i < 10; i++) calls.ask()
    await after(GAP * 2)
    // it is not answered yet
    expect(started()).toBe(1)
    end(0)
    await after(GAP / 4)
    expect(started()).toBe(1)
    await after(GAP * 2)
    expect(started()).toBe(2)
    end(1)
    await after(GAP * 2)
    expect(started()).toBe(2)
  })

  test('asked soon after an answer it waits for the gap, once however often it is asked', async () => {
    const { calls, started, end } = asker()
    calls.ask()
    end(0)
    await after(0)
    calls.ask()
    calls.ask()
    expect(started()).toBe(1)
    await after(GAP * 2)
    expect(started()).toBe(2)
  })

  test('one that fails keeps nobody from asking again', async () => {
    const { calls, started, fail } = asker()
    calls.ask()
    calls.ask()
    fail(0)
    await after(GAP * 2)
    expect(started()).toBe(2)
  })

  test('stopped, nothing that waits is asked any more', async () => {
    const { calls, started, end } = asker()
    calls.ask()
    end(0)
    await after(0)
    calls.ask()
    calls.stop()
    await after(GAP * 2)
    expect(started()).toBe(1)
  })
})
