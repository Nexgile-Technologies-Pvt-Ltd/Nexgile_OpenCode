/**
 * How well the pages of an area are read (BLD-4), as people see and begin it over the interface: who reads the pages and what that costs, one made-up page as
 * a trial before anybody chooses a reader, and the measurement in the background of the real program. The pages are small ones here, whose words nobody has
 * to recognise. What the measurement does when programs are killed or nobody answers: packages/agent-runtime/src/recognition/pieces/__tests__.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type PageReading, type PageToRead, type PiecesAnswer, USUAL_PAGE_READING } from '@nexgile/agent-runtime/recognition'
import { MADE_UP_PAGE_SERVICES, type MadeUpPage } from '@nexgile/agent-runtime/testing'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { addPerson, type TestCaller } from './callers.ts'
import { type LetterShop, openLetterShop } from './letter-shop.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AZURE = 'azure-document-intelligence'
const NOTE = 'Two pieces missing'
const why = { reason: 'For a test' }
const READS_A_PAGE = /^You read one page of a document/
const handOf = (text: string) => ({ kind: 'handwriting' as const, text, certainty: 91, place: { x: 100, y: 60, w: 160, h: 30 } })
const TICK = { kind: 'tick' as const, isOn: true, text: 'Complete', certainty: 91, place: { x: 100, y: 120, w: 90, h: 20 } }

const azure = MADE_UP_PAGE_SERVICES[AZURE]()
const WRITTEN: MadeUpPage = { lines: [NOTE.split(' ').map((text, i) => ({ text, at: [0.1 + i * 0.1, 0.2, 0.08, 0.04] as const, sure: 0.93, isHand: true }))] }
let shop: LetterShop
let [ada, max, bea]: TestCaller[] = []
/** What the small models of this machine have been given, and what they say. */
const here: PageToRead[] = []
let hereSays: () => PiecesAnswer | Promise<PiecesAnswer>
let modelSays: () => string
beforeAll(async () => {
  await azure.service.open()
  const picture = await madeUpPicture('scribbles.webp').bytes()
  shop = await openLetterShop({
    ofModel: ', sees: true', env: azure.env,
    inSettings: (text) => text.replace(/^( {4}timeZone: Europe\/Berlin\n)/m, '$1    features: [files, settings, connections]\n    connectionHosts: [127.0.0.1]\n    content: { places: { to_model: { card: hide } } }\n'),
    options: {
      pageReadingTimes: { everyMs: 50 }, readsHere: () => ({ read: async (page) => (here.push(page), hereSays()) }),
      readingTests: {
        againAfterMs: [1], draw: async () => ({ png: picture, kind: 'note', pieces: [handOf(NOTE), TICK] }),
        words: { read: async () => ({ ok: true, read: { isBlank: false, width: 1000, height: 700, angle: 0, certainty: 90, lines: [], marks: 3 } }) },
      },
    },
  })
  const { files } = shop.settings.areas.find(({ id }) => id === 'finance')!
  files.pictures = { ...files.pictures, readerFolder: '/models/made-up' }
  ada = await addPerson(shop.program, 'Ada', { finance: ['administrator'] })
  max = await addPerson(shop.program, 'Max', { finance: ['administrator'] })
  bea = await addPerson(shop.program, 'Bea', { finance: ['builder'] })
  expect((await shop.ask('POST', '/secrets', { name: 'page-key', value: azure.key, ...why }, ada)).status).toBe(201)
  expect((await shop.ask('POST', '/secrets', { name: 'old-key', value: 'nobody-takes-it', ...why }, ada)).status).toBe(201)
  const reads = shop.model.script
  shop.model.script = (asked) => (READS_A_PAGE.test(asked.system) ? { says: modelSays() } : reads(asked))
})
afterAll(async () => {
  await shop?.close()
  await azure.service.close()
})
beforeEach(() => {
  here.length = azure.pictures.length = 0
  shop.model.requests = []
  Object.assign(azure.does, { looks: 1, fails: null, says: null })
  azure.does.next.length = 0
  azure.says = () => WRITTEN
  hereSays = () => ({ kind: 'read', costUsd: null, found: { width: 1000, height: 700, angle: 0, pieces: [handOf('Two pieces missed'), TICK] } })
  modelSays = () => JSON.stringify({ pieces: [{ kind: 'handwriting', text: NOTE, box: [0, 0, 1000, 1000], sure: 93 }] })
})

