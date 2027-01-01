/** Azure AI Language (GRD-7): what it gets, what follows from what it finds, and what happens when it answers for half of a text. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { CheckAway, createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../../../content-checks/index.ts'
import type { ContentPlace, ContentRequest, Json } from '../../../contracts/index.ts'
import { type ContentVendors, MADE_UP_KEY, startContentVendors } from '../../../testing/index.ts'
import { type AreaCheck, createCompanyChecks } from '../../index.ts'
import { AZURE_CATEGORIES, kindsOf, kindsOfAzure, ONLY_NAMED } from '../azure-categories.ts'
import type { AzureLanguage } from '../servers.ts'

let vendors: ContentVendors
beforeAll(() => void (vendors = startContentVendors()))
afterAll(() => vendors.close())
afterEach(() => vendors.reset())

const SECRETS: Record<string, string> = { KEY: MADE_UP_KEY, APP: 'made-up-azure-secret' }
const read = (place: unknown) => Promise.resolve(SECRETS[(place as { env: string }).env]!)

/** Who hides nothing by itself, so that everything here is a find of the service. */
const OPEN = Object.fromEntries(['card', 'iban', 'us_ssn', 'email', 'phone', 'secret'].map((kind) => [kind, 'let_through']))

function setUp(server: Partial<AzureLanguage> = {}, { check = {}, rules = {}, content = {} }: { check?: Partial<AreaCheck>; rules?: object; content?: object } = {}) {
  const warned: Array<Record<string, unknown>> = []
  const company = createCompanyChecks({
    servers: [{
      kind: 'azure-ai-language', id: 'language', name: 'Azure AI Language', timeoutMs: 2_000, target: { url: vendors.address, headers: {}, tls: {} }, access: 'machine', signInAddress: 'https://login.microsoftonline.com',
      audience: 'https://cognitiveservices.azure.com', language: 'auto', categories: [], sure: 0.5, ...server,
    }],
    checksOf: () => ({ language: { places: ['input', 'from_outside', 'to_model', 'to_system'], away: 'stop', ...check } }), send: vendors.fetch as never, env: vendors.env, own: { read }, readKey: (_area, _server, place) => read(place),
    store: { inArea: () => Promise.resolve() } as never, clock: { now: () => new Date() }, log: { warn: (event, details) => void warned.push({ event, ...details }) },
  })
  const places = Object.fromEntries((['input', 'from_outside', 'to_model', 'to_system'] as const).map((place) => [place, { ...OPEN, ...rules }]))
  // the rules of an area are looked for by our own check too. These kinds need a small model, which is not here: the finds of the service are enough
  const meanings = { find: async (texts: readonly string[]) => texts.map(() => []), places: async (texts: readonly string[]) => texts.map(() => []), harms: async () => [] }
  const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), meanings: meanings as never, policyOf: () => parseContentPolicy({ places, ...content }), outside: company.outside })
  const look = <T extends Json>(value: T, place: ContentPlace = 'to_model', more: Partial<ContentRequest> = {}) => checks.check<T>({ areaId: 'sales', caseId: 'case-1', place, value, ...more } as ContentRequest<T>)
  return { look, warned, company }
}
const documents = () => vendors.seen.map(({ body }) => (body.analysisInput as { documents: Array<{ id: string; language: string; text: string }> }).documents)
const TEXT = 'Kim Berg lives in Essen and works for Northwind Lamps. The server is 203.0.113.14.'

