/** The services of three companies as readers of a page (BLD-4), against made-up ones that refuse what the real ones refuse. */
import { pngOfDots } from '@nexgile/text-recognition/show'
import { afterAll, beforeAll, beforeEach, describe, expect, onTestFinished, test } from 'bun:test'
import { systemClock } from '../../../clock/index.ts'
import { ServiceIdentities } from '../../../agent-memory/index.ts'
import type { Clock } from '../../../contracts/index.ts'
import { EMPTY_PAGE, MADE_UP_PAGE_SERVICES, type MadeUpPage, type MadeUpPageService, type MadeUpWord, type PartOfPage } from '../../../testing/made-up-page-services.ts'
import { createPageShower, PAGE_SERVICE_NAMES, pageServiceKind, type PageServiceName, pageServiceSchema, type PageServiceSettings, pictureToSend, readerByService, SIDE_FOR_SERVICES } from '../../index.ts'
import type { KeptPiece, KeptPieces } from '../kept.ts'
import type { PageToRead, PiecesReader } from '../reader.ts'
import { withRest } from '../services/by-service.ts'

const shower = createPageShower()
const all = Object.fromEntries(PAGE_SERVICE_NAMES.map((name) => [name, MADE_UP_PAGE_SERVICES[name]()])) as Record<PageServiceName, MadeUpPageService>
beforeAll(() => Promise.all(Object.values(all).map(({ service }) => service.open())))
afterAll(() => Promise.all(Object.values(all).map(({ service }) => service.close())))

/** A page of 1000 by 1400 dots with something like writing all over it. */
const [WIDE, HIGH] = [1000, 1400]
const data = new Uint8Array(WIDE * HIGH).fill(255)
for (let y = 0; y < HIGH; y++) for (let x = 0; x < WIDE; x++) if ((x >> 2) % 2 === 0 && (y >> 2) % 2 === 0) data[y * WIDE + x] = 0
const BYTES = pngOfDots({ data, width: WIDE, height: HIGH, channels: 1 })

const word = (text: string, at: PartOfPage, sure = 0.98, isHand = false): MadeUpWord => ({ text, at, sure, isHand })
const NOTE: MadeUpPage = {
  lines: [
    [word('Total', [0.1, 0.1, 0.08, 0.02]), word('640.00', [0.2, 0.1, 0.1, 0.02]), word('äh,', [0.4, 0.1, 0.05, 0.02], 0.9, true), word('wrong!', [0.46, 0.1, 0.1, 0.02], 0.83, true)],
    [word('express', [0.17, 0.3, 0.1, 0.02])],
    [word('Bolts', [0.1, 0.5, 0.1, 0.02]), word('120', [0.45, 0.5, 0.06, 0.02], 0.71, true)],
  ],
  tables: [{ at: [0.1, 0.45, 0.6, 0.1], rows: [[{ text: 'Part' }, { text: 'Pieces' }], [{ text: 'Bolts' }, { text: '120' }]] }],
  formulas: [{ latex: '\\frac{a}{b}', at: [0.1, 0.7, 0.2, 0.05], sure: 0.93 }],
  ticks: [{ isOn: true, at: [0.13, 0.3, 0.025, 0.018], sure: 0.95 }],
  signatures: [{ at: [0.6, 0.85, 0.3, 0.06], sure: 0.9 }],
}
/** By hand on the picture as it lies: the middle and the size in its dots. */
const placeOf = ([left, top, wide, high]: PartOfPage) => ({ x: Math.round((left + wide / 2) * WIDE), y: Math.round((top + high / 2) * HIGH), w: Math.round(wide * WIDE), h: Math.round(high * HIGH) })
const near = ({ x, y, w, h }: KeptPiece['place'], wanted: KeptPiece['place']): boolean => Math.abs(x - wanted.x) < 4 && Math.abs(y - wanted.y) < 4 && Math.abs(w - wanted.w) < 6 && Math.abs(h - wanted.h) < 6

const sureWord = (text: string) => ({ text, x: 140, y: 154, w: 80, h: 28, certainty: 96, isSure: true })
const FIRST: PageToRead['first'] = { width: WIDE, height: HIGH, angle: 0, marks: 3, lines: [[[sureWord('Total')]]] }
const page = (more: Partial<PageToRead> = {}): PageToRead => ({ owner: { areaId: 'finance', caseId: 'case', runId: 'run' }, bytes: BYTES, form: 'picture', page: 1, first: FIRST, ...more })

