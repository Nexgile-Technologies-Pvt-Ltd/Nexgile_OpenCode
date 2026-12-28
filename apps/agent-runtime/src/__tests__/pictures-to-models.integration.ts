/**
 * What a model that can see gets of a scan or a photo (FIL-2), in whole workflows of the real program: the file comes over HTTP, its page is recognised
 * and drawn, and the made-up vendor keeps what it was sent.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createPageReader } from '@nexgile/agent-runtime/recognition'
import { COMPANY_SECRET, companyServer, type CompanyServer } from '@nexgile/agent-runtime/testing'
import type { CheckRequest } from '@nexgile/agent-spec/company-checks'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { addPerson } from './callers.ts'
import { type LetterShop, openLetterShop } from './letter-shop.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
let shop: LetterShop
let company: CompanyServer<CheckRequest>
beforeAll(async () => {
  company = await companyServer(({ value }) => ({ decision: 'go_on', hide: JSON.stringify(value).includes('INV-2026-3464') ? [{ words: 'INV-2026-3464' }] : [] }))
  const server = `checks:\n  words: { kind: http, name: Words, url: "${company.url}", requireTls: false, secret: { env: CHECK_SECRET } }\n`
  shop = await openLetterShop({ company: { url: company.url, env: { CHECK_SECRET: COMPANY_SECRET } }, ofModel: ', sees: true', inSettings: (text) => `${text.replace('    timeZone: Europe/Berlin\n', '    timeZone: Europe/Berlin\n    features: [files, settings]\n    files: { pictures: { toModels: checked } }\n')}${server}` })
})
afterAll(async () => {
  await shop?.close()
  await company?.stop()
})
beforeEach(() => void (shop.model.requests = []))
const sends = (toModels: 'off' | 'checked' | 'all') => void (shop.settings.areas.find(({ id }) => id === 'finance')!.files.pictures.toModels = toModels)

/** The pictures that the vendor got in each request. */
const sent = (): Uint8Array[][] =>
  shop.model.requests!.map((request) => [...request.matchAll(/data:image\/jpeg;base64,([A-Za-z0-9+/=]+)/g)].map(([, base64]) => new Uint8Array(Buffer.from(base64!, 'base64'))))
const eventsOf = async (run: string, ...types: string[]) =>
  ((await shop.ask('GET', `/runs/${run}/events?limit=500`)).body.events as Array<{ event: { type: string } }>).map(({ event }) => event).filter(({ type }) => types.includes(type))
const over = (look: () => Promise<{ state: string }>) => until('the run is over', async () => (await look()).state === 'done', 60_000)

/** Read again, as the model could read it. */
const wordsOf = async (picture: Uint8Array): Promise<string> => {
  const answer = await createPageReader().read(picture, { form: 'picture', page: 1, languages: ['eng', 'deu'], languageFolder: null })
  return answer.ok ? answer.read.lines.flat(2).map((word) => word.text).join(' ') : answer.why
}

describe('only what was read, and nothing that the area hides', () => {
  test('a photo of an invoice: the model sees the page, and the number of the account is black in it', async () => {
    const { run, file, look } = await shop.withLetter('returns', 'B-1', 'IMG 0815.jpg', await madeUpPicture('photo-24.jpg').bytes())
    await over(look)
    const [[picture, ...more], ...others] = sent() as [[Uint8Array, ...Uint8Array[]], ...Uint8Array[][]]
    expect([more, others]).toEqual([[], []])
    const text = await wordsOf(picture)
    expect(text).toContain('INV-2026-3464')
    expect(text).toContain('704,31')
    expect(text.replaceAll(' ', '')).not.toMatch(/8887|9256|0379|3946/)
    expect(await eventsOf(run, 'file.read', 'file.shown')).toEqual([
      expect.objectContaining({ type: 'file.read', v: 2, file, why: null, recognised: expect.objectContaining({ pages: 1 }) }),
      { type: 'file.shown', v: 1, step: 'read', file, pages: [1], unread: [], covered: expect.any(Number) },
    ])
  })

  test('a page that nobody can read is not sent, and the model hears that it is one', async () => {
    const { run, look } = await shop.withLetter('returns', 'B-2', 'note.webp', await madeUpPicture('scribbles.webp').bytes())
    await over(look)
    expect(sent()).toEqual([[]])
    expect(shop.model.requests![0]).toContain('a program finds no text that it can read for sure')
    expect(await eventsOf(run, 'file.shown')).toEqual([])
  })
})

