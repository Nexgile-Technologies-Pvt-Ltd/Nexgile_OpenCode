/**
 * The company map for the chats of this computer (USE-2): where it can be asked, one question with every way to end, and what of it is there afterwards. An answer may stand in the memory of the
 * app and nowhere else, and only for the person who asked.
 */
import { beforeEach, describe, expect, it } from 'bun:test'
import type { OwnMapAsked } from '@nexgile/shared/cloud/company-map'
import { CloudNotSignedInError } from '../cloud-account'
import { OwnMap } from '../own-map'

const ADDRESS = 'https://cloud.example'
const [ORG, OTHER_ORG] = ['01980000-0000-7000-8000-000000000001', '01980000-0000-7000-8000-000000000002']
const [ID, NEXT] = ['01980000-0000-7000-8000-00000000000a', '01980000-0000-7000-8000-00000000000b']
const ACME = { id: ORG, slug: 'acme-dev', name: 'Acme' }
const HOUR = 60 * 60_000
const ANSWER = { id: ID, question: 'What was the turnover in December?', follows: null, result: 'card', card: { value: '48210.55' }, reasons: [], closest: [], which: null, no: null, connection: null, startedAt: '2027-01-01T10:00:00.000Z' }

const world = { address: ADDRESS as string | null, signedIn: true, hasMap: true, now: 0, places: [] as unknown[], placesSay: null as (() => Response | Promise<Response>) | null, sent: [] as { path: string; body: Record<string, unknown> | null }[], answers: [] as ((init: RequestInit) => Response | Promise<Response>)[], warned: [] as string[] }
beforeEach(() => { Object.assign(world, { address: ADDRESS, signedIn: true, hasMap: true, now: 1_000_000, places: [{ organisation: ACME, refused: null }], placesSay: null, sent: [], answers: [], warned: [] }) })

const own = (status?: () => never) => new OwnMap({
  address: () => world.address, now: () => world.now, waits: [1, 1], log: { warn: (line) => { world.warned.push(line) } },
  account: {
    status: status ?? (() => ({ address: world.address, signedIn: world.signedIn, needsSignIn: !world.signedIn, signInPending: false, profile: null }) as never),
    hasMap: () => world.hasMap, offersMap: async () => true, wantsMap: () => undefined, forgetApiToken: () => undefined,
    getMapToken: async () => { if (!world.signedIn) throw new CloudNotSignedInError(); return 'ngat_secret' },
    getApiToken: async () => { if (!world.signedIn) throw new CloudNotSignedInError(); return 'ngat_secret' },
  },
  fetch: (async (input: string | URL | Request, init: RequestInit = {}) => {
    const path = new URL(String(input)).pathname
    world.sent.push({ path, body: typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null })
    if (path.endsWith('/places')) return world.placesSay ? world.placesSay() : Response.json({ as: { kind: 'person', name: 'Mia Member' }, onlyNumbers: false, items: world.places })
    return (world.answers.length > 1 ? world.answers.shift()! : world.answers[0]!)(init)
  }) as typeof fetch,
})
const lines = (...all: unknown[]) => () => new Response(all.map((one) => `${JSON.stringify(one)}\n`).join(''), { headers: { 'content-type': 'application/x-ndjson' } })
const says = (status: number, code: string, details?: unknown, headers?: Record<string, string>) => () =>
  Response.json({ error: { code, message: `about ${code}`, requestId: 'req_1', ...(details === undefined ? {} : { details }) } }, { status, headers })
const endless = (begun?: () => void) => (init: RequestInit) => new Response(new ReadableStream({
  start(controller) {
    controller.enqueue(new TextEncoder().encode(`${JSON.stringify({ step: { do: 'count', source: 'ERP' } })}\n`))
    init.signal!.addEventListener('abort', () => controller.error(init.signal!.reason))
    begun?.()
  },
}), { headers: { 'content-type': 'application/x-ndjson' } })
const question = { do: 'ask', id: ID, orgId: ORG, question: 'turnover of December', timeZone: 'Europe/Berlin' } as const
const asks = () => world.sent.filter(({ path }) => path.endsWith('/company-map/ask'))
const ended = async (map: OwnMap, call: Record<string, unknown> = question) => ((await map.call(call)) as OwnMapAsked).end

