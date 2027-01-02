/** THR-24 (#165): the daily cap, trying a failed request again, the idle notice, and a chat brought into a project. */

import { describe, expect, it } from 'bun:test'
import {
  chatTranscript,
  continuedFromChatText,
  dailyCapRefusal,
  endOfLocalDay,
  idleDuration,
  idleMinutes,
  nameFromChatTitle,
  nextRetry,
  retryMessage,
  startOfLocalDay,
  THREAD_RETRY_ATTEMPTS,
  THREAD_RETRY_DELAYS_MS,
  threadsMadeSince,
} from '../limits.ts'
import { isProviderLimitError } from '../ai-trouble.ts'
import { projectLineParts, summarizeProjectThreads } from '../state.ts'

const NOW = Date.parse('2026-11-10T15:30:00Z')

describe('daily cap', () => {
  it('counts the threads made since local midnight, resolved ones too', () => {
    const midnight = startOfLocalDay(NOW)
    expect(new Date(midnight).getHours()).toBe(0)
    expect(midnight).toBeLessThanOrEqual(NOW)
    const made = [
      { createdAt: new Date(midnight - 1).toISOString() },
      { createdAt: new Date(midnight).toISOString() },
      { createdAt: new Date(NOW).toISOString() },
    ]
    expect(threadsMadeSince(made, midnight)).toBe(2)
  })

  // THR-24-17: the computer's time zone changes: the count follows midnight in the new zone, and
  // each thread is counted once (createdAt is an instant, not a local time).
  it('counts from local midnight in the time zone in force, each thread once', () => {
    const saved = process.env.TZ
    // Bun before 1.4 keeps the last zone set when TZ is deleted, so the zone in force is set back by name
    // first; left in Los Angeles, it moved every later file's local dates (DSK-13)
    const zoneBefore = Intl.DateTimeFormat().resolvedOptions().timeZone
    try {
      // 2026-11-10 15:30 UTC is 16:30 in Berlin and 00:30 on the 11th in Tokyo.
      const made = [
        { createdAt: '2026-11-10T09:00:00Z' }, // Berlin 10:00 on the 10th; Tokyo 18:00 on the 10th
        { createdAt: '2026-11-10T15:10:00Z' }, // Berlin 16:10; Tokyo 00:10 on the 11th
      ]
      process.env.TZ = 'Europe/Berlin'
      expect(new Date(startOfLocalDay(NOW)).toISOString()).toBe('2026-11-09T23:00:00.000Z')
      expect(threadsMadeSince(made, startOfLocalDay(NOW))).toBe(2)
      process.env.TZ = 'Asia/Tokyo'
      expect(new Date(startOfLocalDay(NOW)).toISOString()).toBe('2026-11-10T15:00:00.000Z')
      expect(threadsMadeSince(made, startOfLocalDay(NOW))).toBe(1)
      process.env.TZ = 'America/Los_Angeles'
      expect(new Date(startOfLocalDay(NOW)).toISOString()).toBe('2026-11-10T08:00:00.000Z')
      expect(threadsMadeSince(made, startOfLocalDay(NOW))).toBe(2)
      // The night on which the clocks go back: a day of 25 hours
      const long = Date.parse('2026-11-01T12:00:00Z')
      expect([startOfLocalDay(long), endOfLocalDay(long)].map(at => new Date(at).toISOString())).toEqual(['2026-11-01T07:00:00.000Z', '2026-11-02T08:00:00.000Z'])
    } finally {
      process.env.TZ = zoneBefore
      if (saved === undefined) delete process.env.TZ
      else process.env.TZ = saved
      // bun test runs in UTC without setting TZ, and deleting TZ puts the computer's own zone in force: Los Angeles
      // on GitHub's Windows on Arm image, where every later file's local dates moved (zips refused 1980, date
      // groups shifted). The zone before is kept by name then.
      if (Intl.DateTimeFormat().resolvedOptions().timeZone !== zoneBefore) process.env.TZ = zoneBefore
    }
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zoneBefore)
  })

  it('refuses at the cap with the reason, and names both numbers when the cap was lowered', () => {
    expect(dailyCapRefusal(3, 2)).toBeNull()
    expect(dailyCapRefusal(3, 3)).toContain('The daily cap is reached: 3 new threads a day')
    expect(dailyCapRefusal(3, 3)).toContain('Settings → Workstreams → Daily cap')
    expect(dailyCapRefusal(3, 5)).toContain('5 threads were started today, over the cap of 3')
    expect(dailyCapRefusal(3, 3)).toContain('until midnight, or')
    expect(dailyCapRefusal(3, 3, 'Asia/Kolkata')).toContain('until midnight (Asia/Kolkata), or')
  })
})

