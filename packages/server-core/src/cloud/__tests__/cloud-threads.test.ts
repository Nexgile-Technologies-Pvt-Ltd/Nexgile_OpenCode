/**
 * The engine's line to the API for threads (CLI-2): what goes out, what comes back, and every way in which it does not work. The network is made up;
 * the token of this computer may appear in the header of a request and nowhere else.
 */
import { beforeEach, describe, expect, it } from 'bun:test'
import { CloudNotSignedInError } from '../cloud-account'
import { CloudThreads } from '../cloud-threads'

const ADDRESS = 'https://cloud.example'
const TOKEN = 'ngat_secret'
const ORG = '01980000-0000-7000-8000-000000000001'
const THREAD = '01980000-0000-7000-8000-000000000002'

const world = { signedIn: true, address: ADDRESS as string | null, hasThreads: true, offers: true as boolean | Error, tokens: [] as string[], forgotten: 0, asked: [] as { url: URL; init: RequestInit }[], answers: [] as (() => Response)[] }
beforeEach(() => { Object.assign(world, { signedIn: true, address: ADDRESS, hasThreads: true, offers: true, tokens: [TOKEN], forgotten: 0, asked: [], answers: [] }) })

const threads = () => new CloudThreads({
  clientName: 'terminal-test',
  account: {
    status: () => ({ address: world.address, signedIn: world.signedIn, needsSignIn: !world.signedIn, signInPending: false, profile: null }) as never,
    hasThreads: () => world.hasThreads,
    offersThreads: async () => { if (world.offers instanceof Error) throw world.offers; return world.offers },
    getThreadsToken: async () => { const [token] = world.tokens; if (!token) throw new CloudNotSignedInError(); return token },
    forgetApiToken: () => { world.forgotten += 1; world.tokens.shift() },
  },
  fetch: (async (input: string | URL | Request, init: RequestInit = {}) => {
    world.asked.push({ url: new URL(String(input)), init })
    const answer = world.answers.length > 1 ? world.answers.shift()! : world.answers[0]!
    return answer()
  }) as typeof fetch,
})
const says = (status: number, code: string, details?: unknown, headers?: Record<string, string>) => () =>
  Response.json({ error: { code, message: `about ${code}`, requestId: 'req_1', ...(details === undefined ? {} : { details }) } }, { status, headers })
const header = (at: number, name: string) => new Headers(world.asked[at]!.init.headers).get(name)

