/** A reading after somebody else's change that found no server is made up for once there is one (`use-missed-reads.ts`). */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PlatformClient } from '@nexgile/platform-client'
import { noticingClient, onMissedReading } from '../../../shell/unread-answers'
import { MissedReads } from '../use-missed-reads'

function page() {
  let clock = 0
  let timers: { at: number; then: () => void }[] = []
  /** Who waits for a server that answers. */
  let asking: (() => void) | null = null
  const again: number[] = []
  const reads = new MissedReads({
    again: () => again.push(clock),
    answered: (then) => {
      asking = then
      return () => (asking = null)
    },
    after: (ms, then) => {
      const timer = { at: clock + ms, then }
      timers.push(timer)
      return () => (timers = timers.filter((one) => one !== timer))
    },
    now: () => clock,
  })
  return {
    reads,
    again,
    isAsking: () => asking !== null,
    waits: () => timers.map(({ at }) => at - clock),
    pass(ms: number) {
      clock += ms
      const due = timers.filter(({ at }) => at <= clock)
      timers = timers.filter(({ at }) => at > clock)
      for (const { then } of due) then()
    },
    answers() {
      const then = asking
      asking = null
      then?.()
    },
  }
}

describe('MissedReads', () => {
  test('several readings of one moment are made up for once, when the server answers', () => {
    const p = page()
    for (let i = 0; i < 3; i++) p.reads.missed(false)
    expect([p.isAsking(), p.waits(), p.again]).toEqual([true, [], []])
    p.pass(5_000)
    p.answers()
    expect([p.isAsking(), p.again]).toEqual([false, [5_000]])
  })

  test('what fails again and again is asked for less and less often, and after a quiet time at once again', () => {
    const p = page()
    const waits: number[] = []
    for (let i = 0; i < 7; i++) {
      p.reads.missed(false)
      const wait = p.waits()[0] ?? 0
      waits.push(wait)
      p.pass(wait)
      p.answers()
    }
    expect(waits).toEqual([0, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000])
    expect(p.again).toHaveLength(7)
    p.pass(300_000 + 60_001)
    p.reads.missed(false)
    expect([p.isAsking(), p.waits()]).toEqual([true, []])
  })

  test('one that took too long waits half a minute first; a page that goes asks nothing more', () => {
    const p = page()
    p.reads.missed(true)
    expect([p.isAsking(), p.waits()]).toEqual([false, [30_000]])
    p.pass(30_000)
    p.answers()
    p.reads.missed(true)
    expect(p.waits()).toEqual([60_000])
    p.reads.stop()
    expect(p.waits()).toEqual([])
    p.reads.missed(false)
    p.pass(60_000)
    p.reads.stop()
    expect([p.isAsking(), p.again]).toEqual([false, [30_000]])
  })
})

test('a reading that nobody answered, that took too long or that a busy service put off is told; what the server itself refuses, and a press, are not', async () => {
  const told: boolean[] = []
  const end = onMissedReading((isSlow) => told.push(isSlow))
  const fails = async (init: { status: number; code: string; method?: string; requestId?: string; details?: unknown }) => {
    const client = noticingClient({ call: () => Promise.reject(new PlatformApiError({ message: 'no', ...init } as never)) } as unknown as PlatformClient)
    await expect((client.call as unknown as () => Promise<unknown>)()).rejects.toThrow('no')
  }
  await fails({ status: 0, code: 'network', method: 'GET' })
  await fails({ status: 503, code: 'unavailable', method: 'GET' })
  await fails({ status: 0, code: 'timeout', method: 'GET' })
  // its database is busy, or the person's pages asked too often
  await fails({ status: 503, code: 'unavailable', method: 'GET', requestId: 'req_1' })
  await fails({ status: 429, code: 'rate_limited', method: 'GET', requestId: 'req_1' })
  expect(told).toEqual([false, false, true, true, true])
  await fails({ status: 503, code: 'unavailable', method: 'GET', requestId: 'req_1', details: { reason: 'github_app_not_configured' } })
  await fails({ status: 503, code: 'unavailable', method: 'POST', requestId: 'req_1' })
  await fails({ status: 403, code: 'forbidden', method: 'GET', requestId: 'req_1' })
  await fails({ status: 401, code: 'unauthorized', method: 'GET', requestId: 'req_1' })
  await fails({ status: 404, code: 'not_found', method: 'GET' })
  await fails({ status: 0, code: 'network', method: 'POST' })
  await fails({ status: 0, code: 'timeout', method: 'POST' })
  end()
  await fails({ status: 0, code: 'network', method: 'GET' })
  expect(told).toHaveLength(5)
})
