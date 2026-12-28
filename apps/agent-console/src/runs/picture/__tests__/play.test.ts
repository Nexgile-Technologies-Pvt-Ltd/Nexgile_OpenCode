/** Going through a run: which events are a step forward, and when each of them comes while it plays. */
import { describe, expect, test } from 'bun:test'
import { eventAt, isStep, LONGEST_MS, nextStep, scheduleOf } from '../play.ts'
import { record } from './told.ts'

const events = record({ steps: [{ key: 'read', kind: 'agent', ms: 900, calls: ['model-a', 'model-a'] }, { key: 'book', kind: 'action', asks: 'finance' }] })
const types = events.map(({ event }) => event.type)

test('one press goes to the next event at which something changes on the picture, and stays at both ends', () => {
  const way: string[] = []
  for (let at: number | null = 0; at !== null; at = nextStep(events, at, 1)) way.push(types[at]!)
  expect(way).toEqual(['run.started', 'step.started', 'step.finished', 'step.started', 'approval.asked', 'approval.decided', 'step.finished', 'run.finished'])
  const back: string[] = []
  for (let at: number | null = events.length - 1; at !== null; at = nextStep(events, at, -1)) back.push(types[at]!)
  expect(back).toEqual([...way].reverse())
})

describe('while it plays', () => {
  const schedule = scheduleOf(events)

  test('nothing comes before the one before it, no wait is longer than two seconds, and each step can be seen', () => {
    expect(schedule).toHaveLength(events.length)
    for (let at = 1; at < events.length; at++) {
      const wait = schedule[at]! - schedule[at - 1]!
      expect(wait).toBeGreaterThanOrEqual(isStep(events[at]!) ? 350 : 0)
      expect(wait).toBeLessThanOrEqual(LONGEST_MS)
    }
    // the person needed a minute
    const decided = types.indexOf('approval.decided')
    expect(schedule[decided]! - schedule[decided - 1]!).toBe(LONGEST_MS)
  })

  test('after some time it is at the last event that has come', () => {
    for (const [at, ms] of schedule.entries()) if (ms !== schedule[at + 1]) expect(eventAt(schedule, ms)).toBe(at)
    expect(eventAt(schedule, -5)).toBe(0)
    expect(eventAt(schedule, 1e9)).toBe(events.length - 1)
    expect(eventAt([], 10)).toBe(0)
  })

  test('two events with times in the wrong order do not go back', () => {
    const [first, second] = events
    expect(scheduleOf([{ ...first!, at: second!.at }, { ...second!, at: '2020-01-01T00:00:00Z' }])[1]).toBe(350)
  })
})
