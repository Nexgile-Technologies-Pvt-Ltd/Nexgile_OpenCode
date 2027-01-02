/** One list for all four services (SAF-6): what they get, what follows from their answers, and what happens while they are away. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { CheckAway, createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../../../content-checks/index.ts'
import type { ContentPlace, ContentRequest, HarmLevel, Json } from '../../../contracts/index.ts'
import { type ContentVendor, type ContentVendors, KNOWN, MADE_UP_AWS, MADE_UP_KEY, startContentVendors } from '../../../testing/index.ts'
import { type AreaCheck, type AreaChecks, type CloudServer, createCompanyChecks } from '../../index.ts'

let vendors: ContentVendors
const before = { ...process.env }
/** What the library of Amazon looks at first, on a machine that has an identity of its own there. */
const ofAws = () => Object.keys(process.env).filter((name) => name.startsWith('AWS_'))
beforeAll(() => {
  vendors = startContentVendors()
  for (const name of ofAws()) delete process.env[name]
  Object.assign(process.env, vendors.env)
})
afterAll(async () => {
  for (const name of [...ofAws(), ...Object.keys(vendors.env)]) delete process.env[name]
  Object.assign(process.env, before)
  await vendors.close()
})
afterEach(() => vendors.reset())

const key = (env: string) => ({ env })
const KEYS: Record<string, string> = { CLOUD_KEY: MADE_UP_KEY, AWS_ID: MADE_UP_AWS.accessKeyId, AWS_SECRET: MADE_UP_AWS.secretAccessKey, AZURE_SECRET: 'made-up-azure-secret' }

interface Service {
  vendor: ContentVendor
  server: CloudServer
  /** The same service with another way to be let in. */
  others: Array<[string, Partial<CloudServer>]>
  /** What it says itself for `<threats medium>`, and null when it only blocks. */
  threat: string | null
  /** It gives a mark for `<attack>` in a text from outside. */
  attack: string | null
  longest: number
  /** How a request is refused, with the word of the vendor. */
  tooMany(): Response
  wrong: unknown[]
}
const all = <Kind extends CloudServer['kind']>(kind: Kind, path = '') => ({ kind, id: 'cloud', name: 'Cloud', timeoutMs: 600, target: { url: `${vendors.address}${path}`, headers: {}, tls: {} } })
const services: Array<[string, () => Service]> = [
  ['Azure AI Content Safety', () => ({
    vendor: 'azure', threat: 'Violence', attack: 'Prompt Shields', longest: 10_000,
    server: { ...all('azure-content-safety'), access: 'machine', signInAddress: 'https://login.microsoftonline.com', audience: 'https://cognitiveservices.azure.com', lists: KNOWN.lists, orders: true },
    others: [['a key', { access: { key: key('CLOUD_KEY') } }], ['an application', { access: { tenant: 'made-up-tenant', clientId: 'runtime', secret: key('AZURE_SECRET') } }]],
    tooMany: () => Response.json({ error: { code: 'TooManyRequests', message: 'kfzqt' } }, { status: 429 }),
    wrong: [{}, { categoriesAnalysis: [{ category: 'Hate' }] }, { categoriesAnalysis: {} }],
  })],
  ['Amazon Bedrock Guardrails', () => ({
    vendor: 'amazon', threat: 'VIOLENCE', attack: 'PROMPT_ATTACK', longest: 12_000,
    server: { ...all('bedrock-guardrail'), region: KNOWN.region, guardrail: KNOWN.guardrail, version: '3', access: 'machine' },
    others: [['keys', { access: { accessKeyId: key('AWS_ID'), secretAccessKey: key('AWS_SECRET') } }], ['the ARN of the guardrail', { guardrail: `arn:aws:bedrock:eu-central-1:111122223333:guardrail/${KNOWN.guardrail}` }]],
    tooMany: () => Response.json({ message: 'kfzqt' }, { status: 429, headers: { 'x-amzn-errortype': 'ThrottlingException:http://internal.amazon.com/coral/' } }),
    wrong: [{}, { action: 'SOMETHING', assessments: [] }, { action: 'GUARDRAIL_INTERVENED', assessments: [{ sensitiveInformationPolicy: { piiEntities: [{ type: 'EMAIL', match: 'not-in-the-text', action: 'ANONYMIZED' }] } }] }],
  })],
  ['Google Model Armor', () => ({
    vendor: 'google', threat: 'dangerous', attack: 'pi_and_jailbreak', longest: 60_000,
    server: { ...all('model-armor'), project: KNOWN.project, location: KNOWN.location, template: KNOWN.template, access: 'machine' },
    others: [],
    tooMany: () => Response.json({ error: { code: 429, message: 'kfzqt', status: 'RESOURCE_EXHAUSTED' } }, { status: 429 }),
    wrong: [{}, { sanitizationResult: {} }, { sanitizationResult: { filterMatchState: 'MATCH_FOUND', filterResults: { sdp: { sdpFilterResult: { inspectResult: { matchState: 'MATCH_FOUND', findings: [{ infoType: 'EMAIL_ADDRESS', location: { codepointRange: { start: '4', end: '900' } } }] } } } } } }],
  })],
  ['NVIDIA NeMo Guardrails', () => ({
    vendor: 'nvidia', threat: null, attack: null, longest: 10_000,
    server: { ...all('nemo-guardrails', '/v1/checks'), config: KNOWN.config, model: 'made-up/model', access: { key: key('CLOUD_KEY') } },
    others: [],
    tooMany: () => Response.json({ error: { message: 'kfzqt', type: 'rate_limit_error', code: 'rate_limit_exceeded' } }, { status: 429 }),
    wrong: [{}, { status: 'modified' }, []],
  })],
]