describe('where it can be asked', () => {
  it('in the organisations that take questions of this person, asked once in a minute', async () => {
    world.places = [{ organisation: ACME, refused: null }, { organisation: { id: OTHER_ORG, slug: 'globex-dev', name: 'Globex' }, refused: 'off' }]
    const map = own()
    expect(map.isOffered()).toBe(false)
    expect(await map.where()).toEqual({ state: 'there', address: ADDRESS, places: [ACME] })
    expect(map.isOffered()).toBe(true)
    await map.look()
    expect(world.sent).toHaveLength(1)
    world.now += 61_000
    await map.look()
    expect(world.sent).toHaveLength(2)
  })

  it('a sign-in of before the map says that another one is worth it, and the tool is there to say so', async () => {
    world.places = [{ organisation: ACME, refused: 'sign_in' }]
    const map = own()
    expect(await map.where()).toEqual({ state: 'sign_in', address: ADDRESS, places: [ACME] })
    expect(map.isOffered()).toBe(true)
  })

  it.each([
    ['nobody is signed in', () => { world.address = null }, 0],
    ['no organisation has one', () => { world.places = [{ organisation: ACME, refused: 'off' }] }, 1],
    ['a cloud of before does not know the question', () => { world.placesSay = says(404, 'not_found') }, 1],
    ['a sign-in of long ago may not ask', () => { world.placesSay = says(403, 'forbidden', { requiredScopes: ['data:read'] }) }, 1],
  ])('nowhere when %s', async (_, make, requests) => {
    make()
    const map = own()
    expect((await map.where()).state).toBe('none')
    expect(map.isOffered()).toBe(false)
    expect(world.sent).toHaveLength(requests)
  })

  it('while the cloud does not answer it stays what it was, and is asked again after ten seconds', async () => {
    const map = own()
    await map.where()
    world.now += 61_000
    world.placesSay = says(503, 'unavailable')
    expect((await map.where()).state).toBe('there')
    world.placesSay = null
    world.places = []
    world.now += 11_000
    expect((await map.where()).state).toBe('none')
  })

  it('whoever listens hears of each change once', async () => {
    const map = own()
    let heard = 0
    const end = map.onChanged(() => { heard += 1 })
    await map.where()
    world.now += 61_000
    await map.where()
    expect(heard).toBe(1)
    world.places = []
    world.now += 61_000
    await map.where()
    expect(heard).toBe(2)
    end()
    world.address = null
    await map.where()
    expect(heard).toBe(2)
  })
})

