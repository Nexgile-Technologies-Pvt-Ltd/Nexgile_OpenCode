import { describe, expect, test } from 'bun:test'
import { EarlyAnswer } from '../early'

describe('what a project has of the company map, asked when its page opens', () => {
  test('the first who wants it gets it, and the next asks for itself', async () => {
    const early = new EarlyAnswer<{ version: number }>()
    expect(await early.take(3)).toBeNull()
    early.ask(async () => ({ version: 3 }))
    expect(await Promise.all([early.take(3), early.take(3)])).toEqual([{ version: 3 }, null])
  })

  test('one about another version, and one that failed, are none', async () => {
    const early = new EarlyAnswer<{ version: number }>()
    early.ask(async () => ({ version: 4 }))
    expect(await early.take(5)).toBeNull()
    early.ask(async () => { throw new Error('the line is gone') })
    expect(await early.take(5)).toBeNull()
  })

  test('who leaves the page stops it; the page that came next keeps its own', async () => {
    const early = new EarlyAnswer<{ version: number }>()
    let first: AbortSignal | undefined
    const stop = early.ask(async (signal) => { first = signal; return { version: 1 } })
    early.ask(async () => ({ version: 2 }))
    stop()
    expect(first!.aborted).toBe(true)
    expect(await early.take(2)).toEqual({ version: 2 })
  })
})
