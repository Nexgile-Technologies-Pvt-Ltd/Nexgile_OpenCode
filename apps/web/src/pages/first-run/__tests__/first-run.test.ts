/**
 * The first page after a first sign-in: which way in is offered, and what the one button sends. The terms, the name and
 * the area go before the way in, a second press sends only what is still open, and every refusal has its own outcome.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type Company, type CompanyOrg, type LegalRequirement } from '@nexgile/platform-client'
import { firstWay, FirstRun, mayCreate, NO_COMPANY, otherWays, wayOnceKnown, type FirstRunValues, type Way } from '../first-run'

const org = (n: number, more: Partial<CompanyOrg> = {}): CompanyOrg => ({
  orgId: `0190a000-0000-7000-8000-00000000000${n}`,
  name: `Northwind ${n}`,
  by: 'domain',
  invitedBy: null,
  role: 'editor',
  members: 3,
  colleagues: [],
  administrators: ['Marco Ruiz'],
  products: { specs: true, studio: true },
  seatFree: true,
  ...more,
})
const company = (more: Partial<Company> = {}): Company => ({ domain: 'northwind.test', suggestedName: 'Northwind', isHere: false, ask: null, mayStart: true, organisations: [], ...more })
const TERMS: LegalRequirement[] = [
  { document: 'terms', version: '2026-01', title: 'Terms', path: '/legal/terms' },
  { document: 'privacy', version: '2026-01', title: 'Privacy', path: '/legal/privacy' },
] as unknown as LegalRequirement[]
const VALUES: FirstRunValues = { name: ' Priya Shah ', area: 'product', company: { name: 'Northwind', slug: 'northwind' }, note: '' }
const NOTHING = { name: null, area: null }

const refusal = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code: code as never, message: 'test', details, routeId: 'me.company.join', requestId: 'req_1' })

/** A run whose calls are answered by `answers`, by route; every call is kept in order. */
function run(answers: Record<string, unknown> = {}) {
  const calls: Array<[string, unknown]> = []
  const answer = (route: string) => {
    const said = answers[route]
    if (said instanceof Error) throw said
    return said
  }
  const first = new FirstRun({
    client: { call: async (route: string, input: { body?: unknown }) => { calls.push([route, input.body]); return answer(route) } } as never,
    create: { submit: async values => { calls.push(['create', values]); return (answer('create') ?? { kind: 'created', slug: 'northwind', orgId: 'o' }) as never } },
    personal: { start: async () => { calls.push(['personal', null]); return (answer('personal') ?? { kind: 'opened', slug: 'personal-1', orgId: 'p' }) as never } },
    setCurrentOrg: async id => { calls.push(['current', id]) },
    refresh: async () => { calls.push(['refresh', null]) },
  })
  return { first, calls, routes: () => calls.map(([route]) => route) }
}

