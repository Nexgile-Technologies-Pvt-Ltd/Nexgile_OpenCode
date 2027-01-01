import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'
import { AGAIN_AFTER_MS, readUntilAnswered } from '../read-until-answered'

/** What is waiting for an answer has it. */
const answers = async () => { for (let at = 0; at < 5; at++) await Promise.resolve() }

describe('readUntilAnswered', () => {
  beforeEach(() => { jest.useFakeTimers() })
  afterEach(() => { jest.useRealTimers() })

  test('takes the answer, and asks no more', async () => {
    let asked = 0
    const taken: string[] = []
    readUntilAnswered(async () => { asked++; return 'machines' }, (answer) => taken.push(answer))
    await answers()
    jest.advanceTimersByTime(60_000)
    await answers()
    expect([asked, taken]).toEqual([1, ['machines']])
  })

  test('asks again after a lost answer, later each time, says it once, and takes the one that comes', async () => {
    let asked = 0
    const taken: string[] = []
    const failed: unknown[] = []
    readUntilAnswered(async () => { if (++asked < 6) throw new Error('connection lost'); return 'machines' }, (answer) => taken.push(answer), (error) => failed.push(error))
    await answers()
    for (const ms of [...AGAIN_AFTER_MS, 10_000, 10_000]) {
      const before = asked
      jest.advanceTimersByTime(ms - 1)
      await answers()
      expect(asked).toBe(before)
      jest.advanceTimersByTime(1)
      await answers()
      expect(asked).toBe(before + 1)
    }
    expect(taken).toEqual(['machines'])
    expect(failed).toHaveLength(1)
  })

  test('ends with the page: no answer is taken, and nothing is asked', async () => {
    let asked = 0
    const taken: string[] = []
    const late = readUntilAnswered(async () => 'late', (answer) => taken.push(answer))
    late()
    const lost = readUntilAnswered(async () => { asked++; throw new Error('connection lost') }, (answer: string) => taken.push(answer))
    await answers()
    lost()
    jest.advanceTimersByTime(60_000)
    await answers()
    expect([asked, taken]).toEqual([1, []])
  })
})
