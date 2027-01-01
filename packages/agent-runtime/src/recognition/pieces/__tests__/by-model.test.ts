/** A model that sees as the reader of a page (BLD-4): what it gets, what it does not get, and what is taken of its answer. */
import { pngOfDots } from '@nexgile/text-recognition/show'
import type { Dots } from '@nexgile/text-recognition/picture'
import { dotsOfPicture } from '@nexgile/text-recognition'
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ModelAnswer, ModelFailure, ModelRequest } from '../../../contracts/index.ts'
import { createPageShower, type KeptPage, mostOfPage, pictureToSend, readerByModel, RulesAway, type RulesForPages, type Sends } from '../../index.ts'
import type { PageToRead } from '../reader.ts'
import { piecesSaid } from '../by-model.ts'

// each page is read by a program that starts for it, which takes longer beside other tests
setDefaultTimeout(30_000)

const OWNER = { areaId: 'finance', caseId: 'case', runId: 'run' }
const shower = createPageShower()

/** A white page with black bars where somebody has written: [left, top, right, bottom]. */
function sheet(bars: ReadonlyArray<readonly [number, number, number, number]>, [width, height] = [1000, 1400]): Dots {
  const data = new Uint8Array(width * height).fill(255)
  // every second dot, as letters have paper between them
  for (const [left, top, right, bottom] of bars) for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) if ((x >> 2) % 2 === 0) data[y * width + x] = 0
  return { data, width, height, channels: 1 }
}
const word = (text: string, [left, top, right, bottom]: readonly [number, number, number, number], isSure = true): KeptPage['lines'][number][number][number] => ({ text, x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top, certainty: isSure ? 95 : 30, isSure })
const PRINT = [100, 100, 500, 130] as const
const SECRET = [600, 100, 900, 130] as const
const NOTE = [100, 700, 500, 740] as const
const firstOf = (words: KeptPage['lines'][number][number], more: Partial<KeptPage> = {}): NonNullable<PageToRead['first']> => ({ width: 1000, height: 1400, angle: 0, marks: 0, lines: [[words]], ...more })
const page = (more: Partial<PageToRead> = {}): PageToRead => ({ owner: OWNER, bytes: pngOfDots(sheet([PRINT, SECRET, NOTE])), form: 'picture', page: 1, first: firstOf([word('Invoice', PRINT), word('4711', SECRET)]), ...more })

const NOTHING_HIDDEN: RulesForPages = { forModel: async (_owner, texts) => texts, hides: async () => false }
type Said = string | { failed: ModelFailure; costUsd?: string } | { ended: 'length' } | { blind: string }
/** Answers in turn, and keeps what it was asked. */
class Model {
  readonly asked: ModelRequest[] = []
  constructor(private readonly answers: Said[]) {}
  call = async (request: ModelRequest, signal: AbortSignal): Promise<ModelAnswer> => {
    signal.throwIfAborted()
    this.asked.push(structuredClone(request))
    const said = this.answers[this.asked.length - 1]!
    const model = { connection: 'eu-model', model: 'sees-2', version: null }
    const usage = { input: 1500, output: 200, cacheRead: 0, cacheWrite: 0, estimated: false }
    if (typeof said === 'object' && 'failed' in said) return { kind: 'failed', code: said.failed, message: 'It did not work.', retryAfterMs: null, model, usage: null, costUsd: said.costUsd ?? '0', tries: [] }
    const text = typeof said === 'string' ? said : 'blind' in said ? said.blind : '{"pieces": ['
    return { kind: 'answer', message: { role: 'assistant', text, toolCalls: [], vendor: null }, ended: typeof said === 'object' && 'ended' in said ? 'length' : 'finished', model, usage, costUsd: '0.004', tries: [], ...(!(typeof said === 'object' && 'blind' in said) && { hadPictures: true as const }) }
  }
  highestCost = async () => ({ kind: 'cost' as const, usd: '0.02' })
}
function read(answers: Said[], { rules = NOTHING_HIDDEN, sends = 'checked', labels = [], of = {}, signal }: { rules?: RulesForPages; sends?: Sends; labels?: string[]; of?: Partial<PageToRead>; signal?: AbortSignal } = {}) {
  const model = new Model(answers)
  const reader = readerByModel({ models: model, labelsOf: async () => labels, send: (one, until) => pictureToSend(one, { rules, shower, sends }, until) }, { role: 'main', ofPage: '0.06' })
  return { model, answer: reader.read(page(of), signal) }
}
const answerOf = (...pieces: Array<Record<string, unknown>>): string => JSON.stringify({ pieces })
/** The place of a bar, as a model says it: in parts of a thousand. */
const box = ([left, top, right, bottom]: readonly [number, number, number, number], [width, height] = [1000, 1400]) => [left / width, top / height, right / width, bottom / height].map((part) => Math.round(part * 1000))