describe('the way in that is offered', () => {
  test('an organisation of the company comes first, one with a free seat before a full one', () => {
    expect(firstWay(company({ isHere: true, organisations: [org(1, { seatFree: false }), org(2)] }))).toMatchObject({ kind: 'join', org: { name: 'Northwind 2' } })
    expect(firstWay(company({ isHere: true, organisations: [org(1, { seatFree: false })] }))).toMatchObject({ kind: 'join', org: { name: 'Northwind 1' } })
  })

  test('the first of a company sets it up; a private address gets a space of its own', () => {
    expect(firstWay(company())).toEqual({ kind: 'create' })
    expect(firstWay(NO_COMPANY)).toEqual({ kind: 'personal' })
  })

  test('a page that could not ask at first starts from the answer, and leaves what somebody has begun where the company allows it', () => {
    const own: Way = { kind: 'personal' }
    const here = company({ isHere: true, organisations: [org(1)] })
    expect(wayOnceKnown(company(), own, false)).toEqual({ kind: 'create' })
    expect(wayOnceKnown(here, own, false)).toMatchObject({ kind: 'join' })
    expect(wayOnceKnown(company(), own, true)).toBe(own)
    expect(wayOnceKnown(here, own, true)).toBe(own)
    expect(wayOnceKnown(company(), { kind: 'create' }, true)).toEqual({ kind: 'create' })
    // it is here already, and not set up a second time
    expect(wayOnceKnown(here, { kind: 'create' }, true)).toMatchObject({ kind: 'join' })
    // it keeps its people in its organisation
    expect(wayOnceKnown(company({ isHere: true, mayStart: false }), own, true)).toEqual({ kind: 'wait' })
  })

  test('a company that is here and invites its people is asked, and not set up a second time', () => {
    const closed = company({ isHere: true, ask: { state: 'open' } })
    expect(mayCreate(closed)).toBe(false)
    expect(firstWay(closed)).toEqual({ kind: 'ask' })
    expect(otherWays(closed, { kind: 'ask' })).toEqual([{ kind: 'personal' }])
    expect(otherWays(closed, { kind: 'personal' })).toEqual([{ kind: 'ask' }])
  })

  test('a company that keeps its people in its own organisation: joining or asking, then only waiting', () => {
    const keeps = (more: Partial<Company>) => company({ isHere: true, mayStart: false, ...more })
    expect(firstWay(keeps({ ask: { state: 'open' } }))).toEqual({ kind: 'ask' })
    expect(otherWays(keeps({ ask: { state: 'open' } }), { kind: 'ask' })).toEqual([])
    expect(otherWays(keeps({ organisations: [org(1)] }), firstWay(keeps({ organisations: [org(1)] })))).toEqual([])
    const at = '2026-12-01T09:00:00.000Z'
    for (const ask of [{ state: 'waiting', at }, { state: 'declined', at, from: '2026-12-08T09:00:00.000Z' }] as const) {
      expect(firstWay(keeps({ ask }))).toEqual({ kind: 'wait' })
      expect(otherWays(keeps({ ask }), { kind: 'wait' })).toEqual([])
    }
    // an address that is not confirmed learns of no company, and is held to its decision all the same
    const unknown = company({ domain: null, suggestedName: null, mayStart: false })
    expect(mayCreate(unknown)).toBe(false)
    expect(firstWay(unknown)).toEqual({ kind: 'wait' })
  })

  test('asked or declined: a space of one\'s own, and no second request', () => {
    const at = '2026-12-01T09:00:00.000Z'
    for (const ask of [{ state: 'waiting', at }, { state: 'declined', at, from: '2026-12-08T09:00:00.000Z' }] as const) {
      const closed = company({ isHere: true, ask })
      expect(firstWay(closed)).toEqual({ kind: 'personal' })
      expect(otherWays(closed, { kind: 'personal' })).toEqual([])
    }
  })

  test('without a free seat its administrators are asked, instead of a button that does nothing', () => {
    const full = company({ isHere: true, ask: { state: 'open' }, organisations: [org(1, { seatFree: false })] })
    expect(firstWay(full)).toEqual({ kind: 'ask' })
    expect(otherWays(full, { kind: 'ask' })).toEqual([{ kind: 'personal' }])
    // an invitation of another organisation goes first
    expect(firstWay({ ...full, organisations: [org(1, { seatFree: false }), org(2)] })).toMatchObject({ kind: 'join', org: { name: 'Northwind 2' } })
  })

  test('the other ways are the ones the page does not show', () => {
    expect(otherWays(company(), { kind: 'create' })).toEqual([{ kind: 'personal' }])
    expect(otherWays(NO_COMPANY, { kind: 'personal' })).toEqual([{ kind: 'create' }])
    const two = company({ isHere: true, organisations: [org(1), org(2)] })
    expect(otherWays(two, { kind: 'join', org: org(1) }).map(way => (way.kind === 'join' ? way.org.name : way.kind))).toEqual(['Northwind 2', 'personal'])
  })
})