const PATH = '/page-reading'
const page = async (who = shop.otto) => (await shop.ask('GET', PATH, undefined, who)).body
const tryOut = async (body: unknown, who = ada!) => shop.ask('POST', `${PATH}/try`, body, who)
const settingOf = () => azure.setting({ isDirect: true })
async function put(name: string, value: unknown): Promise<void> {
  const { settings } = (await shop.ask('GET', '/settings', undefined, ada)).body
  const now = settings.find((one: { name: string }) => one.name === name)
  if (now && Bun.deepEquals(now.value, value)) return
  const { status, body } = await shop.ask('PUT', `/settings/${name}`, { value, replaces: now?.change?.number ?? null, ...why }, ada)
  expect([status, body.error]).toEqual([200, undefined])
  if (body.state !== 'waits') return
  const { proposals } = (await shop.ask('GET', '/settings/proposals', undefined, max)).body
  const { digest } = proposals.find(({ id }: { id: string }) => id === body.proposal)
  expect((await shop.ask('POST', `/settings/proposals/${body.proposal}/approve`, { digest }, max)).status).toBe(200)
}
const reads = (by: string, more: Partial<PageReading> = {}) => put('pageReading', { ...USUAL_PAGE_READING, by, ...more })
const begin = async (pages = 10) => shop.ask('POST', `${PATH}/tests`, { pages }, ada)
const newest = async () => (await page()).tests[0]
const isOver = () => until('the test is over', async () => (await newest()).state !== 'running', 30_000)
const rightOf = ({ score }: { score: { kinds: Array<{ kind: string; right: number; all: number }> } }) => Object.fromEntries(score.kinds.filter(({ all }) => all > 0).map(({ kind, right, all }) => [kind, [right, all]]))

describe('the page', () => {
  test('says who reads, where that is and what it costs, who else could, and what is missing for the others', async () => {
    const seen = await page(bea)
    expect(seen).toMatchObject({
      setting: { level: 'text', by: 'here', sends: 'checked', moneyOfDay: '5.00', moneyOfFile: '2.00', pagesOfFile: 100, atOnce: 4, change: null },
      reader: { kind: 'here', name: 'here', goesTo: null }, why: null, usdOfPage: null, today: { usd: '0', pages: 0 }, waits: [], tests: [], pagesOfTest: { least: 10, most: 200 }, canChange: true, timeZone: 'Europe/Berlin',
    })
    const main = seen.choices.find(({ by }: { by: string }) => by === 'main')
    expect(main).toMatchObject({ reader: { kind: 'model' }, why: null })
    expect(Number(main.usdOfPage)).toBeGreaterThan(0)
    expect(seen.services.map(({ id, now, whyNot, finds }: { id: string; now: unknown; whyNot: unknown; finds: string[] }) => [id, now, whyNot, finds.includes('handwriting')])).toEqual([
      [AZURE, null, null, true], ['google-document-ai', null, null, true], ['amazon-textract', null, null, true],
    ])

    const { files } = shop.settings.areas.find(({ id }) => id === 'finance')!
    const before = files.pictures
    files.pictures = { ...before, readerFolder: null, services: ['amazon-textract'] }
    shop.program.runtime.pageReaders.forget('finance')
    try {
      const without = await page()
      expect(without).toMatchObject({ reader: null, why: 'no_folder', choices: [{ by: 'here', why: 'no_folder' }, ...seen.choices.slice(1)] })
      expect(without.services[0].whyNot).toContain('files.pictures.services')
      expect((await begin()).body.error).toMatchObject({ code: 'conflict', reason: 'no_reader' })
    } finally {
      files.pictures = before
      shop.program.runtime.pageReaders.forget('finance')
    }
  })

  test('shows a service as it is connected without its key, and a change that waits for a second administrator', async () => {
    await put(`pageServices.${AZURE}`, settingOf())
    const { settings } = (await shop.ask('GET', '/settings', undefined, ada)).body
    const now = settings.find((one: { name: string }) => one.name === 'pageReading')
    const asked = await shop.ask('PUT', '/settings/pageReading', { value: { ...USUAL_PAGE_READING, by: AZURE }, replaces: now.change?.number ?? null, ...why }, ada)
    expect(asked.body.state).toBe('waits')
    const seen = await page()
    expect(seen.services[0]).toMatchObject({ now: { address: azure.service.url, signIn: 'key', key: { in: 'named', at: 'page-key' }, extras: ['formulas'], priceOf1000: expect.any(String) }, change: expect.any(Number) })
    expect(seen.waits).toEqual([{ name: 'pageReading', by: { id: expect.any(String), name: 'Ada' }, at: expect.any(String) }])
    expect(seen.reader).toMatchObject({ kind: 'here' })
    expect(seen.choices.find(({ by }: { by: string }) => by === AZURE)).toMatchObject({ reader: { kind: 'service', title: 'Azure Document Intelligence', goesTo: new URL(azure.service.url).host }, why: null })
    expect(JSON.stringify(seen)).not.toContain(azure.key)
    expect((await shop.ask('POST', `/settings/proposals/${asked.body.proposal}/refuse`, { reason: 'Not now' }, ada)).status).toBe(200)
  })
})

