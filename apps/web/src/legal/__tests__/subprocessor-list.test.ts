/**
 * OPS-14 (#475): the steps of the subprocessor-change list's form and pages. A bad address is named without a request;
 * every answer of the sign-up is the same thanks; the emails' tokens leave the address bar at once and travel only in
 * a POST body when the button is pressed; a 400 is the expired message, anything else the failure.
 */
import { describe, expect, test } from 'bun:test'
import { refused, scriptedClient } from '../../notifications/__tests__/fixtures'
import { isListAction, sendListToken, subscribeToList, takeListToken } from '../subprocessor-list'

const TOKEN = 'c3AxfDAxYTIyNzNk.c2lnbmF0dXJlc2lnbmF0dXJlc2lnbmF0dXJlc2lnbmF0dXJl' // gitleaks:allow: a test value, not a secret (OPS-05)

describe('the form', () => {
  test('sends the trimmed address once and says the same thanks for every answer', async () => {
    const client = scriptedClient({ 'legal.subprocessors.subscribe': () => ({ status: 'received' }) })
    expect(await subscribeToList(client, '  ana@example.test ')).toEqual({ kind: 'received' })
    expect(client.calls).toEqual([{ id: 'legal.subprocessors.subscribe', input: { body: { email: 'ana@example.test' } } }])
  })

  test('an address the route would refuse is named without a request; a 400, 429 or anything else from the server is read', async () => {
    const client = scriptedClient({})
    for (const bad of ['', 'not-an-email', `${'a'.repeat(250)}@example.test`]) expect(await subscribeToList(client, bad)).toEqual({ kind: 'invalid' })
    expect(client.calls).toEqual([])
    const answer = (error: unknown) => scriptedClient({ 'legal.subprocessors.subscribe': () => Promise.reject(error) })
    expect(await subscribeToList(answer(refused(400, 'validation_failed')), 'ana@example.test')).toEqual({ kind: 'invalid' })
    expect(await subscribeToList(answer(Object.assign(refused(429, 'rate_limited'), { retryAfterSeconds: 120 })), 'ana@example.test')).toEqual({ kind: 'rateLimited', seconds: 120 })
    expect(await subscribeToList(answer(Object.assign(refused(500, 'internal'), { requestId: 'req-1' })), 'ana@example.test')).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpectedWithId', values: { requestId: 'req-1' } } })
    expect(await subscribeToList(answer(new TypeError('Failed to fetch')), 'ana@example.test')).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpected' } })
  })
})

describe('the pages of the emails', () => {
  test('confirm and unsubscribe are the two pages; anything else is not', () => {
    expect(isListAction('confirm')).toBe(true)
    expect(isListAction('unsubscribe')).toBe(true)
    for (const other of ['', 'subscribe', 'Confirm', undefined]) expect(isListAction(other)).toBe(false)
  })

  test('the token leaves the address bar at once, whatever the fragment held; no fragment, nothing changes', () => {
    const replaced: string[] = []
    expect(takeListToken('confirm', { hash: `#t=${TOKEN}`, replace: path => replaced.push(path) })).toBe(TOKEN)
    expect(takeListToken('unsubscribe', { hash: '#junk<script>', replace: path => replaced.push(path) })).toBeNull()
    expect(replaced).toEqual(['/legal/subprocessors/confirm', '/legal/subprocessors/unsubscribe'])
    expect(takeListToken('confirm', { hash: '', replace: path => replaced.push(path) })).toBeNull()
    expect(replaced).toHaveLength(2)
  })

  test('the button sends { t } in a POST body: the JSON body of confirm, a raw JSON body to unsubscribe (never the query)', async () => {
    const calls: unknown[][] = []
    const client = { call: async (...args: unknown[]) => void calls.push(args) } as unknown as Parameters<typeof sendListToken>[0]
    expect(await sendListToken(client, 'confirm', TOKEN)).toEqual({ step: 'done' })
    expect(await sendListToken(client, 'unsubscribe', TOKEN)).toEqual({ step: 'done' })
    expect(calls).toEqual([
      ['legal.subprocessors.confirm', { body: { t: TOKEN } }],
      ['legal.subprocessors.unsubscribe', {}, { rawBody: { contentType: 'application/json', text: JSON.stringify({ t: TOKEN }) } }],
    ])
  })

  test('400 is the expired message; anything else is the failure, which may be tried again', async () => {
    const failing = (error: unknown) => scriptedClient({ 'legal.subprocessors.confirm': () => Promise.reject(error), 'legal.subprocessors.unsubscribe': () => Promise.reject(error) })
    expect(await sendListToken(failing(refused(400, 'validation_failed')), 'confirm', TOKEN)).toEqual({ step: 'expired' })
    expect(await sendListToken(failing(refused(400, 'validation_failed')), 'unsubscribe', TOKEN)).toEqual({ step: 'expired' })
    expect(await sendListToken(failing(refused(503, 'unavailable')), 'confirm', TOKEN)).toEqual({ step: 'failed' })
    expect(await sendListToken(failing(new TypeError('Failed to fetch')), 'unsubscribe', TOKEN)).toEqual({ step: 'failed' })
  })
})