describe('what it gets', () => {
  test('one request with the texts of a value, no order to keep them, and nothing of them comes back', async () => {
    const { look } = setUp({ categories: ['Person', 'City'], language: 'de' })
    await look({ note: 'Two chairs for Lyon.', more: ['Grüße 😀'] })
    expect(vendors.refused).toEqual([])
    expect(vendors.seen).toHaveLength(1)
    expect(vendors.seen[0]).toMatchObject({ path: '/language/:analyze-text', body: { kind: 'PiiEntityRecognition', parameters: { loggingOptOut: true, redactionPolicies: [{ policyKind: 'noMask' }], stringIndexType: 'Utf16CodeUnit', piiCategories: ['Person', 'City'] } } })
    expect(documents()).toEqual([[{ id: '1', language: 'de', text: 'note\nTwo chairs for Lyon.\nmore\nGrüße 😀' }]])
  })

  test('without a key: the identity of the machine, or an application. A token that is taken back is asked for once more', async () => {
    for (const access of ['machine', { tenant: 'made-up-tenant', clientId: 'runtime', secret: { env: 'APP' } }, { key: { env: 'KEY' } }] as const) {
      const { look, warned } = setUp({ access })
      expect(await look(`Hello ${JSON.stringify(access)}`)).toMatchObject({ verdict: 'pass', gaps: [] })
      vendors.takeBack()
      expect(await look('Hello again')).toMatchObject({ verdict: 'pass', gaps: [] })
      expect(warned).toEqual([])
    }
  })

  test('what our own check hides never reaches it, and it does not take a sign for something', async () => {
    const { look } = setUp({ categories: ['All'] }, { rules: { email: 'hide', ip_address: 'hide', date: 'hide' }, content: { hiddenAs: { date: 'moved' } } })
    const { value } = await look('mia@acme.test from 203.0.113.14 on 3 May 2026')
    expect(value).toMatch(/^\[email 1 kfzqt] from \[ip 1 kfzqt] on \[date 1 kfzqt \d\d? [A-Z][a-z]+ \d{4}]$/)
    expect(JSON.stringify(documents())).not.toMatch(/mia@|203\.0|3 May 2026/)
  })
})

describe('what it finds goes by the rules of the area alone', () => {
  test('a kind without a rule goes through, and the record is silent. One with a rule is hidden, and the record says who found what', async () => {
    const { look } = setUp({ categories: ['All'] }, { rules: { name: 'hide', organisation: 'hide' } })
    const answer = await look({ text: TEXT })
    expect(answer.value).toEqual({ text: '[person 1 kfzqt] lives in Essen and works for [organisation 1 kfzqt]. The server is 203.0.113.14.' })
    expect(answer).toMatchObject({ verdict: 'pass', found: [{ kind: 'name', rule: 'hide', count: 1, paths: ['/text'] }, { kind: 'organisation', rule: 'hide', count: 1 }], checks: [{ check: 'Azure AI Language', says: 'note', reason: 'Person, Organization' }] })
    expect((await setUp({ categories: ['All'] }).look(TEXT)).checks).toBeUndefined()
  })

  test('the stricter of the two holds: what our own check does not see is asked about, or refused', async () => {
    expect(await setUp({ categories: ['City'] }, { rules: { town: 'ask' } }).look(TEXT, 'input')).toMatchObject({ verdict: 'ask', found: [{ kind: 'town', rule: 'ask' }] })
    expect(await setUp({ categories: ['City'] }, { rules: { town: 'refuse' } }).look(TEXT, 'input')).toMatchObject({ verdict: 'refuse' })
    expect(await setUp({ categories: ['City'] }, { rules: { town: 'note' } }).look(TEXT, 'input')).toMatchObject({ verdict: 'pass', value: TEXT })
  })

  test('a place of which it does not say what it is counts as the strictest of them', async () => {
    const say = async (rules: object) => (await setUp({ categories: ['GPE'] }, { rules }).look('We ship to Austria.')).value
    expect(await say({ country: 'hide' })).toBe('We ship to [country 1 kfzqt].')
    expect(await say({ town: 'hide' })).toBe('We ship to [town 1 kfzqt].')
    expect(await say({ town: 'note', region: 'hide' })).toBe('We ship to [region 1 kfzqt].')
    expect(await say({ name: 'hide' })).toBe('We ship to Austria.')
  })

  test('the words that the area wants to read stay, and so does all of a link but the person in it', async () => {
    const { look } = setUp({ categories: ['All'] }, { rules: { organisation: 'hide', link: 'hide' }, content: { readable: ['Northwind Lamps'], hiddenAs: { link: 'person' } } })
    expect((await look('Northwind Lamps and Klein GmbH, see https://shop.example/help')).value).toBe('Northwind Lamps and [organisation 1 kfzqt], see https://shop.example/help')
  })

  test('it has to be as sure as the settings ask', async () => {
    const say = async (sure: number) => (await setUp({ categories: ['City'], sure }, { rules: { town: 'hide' } }).look('From Essen to Vienna')).value
    expect(await say(0.5)).toBe('From [town 1 kfzqt] to [town 2 kfzqt]')
    expect(await say(0.6)).toBe('From Essen to [town 1 kfzqt]')
  })

  test('a kind that nobody here knows is hidden, whatever the area says', async () => {
    const answer = await setUp().look('A bet <odd>')
    expect(answer).toMatchObject({ value: 'A bet [own 1 kfzqt]', found: [{ kind: 'own', by: 'Azure AI Language', rule: 'hide' }], checks: [{ reason: 'Gambling' }] })
  })

  test('a person has allowed the kind: nobody is asked again', async () => {
    const { look } = setUp({ categories: ['City'] }, { rules: { town: 'ask' } })
    expect(await look(TEXT, 'to_system', { allowed: ['town'] })).toMatchObject({ verdict: 'pass', value: TEXT })
  })
})

