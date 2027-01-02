/** The content checks with a server of the company behind them (SAF-7): what it gets, what its answer does, and what happens while it is away. */
import { afterEach, describe, expect, test } from 'bun:test'
import type { CheckRequest } from '@nexgile/agent-spec/company-checks'
import { CheckAway, createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../../content-checks/index.ts'
import { type ContentPlace, type ContentRequest, type Json, NotNow, type WhyNotTo } from '../../contracts/index.ts'
import { companyServer, COMPANY_SECRET, type CompanyServer, type ServerFault } from '../../testing/index.ts'
import { type AreaCheck, type AreaChecks, createCompanyChecks, type HttpCheckServer } from '../index.ts'

const servers: Array<CompanyServer<unknown>> = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop()
})

async function setUp(answer: (request: CheckRequest) => object | Promise<object>, { check = {}, content = {}, server = {}, whyNotTo }: { whyNotTo?: WhyNotTo; check?: Partial<AreaCheck> | null; content?: object; server?: Partial<HttpCheckServer> } = {}) {
  const theirs = await companyServer(answer)
  servers.push(theirs)
  const warned: Array<Record<string, unknown>> = []
  const troubles: string[] = []
  const one: HttpCheckServer = { kind: 'http', id: 'export-control', name: 'Export control', target: { url: theirs.url, headers: { 'x-tenant': 'acme' }, tls: {} }, timeoutMs: 400, key: Buffer.from(COMPANY_SECRET), ...server }
  const checksOf = (): AreaChecks => (check === null ? {} : { [one.id]: { places: ['input', 'from_outside', 'to_model', 'to_system'], away: 'stop', ...check } })
  const store = { inArea: async (area: string, _: unknown, what: string) => void troubles.push(`${area} ${what}`) } as never
  const { outside } = createCompanyChecks({ servers: [one], checksOf, whyNotTo, send: fetch, own: { read: async () => '' }, readKey: async () => '', store, clock: { now: () => new Date() }, log: { warn: (event, details) => void warned.push({ event, ...details }) } })
  const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => parseContentPolicy(content), outside, ...(whyNotTo && { classes: { look: async () => null } }) })
  const look = <T extends Json>(value: T, place: ContentPlace = 'to_system', more: Partial<ContentRequest> = {}) => checks.check<T>({ areaId: 'sales', caseId: 'case-1', place, value, ...more } as ContentRequest<T>)
  return { theirs, checks, look, warned, troubles }
}

const CARD = '4111 1111 1111 1111'
const INPUT = { country: 'Atlantis', items: [{ name: 'Valve 12', count: 3 }], isUrgent: true, card: CARD }