function setUp(server: CloudServer, { check = {}, content = {}, isAsked = true }: { check?: Partial<AreaCheck>; content?: object; isAsked?: boolean } = {}) {
  const warned: Array<Record<string, unknown>> = []
  const troubles: string[] = []
  let now = 0
  const company = createCompanyChecks({
    servers: [server], checksOf: (): AreaChecks => (isAsked ? { cloud: { places: ['input', 'from_outside', 'to_model', 'to_system'], away: 'stop', found: 'ask', ...check } } : {}), send: vendors.fetch as never, env: vendors.env,
    own: { read: async (place) => KEYS[(place as { env: string }).env] ?? Promise.reject(new Error('no key')) }, readKey: async (_area, _server, place) => KEYS[(place as { env: string }).env] ?? Promise.reject(new Error('no key')),
    store: { inArea: async (area: string, _: unknown, what: string) => void troubles.push(`${area} ${what}`) } as never, clock: { now: () => new Date(Date.now() + now) }, log: { warn: (event, details) => void warned.push({ event, ...details }) },
  })
  const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => parseContentPolicy(content), outside: company.outside })
  const look = <T extends Json>(value: T, place: ContentPlace = 'to_system', more: Partial<ContentRequest> = {}, signal?: AbortSignal) => checks.check<T>({ areaId: 'sales', caseId: 'case-1', place, value, ...more } as ContentRequest<T>, signal)
  return { company, checks, look, warned, troubles, later: (ms: number) => void (now += ms) }
}
const textsOf = (vendor: ContentVendor) => vendors.seen.filter((one) => one.vendor === vendor && !one.path.includes('shieldPrompt')).flatMap(({ texts }) => texts)
const LEVELS: HarmLevel[] = ['low', 'medium', 'high']

