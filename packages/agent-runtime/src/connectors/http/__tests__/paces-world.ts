/** What a system sees that knows us by our address on the internet: when each call began and when it was over (APP-3). */
import { expect } from 'bun:test'
import { CallFailure } from '../../failure.ts'
import { type PaceBook, type SharedPace, SharedPaces } from '../paces.ts'

export interface Seen {
  begun: number
  over: number
}

/** Each book is a copy of the program. All of them ask at the same moment, turn about. */
export async function asked(books: readonly PaceBook[], pace: SharedPace, times: number, { lastsMs = 5, mayWaitMs = 60_000 } = {}): Promise<{ seen: Seen[]; refused: CallFailure[] }> {
  const programs = books.map((book) => new SharedPaces(book))
  const seen: Seen[] = []
  const refused: CallFailure[] = []
  await Promise.all(Array.from({ length: times }, async (_, n) => {
    try {
      const end = await programs[n % programs.length]!.enter(pace, 'the system "arxiv"', { signal: new AbortController().signal, mayWaitMs })
      const begun = performance.now()
      await Bun.sleep(lastsMs)
      seen.push({ begun, over: performance.now() })
      await end()
    } catch (error) {
      if (!(error instanceof CallFailure)) throw error
      refused.push(error)
    }
  }))
  return { seen: seen.sort((a, b) => a.begun - b.begun), refused }
}

/** The shortest time between the end of one call and the beginning of the next. Below zero: two were open at once. */
export const leastPause = (seen: readonly Seen[]): number => Math.min(...seen.slice(1).map(({ begun }, before) => begun - seen[before]!.over))

export async function inOneLine(books: readonly PaceBook[], of: string): Promise<void> {
  const { seen, refused } = await asked(books, { of, everyMs: 60 }, 12)
  expect([seen.length, refused.length]).toEqual([12, 0])
  expect(leastPause(seen)).toBeGreaterThanOrEqual(60)
}

export async function saysWhy(books: readonly PaceBook[], of: string): Promise<void> {
  const { seen, refused } = await asked(books, { of, everyMs: 400 }, 4, { mayWaitMs: 300 })
  expect([seen.length, refused.length]).toEqual([1, 3])
  for (const { kind, code, message } of refused) {
    expect([kind, code]).toEqual(['not_sent', 'too_many_calls'])
    expect(message).toBe('The system "arxiv" was not called: it takes one call at a time from all areas of this Runtime together, and wants 400 milliseconds between two of them. Its turn did not come within 300 milliseconds.')
  }
}

/** For tests of everything else: nobody waits, and nothing is counted. */
export const NO_PAUSES: PaceBook = { begin: async () => null, end: async () => {}, count: async () => null }
