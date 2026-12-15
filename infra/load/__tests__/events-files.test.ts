import { describe, expect, test } from 'bun:test'
import { runnerEventRejection } from '@nexgile/platform-client/internal'
import { EVENT_MIX, eventTypeAt, loadEvent, newSessionToken, NOTIFYING, postEvents } from '../driver/runner-events.ts'
import { parseSse } from '../driver/sse.ts'
import { ATTACHMENTS_PER_ITEM, uploadBody } from '../driver/uploads.ts'
import { itemsPerOrg, planL9 } from '../scenarios/L9-events-files.ts'

describe('L9 plan', () => {
  test('beta scale: 50 runners at 2 events/s, 20 uploads/s of 1 MB; local 3 runners and 1 upload/s', () => {
    expect(planL9(1)).toEqual({ runners: 50, eventsPerRunnerPerSecond: 2, uploadsPerSecond: 20, uploadBytes: 1_000_000 })
    expect(planL9(0.05)).toMatchObject({ runners: 3, uploadsPerSecond: 1 })
    expect(planL9(0.001)).toMatchObject({ runners: 1, uploadsPerSecond: 0.1 })
  })

  test('work items enough for every upload, 20 attachments each, spread over the organisations', () => {
    expect(itemsPerOrg(120, 2)).toEqual([3, 3])
    expect(itemsPerOrg(41, 2)).toEqual([2, 1])
    expect(itemsPerOrg(1, 2)).toEqual([1, 0])
    for (const [n, orgs] of [[7, 3], [400, 2], [61, 4]] as const) expect(itemsPerOrg(n, orgs).reduce((a, b) => a + b, 0) * ATTACHMENTS_PER_ITEM).toBeGreaterThanOrEqual(n)
  })
})

describe('runner events', () => {
  test('every 10 events follow EVENT_MIX, and every event is one the platform takes', () => {
    const counts: Record<string, number> = {}
    for (let i = 0; i < 100; i++) {
      const type = eventTypeAt(i)
      counts[type] = (counts[type] ?? 0) + 1
      const event = loadEvent(type, new Date(), 'load-session-0')
      expect(runnerEventRejection(event)).toBeNull()
      expect(Boolean(event.threadId)).toBe(NOTIFYING.has(type))
    }
    expect(counts).toEqual(Object.fromEntries(Object.entries(EVENT_MIX).map(([k, v]) => [k, v * 10])))
  })

  test('a session token looks like the platform\'s and is sent only in the Authorization header', async () => {
    const token = newSessionToken()
    expect(token).toMatch(/^nrs_[A-Za-z0-9_-]{43}$/)
    let seen: { url: string; auth: string | null; body: string } | null = null
    const fake = (async (url: string, init: RequestInit) => {
      seen = { url, auth: new Headers(init.headers).get('authorization'), body: String(init.body) }
      return new Response(JSON.stringify({ accepted: 1, rejected: [] }), { status: 200 })
    }) as unknown as typeof fetch
    const out = await postEvents('http://127.0.0.1:4101', token, [loadEvent('thread.finished', new Date(), 's')], fake)
    expect(out).toMatchObject({ status: 200, accepted: 1, rejected: [] })
    expect(seen!.url).toBe('http://127.0.0.1:4101/internal/v1/runner/events')
    expect(seen!.auth).toBe(`Bearer ${token}`)
    expect(seen!.body).not.toContain(token)
    expect(JSON.stringify(out)).not.toContain(token)
  })

  test('a refused call or a network failure is an outcome, not an exception', async () => {
    const refused = (async () => new Response('{"error":{"code":"unauthenticated"}}', { status: 401 })) as unknown as typeof fetch
    expect(await postEvents('http://x', newSessionToken(), [], refused)).toMatchObject({ status: 401, accepted: 0 })
    const down = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    expect(await postEvents('http://x', newSessionToken(), [], down)).toMatchObject({ status: 0, error: 'ECONNREFUSED' })
  })
})

describe('server-sent events', () => {
  test('complete events are parsed, comments skipped, and an unfinished one kept for the next chunk', () => {
    const { events, rest } = parseSse('retry: 5000\n\n: keep-alive\n\nid: 1\nevent: notification\ndata: {"a":1}\n\nevent: unread\r\ndata: {"count":2}\r\n\r\nevent: notif')
    expect(events).toEqual([
      { event: 'notification', data: '{"a":1}' },
      { event: 'unread', data: '{"count":2}' },
    ])
    expect(rest).toBe('event: notif')
  })
})

describe('uploads', () => {
  test('the body is 1 MB of text', () => {
    const body = uploadBody()
    expect(body.byteLength).toBe(1_000_000)
    expect(new TextDecoder().decode(body.slice(0, 100))).toMatch(/^[A-Za-z0-9+/]+$/)
  })
})
