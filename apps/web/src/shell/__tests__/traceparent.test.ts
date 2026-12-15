/**
 * OPS-04 step 1, trace propagation in the web app: every platform call carries a fresh W3C `traceparent` header and
 * every connect to a cloud workspace a fresh `traceparent` query parameter (a browser cannot set headers on a
 * WebSocket upgrade); the development runner's address is left alone. The ids are random, never all zeros.
 */
import { describe, expect, test } from 'bun:test'
import { setupHost } from '../../host/__tests__/fakes'
import { createWebPlatformClient } from '../platform'
import { newTraceparent, withTraceparent, withTraceparentParam } from '../traceparent'
import { fakeFetch } from './fake-fetch'

const TRACEPARENT = /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/

describe('newTraceparent', () => {
  test('version 00, a 32-digit trace id, a 16-digit parent id, sampled; different every time', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 50; i++) {
      const t = newTraceparent()
      expect(t).toMatch(TRACEPARENT)
      seen.add(t)
    }
    expect(seen.size).toBe(50)
  })

  test('an all-zero id is drawn again (W3C: invalid)', () => {
    let calls = 0
    const random = (bytes: Uint8Array) => {
      calls++
      // the first trace id and the first parent id come out all zeros
      bytes.fill(calls === 1 || calls === 3 ? 0 : 0xab)
      return bytes
    }
    expect(newTraceparent(random)).toBe(`00-${'ab'.repeat(16)}-${'ab'.repeat(8)}-01`)
    expect(calls).toBe(4)
  })
})

describe('withTraceparent and withTraceparentParam', () => {
  test("the header is added to the call's own headers; one the caller set is kept", () => {
    const added = new Headers(withTraceparent({ method: 'POST', headers: { 'X-CSRF-Token': 'c' } }, () => 'tp-1').headers)
    expect(added.get('traceparent')).toBe('tp-1')
    expect(added.get('x-csrf-token')).toBe('c')
    const kept = new Headers(withTraceparent({ headers: { traceparent: 'mine' } }, () => 'tp-2').headers)
    expect(kept.get('traceparent')).toBe('mine')
  })

  test("the parameter is added to the gateway address, replacing an earlier one, and the rest of the address is kept", () => {
    const base = 'wss://cloud.example.test/api/v1/orgs/o/workspaces/w/rpc'
    expect(withTraceparentParam(base, () => 'tp-1')).toBe(`${base}?traceparent=tp-1`)
    expect(withTraceparentParam(`${base}?auth=token&traceparent=old`, () => 'tp-2')).toBe(`${base}?auth=token&traceparent=tp-2`)
  })
})

describe('in the web app', () => {
  test('every platform call carries its own traceparent header', async () => {
    const { fetch, requests } = fakeFetch(() => ({ status: 200, body: { flags: {} } }))
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    await client.call('flags.me', {})
    await client.call('flags.me', {})
    expect(requests).toHaveLength(2)
    for (const r of requests) expect(r.headers.traceparent).toMatch(TRACEPARENT)
    expect(requests[0]!.headers.traceparent).not.toBe(requests[1]!.headers.traceparent)
  })

  test("a cloud workspace's connection asks for a fresh traceparent parameter on every attempt; the development runner's address is unchanged", () => {
    const cloud = setupHost({ kind: 'cloud-runner', conn: { url: 'wss://cloud.example.test/api/v1/orgs/o/workspaces/w/rpc' } })
    const urlForAttempt = cloud.client.options.urlForAttempt!
    const first = new URL(urlForAttempt(cloud.client.url))
    const second = new URL(urlForAttempt(cloud.client.url))
    expect(first.pathname).toBe('/api/v1/orgs/o/workspaces/w/rpc')
    expect(first.searchParams.get('traceparent')).toMatch(TRACEPARENT)
    expect(second.searchParams.get('traceparent')).not.toBe(first.searchParams.get('traceparent'))
    expect(setupHost({ kind: 'dev-runner' }).client.options.urlForAttempt).toBeUndefined()
  })
})