describe('what the server gets', () => {
  test('the value with its fields and numbers, whose it is, and signs in the place of what the area hides', async () => {
    const { theirs, look } = await setUp(() => ({ decision: 'go_on' }))
    const answer = await look(INPUT, 'to_system', { about: { run: 'run-1', workflow: 'deliver', agent: 'packer', tool: { kind: 'action', id: 'send-parcel' } } })
    expect(answer).toMatchObject({ verdict: 'pass', value: { ...INPUT, card: '[card 1 kfzqt]' } })
    expect(answer.checks).toBeUndefined()
    expect(theirs.asked).toEqual([
      { version: 1, check: 'export-control', area: 'sales', place: 'to_system', case: 'case-1', run: 'run-1', workflow: 'deliver', agent: 'packer', tool: { kind: 'action', id: 'send-parcel' }, value: { ...INPUT, card: '[card 1 kfzqt]' } },
    ])
    expect(theirs.headers[0]!.get('x-tenant')).toBe('acme')
    expect(theirs.headers[0]!.get('content-type')).toBe('application/json')
  })

  test('a text alone, null for what nobody knows, and also a value without any text', async () => {
    const { theirs, look } = await setUp(() => ({ decision: 'go_on' }))
    await look('Hello', 'input')
    await look({}, 'to_system', { about: { tool: { kind: 'action', id: 'close-month' } } })
    expect(theirs.asked).toMatchObject([{ place: 'input', run: null, workflow: null, agent: null, tool: null, value: 'Hello' }, { tool: { kind: 'action', id: 'close-month' }, value: {} }])
  })

  test('nothing in a place that the area has not chosen, for an area without the check, and for a header or the key of a case', async () => {
    const chosen = await setUp(() => ({ decision: 'stop' }), { check: { places: ['to_system'] } })
    for (const place of ['input', 'from_outside', 'to_model'] as const) expect(await chosen.look('Hello', place)).toMatchObject({ verdict: 'pass' })
    expect(await chosen.look('A-1', 'to_system', { onlyHere: true })).toMatchObject({ verdict: 'pass' })
    expect(await chosen.checks.looksAtAnswers!({ areaId: 'sales', caseId: 'c' })).toBe(true)
    const none = await setUp(() => ({ decision: 'stop' }), { check: null })
    expect(await none.look(INPUT)).toMatchObject({ verdict: 'pass', gaps: [] })
    expect(await none.checks.looksAtAnswers!({ areaId: 'sales', caseId: 'c' })).toBe(false)
    expect([...chosen.theirs.asked, ...none.theirs.asked]).toEqual([])
  })

  test('also the answer of an agent, where only what the area wrote itself is looked for', async () => {
    const { theirs, look } = await setUp(({ value }) => ({ decision: JSON.stringify(value).includes('price') ? 'stop' : 'go_on' }))
    expect(await look('The price is 5.', 'to_system', { onlyOwn: true })).toMatchObject({ verdict: 'refuse' })
    expect(theirs.asked).toHaveLength(1)
  })

  test('nothing of a case whose class does not name the server (GRD-3): a person is asked, because it will never answer', async () => {
    const asked: unknown[] = []
    const whyNotTo: WhyNotTo = async (area, of, system) => (asked.push([area, of.textsOf, system]), of.textsOf?.includes('case-9') ? `Nothing of it may go to "${system}".` : null)
    for (const away of ['stop', 'ask'] as const) {
      const { theirs, look, troubles } = await setUp(() => ({ decision: 'go_on' }), { whyNotTo, check: { away } })
      expect(await look('The visit is on Friday.', 'to_system', { caseId: 'case-9' })).toMatchObject({ verdict: 'ask', gaps: [{ by: 'Export control' }] })
      // nothing is wrong with the server
      expect([theirs.asked, troubles]).toEqual([[], []])
      expect(await look('The visit is on Friday.')).toMatchObject({ verdict: 'pass' })
      expect(theirs.asked).toHaveLength(1)
    }
    expect(asked.slice(0, 2)).toEqual([['sales', ['case-9'], 'export-control'], ['sales', ['case-1'], 'export-control']])
  })

  test('the whole answer to a person: nothing of it is shown while it is written, when the area asks the server about answers', async () => {
    const settled = async (places: AreaCheck['places'] | null) => (await setUp(() => ({ decision: 'go_on' }), { check: places && { places } })).checks.settledTo!({ areaId: 'sales', caseId: 'c' }, 'Hello all. How are you? ')
    const free = await settled(null)
    expect(free).toBeGreaterThan(5)
    expect([await settled(['to_system']), await settled(['input', 'to_model'])]).toEqual([null, free])
  })

  test('nothing of a value with too many levels, which is refused in any case', async () => {
    let deep: Json = 'x'
    for (let i = 0; i < 250; i++) deep = [deep]
    const { theirs, look } = await setUp(() => ({ decision: 'go_on' }))
    expect(await look(deep)).toMatchObject({ verdict: 'refuse' })
    expect(theirs.asked).toEqual([])
  })
})