describe('trying again', () => {
  it('tells a provider limit from another failure', () => {
    for (const text of ['HTTP 429', 'Error 529 overloaded', 'rate_limit_error', 'Usage limit reached', 'Too Many Requests', 'quota exceeded', 'RESOURCE_EXHAUSTED']) {
      expect(isProviderLimitError(text)).toBe(true)
    }
    expect(isProviderLimitError('ECONNRESET')).toBe(false)
    expect(isProviderLimitError(undefined)).toBe(false)
  })

  it('tries a failed request again three times, each wait longer, then gives up', () => {
    let retry = nextRetry(undefined, { text: 'socket hang up' }, NOW)!
    expect(retry).toMatchObject({ kind: 'failed', attempt: 1, detail: 'socket hang up' })
    expect(Date.parse(retry.until) - NOW).toBe(THREAD_RETRY_DELAYS_MS[0])
    const waits = [Date.parse(retry.until) - NOW]
    for (let i = 2; i <= THREAD_RETRY_ATTEMPTS; i++) {
      retry = nextRetry(retry, { text: 'socket hang up' }, NOW)!
      expect(retry.attempt).toBe(i)
      waits.push(Date.parse(retry.until) - NOW)
    }
    expect(waits).toEqual([...THREAD_RETRY_DELAYS_MS])
    expect(nextRetry(retry, { text: 'socket hang up' }, NOW)).toBeNull()
  })

  const DAY = 24 * 60 * 60_000
  const atOnce = () => 0
  /** The failures of one run, each as soon as the wait before it is over: how long it waited before each try, and how it ended. */
  const run = (failures: number, failure: { text?: string; code?: string }, from?: ReturnType<typeof nextRetry>) => {
    const waits: number[] = []
    let retry = from ?? undefined
    let now = retry ? Date.parse(retry.until) : NOW
    for (let i = 0; i < failures; i++) {
      const next = nextRetry(retry, failure, now, {}, atOnce)
      if (!next) return { waits, retry, last: null, hours: (now - NOW) / 3_600_000 }
      waits.push((Date.parse(next.until) - now) / 60_000)
      now = Date.parse(next.until)
      retry = next
    }
    return { waits, retry, last: retry, hours: (now - NOW) / 3_600_000 }
  }

  it('waits longer and longer for a provider limit, for about a day', () => {
    const first = nextRetry(undefined, { text: '429 Too Many Requests' }, NOW, {}, atOnce)!
    expect(first).toMatchObject({ kind: 'provider_limit', trouble: 'limit', attempt: 1, since: new Date(NOW).toISOString() })
    const all = run(200, { code: 'rate_limited' })
    expect(all.waits.slice(0, 9)).toEqual([1, 2, 4, 8, 16, 32, 60, 60, 60])
    expect(all.last).toBeNull()
    expect(all.hours).toBeGreaterThanOrEqual(24)
    expect(all.hours).toBeLessThan(25)
    expect(all.retry?.since).toBe(first.since)
  })

  it('a provider that does not answer: three quick tries, then every ten minutes at the latest, for about a day', () => {
    const quick = run(3, { code: 'service_error' })
    expect(quick.waits).toEqual([0.25, 1, 4])
    expect(quick.last).toMatchObject({ kind: 'failed', attempt: 3 })
    expect(quick.last?.trouble).toBeUndefined()
    const all = run(400, { code: 'service_error', text: 'The AI service is temporarily unavailable.' })
    expect(all.waits.slice(3, 10)).toEqual([1, 2, 4, 8, 10, 10, 10])
    expect(all.retry).toMatchObject({ kind: 'provider_limit', trouble: 'away', detail: 'The AI service is temporarily unavailable.' })
    expect(all.last).toBeNull()
    expect(all.hours).toBeGreaterThanOrEqual(24)
    expect(all.hours).toBeLessThan(25)
  })

  it('a key that is refused or an account without money: no quick tries, and it waits for a weekend', () => {
    for (const code of ['billing_error', 'invalid_api_key', 'invalid_credentials', 'expired_oauth_token']) {
      expect(nextRetry(undefined, { code, text: 'Your account has used up its quota.' }, NOW)).toMatchObject({ kind: 'provider_limit', trouble: 'account', attempt: 1 })
    }
    const all = run(400, { code: 'billing_error' })
    expect(all.last).toBeNull()
    expect(all.hours).toBeGreaterThanOrEqual(72)
    expect(all.hours).toBeLessThan(74)
  })

  it('a limit and a provider that is away are one wait; a key that is refused has a time of its own', () => {
    const limit = run(4, { code: 'rate_limited' }).last!
    const later = Date.parse(limit.until)
    expect(nextRetry(limit, { code: 'service_unavailable' }, later)).toMatchObject({ kind: 'provider_limit', trouble: 'away', attempt: 5, since: limit.since })
    expect(nextRetry(limit, { code: 'billing_error' }, later)).toMatchObject({ trouble: 'account', attempt: 1, since: new Date(later).toISOString() })
    const unpaid = run(70, { code: 'billing_error' }).last!
    expect(Date.parse(unpaid.until) - NOW).toBeGreaterThan(2 * DAY)
    expect(nextRetry(unpaid, { code: 'rate_limited' }, Date.parse(unpaid.until))).toMatchObject({ trouble: 'limit', attempt: 1 })
    // a record of an older version says no trouble: it was a limit
    const { trouble: _trouble, ...older } = limit
    expect(nextRetry(older, { code: 'rate_limited' }, later)).toMatchObject({ trouble: 'limit', attempt: 5 })
  })

  it('a failure that is none of the provider is tried three times, whatever its words say', () => {
    for (const code of ['invalid_request', 'context_full', 'model_refusal', 'disk_full']) {
      expect(nextRetry(undefined, { code, text: 'Error 429: quota' }, NOW)).toMatchObject({ kind: 'failed', attempt: 1 })
      expect(run(9, { code }).waits).toHaveLength(3)
    }
  })

  it('what stopped at the same moment asks again at different moments', () => {
    const at = (random: number) => Date.parse(nextRetry(undefined, { code: 'rate_limited' }, NOW, {}, () => random)!.until) - NOW
    expect([at(0), at(0.5), at(1)]).toEqual([60_000, 66_000, 72_000])
  })

  it('starts a new run of tries when the kind of failure changes', () => {
    const limit = nextRetry(undefined, { text: '429' }, NOW)!
    expect(nextRetry(limit, { text: 'boom' }, NOW)).toMatchObject({ kind: 'failed', attempt: 1 })
  })

  it('says what the thread reads when it tries again', () => {
    expect(retryMessage({ kind: 'failed', attempt: 2 })).toContain('(2/3)')
    expect(retryMessage({ kind: 'provider_limit', attempt: 4 })).toContain('rate or usage limit')
    expect(retryMessage({ kind: 'provider_limit', attempt: 4, trouble: 'limit' })).toContain('rate or usage limit')
    expect(retryMessage({ kind: 'provider_limit', attempt: 4, trouble: 'away' })).toContain('gave no answer. The wait is over: carry on')
    expect(retryMessage({ kind: 'provider_limit', attempt: 4, trouble: 'account' })).toContain('the key or the account')
  })
})

