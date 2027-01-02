/** When somebody looks whether a letter came back (#2215, docs/agents/came-back.md). */
import { expect, test } from 'bun:test'
import { AGAIN_MS, lookAfterFailure, LOOKS_MS, nextLook } from '../looks.ts'

const sent = new Date('2027-01-04T09:00:00Z')
const after = (ms: number): Date => new Date(sent.getTime() + ms)
const HOUR = 3_600_000

test('soon at first and then seldom, and for the last time when mail systems have given up', () => {
  const all: string[] = []
  for (let now: Date | null = nextLook(sent, sent); now !== null; now = nextLook(sent, now)) all.push(now.toISOString())
  expect(all).toEqual(['2027-01-04T09:03:00.000Z', '2027-01-04T09:30:00.000Z', '2027-01-04T14:00:00.000Z', '2027-01-05T09:00:00.000Z', '2027-01-07T09:00:00.000Z', '2027-01-09T21:00:00.000Z'])
})

test('after a weekend without a program there is one look, and not one for each that was missed', () => {
  expect(nextLook(sent, after(50 * HOUR))).toEqual(after(72 * HOUR))
  expect(nextLook(sent, after(LOOKS_MS.at(-1)!))).toBeNull()
})

test('a system that is away is asked again soon, also after the last look, and not for ever', () => {
  expect(lookAfterFailure(sent, after(0), true)).toEqual(after(LOOKS_MS[0]))
  expect(lookAfterFailure(sent, after(4 * 60_000), true)).toEqual(after(4 * 60_000 + AGAIN_MS))
  expect(lookAfterFailure(sent, after(6 * 24 * HOUR), true)).toEqual(after(6 * 24 * HOUR + AGAIN_MS))
  expect(lookAfterFailure(sent, after(8 * 24 * HOUR), true)).toBeNull()
  // one that does not let us look is asked when its time has come, because somebody may have given us the right meanwhile
  expect(lookAfterFailure(sent, after(4 * 60_000), false)).toEqual(after(LOOKS_MS[1]))
  expect(lookAfterFailure(sent, after(6 * 24 * HOUR), false)).toBeNull()
})
