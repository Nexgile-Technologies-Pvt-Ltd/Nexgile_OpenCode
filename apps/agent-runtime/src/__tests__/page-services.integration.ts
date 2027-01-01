/**
 * A service of another company as the reader of everything on a page (BLD-4), in whole workflows of the real program: an administrator connects it, a
 * second one agrees that pages go there, and a letter with a note by hand is read by it. Around it: what the settings file forbids, the rules for what
 * goes out, a key that is taken back, and another one that is tried first. The services are made-up ones of this machine that refuse what the real
 * ones refuse. What each of them can do wrong: packages/agent-runtime/src/recognition/pieces/__tests__/services.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DEFAULT_CONTENT_POLICY } from '@nexgile/agent-runtime/content-checks'
import { CONTENT_SHAPES } from '@nexgile/agent-runtime/contracts'
import { PAGE_SERVICE_NAMES, type PageReading, type PageServiceName, USUAL_PAGE_READING } from '@nexgile/agent-runtime/recognition'
import { MADE_UP_PAGE_SERVICES, type MadeUpPage, type MadeUpPageService } from '@nexgile/agent-runtime/testing'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { addPerson, type TestCaller } from './callers.ts'
import { type LetterShop, openLetterShop } from './letter-shop.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const NOTE = 'You can send it back within 14 days.'
const WRITTEN: MadeUpPage = { lines: [NOTE.split(' ').map((text, i) => ({ text, at: [0.1 + i * 0.1, 0.2, 0.08, 0.04] as const, sure: 0.93, isHand: true }))] }
/** What an area hides when nobody says anything: here nothing is, so that the tests of the rules say it themselves. */
const LET_THROUGH = Object.fromEntries((['to_model', 'to_system'] as const).map((place) => [place, Object.fromEntries(CONTENT_SHAPES.flatMap((kind) => (DEFAULT_CONTENT_POLICY.places[place][kind] === 'let_through' ? [] : [[kind, 'note']])))]))
const why = { reason: 'For a test' }

const made = Object.fromEntries(PAGE_SERVICE_NAMES.map((name) => [name, MADE_UP_PAGE_SERVICES[name]()])) as Record<PageServiceName, MadeUpPageService>
const azure = made['azure-document-intelligence']
/** At Google the Runtime signs in as its machine: a key of Google would be shown at Google's own address. */
const settingOf = (name: PageServiceName) => {
  const setting = made[name].setting({ isDirect: true, isMachine: name === 'google-document-ai' })
  return name === 'amazon-textract' ? { ...setting, key: { named: 'aws-key' } } : setting
}
let shop: LetterShop
let ada: TestCaller
let max: TestCaller
beforeAll(async () => {
  await Promise.all(PAGE_SERVICE_NAMES.map((name) => made[name].service.open()))
  shop = await openLetterShop({
    ofField: ', reading: itself', env: Object.assign({}, ...PAGE_SERVICE_NAMES.map((name) => made[name].env)) as Record<string, string>,
    inSettings: (text) => text.replace(/^( {4}timeZone: Europe\/Berlin\n)/m, `$1    features: [files, settings, connections, organization_rules]\n    connectionHosts: [127.0.0.1, another.cognitiveservices.azure.com]\n    content: ${JSON.stringify({ places: LET_THROUGH })}\n`),
    options: { pageReadingTimes: { everyMs: 50 } },
  })
  ada = await addPerson(shop.program, 'Ada', { finance: ['administrator'] })
  max = await addPerson(shop.program, 'Max', { finance: ['administrator'] })
  for (const [name, value] of [['page-key', azure.key], ['aws-key', made['amazon-textract'].key]] as const) expect((await shop.ask('POST', '/secrets', { name, value, ...why }, ada)).status).toBe(201)
})
afterAll(async () => {
  await shop?.close()
  await Promise.all(PAGE_SERVICE_NAMES.map((name) => made[name].service.close()))
})
beforeEach(() => {
  shop.heard.length = 0
  for (const { does, pictures } of Object.values(made)) {
    Object.assign(does, { looks: 1, fails: null, says: null })
    does.next.length = pictures.length = 0
  }
  for (const one of Object.values(made)) one.says = () => WRITTEN
})