describe('one made-up page as a trial', () => {
  test('goes to whoever somebody asks for, and says what was found and what it cost', async () => {
    const [own, model] = [await tryOut({ by: 'here' }), await tryOut({ by: 'main' })]
    expect([own.status, own.body]).toMatchObject([200, { problem: null, costUsd: '0', score: { madeUp: 0 } }])
    expect(rightOf(own.body)).toEqual({ handwriting: [2, 3], ticks: [1, 1] })
    expect(rightOf(model.body)).toEqual({ handwriting: [3, 3], ticks: [0, 1] })
    expect(Number(model.body.costUsd)).toBeGreaterThan(0)
    expect(here).toHaveLength(1)
    const { today, setting, tests } = await page()
    expect([Number(today.usd), today.pages, setting.by, tests]).toEqual([Number(model.body.costUsd), 1, 'here', []])
  })

  test('a service is tried with what stands in the form, and nothing of it is saved', async () => {
    const { change } = (await page()).services[0]
    const good = await tryOut({ by: AZURE, settings: { ...settingOf(), priceOf1000: '7.00' } })
    expect([good.status, good.body.problem, good.body.costUsd]).toEqual([200, null, '0.007'])
    expect(rightOf(good.body)).toMatchObject({ handwriting: [3, 3] })
    expect(azure.pictures).toHaveLength(1)
    // nothing of the area goes along
    expect(JSON.stringify(azure.service.asked)).not.toMatch(/finance|note\.webp/)

    const wrong = await tryOut({ by: AZURE, settings: { ...settingOf(), key: { named: 'old-key' } } })
    expect([wrong.status, wrong.body]).toMatchObject([200, { score: null, ms: null, problem: { why: 'later', message: expect.stringContaining('Azure Document Intelligence') } }])
    expect(JSON.stringify(wrong.body)).not.toContain('nobody-takes-it')
    const missing = await tryOut({ by: AZURE, settings: { ...settingOf(), key: { named: 'no-such-secret' } } })
    expect(missing.body.problem?.why ?? missing.body.error?.code).toBeTruthy()
    expect((await page()).services[0].change).toBe(change)
  })

  test('says which field is wrong, and that nobody has this name', async () => {
    const fields = async (settings: unknown) => ((await tryOut({ by: AZURE, settings })).body.error?.fields ?? []).map(({ field }: { field: string }) => field)
    expect(await fields({ ...settingOf(), priceOf1000: 'cheap' })).toEqual(['value.priceOf1000'])
    expect(await fields({ ...settingOf(), pagesLeaveTheNetwork: false })).toEqual(['value.pagesLeaveTheNetwork'])
    expect(await fields({ ...settingOf(), address: 'http://10.1.2.3' })).toEqual(['value.address'])
    expect((await tryOut({ by: 'here', settings: {} })).status).toBe(400)
    expect((await tryOut({ by: 'nobody' })).body.error).toMatchObject({ code: 'conflict', reason: 'no_model' })
    expect((await tryOut({ by: 'amazon-textract' })).body.error).toMatchObject({ code: 'conflict', reason: 'no_service' })
    expect(azure.pictures).toHaveLength(0)
  })

  test('is not made when the money of the day is spent, and a builder makes none', async () => {
    await put('pageReading', { ...USUAL_PAGE_READING, moneyOfDay: '0.0001' })
    expect((await tryOut({ by: 'main' })).body).toMatchObject({ problem: { why: 'no_money' }, costUsd: '0' })
    expect((await tryOut({ by: 'here' })).body.problem).toBeNull()
    await put('pageReading', { ...USUAL_PAGE_READING })
    expect((await tryOut({ by: 'here' }, bea)).status).toBe(403)
    expect((await shop.ask('POST', `${PATH}/tests`, { pages: 10 }, bea)).status).toBe(403)
  })
})