describe('a call of the terminal', () => {
  it('goes to the cloud of the sign-in with its token, which does not come back', async () => {
    world.answers = [() => Response.json({ items: [], nextCursor: null })]
    const answer = await threads().call({ route: 'threads.list', params: { orgId: ORG }, query: { limit: 5 } })
    expect(answer).toMatchObject({ state: 'ok', address: ADDRESS })
    expect(world.asked).toHaveLength(1)
    expect(`${world.asked[0]!.url.origin}${world.asked[0]!.url.pathname}`).toBe(`${ADDRESS}/api/v1/orgs/${ORG}/threads`)
    expect(world.asked[0]!.url.searchParams.get('limit')).toBe('5')
    expect(header(0, 'authorization')).toBe(`Bearer ${TOKEN}`)
    expect(JSON.stringify(answer)).not.toContain(TOKEN)
  })

  it('the route about the organisations takes neither a thread nor an organisation', async () => {
    world.answers = [() => Response.json({ items: [] })]
    expect(await threads().call({ route: 'threads.places', query: { remote: ['https://git.test/a/b', 'c/d'] } })).toEqual({ state: 'ok', address: ADDRESS, value: { items: [] } })
    expect(world.asked[0]!.url.searchParams.getAll('remote')).toEqual(['https://git.test/a/b', 'c/d'])
  })

  it('a start carries its key, so that a second try after a cut line starts nothing twice', async () => {
    let tries = 0
    world.answers = [() => { tries += 1; if (tries === 1) throw new TypeError('fetch failed'); return says(409, 'conflict')() }]
    await threads().call({ route: 'threads.start', params: { orgId: ORG }, body: { task: 'x' }, key: 'one-key' })
    expect([header(0, 'idempotency-key'), header(1, 'idempotency-key')]).toEqual(['one-key', 'one-key'])
  })

  it('a refusal comes back as it was said', async () => {
    world.answers = [says(429, 'rate_limited', { limit: 5 }, { 'retry-after': '7' })]
    expect(await threads().call({ route: 'threads.stop', params: { orgId: ORG, threadId: THREAD } })).toEqual({
      state: 'refused', address: ADDRESS,
      refusal: { status: 429, code: 'rate_limited', message: expect.stringContaining('about rate_limited'), details: { limit: 5 }, requestId: 'req_1', retryAfterSeconds: 7 },
    })
  })

  it.each([
    ['another route', { route: 'orgs.delete', params: { orgId: ORG } }],
    ['no route', {}],
    ['something beside it', { route: 'threads.list', address: 'https://elsewhere.example' }],
    ['a part that is no text', { route: 'threads.list', params: { orgId: 5 } }],
    ['nothing', undefined],
  ])('%s is refused before anything goes out', async (_, call) => {
    await expect(threads().call(call)).rejects.toThrow()
    expect(world.asked).toHaveLength(0)
  })

  it('what the API would not take is refused here with the name of the field, and nothing goes out', async () => {
    const answer = await threads().call({ route: 'threads.start', params: { orgId: ORG }, body: { task: 7 } })
    expect(answer).toMatchObject({ state: 'refused', refusal: { status: 0 } })
    expect(JSON.stringify(answer)).toContain('task')
    expect(world.asked).toHaveLength(0)
  })
})

describe('the sign-in', () => {
  const list = () => threads().call({ route: 'threads.list', params: { orgId: ORG } })

  it('nobody signed in, here or any more: the address is named when there is one', async () => {
    world.signedIn = false
    expect(await list()).toEqual({ state: 'signed_out', address: ADDRESS })
    world.address = null
    expect(await list()).toEqual({ state: 'signed_out', address: null })
    expect(world.asked).toHaveLength(0)
  })

  it('without the threads: to sign in again where the cloud has them, not offered where it has none, and away when it does not answer', async () => {
    world.hasThreads = false
    expect(await list()).toEqual({ state: 'sign_in_again', address: ADDRESS })
    world.offers = false
    expect(await list()).toEqual({ state: 'not_offered', address: ADDRESS })
    world.offers = new TypeError('fetch failed')
    expect(await list()).toEqual({ state: 'unreachable', address: ADDRESS })
    expect(world.asked).toHaveLength(0)
  })

  it('a token that is over is renewed once, and the call goes again', async () => {
    world.tokens = ['old', 'new']
    world.answers = [says(401, 'unauthenticated'), () => Response.json({ items: [], nextCursor: null })]
    expect(await list()).toMatchObject({ state: 'ok' })
    expect([header(0, 'authorization'), header(1, 'authorization'), world.forgotten]).toEqual(['Bearer old', 'Bearer new', 1])
  })

  it('signed out under Connected apps: the second no is the answer, and it does not go round', async () => {
    world.tokens = ['old', 'new', 'newer']
    world.answers = [says(401, 'unauthenticated')]
    expect(await list()).toMatchObject({ state: 'refused', refusal: { status: 401, code: 'unauthenticated' } })
    expect(world.asked).toHaveLength(2)
    world.tokens = ['old']
    expect(await list()).toEqual({ state: 'signed_out', address: ADDRESS })
  })

  it('no network', async () => {
    world.answers = [() => { throw new TypeError('fetch failed') }]
    expect(await list()).toEqual({ state: 'unreachable', address: ADDRESS })
  }, 15_000)
})