describe('what its answer does', () => {
  const reason = 'Atlantis is on the list.'

  test('stop: it does not go on, and people read the reason. No model does', async () => {
    const { look } = await setUp(({ value }) => ((value as typeof INPUT).country === 'Atlantis' ? { decision: 'stop', reason } : { decision: 'go_on' }))
    expect(await look(INPUT)).toMatchObject({ verdict: 'refuse', checks: [{ check: 'Export control', says: 'refuse', reason }], refusedBy: { name: 'Export control', reason, forPeople: true }, raisesApproval: false })
    expect(await look({ ...INPUT, country: 'Lyonesse' })).toMatchObject({ verdict: 'pass' })
  })

  test('ask: a person decides, and with their yes it goes on. Something from outside makes the next change wait', async () => {
    const { look } = await setUp(() => ({ decision: 'ask', reason }))
    expect(await look(INPUT)).toMatchObject({ verdict: 'ask', checks: [{ check: 'Export control', says: 'ask', reason }], raisesApproval: false })
    expect(await look(INPUT, 'to_model', { allowed: ['check:Export control'] })).toMatchObject({ verdict: 'pass', checks: [{ says: 'note', reason }] })
    expect(await look(INPUT, 'to_model', { allowed: ['check:Another'] })).toMatchObject({ verdict: 'ask' })
    expect(await look(INPUT, 'from_outside')).toMatchObject({ verdict: 'ask', raisesApproval: true })
  })

  test('note: only the record has it', async () => {
    const { look } = await setUp(() => ({ decision: 'note', reason }))
    expect(await look(INPUT)).toMatchObject({ verdict: 'pass', value: { country: 'Atlantis' }, checks: [{ says: 'note', reason }] })
  })

  test('hide: signs stand there, also for a number and the name of a field, and the true values come back for an action', async () => {
    const { look, checks } = await setUp(() => ({ decision: 'go_on', hide: [{ at: '/country' }, { at: '/items/0/count' }, { at: '/items/0/name', start: 0, end: 5 }, { words: 'isUrgent' }] }))
    const answer = await look(INPUT)
    expect(answer).toMatchObject({ verdict: 'pass', found: [{ kind: 'card', rule: 'hide', count: 1 }, { kind: 'own', by: 'Export control', rule: 'hide', count: 4, paths: ['/country', '/items/0/count', '/items/0/name', ''] }] })
    const signs = JSON.stringify(answer.value)
    for (const hidden of ['Atlantis', 'Valve', 'isUrgent', ':3']) expect(signs).not.toContain(hidden)
    expect(signs).toContain(' 12"')
    const { value } = await checks.reveal({ areaId: 'sales', caseId: 'case-1', value: answer.value })
    // a number that was hidden comes back as the text of it, as a card number does
    expect(value).toEqual({ ...INPUT, card: CARD.replaceAll(' ', ''), items: [{ name: 'Valve 12', count: '3' }] } as never)
  })

  test('hide: places over each other get one sign, and nothing between them stays', async () => {
    const text = 'Bluebird flies to Atlantis on Monday.'
    const { look } = await setUp(() => ({ decision: 'go_on', hide: [{ at: '', start: 0, end: 14 }, { at: '', start: 9, end: 26 }, { at: '', start: 9, end: 14 }, { at: '', start: 30, end: 36 }] }))
    expect(await look(text)).toMatchObject({ value: '[own 1 kfzqt] on [own 2 kfzqt].' })
  })

  test('hide: a place over a sign of ours leaves the sign, and hides what stands around it', async () => {
    const { look } = await setUp(({ value }) => ({ decision: 'go_on', hide: [{ at: '', start: 0, end: (value as string).length }] }))
    expect(await look(`Mia pays with ${CARD} today`)).toMatchObject({ value: '[own 1 kfzqt] [card 1 kfzqt] [own 2 kfzqt]' })
  })

  test('a rule of the area with the same name stays what it is', async () => {
    const { look } = await setUp(() => ({ decision: 'go_on', hide: [{ words: 'Atlantis' }] }), { content: { own: [{ name: 'Export control', words: ['Valve'], then: 'note' }] } })
    expect((await look(INPUT)).found).toMatchObject([{ kind: 'card' }, { kind: 'own', by: 'Export control', rule: 'note', count: 1 }, { kind: 'own', by: 'Export control', rule: 'hide', count: 1 }])
  })

  test('it lets nothing through that the area refuses', async () => {
    const { look } = await setUp(() => ({ decision: 'go_on' }), { content: { places: { to_system: { card: 'refuse' } } } })
    expect(await look(INPUT)).toMatchObject({ verdict: 'refuse' })
  })
})

