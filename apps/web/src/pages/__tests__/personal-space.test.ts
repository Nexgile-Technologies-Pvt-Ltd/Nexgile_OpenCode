/**
 * Starting a personal space (ADR 0014) on the real client with a mocked `fetch`: one POST, the space made current,
 * the Agents home to go to, and what each refusal means for the page.
 */
import { describe, expect, test } from 'bun:test'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, meBody, type Answer } from '../../shell/__tests__/fake-fetch'
import { needsPersonalSpace, PersonalSpaceStarter, personalSpaceProblem, spaceHomePath } from '../personal-space'

const SPACE = { id: IDS.created, slug: 'personal-abcdefghijkl', name: 'Personal', createdAt: '2026-12-16T10:00:00.000Z', personal: true }

/** `me.get` gives the CSRF token the client sends with the POST. */
function setup(answer: Answer | (() => Promise<Answer>)) {
  const { fetch, requests } = fakeFetch(async r => (r.method === 'GET' ? { status: 200, body: meBody() } : typeof answer === 'function' ? answer() : answer))
  const current: string[] = []
  const starter = new PersonalSpaceStarter({
    client: createWebPlatformClient({ onUnauthorized: () => {}, fetch }),
    setCurrentOrg: async orgId => {
      current.push(orgId)
    },
  })
  return { starter, requests, current }
}

describe('PersonalSpaceStarter', () => {
  test('automatic creation requires a confirmed absence of both memberships and guest access', () => {
    expect(needsPersonalSpace([], { status: 'ready', items: [] })).toBe(true)
    expect(needsPersonalSpace([SPACE], { status: 'ready', items: [] })).toBe(false)
    expect(needsPersonalSpace([], { status: 'ready', items: [SPACE] })).toBe(false)
    expect(needsPersonalSpace([], { status: 'unknown', items: [] })).toBe(false)
    expect(needsPersonalSpace([], { status: 'error', items: [] })).toBe(false)
  })

  test('one POST /api/v1/me/personal-space without a body; the space becomes current and its Agents home is where to go', async () => {
    const { starter, requests, current } = setup({ status: 200, body: { org: SPACE } })
    expect(await starter.start()).toEqual({ kind: 'opened', slug: SPACE.slug, orgId: SPACE.id })
    const posts = requests.filter(r => r.method === 'POST')
    expect(posts.map(r => [r.path, r.body])).toEqual([['/api/v1/me/personal-space', undefined]])
    expect(current).toEqual([SPACE.id])
    expect(spaceHomePath(SPACE.slug)).toBe('/o/personal-abcdefghijkl/agents/open')
  })

  test('a second click while the first is in flight sends nothing', async () => {
    let release: (answer: Answer) => void = () => {}
    const held = new Promise<Answer>(resolve => {
      release = resolve
    })
    const { starter, requests } = setup(() => held)
    const first = starter.start()
    expect(starter.inFlight).toBe(true)
    expect(await starter.start()).toEqual({ kind: 'busy' })
    release({ status: 200, body: { org: SPACE } })
    expect((await first).kind).toBe('opened')
    expect(starter.inFlight).toBe(false)
    expect(requests.filter(r => r.method === 'POST')).toHaveLength(1)
  })

  test('the space is opened even when making it current fails: its page switches to it', async () => {
    const { fetch } = fakeFetch(r => (r.method === 'GET' ? { status: 200, body: meBody() } : { status: 200, body: { org: SPACE } }))
    const starter = new PersonalSpaceStarter({
      client: createWebPlatformClient({ onUnauthorized: () => {}, fetch }),
      setCurrentOrg: async () => {
        throw new Error('offline')
      },
    })
    expect(await starter.start()).toEqual({ kind: 'opened', slug: SPACE.slug, orgId: SPACE.id })
  })

  test('what each refusal means for the page', async () => {
    const out = async (answer: Answer) => setup(answer).starter.start()
    expect(await out(errorAnswer(429, 'rate_limited', { retryAfterSeconds: 45 }, { 'retry-after': '45' }))).toEqual({ kind: 'failed', problem: { key: 'web.common.rateLimited', values: { seconds: 45 } } })
    expect(await out(errorAnswer(500, 'internal'))).toEqual({ kind: 'failed', problem: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } } })
    expect(await out(errorAnswer(401, 'unauthenticated'))).toEqual({ kind: 'handled' })
    expect(personalSpaceProblem(new Error('no network'))).toEqual({ key: 'web.common.unexpected' })
  })
})