const area = () => shop.settings.areas.find(({ id }) => id === 'finance')!
/** As an administrator does it on a page, without a second one. */
async function ask(name: string, value: unknown) {
  const { settings } = (await shop.ask('GET', '/settings', undefined, ada)).body
  const now = settings.find((one: { name: string }) => one.name === name)
  return shop.ask('PUT', `/settings/${name}`, { value, replaces: now?.change?.number ?? null, ...why }, ada)
}
async function put(name: string, value: unknown): Promise<void> {
  const { status, body } = await ask(name, value)
  if (status === 409 && body.error.reason === 'unchanged') return
  if (status !== 200) throw new Error(`${name}: ${JSON.stringify(body)}`)
  if (body.state !== 'waits') return
  const { proposals } = (await shop.ask('GET', '/settings/proposals', undefined, max)).body
  const { digest } = proposals.find(({ id }: { id: string }) => id === body.proposal)
  expect((await shop.ask('POST', `/settings/proposals/${body.proposal}/approve`, { digest }, max)).status).toBe(200)
}
const reads = (by: string, more: Partial<PageReading> = {}) => put('pageReading', { ...USUAL_PAGE_READING, by, ...more })
let letters = 0
const scribbled = async () => shop.withLetter('returns', `P-${++letters}`, 'note.webp', await madeUpPicture('scribbles.webp').bytes())
const daysOf = () => shop.deadlines.get(`P-${letters}`)
const over = (look: () => Promise<{ state: string }>) => until('the run is over', async () => (await look()).state === 'done', 60_000)
const pageRead = async (run: string) => ((await shop.ask('GET', `/runs/${run}/events?limit=500`)).body.events as Array<{ event: { type: string } }>).map(({ event }) => event).filter(({ type }) => type === 'file.page_read')
const rowOf = async (file: string) => ((await shop.t.owner`select state, why from page_pieces where file_id = ${file}`) as [{ state: string; why: string | null }])[0]

describe.each([...PAGE_SERVICE_NAMES])('%s', (name) => {
  test('reads the note: the agent works with it, and the record says who has read it and what that has cost', async () => {
    await put(`pageServices.${name}`, settingOf(name))
    await reads(name)
    const { run, file, look } = await scribbled()
    await over(look)
    expect([daysOf(), made[name].pictures.length]).toEqual([14, 1])
    expect(shop.heard[0]!.asked[0]).toContain(`[written by hand] ${NOTE}`)
    const [event] = (await pageRead(run)) as unknown as [{ costUsd: string }]
    expect(event).toMatchObject({ file, page: 1, reader: name, model: null, unsure: 0, why: null })
    expect(Number(event.costUsd)).toBeCloseTo(Number((settingOf(name) as { priceOf1000: string }).priceOf1000) / 1000, 9)
    // nothing of the case goes along
    expect(JSON.stringify(made[name].service.asked)).not.toMatch(new RegExp(`P-${letters}|note\\.webp|finance`))
  })
})

describe('an administrator', () => {
  const NAME = 'azure-document-intelligence' as const
  test('connects one alone, and pages go there only when a second one agrees', async () => {
    await reads('here', { level: 'text' })
    await put(`pageServices.${NAME}`, settingOf(NAME))
    const asked = await ask('pageReading', { ...USUAL_PAGE_READING, by: NAME })
    expect([asked.status, asked.body.state, shop.program.runtime.areaSettings.of('finance', 'pageReading').by]).toEqual([200, 'waits', 'here'])
    expect((await shop.ask('POST', `/settings/proposals/${asked.body.proposal}/refuse`, { reason: 'Not now' }, ada)).status).toBe(200)
    // a lower price is a matter of one administrator, and another address is not: the pages would go to another place
    expect((await ask(`pageServices.${NAME}`, { ...settingOf(NAME), priceOf1000: '15.00' })).body.state).toBe('changed')
    const elsewhere = await ask(`pageServices.${NAME}`, { ...settingOf(NAME), address: 'https://another.cognitiveservices.azure.com' })
    expect([elsewhere.status, elsewhere.body.state]).toEqual([200, 'waits'])
    expect((await shop.ask('POST', `/settings/proposals/${elsewhere.body.proposal}/refuse`, { reason: 'Not now' }, ada)).status).toBe(200)
  })

  test('cannot forget the yes, the price or where the key lies, and hears what is wrong with its field', async () => {
    const good = settingOf(NAME) as Record<string, unknown>
    const fieldsOf = async (value: unknown) => ((await ask(`pageServices.${NAME}`, value)).body.error?.fields ?? []).map(({ field }: { field: string }) => field)
    expect(await fieldsOf({ ...good, pagesLeaveTheNetwork: undefined })).toEqual(['value.pagesLeaveTheNetwork'])
    expect(await fieldsOf({ ...good, priceOf1000: undefined })).toEqual(['value.priceOf1000'])
    expect(await fieldsOf({ ...good, key: undefined })).toEqual(['value.key'])
    expect(await fieldsOf({ ...good, key: 'made-up-document-key' })).toEqual(['value.key'])
    // an address of the network of the company that the settings file does not name
    expect(await fieldsOf({ ...good, address: 'http://10.1.2.3' })).toEqual(['value.address'])
    expect((await ask('pageServices.another', good)).status).toBe(404)
  })

  test('does not take one away that reads the pages, and what whoever runs the Runtime forbids is neither connected nor asked', async () => {
    await put(`pageServices.${NAME}`, settingOf(NAME))
    await reads(NAME)
    const { settings } = (await shop.ask('GET', '/settings', undefined, ada)).body
    const { change } = settings.find((one: { name: string }) => one.name === `pageServices.${NAME}`)
    const gone = await shop.ask('POST', `/settings/pageServices.${NAME}/back`, { to: 0, replaces: change.number, ...why }, ada)
    expect([gone.status, JSON.stringify(gone.body)]).toEqual([400, expect.stringContaining('reads the pages of this area now')])

    area().files.pictures = { ...area().files.pictures, services: ['amazon-textract'] }
    shop.program.runtime.pageReaders.forget('finance')
    try {
      expect(await shop.program.runtime.pageReaders.of('finance')).toMatchObject({ reader: null, why: 'no_service' })
      const { run, look } = await scribbled()
      await over(look)
      expect([daysOf(), azure.pictures.length, await pageRead(run)]).toEqual([0, 0, []])
      const refused = await ask(`pageServices.${NAME}`, { ...settingOf(NAME), priceOf1000: '17.00' })
      expect([refused.status, JSON.stringify(refused.body)]).toEqual([400, expect.stringContaining('files.pictures.services')])
    } finally {
      area().files.pictures = { ...area().files.pictures, services: null }
      shop.program.runtime.pageReaders.forget('finance')
    }
  })

  test('hides something from the systems outside: a page with something on it that nobody could read stays here', async () => {
    await reads(NAME)
    await put('content', { places: { ...LET_THROUGH, to_system: { ...LET_THROUGH.to_system, card: 'hide' } } })
    const { run, look } = await scribbled()
    await over(look)
    expect([daysOf(), azure.pictures.length]).toEqual([0, 0])
    expect(await pageRead(run)).toMatchObject([{ reader: NAME, why: 'not_allowed', costUsd: '0', pieces: 0 }])
    await put('content', { places: LET_THROUGH })
  })

  test('says of a class which systems may have it (GRD-3): a page of which nobody can say the class goes to the service that is named, and to no other one', async () => {
    await reads(NAME)
    const classes = (systems: string[]) => ({ places: LET_THROUGH, classes: [{ scheme: 'pspf', rules: [{ from: 'protected', systems }] }] })
    await put('content', classes(['another-service']))
    const { run } = await scribbled()
    await until('the page was looked at', async () => (await pageRead(run)).length > 0, 60_000)
    expect(await pageRead(run)).toMatchObject([{ reader: NAME, why: 'not_allowed', costUsd: '0', pieces: 0 }])
    expect(azure.pictures).toEqual([])
    await put('content', classes([NAME]))
    const second = await scribbled()
    await until('the page was looked at', async () => (await pageRead(second.run)).length > 0, 60_000)
    expect(await pageRead(second.run)).toMatchObject([{ reader: NAME, why: null }])
    expect(azure.pictures.length).toBeGreaterThan(0)
    await put('content', { places: LET_THROUGH })
  })
})