/** Nobody waits for real in these tests. */
const waited: number[] = []
const clock: Clock = { now: () => new Date(), waitUntil: async (time, signal) => {
  waited.push(Math.round((time.getTime() - Date.now()) / 100) * 100)
  signal?.throwIfAborted()
} }

interface Asked {
  settings?: Partial<Record<keyof PageServiceSettings, unknown>>
  isMachine?: boolean
  here?: PiecesReader | null
  key?: string
  of?: Partial<PageToRead>
  signal?: AbortSignal
}
function read(name: PageServiceName, { settings: more = {}, isMachine = false, here = null, key, of = {}, signal }: Asked = {}) {
  const [made, kind] = [all[name], pageServiceKind(name)!]
  const settings = pageServiceSchema(kind).parse({ ...made.setting({ isMachine }), ...more })
  const identities = new ServiceIdentities({ fetch: made.fetch, clock: systemClock, env: made.env })
  const rules = { forModel: async (_owner: unknown, texts: string[]) => texts, hides: async () => false }
  const reader = readerByService({ kind, settings, key: async () => key ?? made.key, fetch: made.fetch, identities, clock, here, send: (one, until) => pictureToSend(one, { rules, shower, sends: 'checked', mostSide: SIDE_FOR_SERVICES }, until) })
  return reader.read(page(of), signal)
}
const piecesOf = async (answer: ReturnType<typeof read>): Promise<KeptPieces> => {
  const said = await answer
  if (said.kind === 'failed') throw new Error(`${said.why}: ${said.message}`)
  return said.found
}

beforeEach(() => {
  waited.length = 0
  for (const made of Object.values(all)) {
    Object.assign(made.does, { next: [], looks: 1, fails: null, says: null })
    made.says = () => NOTE
    made.pictures.length = 0
    made.service.asked.length = 0
    made.service.fault = 'none'
  }
})

const EXTRAS = { 'azure-document-intelligence': [['formulas'], []], 'google-document-ai': [['formulas'], ['ticks'], []], 'amazon-textract': [['ticks'], []] } as const
const PRICES = { 'azure-document-intelligence': '0.016', 'google-document-ai': '0.03', 'amazon-textract': '0.0685' } as const