describe('while it is away', () => {
  /** The work waits until the server is back, and nobody gets the text. */
  const waits = async (looked: Promise<unknown>) => {
    const err = await looked.catch((error: unknown) => error)
    expect(err).toBeInstanceOf(CheckAway)
    expect(NotNow.is(err)).toBe(true)
    expect((err as Error).message).toBe('The company wants "Export control" to look at this first, and it does not answer now.')
  }
  const FAULTS: Array<[string, ServerFault, code: string]> = [
    ['a page with 200', 'html', 'wrong_answer'], ['half of the answer', 'half', 'connection'], ['the line ends', 'gone', 'connection'], ['nothing', 'empty', 'wrong_answer'], ['no UTF-8', 'not_utf8', 'wrong_answer'],
    ['2 MB', 'far_too_long', 'answer_too_large'], ['a redirect', 'redirect', 'http_302'], ['500', { status: 500 }, 'http_500'], ['503 twice', { status: 503 }, 'http_503'], ['401', { status: 401 }, 'http_401'], ['201', { status: 201 }, 'http_201'],
    ['after the limit', { slow: 700 }, 'timeout'], ['another decision', { body: '{"decision":"maybe"}' }, 'wrong_answer'], ['a place that is not there', { body: '{"decision":"go_on","hide":[{"at":"/nothing"}]}' }, 'wrong_answer'],
  ]
  test.each(FAULTS)('%s: the area says what follows, and the operators hear of it', async (_, fault, code) => {
    for (const [away, verdict] of [['stop', 'waits'], ['ask', 'ask'], ['go_on', 'pass']] as const) {
      const { theirs, look, warned, troubles } = await setUp(() => ({ decision: 'go_on' }), { check: { away } })
      theirs.fails(fault)
      if (verdict === 'waits') await waits(look(INPUT))
      else {
        const answer = await look(INPUT)
        expect(answer).toMatchObject({ verdict, gaps: [{ kind: 'outside_check_failed', by: 'Export control', count: 1 }] })
        expect(answer.checks ?? []).toEqual(verdict === 'pass' ? [] : [{ check: 'Export control', says: 'ask', reason: null, isAway: true }])
        expect(answer.refusedBy).toBeUndefined()
      }
      expect(warned).toMatchObject([{ event: 'company_check_away', area: 'sales', check: 'export-control', why: code }])
      expect(troubles).toEqual(['sales checks.away'])
      // no request to anywhere else, and nothing of the text in the log
      expect(JSON.stringify(warned)).not.toMatch(/Atlantis|maybe|Sign in/)
    }
  })

  test('nobody is there at all, and the operators hear of it once', async () => {
    const { theirs, look, troubles, warned } = await setUp(() => ({ decision: 'go_on' }))
    await theirs.stop()
    await waits(look(INPUT))
    await waits(look(INPUT))
    expect(troubles).toHaveLength(1)
    expect(warned).toHaveLength(2)
  })

  test('a server that starts again just now is asked once more, with the same number and inside the time', async () => {
    const { theirs, look, warned } = await setUp(() => ({ decision: 'go_on' }))
    theirs.fails({ status: 503 }, 1)
    expect(await look(INPUT)).toMatchObject({ verdict: 'pass', gaps: [] })
    expect(theirs.headers.map((one) => one.get('webhook-id'))).toEqual([theirs.headers[0]!.get('webhook-id'), theirs.headers[0]!.get('webhook-id')])
    expect(warned).toEqual([])
    // what it refuses, it refuses
    theirs.fails({ status: 500 }, 1)
    await waits(look(INPUT))
    expect(theirs.asked).toHaveLength(3)
  })

  test('another secret: the server takes nothing, and the operators read what to look at', async () => {
    const { theirs, look, warned } = await setUp(() => ({ decision: 'go_on' }), { server: { key: Buffer.from('another-secret-that-nobody-knows') } })
    await waits(look(INPUT))
    expect(theirs.asked).toEqual([])
    expect(warned).toMatchObject([{ why: 'http_401' }])
  })

  test('more than 4 MB is not sent, and nothing waits for what never passes', async () => {
    const [text, reason] = ['ab cd '.repeat(800_000), 'this has more than 4 MB, and so much is not sent to it.']
    for (const [away, says] of [['stop', { verdict: 'refuse', refusedBy: { name: 'Export control', reason }, checks: [{ check: 'Export control', says: 'refuse', reason }] }], ['ask', { verdict: 'ask', checks: [{ check: 'Export control', says: 'ask', reason }] }], ['go_on', { verdict: 'pass', gaps: [{ kind: 'outside_check_failed' }] }]] as const) {
      const { theirs, look, warned } = await setUp(() => ({ decision: 'go_on' }), { check: { away } })
      expect(await look(text)).toMatchObject(says)
      if (away === 'ask') expect(await look(text, 'to_system', { allowed: ['check:Export control'] })).toMatchObject({ verdict: 'pass', checks: [{ says: 'note', reason }] })
      expect(theirs.asked).toEqual([])
      expect(warned[0]).toMatchObject({ why: 'too_large' })
    }
  })

  test('nobody is asked about what an agent answers, so without the server that waits too', async () => {
    const { theirs, look } = await setUp(() => ({ decision: 'go_on' }), { check: { away: 'ask' } })
    theirs.fails('gone')
    await waits(look('The parcel is on its way.', 'to_system', { onlyOwn: true }))
    await waits(look('The parcel is on its way.', 'to_system', { forPerson: true }))
    expect(await look('The parcel is on its way.')).toMatchObject({ verdict: 'ask' })
    // the yes of a person was for a server that is away
    expect(await look('The parcel is on its way.', 'to_model', { allowed: ['check:Export control'] })).toMatchObject({ verdict: 'pass' })
  })

  test('what the area refuses itself is refused, and does not wait for the server', async () => {
    const { theirs, look } = await setUp(() => ({ decision: 'go_on' }), { content: { places: { to_system: { card: 'refuse' } } } })
    theirs.fails('gone')
    expect(await look(INPUT)).toMatchObject({ verdict: 'refuse', found: [{ kind: 'card', rule: 'refuse' }] })
  })

  test('somebody stops the run in the middle: the request ends, and nobody is told that the server is away', async () => {
    const { theirs, checks, warned } = await setUp(() => ({ decision: 'go_on' }), { server: { timeoutMs: 5_000 } })
    theirs.fails({ slow: 3_000 })
    const stop = new AbortController()
    const asked = checks.check({ areaId: 'sales', caseId: 'case-1', place: 'to_system', value: INPUT }, stop.signal)
    setTimeout(() => stop.abort(new Error('stopped by Olivia')), 60)
    const before = performance.now()
    expect(await asked.catch((err: Error) => err.message)).toBe('stopped by Olivia')
    expect(performance.now() - before).toBeLessThan(1_000)
    expect(warned).toEqual([])
  })
})

