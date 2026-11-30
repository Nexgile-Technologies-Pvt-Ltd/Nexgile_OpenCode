/**
 * WEB-11's condition waits: `holds` fails at the first change and passes a value that stays,
 * `steady` returns a value once it settles, and `stableScreenshot` returns once two screenshots
 * match.
 */
import { describe, expect, it } from 'bun:test'
import { holds, stableScreenshot, steady } from '../waits.ts'

describe('holds', () => {
  it('passes a value that stays the same for the window, read more than once', async () => {
    let reads = 0
    const start = Date.now()
    await holds(() => { reads++; return { count: 1 } }, { count: 1 }, 200)
    expect(Date.now() - start).toBeGreaterThanOrEqual(195)
    expect(reads).toBeGreaterThanOrEqual(2)
  })

  it('fails at the first change, naming the value and when', async () => {
    const start = Date.now()
    let value = 0
    setTimeout(() => { value = 1 }, 60)
    const error = await holds(async () => value, 0, 2_000, 'the notification count').catch((e: Error) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/^the notification count became 1 after \d+ ms; it had to stay 0 for 2000 ms$/)
    expect(Date.now() - start).toBeLessThan(1_000)
  })

  it('fails at once when the value is wrong to begin with, and with a window of 0 reads once', async () => {
    await expect(holds(() => 'b', 'a', 1_000)).rejects.toThrow('the value became "b" after')
    let reads = 0
    await holds(() => { reads++; return null }, null, 0)
    expect(reads).toBe(1)
  })
})

describe('steady', () => {
  it('returns the value once it stops changing', async () => {
    let n = 0
    const timer = setInterval(() => { if (n < 3) n++ }, 30)
    try {
      const start = Date.now()
      expect(await steady(() => n, 150)).toBe(3)
      expect(Date.now() - start).toBeGreaterThanOrEqual(150)
    } finally {
      clearInterval(timer)
    }
  })

  it('throws naming the last value when it never settles', async () => {
    let n = 0
    const timer = setInterval(() => { n++ }, 20)
    try {
      await expect(steady(() => n, 200, { timeout: 300, what: 'the frame count' })).rejects.toThrow(/^the frame count did not stay the same for 200 ms within 300 ms \(last \d+\)$/)
    } finally {
      clearInterval(timer)
    }
  })
})

describe('stableScreenshot', () => {
  it('returns the first screenshot that matches the one before it', async () => {
    const shots = ['a', 'b', 'c', 'c', 'd'].map(s => Buffer.from(s))
    let i = 0
    const shot = await stableScreenshot({ screenshot: async () => shots[Math.min(i++, shots.length - 1)]! })
    expect(shot.toString()).toBe('c')
    expect(i).toBe(4)
  })

  it('throws when the target keeps changing', async () => {
    let i = 0
    await expect(stableScreenshot({ screenshot: async () => { await new Promise(r => setTimeout(r, 10)); return Buffer.from(String(i++)) } }, { timeout: 100, what: 'the frame' })).rejects.toThrow('the frame kept changing for 100 ms')
  })
})
