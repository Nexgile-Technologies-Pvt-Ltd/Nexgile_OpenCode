import { describe, expect, test } from 'bun:test'
import { countOne, inParts, MINUTE, noMinutes, upTo } from '../minutes.ts'

const T = Date.UTC(2026, 11, 28, 10, 30, 20)
const sum = (counts: readonly number[]) => counts.reduce((a, b) => a + b, 0)

describe('how often an alarm came in the last hour', () => {
  test('counts in the minute it came, and the minutes move on', () => {
    let m = countOne(countOne(noMinutes(T), T), T + 30_000) // 10:30:20 and 10:30:50
    expect([m.counts.length, m.counts.at(-1)]).toEqual([60, 2])
    m = countOne(m, T + 3 * MINUTE)
    expect(m.counts.slice(-4)).toEqual([2, 0, 0, 1])
    expect(m.to).toBe(Date.UTC(2026, 11, 28, 10, 33))
  })
  test('what is older than an hour falls out', () => {
    const m = countOne(noMinutes(T), T)
    expect(sum(upTo(m, T + 59 * MINUTE).counts)).toBe(1)
    expect(sum(upTo(m, T + 60 * MINUTE).counts)).toBe(0)
    expect(upTo(m, T + 400 * 24 * 60 * MINUTE).counts).toHaveLength(60)
  })
  test('a clock that went back counts in the newest minute', () => {
    const m = countOne(countOne(noMinutes(T), T), T - 10 * MINUTE)
    expect([m.counts.at(-1), m.to]).toEqual([2, Date.UTC(2026, 11, 28, 10, 30)])
  })
  test('twelve parts of five minutes hold every one', () => {
    let m = noMinutes(T)
    for (let i = 0; i < 60; i++) m = countOne(m, T + i * MINUTE)
    expect(inParts(m, T + 59 * MINUTE, 12)).toEqual(Array(12).fill(5))
    expect(inParts(m, T + 64 * MINUTE, 12)).toEqual([...Array(11).fill(5), 0])
  })
})
