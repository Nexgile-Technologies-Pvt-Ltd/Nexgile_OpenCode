/** What a service finds beside our own check (GRD-7), with the small models that the program has. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { type Compared, type ComparedLanguage, FOUND_BY_CLOUDS } from '@nexgile/agent-spec/content-rules'
import { type MeaningFinder, parseContentPolicy, processMeaningFinder } from '../../../content-checks/index.ts'
import { CONTENT_SHAPES, type ContentShape } from '../../../contracts/index.ts'
import { type ContentVendors, KNOWN, MADE_UP_KEY, startContentVendors } from '../../../testing/index.ts'
import { type CloudServer, createCompanyChecks } from '../../index.ts'
import { kindsOf } from '../azure-categories.ts'
import { COMPARED_TEXTS, hasNoKey, kindsFound } from '../compare.ts'
import { shapeOf } from '../personal.ts'

let vendors: ContentVendors
let meanings: MeaningFinder
beforeAll(() => {
  vendors = startContentVendors()
  meanings = processMeaningFinder()
})
afterAll(async () => {
  await meanings.close()
  await vendors.close()
})
afterEach(() => vendors.reset())

const all = <Kind extends CloudServer['kind']>(kind: Kind) => ({ kind, id: 'cloud', name: 'Cloud', timeoutMs: 3_000, target: { url: vendors.address, headers: {}, tls: {} } })
const language = (more: object = {}): CloudServer => ({ ...all('azure-ai-language'), access: 'machine', signInAddress: 'https://login.microsoftonline.com', audience: 'https://cognitiveservices.azure.com', language: 'auto', categories: ['Default', 'City', 'GPE'], sure: 0.5, region: 'EU', ...more })
const armor = (): CloudServer => ({ ...all('model-armor'), project: KNOWN.project, location: KNOWN.location, template: KNOWN.template, access: 'machine' })
function compare(server: CloudServer, asked: { language?: ComparedLanguage; content?: object } = {}) {
  const read = () => Promise.resolve(MADE_UP_KEY)
  const company = createCompanyChecks({ servers: [server], checksOf: () => ({}), send: vendors.fetch as never, env: vendors.env, own: { read }, readKey: read, store: { inArea: () => Promise.resolve() } as never, clock: { now: () => new Date() }, log: { warn: () => {} } })
  return company.compare('cloud', { areaId: 'sales', language: asked.language ?? 'en', policy: parseContentPolicy(asked.content ?? {}), meanings, signal: AbortSignal.timeout(20_000) })
}
const comparedOf = async (...asked: Parameters<typeof compare>): Promise<Compared> => {
  const comparison = await compare(...asked)
  if (!comparison?.isAnswered) throw new Error(JSON.stringify(comparison))
  return comparison.compared
}
const rowOf = ({ rows }: Compared, kind: string) => rows.find((row) => row.kind === kind)

test('each value stands there once, with how sure we are and how sure the service is, and the rule of the area', async () => {
  const everywhere = (rules: object) => ({ places: { input: rules, to_model: rules } })
  const compared = await comparedOf(language(), { content: everywhere({ name: 'hide', town: 'ask', card: 'hide' }) })
  expect(compared).toMatchObject({ name: 'Cloud', service: 'azure-ai-language', region: 'EU', hasNoKey: true, least: 0.5, text: COMPARED_TEXTS.en })
  expect(compared.rows.map(({ kind, words }) => `${kind} ${words}`)).toEqual([
    'name Kim Berg', 'age 42 years old', 'town Essen', 'country Germany', 'job head of buying', 'organisation Northwind Lamps', 'date 12 March 2026', 'ip_address 203.0.113.14', 'email kim.berg@example.com', 'phone +1 202 555 0143',
    'iban DE89 3704 0044 0532 0130 00',
  ])
  for (const { ours } of compared.rows) expect(ours).toBeGreaterThan(0.2)
  expect(rowOf(compared, 'name')).toEqual({ kind: 'name', as: 'Person', words: 'Kim Berg', ours: expect.any(Number), theirs: { sure: 0.97, counts: true }, then: 'hide' })
  expect(rowOf(compared, 'town')).toMatchObject({ as: 'City', theirs: { sure: 0.52, counts: true }, then: 'ask' })
  expect(rowOf(compared, 'ip_address')).toMatchObject({ ours: 1, theirs: { sure: 1 }, then: 'let_through' })
  // it has no word for what somebody does
  expect(rowOf(compared, 'job')).toMatchObject({ as: null, theirs: null, ours: expect.any(Number) })
  // the text is made up, so our own check hides nothing of it from the service
  expect(vendors.seen).toHaveLength(1)
  expect(vendors.seen[0]!.texts).toEqual([COMPARED_TEXTS.en])
})

test('in German, too', async () => {
  const { rows } = await comparedOf(language(), { language: 'de' })
  expect(rows.map(({ kind }) => kind)).toEqual(['name', 'age', 'town', 'country', 'job', 'organisation', 'date', 'ip_address', 'email', 'phone', 'iban'])
  expect(rows.filter(({ theirs }) => theirs === null).map(({ kind }) => kind)).toEqual(['job'])
})

test('what the service alone finds stands there too, and what it is not sure enough of counts for nothing', async () => {
  const { rows } = await comparedOf(language({ sure: 0.9, categories: ['City'] }), { content: { places: { input: { town: 'hide' } } } })
  expect(rows.find(({ words }) => words === 'Essen')).toMatchObject({ theirs: { sure: 0.52, counts: false }, then: 'hide' })
  vendors.plan(Response.json({ results: { documents: [{ id: '1', entities: [
    { category: 'Person', offset: COMPARED_TEXTS.en.indexOf('order'), length: 5, confidenceScore: 0.4 }, { category: 'BankAccountNumber', offset: COMPARED_TEXTS.en.indexOf('call'), length: 4, confidenceScore: 0.8 },
  ], warnings: [] }], errors: [] } }))
  const wrong = await comparedOf(language(), { content: { places: { input: { name: 'hide' } } } })
  expect(wrong.rows.find(({ words }) => words === 'order')).toEqual({ kind: 'name', as: 'Person', words: 'order', ours: null, theirs: { sure: 0.4, counts: false }, then: 'let_through' })
  expect(wrong.rows.find(({ words }) => words === 'call')).toMatchObject({ kind: 'own', as: 'BankAccountNumber', ours: null, theirs: { sure: 0.8, counts: true }, then: 'hide' })
})

test('a service that does not say how sure it is, one that finds no personal data, and one that is away', async () => {
  const google = await comparedOf(armor())
  expect(google).toMatchObject({ service: 'model-armor', region: KNOWN.location, hasNoKey: true, least: null })
  // the address of an email is a find of its own kind there, and it hides it without saying which kind it was
  expect(google.rows.find(({ words }) => words === 'kim.berg@example.com')).toMatchObject({ ours: 1 })
  expect(google.rows.flatMap(({ theirs }) => theirs ?? [])).toContainEqual({ sure: null, counts: true })
  // what it holds back itself is hidden here too, whatever the area says
  const letsThrough = { content: { places: { input: { email: 'let_through' }, to_model: { email: 'let_through' } } } }
  const ofEmail = ({ rows }: Compared) => rows.find(({ words }) => words === 'kim.berg@example.com')!.then
  expect([ofEmail(await comparedOf(armor(), letsThrough)), ofEmail(await comparedOf(language(), letsThrough))]).toEqual(['hide', 'let_through'])
  expect(await compare({ ...all('nemo-guardrails'), config: 'agents', model: 'm', access: 'none' })).toBeNull()
  vendors.always = () => new Response('kfzqt', { status: 403 })
  expect(await compare(language())).toEqual({ isAnswered: false, name: 'Cloud', service: 'azure-ai-language', why: 'It refused the request with 403: the identity of the Runtime has no right to use it.' })
})

test('an identity that the machine has or gets is no key', () => {
  expect([{ access: 'machine' }, { access: { tenant: 't', clientId: 'c', tokenFile: '/x' } }, { access: { tenant: 't', clientId: 'c', secret: { env: 'X' } } }, { access: { key: { env: 'X' } } }, { access: 'none' }].map((one) => hasNoKey(one as never))).toEqual([true, true, false, false, false])
})

/** https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-sensitive-filters.html, read on 31 December 2026 */
const AMAZON = `ADDRESS AGE NAME EMAIL PHONE USERNAME PASSWORD DRIVER_ID LICENSE_PLATE VEHICLE_IDENTIFICATION_NUMBER CREDIT_DEBIT_CARD_CVV CREDIT_DEBIT_CARD_EXPIRY CREDIT_DEBIT_CARD_NUMBER PIN INTERNATIONAL_BANK_ACCOUNT_NUMBER SWIFT_CODE IP_ADDRESS
  MAC_ADDRESS URL AWS_ACCESS_KEY AWS_SECRET_KEY US_BANK_ACCOUNT_NUMBER US_BANK_ROUTING_NUMBER US_INDIVIDUAL_TAX_IDENTIFICATION_NUMBER US_PASSPORT_NUMBER US_SOCIAL_SECURITY_NUMBER CA_HEALTH_NUMBER CA_SOCIAL_INSURANCE_NUMBER
  UK_NATIONAL_HEALTH_SERVICE_NUMBER UK_NATIONAL_INSURANCE_NUMBER UK_UNIQUE_TAXPAYER_REFERENCE_NUMBER`.split(/\s+/)
test('the kinds that a page names for each service are those that its names mean here', () => {
  const inOrder = (kinds: ReadonlySet<ContentShape | null>) => CONTENT_SHAPES.filter((kind) => kinds.has(kind))
  expect(inOrder(kindsOf(['All']))).toEqual([...FOUND_BY_CLOUDS['azure-ai-language']])
  expect(inOrder(new Set(AMAZON.map(shapeOf)))).toEqual([...FOUND_BY_CLOUDS['bedrock-guardrail']])
  // what the settings let Azure look for is all that it finds
  expect(kindsFound({ kind: 'azure-ai-language', categories: ['City', 'Person'] })).toEqual(['name', 'town'])
  expect(kindsFound({ kind: 'azure-ai-language', categories: ['All'] })).toEqual([...FOUND_BY_CLOUDS['azure-ai-language']])
  // without a name it looks for no town
  const usual = kindsFound({ kind: 'azure-ai-language', categories: [] })
  expect([usual.includes('name'), usual.includes('town'), kindsFound({ kind: 'azure-ai-language', categories: ['Default', 'City'] }).includes('town')]).toEqual([true, false, true])
  expect([kindsFound({ kind: 'azure-content-safety' }), kindsFound({ kind: 'http' })]).toEqual([[], []])
})