describe.each(PAGE_SERVICE_NAMES)('%s', (name) => {
  const made = all[name]
  const kind = pageServiceKind(name)!

  test('what somebody wrote by hand, with its place, a table with what was written in it, and nothing twice', async () => {
    const answer = await read(name)
    expect(answer).toMatchObject({ kind: 'read', costUsd: PRICES[name] })
    const { width, height, angle, pieces } = await piecesOf(Promise.resolve(answer))
    expect([width, height, angle]).toEqual([WIDE, HIGH, 0])
    const hand = pieces.filter((piece) => piece.kind === 'handwriting')
    expect(hand).toMatchObject([{ text: 'äh, wrong!', certainty: 83 }])
    expect(near(hand[0]!.place, placeOf([0.4, 0.1, 0.16, 0.02]))).toBe(true)
    // the printed words are known, and what stands in a cell is said by the table alone
    expect(pieces.filter((piece) => piece.kind === 'print')).toEqual([])
    const tables = pieces.filter((piece) => piece.kind === 'table')
    expect(tables).toMatchObject([{ rows: [['Part', 'Pieces'], ['Bolts', '120']], certainty: 71 }])
    expect(near(tables[0]!.place, placeOf([0.1, 0.45, 0.6, 0.1]))).toBe(true)
    // the picture went there once, no larger than it may be, and nothing else of the case
    expect(made.pictures).toHaveLength(1)
    expect(JSON.stringify(made.service.asked.map(({ path, headers }) => [path, headers]))).not.toContain('finance')
  })

  test.each(EXTRAS[name].map((extras) => [extras]))('with %p: it finds what it is asked for, and says what nobody has looked for', async (extras) => {
    const found = await piecesOf(read(name, { settings: { extras } }))
    const kinds = new Set(found.pieces.map((piece) => piece.kind))
    expect(kinds.has('formula')).toBe((extras as readonly string[]).includes('formulas'))
    if (kinds.has('formula')) expect(found.pieces.find((piece) => piece.kind === 'formula')).toMatchObject({ latex: '\\frac{a}{b}', certainty: 93 })
    const ticks = found.pieces.filter((piece) => piece.kind === 'tick')
    const hasTicks = (extras as readonly string[]).includes('ticks') || kind.finds.includes('tick')
    expect(ticks).toMatchObject(hasTicks ? [{ isOn: true, text: 'express', certainty: 95 }] : [])
    expect(kinds.has('signature')).toBe(name === 'amazon-textract')
    expect(found.lacks).toEqual((['formula', 'chart', 'stamp', 'signature', 'picture', 'tick'] as const).filter((one) => !(one === 'formula' ? kinds.has('formula') : one === 'tick' ? hasTicks : one === 'signature' ? kinds.has('signature') : false)))
  })

  test('the printed lines come too when the first reading was not sure of its own, or has read nothing', async () => {
    for (const first of [null, { ...FIRST!, lines: [[[{ ...sureWord('T0tal'), isSure: false }]]] }]) {
      const { pieces } = await piecesOf(read(name, { of: { first } }))
      expect(pieces.filter((piece) => piece.kind === 'print').map((piece) => (piece as { text: string }).text)).toContain('Total 640.00')
    }
  })

  test('as the machine that it is in the cloud, without a key, and once more when its sign-in has ended', async () => {
    // the program of AWS that finds the role of a machine looks into the environment itself
    const before = { ...process.env }
    // whoever has a key of AWS there is taken for that one, and not for the machine
    const keys = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE']
    for (const one of keys) delete process.env[one]
    Object.assign(process.env, made.env)
    onTestFinished(() => [...keys, ...Object.keys(made.env)].forEach((one) => (before[one] === undefined ? delete process.env[one] : (process.env[one] = before[one]))))
    expect((await piecesOf(read(name, { isMachine: true }))).pieces.length).toBeGreaterThan(1)
    made.takeBack()
    expect((await piecesOf(read(name, { isMachine: true }))).pieces.length).toBeGreaterThan(1)
    expect(made.service.asked.every(({ headers }) => headers['ocp-apim-subscription-key'] === undefined)).toBe(true)
  })

  test('an empty page has nothing on it, and what it says of a place without ink is not taken', async () => {
    made.says = () => EMPTY_PAGE
    expect((await piecesOf(read(name))).pieces).toEqual([])
    made.says = () => NOTE
    const white = pngOfDots({ data: new Uint8Array(WIDE * HIGH).fill(255), width: WIDE, height: HIGH, channels: 1 })
    expect((await piecesOf(read(name, { of: { bytes: white } }))).pieces).toEqual([])
  })

  test('a page that lies on its side goes there upright, and the places come back as it lies', async () => {
    const { width, height, angle, pieces } = await piecesOf(read(name, { of: { first: { ...FIRST!, angle: 90 } } }))
    expect([width, height, angle]).toEqual([WIDE, HIGH, 90])
    const hand = pieces.find((piece) => piece.kind === 'handwriting')!
    for (const [at, most] of [[hand.place.x, WIDE], [hand.place.y, HIGH]] as const) expect(at > 0 && at < most).toBe(true)
  })

  test('it asks for patience, and is asked again as it says. When it goes on, the page comes later', async () => {
    made.does.next = [{ status: 429, headers: { 'retry-after': '3' } }, { status: 503 }]
    expect((await piecesOf(read(name))).pieces.length).toBeGreaterThan(1)
    expect(waited.slice(0, 2)).toEqual([3000, 4000])
    made.does.next = Array.from({ length: 3 }, () => ({ status: 429 }))
    expect(await read(name)).toEqual({ kind: 'failed', why: 'later', message: expect.stringContaining(`${kind.title}: It asks for patience (429`), costUsd: '0' })
    // nobody waits for a minute with a page in his hands
    made.does.next = [{ status: 429, headers: { 'retry-after': '60' } }]
    waited.length = 0
    expect(await read(name)).toMatchObject({ why: 'later', costUsd: '0' })
    expect(waited).toEqual([])
    expect(made.pictures).toHaveLength(1)
  })

  test('it is away, or says something else than its documents: later, and no word of it is taken for a page', async () => {
    made.does.next = Array.from({ length: 3 }, () => ({ status: 500 }))
    expect(await read(name)).toMatchObject({ kind: 'failed', why: 'later', costUsd: '0' })
    for (const answer of [{}, { status: 'succeeded' }, { document: 'none' }, { Blocks: [{ Id: 7 }] }, { pages: [{ width: 'wide' }] }]) {
      made.does.says = () => (name === 'google-document-ai' ? { document: answer.document ?? { pages: [{ tokens: [{ layout: 7 }] }] } } : name === 'amazon-textract' ? { Blocks: [{ Id: 7 }] } : { pages: [{ width: 'wide' }] })
      const said = await read(name)
      expect(said).toMatchObject({ kind: 'failed', why: 'later' })
      // it has worked for it
      expect((said as { costUsd: string }).costUsd).toBe(PRICES[name])
    }
  })

  test('another key, or one that may not: later, for an administrator repairs it, and the key is in no message', async () => {
    const wrong = { 'azure-document-intelligence': 'another-key', 'google-document-ai': made.key.replace('agents@', 'others@'), 'amazon-textract': 'MADEUPKEY:another' }[name]
    const said = await read(name, { key: wrong })
    expect(said).toMatchObject({ kind: 'failed', why: 'later', costUsd: '0' })
    expect(JSON.stringify(said)).not.toContain(wrong.slice(0, 12))
    expect(made.pictures).toEqual([])
  })

  test('what the service does not know comes from the models of this machine, and what stands on a stamp is not said twice', async () => {
    const stamp: KeptPiece = { kind: 'stamp', text: 'äh, wrong!', day: null, place: { x: 960, y: 308, w: 400, h: 60 }, certainty: 88 }
    const own: KeptPieces = { width: 2000, height: 2800, angle: 0, pieces: [stamp, { kind: 'handwriting', text: 'another reading', place: { x: 400, y: 900, w: 90, h: 30 }, certainty: 90 }] }
    const here: PiecesReader = { read: async () => ({ kind: 'read', found: own, costUsd: null }) }
    const found = await piecesOf(read(name, { here }))
    expect(found.lacks).toBeUndefined()
    expect(found.pieces.filter((piece) => piece.kind === 'stamp')).toMatchObject([{ place: { x: 480, y: 154, w: 200, h: 30 } }])
    expect(found.pieces.filter((piece) => piece.kind === 'handwriting')).toEqual([])
    // when they have no room now, the page is there all the same, and says what it lacks
    const full: PiecesReader = { read: async () => ({ kind: 'failed', why: 'later', message: 'no room' }) }
    expect((await piecesOf(read(name, { here: full }))).lacks).toContain('stamp')
  })

  test('a stop ends it, and nothing is asked any more', async () => {
    made.service.fault = 'no_answer'
    const over = new AbortController()
    const asked = read(name, { signal: over.signal })
    setTimeout(() => over.abort(new Error('stopped')), 300)
    await expect(asked).rejects.toThrow('stopped')
  })
})

