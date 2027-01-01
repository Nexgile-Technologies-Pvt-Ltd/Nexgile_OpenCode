/** CTL-4: an event stream of an organisation ends once its list keeps the caller out, and not before. */
import { expect, test } from 'bun:test'
import { defineRoute } from '@nexgile/platform-client'
import { z } from 'zod'
import { testUserAuthenticator } from '../../../../test/helpers/idempotency-routes.ts'
import { memoryAuthorizer } from '../../../../test/helpers/memory-authorizer.ts'
import { allow } from '../../../../test/helpers/routes.ts'
import { buildTestApp } from '../../../../test/helpers/test-app.ts'
import type { HandlerDef } from '../../../http/bind-routes.ts'
import { onceOutside, untilEnded } from '../streams.ts'

const ORG = '01936f3c-7a2b-7c4d-8e5f-607182930415'
const BOB = '01936f3c-7a2b-7c4d-8e5f-607182930416'
const principal = { kind: 'user', userId: BOB, sessionId: BOB, identityProviderId: null } as const

const untilOutside = <T>(body: ReadableStream<T>, of: ReturnType<typeof lists>) => untilEnded(body, [onceOutside(of, principal, ORG)])

/** The lists, looked at when the test says so. */
function lists() {
  const lookers = new Set<() => void>()
  const it = {
    isOut: false,
    asked: [] as unknown[],
    lookers,
    look: () => { for (const tell of [...lookers]) tell() },
    onLook: (tell: () => void) => { lookers.add(tell); return () => void lookers.delete(tell) },
    outside: (who: unknown, orgId: string) => { it.asked.push([who, orgId]); return it.isOut },
  }
  return it
}

/** A stream that says what it is told to, and whether somebody still listens. */
function source() {
  let to!: ReadableStreamDefaultController<string>
  const it = { over: undefined as unknown, body: new ReadableStream<string>({ start: (controller) => { to = controller }, cancel: (why) => { it.over = why ?? 'cancelled' } }), say: (text: string) => to.enqueue(text), end: () => to.close(), fail: () => to.error(new Error('the source broke')) }
  return it
}

test('a stream goes on through every look until its caller is outside; then it ends, and so does what feeds it', async () => {
  const [l, s] = [lists(), source()]
  const reader = untilOutside(s.body, l).getReader()
  s.say('one')
  expect(await reader.read()).toEqual({ done: false, value: 'one' })
  l.look()
  s.say('two')
  expect(await reader.read()).toEqual({ done: false, value: 'two' })
  expect(l.asked).toEqual([[principal, ORG]])
  const waits = reader.read()
  l.isOut = true
  l.look()
  expect(await waits).toEqual({ done: true, value: undefined })
  expect(s.over).toBe('cancelled')
  expect(l.lookers.size).toBe(0)
})

test('one that ends, breaks or is left by its reader is not looked after any more', async () => {
  const ends = [lists(), source()] as const
  const first = untilOutside(ends[1].body, ends[0]).getReader()
  ends[1].end()
  expect((await first.read()).done).toBe(true)
  const breaks = [lists(), source()] as const
  const second = untilOutside(breaks[1].body, breaks[0]).getReader()
  breaks[1].fail()
  expect(await second.read().catch((error: Error) => error.message)).toBe('the source broke')
  const left = [lists(), source()] as const
  await untilOutside(left[1].body, left[0]).getReader().cancel('left')
  expect(left[1].over).toBe('left')
  for (const [l] of [ends, breaks, left]) {
    expect(l.lookers.size).toBe(0)
    l.isOut = true
    l.look()
  }
})

test('the event stream of a route of an organisation is one of them; that of a person is not', async () => {
  const [l, of, own] = [lists(), source(), source()]
  const bytes = (body: ReadableStream<string>) => body.pipeThrough(new TextEncoderStream()) as ReadableStream<Uint8Array>
  const handler = (body: ReadableStream<string>, authz: unknown) => ({ authz, audit: null, rateLimit: { key: 'user', limit: 10, windowSeconds: 60 }, handle: async () => ({ body: bytes(body) }) }) as unknown as HandlerDef
  const t = buildTestApp({
    routes: {
      'things.events': defineRoute({ id: 'things.events', method: 'GET', path: '/api/v1/orgs/:orgId/things/events', params: z.strictObject({ orgId: z.uuid() }), response: { kind: 'sse' }, auth: 'session', scope: 'org' }),
      'me.events': defineRoute({ id: 'me.events', method: 'GET', path: '/api/v1/me/events', response: { kind: 'sse' }, auth: 'session', scope: 'user' }),
    },
    handlers: { 'things.events': handler(of.body, { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only' }), 'me.events': handler(own.body, allow) },
    deps: { authenticator: testUserAuthenticator, authorizer: memoryAuthorizer(() => 'viewer'), addressLists: l as never },
  })
  const read = async (path: string) => (await t.request(path, { headers: { 'x-test-user': BOB } })).body!.getReader()
  const [theirs, mine] = [await read(`/api/v1/orgs/${ORG}/things/events`), await read('/api/v1/me/events')]
  l.isOut = true
  l.look()
  expect((await theirs.read()).done).toBe(true)
  own.say('data: still here\n\n')
  expect(new TextDecoder().decode((await mine.read()).value)).toBe('data: still here\n\n')
  await mine.cancel()
})