describe('the measurement', () => {
  test('goes on in the background, and stands there with its numbers as long as the area has the same reader', async () => {
    // the made-up model has the price of a large one
    await reads('main', { atOnce: 3, moneyOfDay: '100' })
    const { status, body } = await begin()
    expect(status).toBe(200)
    await isOver()
    const over = await newest()
    expect(over).toMatchObject({ id: body.id, state: 'done', why: null, pages: 10, done: 10, isNow: true, begunBy: { name: 'Ada' }, reader: { kind: 'model', name: 'main' } })
    expect(rightOf(over)).toEqual({ handwriting: [30, 30], ticks: [0, 10] })
    expect(over.msOfPage).toBeGreaterThanOrEqual(0)
    expect(Number(over.costUsd)).toBeGreaterThan(0)
    expect(Number(over.costUsd)).toBeLessThanOrEqual(Number(over.mostUsd))
    // an area that hides card numbers keeps a page with ink that nobody could read. A made-up one goes, for nothing of the area stands on it
    expect(shop.model.requests!.filter((request) => request.includes('You read one page of a document'))).toHaveLength(10)

    await reads('here')
    expect(await newest()).toMatchObject({ id: body.id, isNow: false })
    expect((await begin()).status).toBe(200)
    await isOver()
    expect(await newest()).toMatchObject({ state: 'done', isNow: true, costUsd: '0', mostUsd: null, reader: { kind: 'here' } })
    expect((await page()).tests).toHaveLength(2)
  })

  test('there is one at a time, and an administrator ends it', async () => {
    const gate = Promise.withResolvers<void>()
    hereSays = async () => (await gate.promise, { kind: 'read', costUsd: null, found: { width: 1000, height: 700, angle: 0, pieces: [] } })
    const { body } = await begin(200)
    await until('somebody reads', async () => here.length > 0, 20_000)
    expect((await begin()).body.error).toMatchObject({ code: 'conflict', reason: 'running' })
    expect((await shop.ask('POST', `${PATH}/tests/${body.id}/stop`, {}, bea)).status).toBe(403)
    expect((await shop.ask('POST', `${PATH}/tests/${body.id}/stop`, {}, max)).body).toEqual({ state: 'stopped' })
    gate.resolve()
    expect(await newest()).toMatchObject({ state: 'stopped', done: 0, msOfPage: null })
    // one that begins right away is not held up by the one before
    hereSays = () => ({ kind: 'read', costUsd: null, found: { width: 1000, height: 700, angle: 0, pieces: [handOf(NOTE)] } })
    expect((await begin()).status).toBe(200)
    await isOver()
    expect(rightOf(await newest())).toEqual({ handwriting: [30, 30], ticks: [0, 10] })
    expect((await shop.ask('POST', `${PATH}/tests/nobody-knows-it/stop`, {}, ada)).status).toBe(404)
    for (const pages of [9, 201, 10.5]) expect((await begin(pages)).status).toBe(400)
  })

  test('while the area is stopped nothing is read, and afterwards it goes on by itself', async () => {
    const { status, body: { stop } } = await shop.ask('POST', '/stops', { covers: 'area', id: null, form: 'pause', ...why })
    expect(status).toBe(201)
    expect((await begin()).status).toBe(200)
    await Bun.sleep(400)
    expect([here.length, (await newest()).state]).toEqual([0, 'running'])
    expect((await shop.ask('DELETE', `/stops/${stop.stopId}`, why)).status).toBe(204)
    await isOver()
    expect(await newest()).toMatchObject({ state: 'done', done: 10 })
  })
})
