/**
 * What a model that can see gets of a scan or a photo (FIL-2), in whole workflows of the real program: the file comes over HTTP, its page is recognised
 * and drawn, and the made-up vendor keeps what it was sent.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createPageReader } from '@nexgile/agent-runtime/recognition'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { type LetterShop, openLetterShop } from './letter-shop.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
let shop: LetterShop
beforeAll(async () => {
  shop = await openLetterShop({ ofModel: ', sees: true', inSettings: (text) => text.replace('    timeZone: Europe/Berlin\n', '    timeZone: Europe/Berlin\n    features: [files]\n    files: { pictures: { toModels: checked } }\n') })
})
afterAll(() => shop?.close())
beforeEach(() => void (shop.model.requests = []))
const sends = (toModels: 'off' | 'checked' | 'all') => void (shop.settings.areas.find(({ id }) => id === 'finance')!.files.pictures.toModels = toModels)

/** The pictures that the vendor got in each request. */
const sent = (): Uint8Array[][] =>
  shop.model.requests!.map((request) => [...request.matchAll(/data:image\/jpeg;base64,([A-Za-z0-9+/=]+)/g)].map(([, base64]) => new Uint8Array(Buffer.from(base64!, 'base64'))))
const eventsOf = async (run: string, ...types: string[]) =>
  ((await shop.ask('GET', `/runs/${run}/events?limit=500`)).body.events as Array<{ event: { type: string } }>).map(({ event }) => event).filter(({ type }) => types.includes(type))
const over = (look: () => Promise<{ state: string }>) => until('the run is over', async () => (await look()).state === 'done', 60_000)

describe('only what was read, and nothing that the area hides', () => {
  test('a photo of an invoice: the model sees the page, and the number of the account is black in it', async () => {
    const { run, file, look } = await shop.withLetter('returns', 'B-1', 'IMG 0815.jpg', await madeUpPicture('photo-24.jpg').bytes())
    await over(look)
    const [[picture, ...more], ...others] = sent() as [[Uint8Array, ...Uint8Array[]], ...Uint8Array[][]]
    expect([more, others]).toEqual([[], []])
    // read again, as the model could read it
    const answer = await createPageReader().read(picture, { form: 'picture', page: 1, languages: ['eng', 'deu'], languageFolder: null })
    const text = answer.ok ? answer.read.lines.flat(2).map((word) => word.text).join(' ') : answer.why
    expect(text).toContain('INV-2026-3464')
    expect(text).toContain('704,31')
    expect(text.replaceAll(' ', '')).not.toMatch(/8887|9256|0379|3946/)
    expect(await eventsOf(run, 'file.read', 'file.shown')).toEqual([
      expect.objectContaining({ type: 'file.read', file, pages: 1 }),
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