describe('what it gets', () => {
  test('the picture and the question, and nothing else of the page or of the case', async () => {
    const { model, answer } = read([answerOf()], { labels: ['eu'] })
    expect(await answer).toEqual({ kind: 'read', found: { width: 1000, height: 1400, angle: 0, pieces: [] }, costUsd: '0.004' })
    const [asked] = model.asked
    expect(asked).toMatchObject({ areaId: 'finance', role: 'main', tools: [], labels: ['eu'], tellsWhenCut: true })
    expect(JSON.stringify({ ...asked, messages: asked!.messages.map((message) => ({ ...message, pictures: null })) })).not.toContain('Invoice')
    const { pictures } = asked!.messages[0] as { pictures: Array<{ jpeg: string; about: string; file: string }> }
    expect(pictures).toEqual([{ file: 'page', page: 1, about: 'The page:', jpeg: expect.any(String) }] as never)
    const { width, height } = await dotsOfPicture(new Uint8Array(Buffer.from(pictures[0]!.jpeg, 'base64')), 1, 5_000)
    expect([width, height]).toEqual([1000, 1400])
    // the print is known, so nobody pays for it a second time
    expect((asked!.messages[0] as { text: string }).text).toContain('known already')
    const unsure = read([answerOf()], { of: { first: firstOf([word('Inv?ice', PRINT, false)]) } })
    await unsure.answer
    expect((unsure.model.asked[0]!.messages[0] as { text: string }).text).toBe('Say the printed lines as well.')
  })

  test('what the area hides from its models is black, and nothing that a model says of that place is taken', async () => {
    const rules: RulesForPages = { hides: async () => true, forModel: async (_owner, texts) => texts.map((text) => text.replace('4711', '[card 1 of the case]')) }
    const { model, answer } = read([answerOf({ kind: 'handwriting', text: '4711', box: box(SECRET), sure: 99 }, { kind: 'handwriting', text: 'Call back', box: box(NOTE), sure: 90 })], { rules })
    expect(await answer).toMatchObject({ kind: 'read', found: { pieces: [{ kind: 'handwriting', text: 'Call back' }] } })
    const jpeg = new Uint8Array(Buffer.from((model.asked[0]!.messages[0] as { pictures: Array<{ jpeg: string }> }).pictures[0]!.jpeg, 'base64'))
    const { data, width, channels } = await dotsOfPicture(jpeg, 1, 5_000)
    const share = ([left, top, right, bottom]: readonly [number, number, number, number]) => {
      let dark = 0
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) if (data[(y * width + x) * channels]! < 60) dark++
      return dark / ((right - left) * (bottom - top))
    }
    expect(share(SECRET)).toBeGreaterThan(0.99)
    expect(share(PRINT)).toBeLessThan(0.7)
  })

  test('a page with something on it that nobody could read stays here where the area hides something, unless an administrator lets it go', async () => {
    const hides: RulesForPages = { ...NOTHING_HIDDEN, hides: async () => true }
    const UNKNOWN: Array<Partial<PageToRead>> = [{ first: null }, { first: firstOf([word('Inv?ice', PRINT, false)]) }, { first: firstOf([word('Invoice', PRINT)], { marks: 2 }) }, { first: firstOf([word('Invoice', PRINT)], { marks: undefined }) }]
    for (const of of UNKNOWN) {
      const stays = read([], { rules: hides, of })
      expect(await stays.answer).toMatchObject({ kind: 'failed', why: 'not_allowed' })
      expect(stays.model.asked).toEqual([])
      for (const goes of [read([answerOf()], { rules: hides, sends: 'all', of }), read([answerOf()], { of })]) expect(await goes.answer).toMatchObject({ kind: 'read' })
    }
    expect(await read([answerOf()], { rules: hides }).answer).toMatchObject({ kind: 'read' })
  })

  test('nothing, when the rules let nothing go, when nobody knows what to cover, or when whoever knows it is away', async () => {
    const none = read([], { rules: { ...NOTHING_HIDDEN, forModel: async () => null } })
    const never = read([], { rules: { ...NOTHING_HIDDEN, hides: async () => 'never' }, sends: 'all' })
    const away = read([], { rules: { ...NOTHING_HIDDEN, forModel: async () => { throw new RulesAway('The check "words" does not answer.') } } })
    expect([await none.answer, await never.answer, await away.answer]).toMatchObject([{ kind: 'failed', why: 'not_allowed' }, { kind: 'failed', why: 'not_allowed' }, { kind: 'failed', why: 'later', message: 'The check "words" does not answer.' }])
    expect([none, never, away].flatMap(({ model }) => model.asked)).toEqual([])
    const wrong = read([], { rules: { ...NOTHING_HIDDEN, forModel: async () => { throw new TypeError('a mistake of ours') } } })
    await expect(wrong.answer).rejects.toThrow('a mistake of ours')
  })
})