describe('what the button sends', () => {
  const join: Way = { kind: 'join', org: org(1) }

  test('the terms, then the name and the area, then joining; the organisation becomes the current one', async () => {
    const { first, calls } = run({ 'me.company.join': { orgId: org(1).orgId, slug: 'northwind', role: 'editor' } })
    expect(await first.start(join, VALUES, NOTHING, TERMS)).toEqual({ kind: 'opened', slug: 'northwind' })
    expect(calls).toEqual([
      ['legal.accept', [{ document: 'terms', version: '2026-01' }, { document: 'privacy', version: '2026-01' }]],
      ['me.update', { displayName: 'Priya Shah', workArea: 'product' }],
      ['me.company.join', { orgId: org(1).orgId }],
      ['current', org(1).orgId],
    ] as never)
  })

  test('nothing is sent about what is known already', async () => {
    const { first, routes } = run()
    expect(await first.start({ kind: 'personal' }, VALUES, { name: 'Priya Shah', area: 'product' }, [])).toEqual({ kind: 'opened', slug: 'personal-1' })
    expect(routes()).toEqual(['personal'])
  })

  test('without a name nothing is sent', async () => {
    const { first, calls } = run()
    expect(await first.start({ kind: 'create' }, { ...VALUES, name: '  ' }, NOTHING, TERMS)).toEqual({ kind: 'invalid', name: 'empty' })
    expect(calls).toEqual([])
  })

  test('a second press after a failure does not accept the same terms again', async () => {
    const answers: Record<string, unknown> = { create: { kind: 'failed', problem: { field: 'slug', key: 'web.createOrg.slugTaken' } } }
    const { first, routes } = run(answers)
    expect(await first.start({ kind: 'create' }, VALUES, NOTHING, TERMS)).toMatchObject({ kind: 'company' })
    delete answers.create
    expect(await first.start({ kind: 'create' }, VALUES, NOTHING, TERMS)).toEqual({ kind: 'opened', slug: 'northwind' })
    expect(routes()).toEqual(['legal.accept', 'me.update', 'create', 'me.update', 'create'])
  })

  test('terms that changed meanwhile are shown again, and nothing else is sent', async () => {
    const newer = [{ ...TERMS[0]!, version: '2026-02' }]
    const { first, routes } = run({ 'legal.accept': refusal(409, 'legal_version_outdated'), 'legal.required': { required: newer } })
    expect(await first.start(join, VALUES, NOTHING, TERMS)).toEqual({ kind: 'terms', documents: newer })
    expect(routes()).toEqual(['legal.accept', 'legal.required'])
  })

  test('faults of the company form are the form\'s', async () => {
    const { first } = run({ create: { kind: 'invalid', faults: { name: 'required' } } })
    expect(await first.start({ kind: 'create' }, VALUES, { name: 'Priya Shah', area: 'product' }, [])).toEqual({ kind: 'invalid', company: { name: 'required' } })
  })
})

describe('joining that is refused', () => {
  const join: Way = { kind: 'join', org: org(1) }
  const known = { name: 'Priya Shah', area: 'product' as const }
  const refused = async (error: Error) => {
    const { first, routes } = run({ 'me.company.join': error })
    return { outcome: await first.start(join, VALUES, known, []), routes: routes() }
  }

  test('every seat is taken: the page names the organisation', async () => {
    expect((await refused(refusal(402, 'quota_exceeded'))).outcome).toEqual({ kind: 'failed', problem: { key: 'web.firstRun.problem.full', values: { name: 'Northwind 1' } } })
  })

  test('it is not one to join any more: the page asks again', async () => {
    expect((await refused(refusal(404, 'not_found'))).outcome).toEqual({ kind: 'gone' })
  })

  test('joined in another tab: the session is read again', async () => {
    expect(await refused(refusal(409, 'conflict', { reason: 'already_member' }))).toEqual({ outcome: { kind: 'handled' }, routes: ['me.company.join', 'refresh'] })
  })

  test('the session ended: the shell goes on', async () => {
    expect((await refused(refusal(401, 'unauthenticated'))).outcome).toEqual({ kind: 'handled' })
  })

  test('anything else says so, with the number to give', async () => {
    expect((await refused(refusal(500, 'internal'))).outcome).toEqual({ kind: 'failed', problem: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_1' } } })
  })
})

describe('asking to be let in', () => {
  const ask = { state: 'waiting', at: '2026-12-01T09:00:00.000Z' }

  test('the terms, the name and the area go first, then the request with what the person wrote', async () => {
    const { first, calls } = run({ 'me.company.ask': ask })
    expect(await first.start({ kind: 'ask' }, { ...VALUES, note: ' Billing team ' }, NOTHING, TERMS)).toEqual({ kind: 'asked', ask } as never)
    expect(calls.map(([route]) => route)).toEqual(['legal.accept', 'me.update', 'me.company.ask'])
    expect(calls.at(-1)![1]).toEqual({ note: 'Billing team' })
    const empty = run({ 'me.company.ask': ask })
    await empty.first.start({ kind: 'ask' }, { ...VALUES, note: '  ' }, NOTHING, [])
    expect(empty.calls.at(-1)).toEqual(['me.company.ask', {}])
  })

  test('nobody to ask any more, or declined in another tab: the page asks again how it stands; another failure keeps the form', async () => {
    for (const error of [refusal(404, 'not_found'), refusal(409, 'conflict', { reason: 'declined', from: ask.at })]) {
      expect(await run({ 'me.company.ask': error }).first.start({ kind: 'ask' }, VALUES, NOTHING, [])).toEqual({ kind: 'gone' })
    }
    expect(await run({ 'me.company.ask': refusal(500, 'internal') }).first.start({ kind: 'ask' }, VALUES, NOTHING, [])).toMatchObject({ kind: 'failed', problem: { key: 'web.common.unexpectedWithId' } })
  })
})