describe('a thread idle for a long time', () => {
  it('notices an hour or more of idle time', () => {
    expect(idleMinutes({ createdAt: new Date(NOW - 59 * 60_000).toISOString() }, NOW)).toBeNull()
    expect(idleMinutes({ createdAt: 'x', lastActivityAt: new Date(NOW - 185 * 60_000).toISOString() }, NOW)).toBe(185)
    expect(idleDuration(185)).toEqual({ days: 0, hours: 3, minutes: 5 })
    expect(idleDuration(3 * 24 * 60 + 61)).toEqual({ days: 3, hours: 1, minutes: 1 })
  })
})

describe('a chat brought into a project', () => {
  it('names a project after the chat, on one line of at most 80 characters', () => {
    expect(nameFromChatTitle('  Fix   the\nlogin ', 'Chat')).toBe('Fix the login')
    expect(nameFromChatTitle('', 'Chat')).toBe('Chat')
    const long = nameFromChatTitle('a'.repeat(200), 'Chat')
    expect(long).toHaveLength(80)
    expect(long.endsWith('…')).toBe(true)
  })

  it('writes the transcript of the person\'s and the assistant\'s words, start and end of a long one', () => {
    const messages = [
      { role: 'user', content: 'Add a login page' },
      { role: 'tool', content: 'ls' },
      { role: 'assistant', content: 'Done.' },
      { role: 'user', content: 'hidden', hidden: true },
    ]
    expect(chatTranscript(messages)).toBe('Person: Add a login page\n\nAssistant: Done.')
    const long = chatTranscript([{ role: 'user', content: 'x'.repeat(5000) }, { role: 'assistant', content: 'y'.repeat(5000) }], 1000)
    expect(long.length).toBeLessThanOrEqual(1000)
    expect(long.startsWith('Person: x')).toBe(true)
    expect(long.endsWith('y')).toBe(true)
    expect(long).toContain('characters from the middle of the chat are not shown')
  })

  it('tells a new project\'s coordinator to recommend threads and start none', () => {
    const text = continuedFromChatText({ title: 'Login', running: true, transcript: 'Person: hi', newProject: true })
    expect(text).toContain('continues the chat "Login"')
    expect(text).toContain('still running on its own')
    expect(text).toContain('recommend_setup')
    expect(text).toContain('Start nothing yourself')
    expect(text.endsWith('Person: hi')).toBe(true)
    expect(continuedFromChatText({ title: 'Login', running: false, transcript: '', newProject: false })).toContain('(The chat has no messages yet.)')
  })
})

describe('a paused project\'s line', () => {
  it('says Paused first', () => {
    const summary = { ...summarizeProjectThreads([]), paused: true }
    expect(projectLineParts(summary)[0]).toEqual({ key: 'paused' })
  })
})