describe('a long text', () => {
  test('goes in documents of five thousand characters that lie over each other, five in a request, and each find stands where it is, once', async () => {
    const { look } = setUp({ categories: ['City', 'Person'], timeoutMs: 5_000 }, { rules: { town: 'hide', name: 'hide' } })
    const filling = 'a blue bird 😀 '
    // the ends of the first document and of the first request lie in it
    const text = `${filling.repeat(332)}Kim Berg ${filling.repeat(1_200)}Vienna ${filling.repeat(700)}Essen`
    const answer = await look(text)
    expect(answer.value).toBe(text.replace('Kim Berg', '[person 1 kfzqt]').replace('Vienna', '[town 1 kfzqt]').replace('Essen', '[town 2 kfzqt]'))
    expect(answer.found).toMatchObject([{ kind: 'name', count: 1 }, { kind: 'town', count: 2 }])
    expect(vendors.refused).toEqual([])
    expect(documents().map(({ length }) => length)).toEqual([5, 3])
    expect(Math.max(...documents().flat().map(({ text }) => text.length))).toBeLessThanOrEqual(5_000)
  })

  test('it fails with one of the documents: only that one is asked again, and with the answer the text goes on', async () => {
    const { look, warned } = setUp({ categories: ['City'], timeoutMs: 5_000 }, { rules: { town: 'hide' } })
    const answer = await look(`Essen ${'a blue bird '.repeat(450)}<fails once> Vienna`)
    expect(answer.value).toMatch(/^\[town 1 kfzqt] .*<fails once> \[town 2 kfzqt]$/)
    expect(documents().map((all) => all.map(({ id }) => id))).toEqual([['1', '2'], ['2']])
    expect(warned).toEqual([])
  })

  test('it fails with half of the text twice: that is no answer, and what the area says follows', async () => {
    const text = `Essen ${'a blue bird '.repeat(450)}<fails>`
    const { look, warned } = setUp({ categories: ['City'] }, { rules: { town: 'hide' } })
    expect(await look(text).catch((error: unknown) => error)).toBeInstanceOf(CheckAway)
    expect(warned).toMatchObject([{ why: 'half' }])
    const goOn = setUp({ categories: ['City'] }, { rules: { town: 'hide' }, check: { away: 'go_on' } })
    expect(await goOn.look(text)).toMatchObject({ verdict: 'pass', value: text, gaps: [{ kind: 'outside_check_failed', by: 'Azure AI Language' }] })
    expect(await setUp({}, { check: { away: 'ask' } }).look(text)).toMatchObject({ verdict: 'ask', checks: [{ isAway: true }] })
  })

  test('a language that it does not speak, or a text of which it read the beginning alone: it did not look at everything', async () => {
    for (const [server, text] of [[{ language: 'tlh' }, 'A text'], [{}, 'A text <cut short>']] as const) {
      const { look, warned } = setUp(server)
      expect(await look(text)).toMatchObject({ verdict: 'refuse', refusedBy: { reason: 'it did not look at everything.' } })
      expect(warned).toMatchObject([{ why: 'partial' }])
    }
    // nothing is asked twice when the answer would be the same
    expect(vendors.seen).toHaveLength(2)
  })
})

