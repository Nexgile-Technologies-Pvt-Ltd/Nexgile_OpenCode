import { describe, expect, test } from 'bun:test'
import { inTurn } from '../in-turn'

const tick = (ms = 5) => new Promise<void>((done) => setTimeout(done, ms))

/** Readings that end when the test says so. */
function readings() {
  const open: Array<{ end(): void; fail(why: Error): void }> = []
  let begun = 0
  return {
    read: () => new Promise<void>((end, fail) => {
      begun++
      open.push({ end, fail })
    }),
    begun: () => begun,
    end: (n: number) => open[n]!.end(),
    fail: (n: number) => open[n]!.fail(new Error('gone')),
  }
}

describe('one reading at a time', () => {
  test('who asks in the same moment shares one, also from timers that end right after each other', async () => {
    const r = readings()
    const ask = inTurn(r.read)
    const told: string[] = []
    void ask().then(() => told.push('a'))
    void ask().then(() => told.push('b'))
    for (const name of ['c', 'd']) setTimeout(() => void ask().then(() => told.push(name)), 0)
    await tick()
    expect(r.begun()).toBeLessThanOrEqual(2)
    r.end(0)
    await tick()
    if (r.begun() === 2) r.end(1)
    await tick()
    expect(told.sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  test('who asks a few steps of the same work later still shares it', async () => {
    const r = readings()
    const ask = inTurn(r.read)
    void ask()
    for (let n = 0; n < 5; n++) await Promise.resolve()
    void ask()
    await tick()
    expect(r.begun()).toBe(1)
    r.end(0)
    await tick()
    expect(r.begun()).toBe(1)
  })

  test('who asks while one is under way gets the one after it, together, and never the answer of before', async () => {
    const r = readings()
    const ask = inTurn(r.read)
    const told: string[] = []
    void ask().then(() => told.push('first'))
    await tick()
    void ask().then(() => told.push('second'))
    void ask().then(() => told.push('third'))
    await tick()
    expect({ begun: r.begun(), told }).toEqual({ begun: 1, told: [] })
    r.end(0)
    await tick()
    expect({ begun: r.begun(), told }).toEqual({ begun: 2, told: ['first'] })
    r.end(1)
    await tick()
    expect({ begun: r.begun(), told }).toEqual({ begun: 2, told: ['first', 'second', 'third'] })
    // and it is quiet: the next one begins at once
    void ask()
    await tick()
    expect(r.begun()).toBe(3)
  })

  test('one that does not come back holds nobody up for long', async () => {
    const r = readings()
    const ask = inTurn(r.read, 200)
    void ask()
    await tick()
    let told = false
    void ask().then(() => { told = true })
    await tick()
    expect(r.begun()).toBe(1)
    await tick(300)
    expect(r.begun()).toBe(2)
    r.end(1)
    await tick()
    expect(told).toBe(true)
  })

  test('one that comes back late does not let two go beside the one that is under way now', async () => {
    const r = readings()
    const ask = inTurn(r.read, 200)
    void ask()
    await tick()
    void ask()
    await tick(300)
    expect(r.begun()).toBe(2)
    r.end(0)
    await tick()
    void ask()
    await tick()
    expect(r.begun()).toBe(2)
    r.end(1)
    await tick()
    expect(r.begun()).toBe(3)
  })

  test('one that fails tells who asked, and the next one goes on', async () => {
    const r = readings()
    const ask = inTurn(r.read)
    const first = ask().catch((error: Error) => error.message)
    await tick()
    const second = ask().then(() => 'read')
    r.fail(0)
    expect(await first).toBe('gone')
    await tick()
    r.end(1)
    expect(await second).toBe('read')
  })
})
