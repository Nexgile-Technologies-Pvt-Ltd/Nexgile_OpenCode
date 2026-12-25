import { ManualClock } from '@nexgile/agent-runtime/testing'
import { expect, test } from 'bun:test'
import { ReplayClock } from '../clock.ts'

const iso = (clock: ReplayClock) => clock.now().toISOString()

test('begins an hour before the recording, goes on as the clock of the machine, and never back', async () => {
  const machine = new ManualClock(new Date('2027-06-01T12:00:00.000Z'))
  const clock = new ReplayClock(new Date('2026-03-02T10:00:00.000Z'), machine)
  expect(iso(clock)).toBe('2026-03-02T09:00:00.000Z')
  clock.goOnTo(new Date('2026-03-02T10:00:00.000Z'))
  expect(iso(clock)).toBe('2026-03-02T10:00:00.000Z')
  await machine.advance(90_000)
  expect(iso(clock)).toBe('2026-03-02T10:01:30.000Z')
  // the same run once more
  clock.goOnTo(new Date('2026-03-02T10:00:00.000Z'))
  expect(iso(clock)).toBe('2026-03-02T10:01:30.000Z')
  clock.goOnTo(new Date('2026-03-04T10:00:00.000Z'))
  expect(iso(clock)).toBe('2026-03-04T10:00:00.000Z')

  let isOver = false
  const waiting = clock.waitUntil(new Date('2026-03-04T10:00:05.000Z')).then(() => (isOver = true))
  await machine.advance(4_000)
  await Bun.sleep(5)
  expect(isOver).toBe(false)
  await machine.advance(1_000)
  await waiting
  const stopped = new AbortController()
  const never = clock.waitUntil(new Date('2026-04-01T00:00:00.000Z'), stopped.signal)
  stopped.abort(new Error('over'))
  await expect(never).rejects.toThrow('over')
})