describe('what is taken of its answer', () => {
  const NOTE_SAID = { kind: 'handwriting', text: 'Call back', box: box(NOTE), sure: 88 }

  test('each kind of thing, at its place in the dots of the page', async () => {
    const { answer } = read([answerOf(
      NOTE_SAID, { ...NOTE_SAID, text: '  17,50\u200b ', crossedOut: true }, { kind: 'table', rows: [['Item', 'Price'], ['Bolt', '']], box: box(NOTE), sure: 100 }, { kind: 'formula', latex: '$$ x^2 $$', box: box(NOTE), sure: 70 },
      { kind: 'chart', form: 'bars', title: 'Sales', series: ['2025', '2026'], rows: [{ name: 'May', values: [12] }], scale: 'axis', box: box(NOTE), sure: 85 }, { kind: 'stamp', text: 'PAID 14 MAR 2026', box: box(NOTE), sure: 90 },
      { kind: 'stamp', text: 'IN 03/04/2026', box: box(NOTE), sure: 90 }, { kind: 'signature', isThere: true, box: box(NOTE), sure: 90 }, { kind: 'tick', isOn: false, text: 'Express', box: box(NOTE), sure: 90 }, { kind: 'picture', text: '', box: box(NOTE), sure: 90 },
    )])
    const found = await answer
    if (found.kind !== 'read') throw new Error(found.message)
    const place = { x: 300, y: 720, w: 400, h: 40 }
    expect(found.found.pieces.map(({ place: at, ...piece }) => ({ ...piece, isThere_: Math.abs(at.x - place.x) <= 2 && Math.abs(at.y - place.y) <= 2 && Math.abs(at.w - place.w) <= 3 && Math.abs(at.h - place.h) <= 3 }))).toEqual([
      { kind: 'handwriting', text: 'Call back', certainty: 88 }, { kind: 'handwriting', text: '17,50', isCrossedOut: true, certainty: 88 }, { kind: 'table', rows: [['Item', 'Price'], ['Bolt', '']], certainty: 99 }, { kind: 'formula', latex: 'x^2', certainty: 70 },
      { kind: 'chart', chart: { form: 'bars', title: 'Sales', series: ['2025', '2026'], rows: [{ name: 'May', values: [12, null] }], scale: 'axis' }, certainty: 85 }, { kind: 'stamp', text: 'PAID 14 MAR 2026', day: '2026-03-14', certainty: 90 },
      { kind: 'stamp', text: 'IN 03/04/2026', day: null, certainty: 90 }, { kind: 'signature', isThere: true, certainty: 90 }, { kind: 'tick', isOn: false, text: 'Express', certainty: 90 }, { kind: 'picture', text: '', certainty: 90 },
    ].map((piece) => ({ ...piece, isThere_: true })) as never)
  })

  test('nothing from a place where there is no ink, and nothing that is empty', async () => {
    const { answer } = read([answerOf({ ...NOTE_SAID, text: 'Made up', box: [100, 850, 600, 900] }, { kind: 'signature', isThere: false, box: [700, 900, 900, 950], sure: 99 }, { ...NOTE_SAID, text: ' ' }, { ...NOTE_SAID, box: [100, 500, 100, 520] }, { ...NOTE_SAID, box: [900, 1200, 1500, 1400] }, NOTE_SAID)])
    expect(await answer).toMatchObject({ kind: 'read', found: { pieces: [{ text: 'Call back' }] } })
    const pieces = (await answer) as { found: { pieces: unknown[] } }
    expect(pieces.found.pieces).toHaveLength(1)
    // a speck is no room for a long sentence
    const speck = read([answerOf({ kind: 'handwriting', text: 'The whole order was sent back on Monday because it was broken', box: [100, 500, 500, 530], sure: 99 })], { of: { bytes: pngOfDots(sheet([[300, 710, 320, 730]])), first: null } })
    expect(await speck.answer).toMatchObject({ kind: 'read', found: { pieces: [] } })
  })

  test('of a page that lies on its side or upside down, the places of the page as it lies in the file', async () => {
    // upright it is 1000 wide and 1400 high, and the note stands at NOTE
    const upright = sheet([NOTE])
    const turnedRight = ({ data, width, height, channels }: Dots): Dots => {
      const out = new Uint8Array(data.length)
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[x * height + (height - 1 - y)] = data[y * width + x]!
      return { data: out, width: height, height: width, channels }
    }
    let lying = upright
    for (const [angle, x, y] of [[90, 1400 - 720, 300], [180, 700, 1400 - 720], [270, 720, 1000 - 300]] as const) {
      lying = turnedRight(lying)
      const { answer } = read([answerOf(NOTE_SAID)], { of: { bytes: pngOfDots(lying), first: firstOf([], { angle, width: lying.width, height: lying.height, marks: 1 }) } })
      const found = await answer
      if (found.kind !== 'read') throw new Error(found.message)
      const [piece] = found.found.pieces
      expect([angle, found.found.width, found.found.height, found.found.angle, piece?.place.w, piece?.place.h]).toEqual([angle, lying.width, lying.height, angle, 400, 40].map((value, i) => (i > 3 ? expect.closeTo(value, -1) : value)) as never)
      expect([Math.abs(piece!.place.x - x) <= 2, Math.abs(piece!.place.y - y) <= 2]).toEqual([true, true])
    }
  })

  test('an answer that nobody can read is asked for once more, and what both have cost counts', async () => {
    const again = read(['Here is what I see: a note.', answerOf(NOTE_SAID)])
    expect(await again.answer).toMatchObject({ kind: 'read', costUsd: '0.008', found: { pieces: [{ text: 'Call back' }] } })
    expect(again.model.asked[1]!.messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'user'])
    const shape = read([answerOf({ kind: 'poem', box: [0, 0, 1, 1], sure: 1 }), JSON.stringify([])])
    expect(await shape.answer).toEqual({ kind: 'failed', why: 'broken', message: 'The model gave no answer that can be read.', costUsd: '0.008' })
    expect((shape.model.asked[1]!.messages[2] as { text: string }).text).toContain('pieces.0.kind')
  })

  test('half an answer is none, one of a model that saw no picture neither, and each failure says whether a later try helps', async () => {
    expect(await read([{ ended: 'length' }]).answer).toMatchObject({ kind: 'failed', why: 'too_much', costUsd: '0.004' })
    expect(await read([{ blind: answerOf(NOTE_SAID) }]).answer).toMatchObject({ kind: 'failed', why: 'later', costUsd: '0.004' })
    const WHY: Array<[ModelFailure, string]> = [['rate_limited', 'later'], ['server_error', 'later'], ['no_connection', 'later'], ['broken_answer', 'later'], ['stopped', 'later'], ['not_set_up', 'later'], ['not_allowed', 'later'], ['model_gone', 'later'], ['too_long', 'too_much'], ['filtered', 'broken'], ['bad_request', 'broken']]
    for (const [failed, why] of WHY) expect([failed, await read([{ failed, costUsd: '0.001' }]).answer]).toMatchObject([failed, { kind: 'failed', why, message: 'It did not work.', costUsd: '0.001' }])
  })

  test('whoever stops it hears no answer', async () => {
    await expect(read([answerOf()], { signal: AbortSignal.abort(new Error('The run was stopped.')) }).answer).rejects.toThrow('The run was stopped.')
  })

  test('a fence around the answer changes nothing, and a list of a million entries is none', () => {
    const size = { width: 100, height: 100 }
    expect(piecesSaid('```json\n{"pieces": []}\n```', size)).toEqual({ ok: true, seen: [] })
    expect(piecesSaid('{"pieces": []} That is all.', size)).toMatchObject({ ok: false })
    expect(piecesSaid(JSON.stringify({ pieces: Array.from({ length: 2_001 }, () => NOTE_SAID) }), size)).toMatchObject({ ok: false })
  })
})

test('one page can cost as much as both tries together, and nobody knows it without a price', async () => {
  const labelsOf = async () => []
  expect(await mostOfPage({ models: new Model([]), labelsOf }, 'finance', 'main')).toBe('0.06')
  const unknown = { call: new Model([]).call, highestCost: async () => ({ kind: 'price_unknown' as const, model: { connection: 'eu-model', model: 'sees-2', version: null } }) }
  expect(await mostOfPage({ models: unknown, labelsOf }, 'finance', 'main')).toBeNull()
})