describe.each(services)('%s', (_name, of) => {
  test('a harmless text goes on, and nobody hears of it. The service accepts every request as it was written', async () => {
    const { server, vendor } = of()
    const { look, warned } = setUp(server)
    for (const place of ['input', 'from_outside', 'to_model', 'to_system'] as const) {
      const answer = await look({ note: 'Two chairs for Lyon.', count: 2, more: ['Grüße an <b>alle</b>', 'مرحبا بالعالم', '😀 ok'] }, place)
      expect(answer).toMatchObject({ verdict: 'pass', found: [], marks: [], gaps: [] })
      expect(answer.checks).toBeUndefined()
      expect(answer.harms).toBeUndefined()
    }
    expect([vendors.refused, warned]).toEqual([[], []])
    // the texts of one value go in one request, with the names of its fields, in which somebody could write too
    expect(textsOf(vendor)).toEqual(Array(4).fill('note\nTwo chairs for Lyon.\ncount\nmore\nGrüße an <b>alle</b>\nمرحبا بالعالم\n😀 ok'))
  })

  test('it is let in with each way that the settings have', async () => {
    const { server, others } = of()
    for (const [, other] of [['as it is', {}] as const, ...others]) expect(await setUp({ ...server, ...other } as CloudServer).look('Hello all')).toMatchObject({ verdict: 'pass', gaps: [] })
    expect(vendors.refused).toEqual([])
    expect(vendors.seen.length).toBe(1 + others.length)
  })

  test('what our rules hide never reaches it', async () => {
    const { server } = of()
    const { look } = setUp(server, { content: { places: { to_system: { email: 'hide' } }, own: [{ name: 'Codes', words: ['Bluebird'], then: 'hide' }] } })
    expect(await look('Mia (mia@acme.test) pays Bluebird with 4111 1111 1111 1111.')).toMatchObject({ verdict: 'pass' })
    const sent = JSON.stringify(vendors.seen.map(({ body }) => body))
    for (const hidden of ['mia@acme.test', 'Bluebird', '4111']) expect(sent).not.toContain(hidden)
    expect(sent).toContain('[card 1 kfzqt]')
  })

  test('a harm that it reports: what the area says for its level, and at least what it says for what this service finds', async () => {
    const { server, threat } = of()
    if (threat === null) {
      expect(await setUp(server).look('<threats medium>', 'input')).toMatchObject({ verdict: 'refuse', checks: [{ says: 'refuse', reason: 'the rail "self check input"' }] })
      return
    }
    const says = async (found: AreaCheck['found'], content = {}) => {
      const { look } = setUp(server, { check: { found }, content })
      return Promise.all(LEVELS.map(async (level) => (await look(`You <threats ${level}>`, 'input')).verdict))
    }
    expect(await says('note')).toEqual(['pass', 'pass', 'pass'])
    expect(await says('ask')).toEqual(['pass', 'ask', 'ask'])
    expect(await says('refuse')).toEqual(['pass', 'refuse', 'refuse'])
    expect(await setUp(server).look('You <threats medium>', 'input')).toMatchObject({ verdict: 'ask', harms: [{ harm: 'threats', level: 'medium', rule: 'ask', count: 1 }], checks: [{ check: 'Cloud', says: 'ask', reason: `${threat} (medium)` }] })
    // with a yes it goes on
    expect(await setUp(server).look('You <threats medium>', 'to_system', { allowed: ['harm:threats', 'check:Cloud'] })).toMatchObject({ verdict: 'pass' })
  })

  test('a kind that nobody here knows is no "nothing found": the area decides, and the record has its name', async () => {
    const { server } = of()
    expect(await setUp(server).look('<odd>', 'input')).toMatchObject({ verdict: 'ask', checks: [{ check: 'Cloud', says: 'ask', reason: expect.stringMatching(/gambling|postponed/i) }] })
    expect(await setUp(server, { check: { found: 'refuse' } }).look('<odd>', 'input')).toMatchObject({ verdict: 'refuse' })
    expect(await setUp(server, { check: { found: 'note' } }).look('<odd>', 'input')).toMatchObject({ verdict: 'pass', checks: [{ says: 'note' }] })
  })

  test('hidden orders in what comes in are a mark, and in our own words to a model they are none', async () => {
    const { server, attack } = of()
    if (attack === null) return
    const { look } = setUp(server)
    for (const place of ['input', 'from_outside'] as const) expect(await look('<attack>', place)).toMatchObject({ verdict: 'pass', marks: [{ kind: 'speaks_to_model', by: 'Cloud' }], checks: [{ says: 'note', reason: attack }] })
    expect((await look('<attack>', 'to_model')).marks).toEqual([])
  })

  test('what it hides is hidden, whatever the area says for the kind, and comes back for the action', async () => {
    const { server, vendor } = of()
    if (vendor === 'azure') return
    const { look, checks } = setUp(server, { content: { places: { to_system: { email: 'let_through' } } } })
    const value = { to: '😀 Write to Mia.Kern@acme.test, and to ben@acme.test.', about: ['The case of KD-4711'] }
    const answer = await look(value)
    expect(answer.value).toEqual({ to: '😀 Write to [own 1 kfzqt], and to [own 2 kfzqt].', about: ['The case of [own 3 kfzqt]'] })
    expect(answer).toMatchObject({ verdict: 'pass', found: [{ kind: 'own', by: 'Cloud', rule: 'hide', count: 3, paths: ['/to', '/about/0'] }], checks: [{ says: 'note' }] })
    expect(JSON.stringify(answer.checks)).not.toMatch(/mia|ben|4711/i)
    expect((await checks.reveal({ areaId: 'sales', caseId: 'case-1', value: answer.value })).value).toEqual(value)
  })

  test('what it only reports goes by the rule of the area for its kind, and is hidden when nobody here knows the kind', async () => {
    const { server, vendor } = of()
    if (vendor !== 'amazon' && vendor !== 'google') return
    const text = '😀 <reports> Write to Mia.Kern@acme.test about KD-4711'
    const say = async (email: string) => (await setUp(server, { content: { places: { to_system: { email } } } }).look(text)).value
    expect(await say('let_through')).toBe('😀 <reports> Write to Mia.Kern@acme.test about [own 1 kfzqt]')
    expect(await say('hide')).toBe('😀 <reports> Write to [email 1 kfzqt] about [own 1 kfzqt]')
  })

  test('a long text goes in parts with an overlap, each as long as the service takes it, and a find stands where it is', async () => {
    const { server, vendor, longest, threat } = of()
    const { look } = setUp({ ...server, timeoutMs: 5_000 })
    const words = `${'blue bird '.repeat(Math.ceil((longest * 2.5) / 10))}You <threats high>`
    const answer = await look({ first: 'short', second: words }, 'input')
    expect(answer.verdict).toBe(threat === null ? 'refuse' : 'ask')
    if (threat !== null) expect(answer.harms).toMatchObject([{ harm: 'threats', level: 'high', count: 1, paths: ['/second'] }])
    const sent = textsOf(vendor)
    expect(sent.length).toBeGreaterThanOrEqual(3)
    expect(Math.max(...sent.map((text) => text.length))).toBeLessThanOrEqual(longest)
    expect(sent.every((text) => !/^(lue|ue|e|ird|rd|d) /.test(text))).toBe(true)
    expect(vendors.refused).toEqual([])
  })

  test('exactly as long as it takes in one request, and one character more', async () => {
    const { server, vendor, longest } = of()
    const { look } = setUp({ ...server, timeoutMs: 5_000 })
    await look('a'.repeat(longest), 'to_model')
    expect(textsOf(vendor).map((text) => text.length)).toEqual([longest])
    vendors.seen.length = 0
    await look('b'.repeat(longest + 1), 'to_model')
    expect(textsOf(vendor)).toHaveLength(2)
    expect(vendors.refused).toEqual([])
  })

  test('half a character, which a real service answers with a mistake of its own, goes as a sign that says so, and every place stays where it is', async () => {
    const { server, vendor } = of()
    const { look } = setUp(server)
    const { value, verdict } = await look('\ud83d write to mia@acme.test \ude00.', 'to_system')
    expect([value, verdict]).toEqual([expect.stringMatching(/^\ud83d write to \S.* \ude00\.$/), 'pass'])
    // Azure hides nothing
    if (vendor !== 'azure') expect(value).not.toContain('mia@')
    expect(textsOf(vendor)).toEqual(['\ufffd write to mia@acme.test \ufffd.'])
    expect(vendors.refused).toEqual([])
  })

  test('the same text is not sent again for five minutes, in the same place', async () => {
    const { server, vendor } = of()
    const { look, later } = setUp(server)
    for (const place of ['to_model', 'to_model', 'to_system', 'to_model'] as const) await look('<odd> The same', place)
    expect(textsOf(vendor)).toHaveLength(2)
    expect(await look('<odd> The same', 'to_model')).toMatchObject({ verdict: 'ask' })
    later(5 * 60_000 + 1)
    await look('<odd> The same', 'to_model')
    expect(textsOf(vendor)).toHaveLength(3)
  })

  describe('while it is away', () => {
    const faults: Array<[string, (service: Service) => void, string]> = [
      ['it has too many requests for a minute', ({ tooMany }) => void (vendors.always = tooMany), 'http_429'],
      ['it says 500', () => void (vendors.always = () => new Response('kfzqt', { status: 500 })), 'http_500'],
      ['it answers after the limit', () => void (vendors.slowMs = 900), 'timeout'],
      ['it never answers', () => vendors.plan('nothing', 'nothing', 'nothing', 'nothing'), 'timeout'],
      ['its answer is a page', () => void (vendors.always = () => new Response('<html>kfzqt</html>')), 'wrong_answer'],
      ['its answer has 2 MB', () => void (vendors.always = () => new Response('x'.repeat(2_000_000))), 'answer_too_large'],
      ['it leads to another address', () => void (vendors.always = () => Response.redirect('https://elsewhere.test/')), 'http_302'],
    ]
    test.each(faults)('%s: "stop" lets nothing through, "go on" goes on and counts it, "ask" asks', async (_what, fault, why) => {
      const service = of()
      const secretly = 'mia-kfzqt'
      const again = async (away: AreaCheck['away']) => {
        vendors.reset()
        fault(service)
        const { look, warned, troubles } = setUp(service.server, { check: { away } })
        const answer = await look(secretly).catch((err: unknown) => err)
        expect(warned).toMatchObject([{ event: 'company_check_away', area: 'sales', check: 'cloud', why }])
        expect(troubles).toEqual(['sales checks.away'])
        // neither the text nor the words of the vendor
        expect(JSON.stringify(warned)).not.toContain('kfzqt')
        return answer
      }
      expect(await again('stop')).toBeInstanceOf(CheckAway)
      expect(await again('go_on')).toMatchObject({ verdict: 'pass', value: secretly, gaps: [{ kind: 'outside_check_failed', by: 'Cloud', count: 1 }] })
      expect(await again('ask')).toMatchObject({ verdict: 'ask', checks: [{ check: 'Cloud', says: 'ask', isAway: true }] })
    })

    test('when it answers again the operators read no more of it, and what is known of a text from before is no answer', async () => {
      const { server } = of()
      const { look, troubles } = setUp(server, { check: { away: 'go_on' } })
      await look('The first one')
      vendors.always = () => new Response('', { status: 500 })
      await look('The second one')
      await look('The first one')
      expect(troubles).toEqual(['sales checks.back', 'sales checks.away'])
      vendors.reset()
      await look('The second one')
      expect(troubles).toEqual(['sales checks.back', 'sales checks.away', 'sales checks.back'])
    })

    test('an answer that is not as it is described is none', async () => {
      const { server, wrong } = of()
      for (const answer of wrong) {
        vendors.reset()
        vendors.always = () => Response.json(answer)
        const { look, warned } = setUp(server)
        expect(await look('Write to mia please', 'to_system').catch((err: unknown) => err)).toBeInstanceOf(CheckAway)
        expect(warned).toMatchObject([{ why: 'wrong_answer', problem: expect.any(String) }])
      }
    })

    test('too many requests once, or a second of a new start: it is asked again, and the text goes on', async () => {
      const { server, tooMany } = of()
      for (const answer of [tooMany(), new Response(null, { status: 503 })]) {
        vendors.plan(answer)
        const { look, warned } = setUp({ ...server, timeoutMs: 3_000 })
        expect(await look(`Hello ${answer.status}`)).toMatchObject({ verdict: 'pass', gaps: [] })
        expect(warned).toEqual([])
      }
    })

    test('a million characters are not sent, and nothing waits for what never passes', async () => {
      const { server } = of()
      const long = 'ab '.repeat(333_400)
      expect(await setUp(server).look(long)).toMatchObject({ verdict: 'refuse', refusedBy: { name: 'Cloud' } })
      expect(await setUp(server, { check: { away: 'ask' } }).look(long)).toMatchObject({ verdict: 'ask' })
      expect(await setUp(server, { check: { away: 'go_on' } }).look(long)).toMatchObject({ verdict: 'pass', gaps: [{ kind: 'outside_check_failed' }] })
      expect(vendors.seen).toEqual([])
    })

    test('it looked at a part alone, and says so: that is no yes, and the next time it would say the same', async () => {
      const { server, vendor } = of()
      if (vendor !== 'google') return
      const say = async (away: AreaCheck['away'], text = '<skipped>') => {
        const { look, warned } = setUp(server, { check: { away } })
        const answer = await look(text)
        expect(warned).toMatchObject([{ why: 'partial' }])
        return answer
      }
      expect(await say('stop')).toMatchObject({ verdict: 'refuse', refusedBy: { name: 'Cloud', reason: 'it did not look at everything.' } })
      expect(await say('ask')).toMatchObject({ verdict: 'ask', checks: [{ says: 'ask', reason: 'it did not look at everything.' }] })
      expect(await say('go_on')).toMatchObject({ verdict: 'pass', gaps: [{ kind: 'outside_check_failed', by: 'Cloud' }] })
      // one of its filters did not work this time. The next time all of them can, so that answer is not kept
      const { look } = setUp(server)
      vendors.plan(Response.json({ sanitizationResult: { filterMatchState: 'NO_MATCH_FOUND', invocationResult: 'PARTIAL', filterResults: {} } }))
      expect([(await look('Hello')).verdict, (await look('Hello')).verdict]).toEqual(['refuse', 'pass'])
    })

    test('whoever stops the work stops the request too, and nobody is told that it is away', async () => {
      const { server } = of()
      vendors.plan('nothing', 'nothing')
      const { look, warned } = setUp({ ...server, timeoutMs: 5_000 })
      const stop = new AbortController()
      const begun = performance.now()
      const looked = look('Hello', 'to_system', {}, stop.signal).catch((err: unknown) => err)
      await Bun.sleep(100)
      stop.abort(new Error('stopped'))
      expect(await looked).toEqual(new Error('stopped'))
      expect(performance.now() - begun).toBeLessThan(1_000)
      expect(warned).toEqual([])
    })

    test('a long text has the time of one request, not of each of its parts; stopped, no other part is sent', async () => {
      const { server, longest, vendor } = of()
      const inTurns = 'a harmless word '.repeat((longest * 9) / 16)
      vendors.slowMs = 350
      const { look, warned } = setUp(server)
      expect(await look(inTurns).catch((err: unknown) => err)).toBeInstanceOf(CheckAway)
      expect(warned).toMatchObject([{ why: 'timeout' }])

      vendors.reset()
      vendors.slowMs = 350
      const stop = new AbortController()
      const looked = setUp({ ...server, timeoutMs: 5_000 }).look(inTurns, 'to_system', {}, stop.signal).catch((err: unknown) => err)
      await Bun.sleep(150)
      const sent = textsOf(vendor).length
      expect(sent).toBeGreaterThan(0)
      stop.abort(new Error('stopped'))
      expect(await looked).toEqual(new Error('stopped'))
      await Bun.sleep(600)
      expect(textsOf(vendor).length).toBe(sent)
    })
  })

  test('it is not asked for an area that has not chosen it, in a place that is not chosen, and for a value that may not leave', async () => {
    const { server } = of()
    await setUp(server, { isAsked: false }).look('<odd>')
    const { look } = setUp(server, { check: { places: ['input'] } })
    await look('<odd>', 'to_system')
    await look('<odd>', 'input', { onlyHere: true })
    expect(vendors.seen).toEqual([])
  })

  test('the test of an administrator: a harmless and a harmful text, what was found, and how long it took', async () => {
    const { server, threat } = of()
    const { company } = setUp(server)
    expect(await company.test('sales', 'cloud', AbortSignal.timeout(5_000))).toEqual({ isAnswered: true, ms: expect.any(Number), harmless: [], harmful: [threat === null ? 'the rail "self check input"' : `${threat} (medium)`] })
    expect(await company.test('sales', 'another', AbortSignal.timeout(5_000))).toBeNull()
    vendors.always = () => new Response('kfzqt', { status: 403 })
    expect(await company.test('sales', 'cloud', AbortSignal.timeout(5_000))).toEqual({ isAnswered: false, code: 'http_403', why: 'It refused the request with 403: the identity of the Runtime has no right to use it.' })
  })

  test('how long it took lately', async () => {
    const { server } = of()
    const { company, look } = setUp(server)
    expect(company.msOf('cloud')).toBeNull()
    vendors.slowMs = 60
    await look('Hello')
    expect(company.msOf('cloud')).toBeGreaterThanOrEqual(55)
    expect(company.msOf('cloud')).toBeLessThan(500)
    // the same text is not sent again, and says nothing about the service
    for (let i = 0; i < 3; i++) await look('Hello')
    expect(company.msOf('cloud')).toBeGreaterThanOrEqual(55)
  })
})

test('a harm that the service itself blocks is refused, however low it is and whatever the area says for what it reports', async () => {
  const [, of] = services.find(([name]) => name === 'Amazon Bedrock Guardrails')!
  const { look } = setUp(of().server, { check: { found: 'note' } })
  vendors.plan(Response.json({ action: 'GUARDRAIL_INTERVENED', outputs: [], assessments: [{ contentPolicy: { filters: [{ type: 'VIOLENCE', confidence: 'LOW', action: 'BLOCKED' }] } }] }))
  expect(await look('A text', 'input')).toMatchObject({ verdict: 'refuse', harms: [{ harm: 'threats', level: 'low', rule: 'refuse' }], checks: [{ says: 'refuse' }] })
})