describe('Azure', () => {
  const made = all['azure-document-intelligence']
  test('it works for some looks, and is asked for the result where it has said', async () => {
    made.does.looks = 4
    expect((await piecesOf(read('azure-document-intelligence'))).pieces.length).toBeGreaterThan(1)
    expect(waited).toEqual([1000, 1000, 1000, 1000, 1000])
    expect(made.service.asked.filter(({ method }) => method === 'POST')).toHaveLength(1)
  })
  test('the page cannot be read: never again, and it is paid', async () => {
    made.does.fails = { code: 'InvalidRequest', inner: 'InvalidContentDimensions' }
    expect(await read('azure-document-intelligence')).toEqual({ kind: 'failed', why: 'broken', message: 'Azure Document Intelligence: It cannot read this page (InvalidContentDimensions).', costUsd: '0.016' })
    made.does.fails = { code: 'InternalServerError' }
    expect(await read('azure-document-intelligence')).toMatchObject({ why: 'later' })
  })
  test('a result at another server gets no key', async () => {
    made.service.fault = { status: 202, headers: { 'operation-location': 'https://elsewhere.example.com/result' } }
    expect(await read('azure-document-intelligence')).toMatchObject({ kind: 'failed', why: 'later', message: expect.stringContaining('The place of its result') })
    expect(made.service.asked).toHaveLength(1)
  })
})

test('Google counts signs, and a sign of two halves in a text moves none of the words behind it', async () => {
  const made = all['google-document-ai']
  made.says = () => ({ lines: [[word('👍', [0.1, 0.1, 0.05, 0.02]), word('Karl', [0.2, 0.1, 0.1, 0.02], 0.95, true)]], formulas: [{ latex: 'x^2', at: [0.1, 0.5, 0.2, 0.03], sure: 0.9 }] })
  expect((await piecesOf(read('google-document-ai'))).pieces).toMatchObject([{ kind: 'handwriting', text: 'Karl' }, { kind: 'formula', latex: 'x^2' }])
})

