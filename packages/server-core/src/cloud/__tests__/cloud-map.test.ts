/**
 * The engine's line to the company map (USE-2): what goes out, what comes back, and every way in which it does not work. The network is made up; the token of this computer may
 * appear in the header of a request and nowhere else.
 */
import { beforeEach, describe, expect, it } from 'bun:test'
import { CloudNotSignedInError } from '../cloud-account'
import { CloudMap } from '../cloud-map'

const ADDRESS = 'https://cloud.example'
const TOKEN = 'ngat_secret'
const ORG = '01980000-0000-7000-8000-000000000001'
const ID = '01980000-0000-7000-8000-00000000000a'
const OTHER = '01980000-0000-7000-8000-00000000000b'
const PLACES = { as: { kind: 'person', name: 'Mia Member' }, onlyNumbers: false, items: [{ organisation: { id: ORG, slug: 'acme-dev', name: 'Acme' }, refused: null }] }

const world = { signedIn: true, address: ADDRESS as string | null, hasMap: true, offers: true as boolean | Error, tokens: [] as string[], forgotten: 0, wanted: [] as string[], asked: [] as { url: URL; init: RequestInit }[], answers: [] as ((init: RequestInit) => Response | Promise<Response>)[] }
beforeEach(() => { Object.assign(world, { signedIn: true, address: ADDRESS, hasMap: true, offers: true, tokens: [TOKEN], forgotten: 0, wanted: [], asked: [], answers: [] }) })

const map = (longestMs?: number) => new CloudMap({
  clientName: 'terminal-test', ...(longestMs === undefined ? {} : { longestMs }),
  account: {
    status: () => ({ address: world.address, signedIn: world.signedIn, needsSignIn: !world.signedIn, signInPending: false, profile: null }) as never,
    hasMap: () => world.hasMap,
    offersMap: async () => { if (world.offers instanceof Error) throw world.offers; return world.offers },
    wantsMap: (address) => { world.wanted.push(address) },
    getMapToken: async () => { const [token] = world.tokens; if (!token) throw new CloudNotSignedInError(); return token },
    forgetApiToken: () => { world.forgotten += 1; world.tokens.shift() },
  },
  fetch: (async (input: string | URL | Request, init: RequestInit = {}) => {
    world.asked.push({ url: new URL(String(input)), init })
    const answer = world.answers.length > 1 ? world.answers.shift()! : world.answers[0]!
    return answer(init)
  }) as typeof fetch,
})
const says = (status: number, code: string, details?: unknown, headers?: Record<string, string>) => () =>
  Response.json({ error: { code, message: `about ${code}`, requestId: 'req_1', ...(details === undefined ? {} : { details }) } }, { status, headers })
const header = (at: number, name: string) => new Headers(world.asked[at]!.init.headers).get(name)
const lines = (...all: unknown[]) => () => new Response(all.map((one) => (one === '' ? '\n' : `${JSON.stringify(one)}\n`)).join(''), { headers: { 'content-type': 'application/x-ndjson' } })
/** A question that goes on until somebody stops it. */
const endless = (begun?: () => void) => (init: RequestInit) => new Response(new ReadableStream({
  start(controller) {
    controller.enqueue(new TextEncoder().encode('\n'))
    init.signal!.addEventListener('abort', () => controller.error(init.signal!.reason))
    begun?.()
  },
}), { headers: { 'content-type': 'application/x-ndjson' } })
const ask = (id = ID) => ({ do: 'ask', orgId: ORG, body: { id, question: 'turnover of December', timeZone: 'Europe/Berlin' } }) as const