test('two servers: each one is asked, what the first hides the second does not see, and the stricter one holds', async () => {
  const [first, second] = [await companyServer(() => ({ decision: 'ask', reason: 'Look at it.', hide: [{ at: '/country' }] })), await companyServer(() => ({ decision: 'stop', reason: 'No.' }))]
  servers.push(first, second)
  const one = (id: string, url: string): HttpCheckServer => ({ kind: 'http', id, name: id, target: { url, headers: {}, tls: {} }, timeoutMs: 1_000, key: Buffer.from(COMPANY_SECRET) })
  const { outside } = createCompanyChecks({ servers: [one('a', first.url), one('b', second.url)], checksOf: () => ({ a: { places: ['to_system'], away: 'stop' }, b: { places: ['to_system'], away: 'stop' } }), send: fetch, own: { read: async () => '' }, readKey: async () => '', store: { inArea: async () => {} } as never, clock: { now: () => new Date() }, log: { warn: () => {} } })
  const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => parseContentPolicy({}), outside })
  expect(await checks.check({ areaId: 'sales', caseId: 'case-1', place: 'to_system', value: { country: 'Atlantis' } })).toMatchObject({ verdict: 'refuse', value: { country: '[own 1 kfzqt]' }, checks: [{ check: 'a', says: 'ask' }, { check: 'b', says: 'refuse' }], refusedBy: { name: 'b' } })
  expect(second.asked).toMatchObject([{ value: { country: '[own 1 kfzqt]' } }])
})