test('Amazon says with a word that it is busy, that a page is too large or that nobody can read it', async () => {
  const made = all['amazon-textract']
  const says = async (type: string) => {
    made.service.fault = { status: 400, body: { __type: `com.amazonaws.textract#${type}`, Message: 'Made up' } }
    return read('amazon-textract')
  }
  expect(await says('ProvisionedThroughputExceededException')).toMatchObject({ why: 'later', costUsd: '0' })
  expect(made.service.asked).toHaveLength(3)
  expect(await says('DocumentTooLargeException')).toMatchObject({ why: 'too_much', costUsd: '0' })
  expect(await says('BadDocumentException')).toMatchObject({ why: 'broken' })
  expect(await says('AccessDeniedException')).toMatchObject({ why: 'later', message: expect.stringContaining('does not take the key') })
})

test('the rest of a page that lies on its side: a stamp covers the writing of the service there', () => {
  const found: KeptPieces = { width: 1000, height: 1400, angle: 90, pieces: [{ kind: 'handwriting', text: 'PAID', place: { x: 500, y: 300, w: 80, h: 30 }, certainty: 80 }, { kind: 'handwriting', text: 'other', place: { x: 500, y: 700, w: 80, h: 30 }, certainty: 80 }] }
  const own: KeptPieces = { width: 1000, height: 1400, angle: 90, pieces: [{ kind: 'stamp', text: 'PAID', day: null, place: { x: 500, y: 360, w: 300, h: 60 }, certainty: 90 }] }
  expect(withRest(found, own, ['stamp']).pieces.map((piece) => ('text' in piece ? piece.text : ''))).toEqual(['other', 'PAID'])
})

describe('what a setting says', () => {
  const problems = (name: PageServiceName, value: Record<string, unknown>): string[] => {
    const said = pageServiceSchema(pageServiceKind(name)!).safeParse(value)
    return said.success ? [] : said.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
  }
  const azure = { address: 'https://acme.cognitiveservices.azure.com', key: { named: 'azure' }, priceOf1000: '16.00', pagesLeaveTheNetwork: true }

  test('the least of each, and what it means', () => {
    expect(pageServiceSchema(pageServiceKind('azure-document-intelligence')!).parse(azure)).toEqual({ ...azure, place: {}, signIn: 'key', extras: ['formulas'], pagesLeaveTheNetwork: true } as never)
    for (const name of PAGE_SERVICE_NAMES) for (const isMachine of [false, true]) expect(problems(name, all[name].setting({ isMachine }))).toEqual([])
  })
  test('what is missing or wrong is said beside its field', () => {
    expect(problems('azure-document-intelligence', {})).toEqual(expect.arrayContaining([expect.stringContaining('priceOf1000: is missing'), expect.stringContaining('pagesLeaveTheNetwork: has to be true'), expect.stringContaining('address: ')]))
    expect(problems('azure-document-intelligence', { ...azure, key: undefined })).toEqual([expect.stringContaining('key: is missing')])
    expect(problems('azure-document-intelligence', { ...azure, key: 'a-real-key' })).toEqual([expect.stringContaining('key: is')])
    expect(problems('azure-document-intelligence', { ...azure, signIn: 'machine' })).toEqual(['key: is not needed: the Runtime signs in as what it is in the cloud'])
    expect(problems('azure-document-intelligence', { ...azure, place: { client: '00000000-0000-0000-0000-000000000000' } })).toEqual(['place.client: is nothing that this way of signing in needs'])
    expect(problems('azure-document-intelligence', { ...azure, address: 'http://acme.cognitiveservices.azure.com' })).toHaveLength(1)
    expect(problems('azure-document-intelligence', { ...azure, extras: ['ticks'] })).toEqual(['extras: has "ticks", which this service cannot find'])
    expect(problems('google-document-ai', { ...all['google-document-ai'].setting(), extras: ['ticks', 'formulas'] })).toEqual(['extras: names formulas and ticks, and this service finds one of them at a time'])
    expect(problems('google-document-ai', { ...all['google-document-ai'].setting(), place: { project: 'acme-agents' } })).toEqual([expect.stringContaining('place.region: is missing'), expect.stringContaining('place.processor: is missing')])
    expect(problems('amazon-textract', { ...all['amazon-textract'].setting(), place: { region: 'Frankfurt' } })).toEqual(['place.region: use the name of an AWS region, such as eu-central-1'])
    for (const price of ['0', '-1', 'free', '1000000', '']) expect(problems('amazon-textract', { ...all['amazon-textract'].setting(), priceOf1000: price })).toHaveLength(1)
  })
})