describe('a question of the terminal', () => {
  it('goes to the cloud of the sign-in with its token, which does not come back', async () => {
    world.answers = [lines({ step: { do: 'count', source: 'ERP' } }, '', { answer: { id: ID, result: 'card' } })]
    const answer = await map().call(ask())
    expect(answer).toEqual({ state: 'ok', address: ADDRESS, value: { answer: { id: ID, result: 'card' } } })
    const { url, init } = world.asked[0]!
    expect([world.asked.length, init.method, `${url.origin}${url.pathname}`, url.search]).toEqual([1, 'POST', `${ADDRESS}/api/v1/orgs/${ORG}/company-map/ask`, ''])
    expect(JSON.parse(init.body as string)).toMatchObject({ id: ID, question: 'turnover of December', timeZone: 'Europe/Berlin' })
    expect(header(0, 'authorization')).toBe(`Bearer ${TOKEN}`)
    expect(JSON.stringify(answer)).not.toContain(TOKEN)
  })

  it('where it can be asked comes back as the platform says it', async () => {
    world.answers = [() => Response.json(PLACES)]
    expect(await map().call({ do: 'places' })).toEqual({ state: 'ok', address: ADDRESS, value: PLACES })
    expect(world.asked[0]!.url.pathname).toBe('/api/v1/company-map/places')
  })

  it.each([
    ['why there is none', { error: 'budget', end: { scope: 'organisation' } }],
    ['that a rule for messages wants a word first', { ruled: 'asks', rules: ['Names'], of: ID, asked: [], key: 'k' }],
    ['that a rule stopped it', { ruled: 'refused', rules: ['Names'] }],
  ])('says %s', async (_, line) => {
    world.answers = [lines(line)]
    expect(await map().call(ask())).toEqual({ state: 'ok', address: ADDRESS, value: line } as never)
  })

  it('a refusal comes back as it was said', async () => {
    world.answers = [says(403, 'forbidden', { reason: 'closed' })]
    expect(await map().call(ask())).toMatchObject({ state: 'refused', address: ADDRESS, refusal: { status: 403, code: 'forbidden', message: expect.stringContaining('about forbidden'), details: { reason: 'closed' }, requestId: 'req_1' } })
  })

  it('one that breaks off, or that takes too long, has no answer: the same id can be asked again', async () => {
    world.answers = [lines({ step: { do: 'read', source: null } })]
    expect(await map().call(ask())).toEqual({ state: 'unreachable', address: ADDRESS })
    world.answers = [endless()]
    expect(await map(50).call(ask())).toEqual({ state: 'unreachable', address: ADDRESS })
  })

  it('somebody stops it: the line to the platform ends, and another question goes on', async () => {
    const begun = Promise.withResolvers<void>()
    const one = map()
    world.answers = [endless(() => begun.resolve())]
    const asked = one.call(ask())
    await begun.promise
    const both = one.call(ask(OTHER))
    await one.call({ do: 'stop', id: ID })
    expect(await asked).toEqual({ state: 'ok', address: ADDRESS, value: { stopped: true } })
    expect(world.asked.map(({ init }) => init.signal!.aborted)).toEqual([true, false])
    await one.call({ do: 'stop', id: OTHER })
    expect(await both).toMatchObject({ value: { stopped: true } })
    // nothing to stop
    expect(await one.call({ do: 'stop', id: ID })).toEqual({ state: 'ok', address: ADDRESS, value: null })
  })

  it.each([
    ['another work', { do: 'forget', id: ID }],
    ['something beside it', { do: 'places', address: 'https://elsewhere.example' }],
    ['an organisation that is a way out', { ...ask(), orgId: '../../me' }],
    ['a question without an id', { do: 'ask', orgId: ORG, body: { question: 'x' } }],
    ['nothing', undefined],
  ])('%s is refused before anything goes out', async (_, call) => {
    await expect(map().call(call)).rejects.toThrow()
    expect(world.asked).toHaveLength(0)
  })

  it('what the API would not take is refused here, and nothing goes out', async () => {
    expect(await map().call({ do: 'ask', orgId: ORG, body: { id: ID, question: '' } })).toMatchObject({ state: 'refused', refusal: { status: 0 } })
    expect(world.asked).toHaveLength(0)
  })
})

describe('the sign-in', () => {
  it('nobody signed in, here or any more: the address is named when there is one', async () => {
    world.signedIn = false
    expect(await map().call(ask())).toEqual({ state: 'signed_out', address: ADDRESS })
    world.address = null
    expect(await map().call(ask())).toEqual({ state: 'signed_out', address: null })
    expect(await map().call({ do: 'stop', id: ID })).toEqual({ state: 'signed_out', address: null })
    expect(world.asked).toHaveLength(0)
  })

  it('one that may not ask the map: to sign in again where the cloud has it, not offered where it has none, and away when it does not answer', async () => {
    world.hasMap = false
    expect(await map().call(ask())).toEqual({ state: 'sign_in_again', address: ADDRESS })
    // the next sign-in asks for it, although one before may have asked in vain
    expect(world.wanted).toEqual([ADDRESS])
    world.offers = false
    expect(await map().call(ask())).toEqual({ state: 'not_offered', address: ADDRESS })
    world.offers = new TypeError('fetch failed')
    expect(await map().call(ask())).toEqual({ state: 'unreachable', address: ADDRESS })
    expect(world.asked).toHaveLength(0)
  })

  it('a token that is over is renewed once, and the question goes again with the same id', async () => {
    world.tokens = ['old', 'new']
    world.answers = [says(401, 'unauthenticated'), lines({ answer: { id: ID } })]
    expect(await map().call(ask())).toMatchObject({ state: 'ok', value: { answer: { id: ID } } })
    expect([header(0, 'authorization'), header(1, 'authorization'), world.forgotten]).toEqual(['Bearer old', 'Bearer new', 1])
    expect(JSON.parse(world.asked[1]!.init.body as string)).toEqual(JSON.parse(world.asked[0]!.init.body as string))
  })
})