test('where the area sends those too, the model sees it, and what comes after it waits for a person', async () => {
  sends('all')
  const { run, file, look, waits } = await shop.withLetter('returns', 'B-3', 'note.webp', await madeUpPicture('scribbles.webp').bytes())
  await until('the action waits', async () => (await waits()).length > 0, 60_000)
  expect(sent().map((pictures) => pictures.length)).toEqual([1])
  expect(shop.model.requests![0]).toContain('No program could read this page for sure')
  expect((await shop.ask('GET', `/approvals/${(await waits())[0]!.id}`)).body).toMatchObject({ action: 'set-days', askedBy: 'content-check' })
  expect(await eventsOf(run, 'content.checked', 'file.shown')).toEqual([
    expect.objectContaining({ type: 'content.checked', place: 'from_outside', marks: [expect.objectContaining({ kind: 'unseen_text', by: 'pictures' })], raisesApproval: true }),
    { type: 'file.shown', v: 1, step: 'read', file, pages: [1], unread: [1], covered: 0 },
  ])
  expect((await look()).state).toBe('waiting')
})

test('where nobody has switched it on, a model that can see gets the text alone', async () => {
  sends('off')
  const { run, look } = await shop.withLetter('returns', 'B-4', 'parts.webp', await madeUpPicture('table.webp').bytes())
  await over(look)
  expect(sent()).toEqual([[]])
  expect(shop.model.requests![0]).toContain('Hose clamp')
  expect(await eventsOf(run, 'file.shown')).toEqual([])
})

describe('a server of the company gets words and no picture', () => {
  const asks = async (places: string[]) => {
    const ada = await addPerson(shop.program, 'Ada', { finance: ['administrator'] })
    const { settings } = (await shop.ask('GET', '/settings', undefined, ada)).body
    const { change } = settings.find(({ name }: { name: string }) => name === 'checks')
    expect((await shop.ask('PUT', '/settings/checks', { value: { words: { places, away: 'stop' } }, replaces: change?.number ?? null, reason: 'For a test' }, ada)).status).toBe(200)
    company.asked.length = 0
  }

  test('asked only about what comes from outside, it cannot make anything black in a picture, so none goes to a model', async () => {
    sends('all')
    await asks(['from_outside'])
    const { run, look } = await shop.withLetter('returns', 'B-5', 'IMG 0815.jpg', await madeUpPicture('photo-24.jpg').bytes())
    await over(look)
    expect(sent()).toEqual([[]])
    expect(shop.model.requests![0]).not.toContain('INV-2026-3464')
    expect(await eventsOf(run, 'file.shown')).toEqual([])
  })

  test('asked about what a model reads, what it hides is black in the picture, and a page without words stays here', async () => {
    sends('checked')
    await asks(['from_outside', 'to_model'])
    const { run, look } = await shop.withLetter('returns', 'B-6', 'IMG 0815.jpg', await madeUpPicture('photo-24.jpg').bytes())
    await over(look)
    const [[picture]] = sent() as [[Uint8Array]]
    const text = await wordsOf(picture)
    expect(text).toContain('704,31')
    expect(text).not.toContain('2026-3464')
    expect(company.asked.filter(({ place }) => place === 'to_model')).toEqual(expect.arrayContaining([expect.objectContaining({ run, workflow: 'returns', agent: 'reader', value: { pages: [expect.stringContaining('704,31')] } })]))
    shop.model.requests = []
    await over((await shop.withLetter('returns', 'B-7', 'note.webp', await madeUpPicture('scribbles.webp').bytes())).look)
    expect(sent()).toEqual([[]])
  })
})