describe('while it is away', () => {
  test('too many requests: it waits as long as the service says, when that is within the time', async () => {
    const tooMany = (seconds: number) => Response.json({ error: { code: '429', message: 'kfzqt' } }, { status: 429, headers: { 'retry-after': String(seconds) } })
    vendors.plan(tooMany(1))
    expect(await setUp().look('Hello')).toMatchObject({ verdict: 'pass', gaps: [] })
    vendors.always = () => tooMany(60)
    const { look, warned } = setUp()
    const begun = performance.now()
    expect(await look('Hello').catch((error: unknown) => error)).toBeInstanceOf(CheckAway)
    expect(performance.now() - begun).toBeLessThan(1_000)
    expect(warned).toMatchObject([{ why: 'http_429' }])
    expect(JSON.stringify(warned)).not.toContain('kfzqt')
  })

  test('our own check goes on, and hides what it finds', async () => {
    vendors.always = () => new Response('kfzqt', { status: 500 })
    const { look } = setUp({}, { rules: { email: 'hide' }, check: { away: 'go_on' } })
    expect(await look('Write to mia@acme.test')).toMatchObject({ verdict: 'pass', value: 'Write to [email 1 kfzqt]', gaps: [{ kind: 'outside_check_failed' }] })
  })

  test.each([
    ['nothing', {}], ['no document', { results: {} }], ['another document', { results: { documents: [{ id: '7', entities: [], warnings: [] }], errors: [] } }], ['it says nothing about one', { results: { documents: [], errors: [] } }],
    ['no entities', { results: { documents: [{ id: '1' }], errors: [] } }], ['a place behind the end', { results: { documents: [{ id: '1', entities: [{ category: 'Person', offset: 3, length: 50, confidenceScore: 1 }] }], errors: [] } }],
    ['a place that is no number', { results: { documents: [{ id: '1', entities: [{ category: 'Person', offset: 'x', length: 2, confidenceScore: 1 }] }], errors: [] } }],
    ['no sureness', { results: { documents: [{ id: '1', entities: [{ category: 'Person', offset: 0, length: 2 }] }], errors: [] } }],
  ])('an answer that is not as it is described is none: %s', async (_what, answer) => {
    vendors.always = () => Response.json(answer)
    const { look, warned } = setUp()
    expect(await look('Hello').catch((error: unknown) => error)).toBeInstanceOf(CheckAway)
    expect(warned).toMatchObject([{ why: 'wrong_answer', problem: expect.any(String) }])
  })
})

describe('its kinds', () => {
  test('each one is one of ours, or none that we have, and then it is hidden', () => {
    const without = [...AZURE_CATEGORIES].filter((name) => kindsOfAzure(name).length === 0)
    expect(without).toEqual(['All', 'AUBankAccountNumber', 'BankAccountNumber', 'CABankAccountNumber', 'Default', 'DrugEnforcementAgencyNumber', 'ILBankAccountNumber', 'JPBankAccountNumber', 'NZBankAccountNumber', 'USBankAccountNumber'])
    expect(['Person', 'Organization', 'City', 'GPE', 'DETaxIdentificationNumber', 'DEIdentityCardNumber', 'UKNationalHealthNumber', 'USSocialSecurityNumber', 'FRSocialSecurityNumber', 'AzureSAS', 'VIN'].map((name) => kindsOfAzure(name)[0])).toEqual([
      'name', 'organisation', 'town', 'town', 'tax_id', 'national_id', 'health_id', 'us_ssn', 'national_id', 'secret', 'number_plate',
    ])
  })
  test('a town is looked for only when somebody names it', () => {
    expect([...ONLY_NAMED].filter((name) => !AZURE_CATEGORIES.has(name))).toEqual([])
    expect([kindsOf([]).has('town'), kindsOf([]).has('name'), kindsOf(['City']).has('town'), kindsOf(['City']).has('name'), kindsOf(['Default', 'City']).has('name'), kindsOf(['All']).has('birth_date')]).toEqual([false, true, true, false, true, true])
  })
})

test('the test of an administrator has a text without anybody and one with somebody', async () => {
  const { company } = setUp()
  expect(await company.test('sales', 'language', AbortSignal.timeout(5_000))).toEqual({ isAnswered: true, ms: expect.any(Number), harmless: [], harmful: ['Person', 'Organization', 'Email'] })
})
