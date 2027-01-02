/**
 * A page of before an update that meets an answer of today: it says so once, only when the app was updated, and only after an answer
 * that cannot be read. The page itself in a browser: e2e/specs/specs-hard-conditions.e2e.ts and e2e/open-before-a-release.e2e.ts.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ROUTES_NOT_LOADED, type PlatformClient } from '@nexgile/platform-client'
import { answerNotRead, ASK_AGAIN_MS, closeNewerApp, useNewerApp, type NewerAppDeps } from '../newer-app'
import { noticingClient, onUnreadAnswer } from '../unread-answers'

function Shown() {
  return <>{String(useNewerApp())}</>
}
const at = (over: Partial<NewerAppDeps> & { asked?: string[] } = {}): NewerAppDeps => ({
  now: () => 1_000_000,
  path: () => '/o/acme/specs',
  newBuild: async () => { over.asked?.push('asked'); return '/assets/index-B.js' },
  ...over,
})

describe('an answer that this page cannot read', () => {
  beforeEach(() => closeNewerApp())

  test('asks the site once, however many answers of a page cannot be read', async () => {
    const asked: string[] = []
    const deps = at({ asked, path: () => '/one' })
    await Promise.all([answerNotRead(deps), answerNotRead(deps), answerNotRead(deps)])
    await answerNotRead(deps)
    expect(asked).toHaveLength(1)
  })

  test('without an update it is asked again only after a while: the next answer may come from the new site', async () => {
    const asked: string[] = []
    let now = 5_000_000
    const deps = at({ now: () => now, path: () => '/two', newBuild: async () => { asked.push('asked'); return null } })
    await answerNotRead(deps)
    now += ASK_AGAIN_MS - 1
    await answerNotRead(deps)
    expect(asked).toHaveLength(1)
    now += 1
    await answerNotRead(deps)
    expect(asked).toHaveLength(2)
  })

  test('closed on a page, it stays closed there and comes on the next one', async () => {
    const asked: string[] = []
    let path = '/three'
    const deps = at({ asked, path: () => path })
    await answerNotRead(deps)
    closeNewerApp()
    await answerNotRead(deps)
    expect(asked).toHaveLength(1)
    path = '/four'
    await answerNotRead(deps)
    expect(asked).toHaveLength(2)
  })

  test('somebody who went on to another page meanwhile is not told of the one they left', async () => {
    let path = '/five'
    await answerNotRead(at({ path: () => path, newBuild: async () => { path = '/six'; return '/assets/index-B.js' } }))
    const asked: string[] = []
    // nothing is shown, so the page they are on now is asked for
    await answerNotRead(at({ asked, path: () => '/six', now: () => 1_000_000 + ASK_AGAIN_MS }))
    expect(asked).toHaveLength(1)
  })

  test('nothing is drawn before', () => {
    expect(renderToStaticMarkup(<Shown />)).toBe('false')
  })
})

describe('the client of the tab', () => {
  const failing = (code: string, details?: unknown) => ({ call: async () => { throw Object.assign(new Error('no'), { code, details }) }, setCsrfToken() {} }) as unknown as PlatformClient

  afterEach(() => onUnreadAnswer(null))

  test('notices an answer that does not fit, and hands the error on', async () => {
    let seen = 0
    const client = noticingClient(failing('invalid_response'))
    const codeOfCall = () => client.call('specs.feedback.list' as never, {} as never).catch((error: { code: string }) => error.code)
    // before the app is drawn nobody listens
    expect(await codeOfCall()).toBe('invalid_response')
    onUnreadAnswer(() => { seen++ })
    expect(await codeOfCall()).toBe('invalid_response')
    expect(seen).toBe(1)
  })

  test('notices that the code for a request did not come: after an update it never does, and another try does not help', async () => {
    let seen = 0
    onUnreadAnswer(() => { seen++ })
    await noticingClient(failing('network', { reason: ROUTES_NOT_LOADED })).call('x' as never, {} as never).catch(() => undefined)
    expect(seen).toBe(1)
    await noticingClient(failing('network')).call('x' as never, {} as never).catch(() => undefined)
    expect(seen).toBe(1)
  })

  test('says nothing of a refusal, a lost network or an answer that fits', async () => {
    let seen = 0
    onUnreadAnswer(() => { seen++ })
    for (const code of ['not_found', 'network_error', 'validation_failed']) await noticingClient(failing(code)).call('x' as never, {} as never).catch(() => undefined)
    const fine = { call: async (id: string, input: unknown) => [id, input] } as unknown as PlatformClient
    expect(await noticingClient(fine).call('x' as never, { a: 1 } as never)).toEqual(['x', { a: 1 }] as never)
    expect(seen).toBe(0)
  })
})