describe('a question', () => {
  it('goes to the route of Ask, and its answer is there for the card', async () => {
    world.answers = [lines({ step: { do: 'count', source: 'ERP' } }, { answer: ANSWER })]
    const map = own()
    await map.where()
    const asked = await map.call(question) as OwnMapAsked
    expect(asked).toEqual({ id: ID, organisation: ACME, address: ADDRESS, question: ANSWER.question, follows: null, end: { answer: ANSWER } } as never)
    expect(asks()).toEqual([{ path: `/api/v1/orgs/${ORG}/company-map/ask`, body: { id: ID, question: 'turnover of December', follows: null, timeZone: 'Europe/Berlin' } }])
    expect(await map.call({ do: 'look', id: ID })).toEqual(asked)
    expect(map.answerOf(ID)).toEqual(asked)
  })

  it('opened by its id alone it has no words of ours, and the answer brings them', async () => {
    world.answers = [lines({ answer: ANSWER })]
    const map = own()
    expect(await map.call({ do: 'look', id: ID })).toBeNull()
    const asked = await map.call({ do: 'ask', id: ID, orgId: ORG, timeZone: 'UTC' }) as OwnMapAsked
    expect(asked.question).toBe(ANSWER.question)
    expect(asks()[0]!.body).toEqual({ id: ID, timeZone: 'UTC' })
  })

  it('asked twice at once it is one, and both get its answer', async () => {
    world.answers = [lines({ answer: ANSWER })]
    const map = own()
    const [one, other] = await Promise.all([map.call(question), map.call(question)])
    expect(one).toEqual(other)
    expect(asks()).toHaveLength(1)
  })

  it('a line that breaks is tried again with the same id, until it is too often', async () => {
    world.answers = [lines({ step: { do: 'read', source: null } }), lines({ answer: ANSWER })]
    expect(await ended(own())).toHaveProperty('answer')
    expect(asks().map(({ body }) => body!.id)).toEqual([ID, ID])
    world.sent = []
    world.answers = [says(503, 'unavailable')]
    expect(await ended(own())).toEqual({ problem: { why: 'away' } })
    expect(asks()).toHaveLength(3)
  })

  it('while it is asked a window sees what is done, waits for it and can stop it', async () => {
    const begun = Promise.withResolvers<void>()
    world.answers = [endless(() => begun.resolve())]
    const map = own()
    const going = map.call(question) as Promise<OwnMapAsked>
    await begun.promise
    expect(await map.call({ do: 'look', id: ID })).toBe('asking')
    const waits = map.call({ do: 'wait', id: ID })
    while (await map.call({ do: 'step', id: ID }) === null) await Bun.sleep(1)
    expect(await map.call({ do: 'step', id: ID })).toEqual({ do: 'count', source: 'ERP' })
    await map.call({ do: 'stop', id: ID })
    expect((await going).end).toEqual({ stopped: true })
    expect(await waits).toEqual(await going)
    expect(await map.call({ do: 'step', id: ID })).toBeNull()
  })

  it('the turn that asked it is stopped: so is the question', async () => {
    const begun = Promise.withResolvers<void>()
    world.answers = [endless(() => begun.resolve())]
    const stop = new AbortController()
    const going = own().ask({ id: ID, orgId: ORG, question: 'x', follows: null }, stop.signal)
    await begun.promise
    stop.abort()
    expect((await going).end).toEqual({ stopped: true })
    world.sent = []
    expect((await own().ask({ id: NEXT, orgId: ORG, question: 'x', follows: null }, stop.signal)).end).toEqual({ stopped: true })
    expect(asks()).toHaveLength(0)
  })

  it.each([
    ['a budget that is used', says(402, 'quota_exceeded', { limitKey: 'budget', scope: 'person', work: 'all', period: 'day', amountUsd: 25, resetsAt: '2027-01-02T00:00:00.000Z', timeZone: 'UTC' }), { why: 'budget', end: { scope: 'person' } }],
    ['the switch is off', says(403, 'feature_disabled'), { why: 'off' }],
    ['the one before is gone', says(409, 'conflict', { reason: 'before' }), { why: 'before' }],
    ['it is somebody else’s', says(404, 'not_found'), { why: 'gone' }],
    ['no right any more', says(403, 'forbidden'), { why: 'access' }],
    ['a sign-in without the map', says(403, 'forbidden', { requiredScopes: ['data:read'] }), { why: 'sign_in' }],
    ['too many', says(429, 'rate_limited', undefined, { 'retry-after': '12' }), { why: 'limited_calls', seconds: 12 }],
    ['a reason of the answer', lines({ error: 'credentials' }), { why: 'credentials' }],
  ])('%s', async (_, answer, problem) => {
    world.answers = [answer]
    expect(await ended(own())).toMatchObject({ problem })
  })

  it('this computer is signed out, or its sign-in never asked for the map', async () => {
    world.signedIn = false
    expect(await ended(own())).toEqual({ problem: { why: 'signed_out' } })
    Object.assign(world, { signedIn: true, hasMap: false })
    expect(await ended(own())).toEqual({ problem: { why: 'sign_in' } })
    expect(asks()).toHaveLength(0)
  })

  it('a rule that asks gets its word, and what it let through is not asked about again', async () => {
    const [KEY, NAME] = ['k'.repeat(43), 'n'.repeat(22)]
    const asksFirst = { ruled: 'asks', rules: ['Names'], of: ID, asked: [NAME], key: KEY }
    world.answers = [lines(asksFirst), lines({ ruled: 'kept', did: 'let_through', rules: ['Names'], message: 'turnover of Ms X', key: KEY, through: [NAME] }, { error: 'timeout' }), lines({ answer: ANSWER })]
    const map = own()
    expect(await ended(map)).toEqual({ asks: asksFirst } as never)
    const second = await map.call({ do: 'ask', id: ID, orgId: ORG, timeZone: 'UTC', rules: { key: KEY, through: [], said: { of: ID, goesOn: true, asked: [NAME] } } }) as OwnMapAsked
    // its words go along: the platform has none of a question that it never asked
    expect(asks()[1]!.body).toMatchObject({ question: 'turnover of December', rules: { key: KEY, through: [], said: { goesOn: true } } })
    expect(second).toMatchObject({ question: 'turnover of Ms X', underRules: { did: 'let_through', rules: ['Names'] }, end: { problem: { why: 'timeout' } } })
    await map.call({ do: 'ask', id: NEXT, orgId: ORG, question: 'and in France?', follows: ID, timeZone: 'UTC' })
    expect(asks()[2]!.body).toMatchObject({ follows: ID, rules: { key: KEY, through: [NAME] } })
  })

  it('a rule that refuses says which one', async () => {
    world.answers = [lines({ ruled: 'refused', rules: ['Names'] })]
    expect(await ended(own())).toEqual({ refused: { ruled: 'refused', rules: ['Names'] } })
  })

  it('a step that this app has no word for is one that it has', async () => {
    const seen = Promise.withResolvers<void>()
    world.answers = [(init) => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{"step":{"do":"dream","source":"ERP"}}\n')); init.signal!.addEventListener('abort', () => controller.error(new Error('stopped'))); seen.resolve() } }), { headers: { 'content-type': 'application/x-ndjson' } })]
    const map = own()
    const going = map.call(question)
    await seen.promise
    while (await map.call({ do: 'step', id: ID }) === null) await Bun.sleep(1)
    expect(await map.call({ do: 'step', id: ID })).toEqual({ do: 'read', source: null })
    await map.call({ do: 'stop', id: ID })
    await going
  })

  it.each([
    ['another work', { do: 'forget', id: ID }], ['an id that is none', { ...question, id: 'x' }], ['an organisation that is a way out', { ...question, orgId: '../../me' }],
    ['no words', { ...question, question: ' ' }], ['something beside it', { ...question, address: 'https://elsewhere.example' }], ['nothing', undefined],
  ])('%s is refused before anything goes out', async (_, call) => {
    await expect(own().call(call)).rejects.toThrow()
    expect(world.sent).toHaveLength(0)
  })
})

describe('what stays', () => {
  const asked = async () => {
    world.answers = [lines({ answer: ANSWER })]
    const map = own()
    await map.where()
    await map.call(question)
    return map
  }

  it('an answer is gone after an hour', async () => {
    const map = await asked()
    world.now += HOUR - 1
    expect(map.answerOf(ID)).not.toBeNull()
    world.now += 1
    expect(map.answerOf(ID)).toBeNull()
  })

  it('and as soon as somebody else signs in, or this person out', async () => {
    const map = await asked()
    world.address = null
    map.accountChanged()
    expect(map.answerOf(ID)).toBeNull()
    expect(map.isOffered()).toBe(false)
  })

  it('somebody else at the same address does not find it either', async () => {
    const map = await asked()
    world.signedIn = false
    world.address = null
    map.accountChanged()
    world.address = ADDRESS
    world.signedIn = true
    map.accountChanged()
    expect(map.answerOf(ID)).toBeNull()
  })

  it('a question that is on its way while the sign-in changes ends, and nothing of it is kept', async () => {
    const begun = Promise.withResolvers<void>()
    world.answers = [endless(() => begun.resolve())]
    const map = own()
    await map.where()
    const going = map.call(question) as Promise<OwnMapAsked>
    await begun.promise
    world.address = null
    map.accountChanged()
    // nobody stopped it
    expect((await going).end).toEqual({ problem: { why: 'signed_out' } })
    expect(map.answerOf(ID)).toBeNull()
  })

  it('at most 200, the oldest goes first', async () => {
    world.answers = [lines({ answer: ANSWER })]
    const map = own()
    const ids = Array.from({ length: 201 }, (_, at) => `01980000-0000-7000-8000-${String(at).padStart(12, '0')}`)
    for (const id of ids) await map.call({ ...question, id })
    expect([map.answerOf(ids[0]!), map.answerOf(ids[1]!) === null]).toEqual([null, false])
  })

  it('what is written to the log of the app says nothing of a question', async () => {
    world.answers = [() => { throw new TypeError('turnover of December') }]
    await own().call(question)
    // what nobody expected, with words of the question in it
    expect(await ended(own(() => { throw new TypeError('turnover of December') }))).toEqual({ problem: { why: 'away' } })
    expect(world.warned).toEqual(['[company-map] a question could not be sent: TypeError'])
  })
})