describe('the key', () => {
  const NAME = 'azure-document-intelligence' as const
  const valueOf = async (name: string, value: string) => {
    const { next } = (await shop.ask('GET', `/secrets/${name}`, undefined, ada)).body
    const { id } = (await shop.ask('POST', `/secrets/${name}/value`, { value, replaces: next?.id ?? null }, ada)).body
    return { id, tested: (await shop.ask('POST', `/secrets/${name}/test`, undefined, ada)).body }
  }

  test('is named with the service that uses it, a new value is tried there with an empty page, and a good one is taken', async () => {
    // one that has run out by now
    expect((await shop.ask('POST', '/secrets', { name: 'old-key', value: 'an-old-key', ...why }, ada)).status).toBe(201)
    await put(`pageServices.${NAME}`, { ...settingOf(NAME), key: { named: 'old-key' } })
    expect((await shop.ask('GET', '/secrets/old-key', undefined, ada)).body.uses).toMatchObject([{ id: `pageServices.${NAME}`, of: 'page_service', title: 'Azure Document Intelligence' }])
    expect((await valueOf('old-key', 'another-key')).tested).toMatchObject({ isGood: false, places: [{ id: `pageServices.${NAME}`, state: 'refused', message: expect.not.stringContaining('another-key') }] })
    azure.pictures.length = 0
    const { id, tested } = await valueOf('old-key', azure.key)
    expect(tested).toMatchObject({ isGood: true, places: [{ state: 'works' }] })
    // the empty page is small, and nothing of the area
    expect([azure.pictures.length, azure.pictures[0]!.byteLength < 5_000]).toEqual([1, true])
    expect((await shop.ask('POST', '/secrets/old-key/take', { id }, ada)).status).toBe(200)
    expect((await shop.ask('DELETE', '/secrets/old-key', why, ada)).status).toBe(409)
    await reads(NAME)
    const { look } = await scribbled()
    await over(look)
    expect([daysOf(), azure.pictures.length]).toEqual([14, 2])
    await put(`pageServices.${NAME}`, settingOf(NAME))
  })

  test('is not taken any more: the run goes on without, the page waits, and it is read once the key is right again', async () => {
    await reads(NAME)
    azure.does.next.push(...Array.from({ length: 3 }, () => ({ status: 401 }) as never))
    const { run, file, look } = await scribbled()
    await over(look)
    expect(daysOf()).toBe(0)
    expect(await rowOf(file)).toMatchObject({ state: 'waiting' })
    azure.does.next.length = 0
    await shop.t.owner`update page_pieces set due_at = now() where file_id = ${file}`
    await until('the page is read', async () => (await rowOf(file)).state === 'read', 30_000)
    expect((await pageRead(run)).at(-1)).toMatchObject({ reader: NAME, page: 1, why: null })
  })
})
