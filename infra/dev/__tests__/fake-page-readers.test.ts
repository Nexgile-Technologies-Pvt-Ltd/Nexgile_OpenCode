/** The services of three clouds that read pages, behind a proxy and with TLS, as the Runtime reaches them (BLD-4, #2203). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ServiceIdentities } from '../../../packages/agent-runtime/src/agent-memory/index.ts'
import { systemClock } from '../../../packages/agent-runtime/src/clock/index.ts'
import { createPageShower, type KeptPage, type KeptPieces, PAGE_SERVICES, pageServiceSchema, type PageToRead, pictureToSend, readerByService } from '../../../packages/agent-runtime/src/recognition/index.ts'
import type { MadeUpPage } from '../../../packages/agent-runtime/src/testing/index.ts'
import { startDocumentCompany } from '../fake-document-company.ts'
import { startMemories } from '../fake-memories.ts'
import { PAGE_KINDS, type PageReaders, parseArgs, readsHere, startPageReaders } from '../fake-page-readers.ts'
import { PAGE_READER_CLOUDS, PAGE_READER_HOSTS, PAGE_READER_REST } from '../fake-page-readers/hosts.ts'
import { madeUpPageOf } from '../fake-page-readers/on-page.ts'

const root = mkdtempSync(join(tmpdir(), 'made-up-page-readers-'))
const folder = join(root, 'pages')
type Kind = (typeof PAGE_KINDS)[number]
const NOTE: MadeUpPage = { lines: [[{ text: 'Box', at: [0.1, 0.1, 0.1, 0.03], sure: 0.95 }], [{ text: 'broken', at: [0.1, 0.5, 0.2, 0.05], sure: 0.9, isHand: true }]] }
/** What the programs of this machine say. The real ones are tried in the test at the end. */
let onPage: () => Promise<MadeUpPage | null> = async () => NOTE
let readers: PageReaders
const start = async (): Promise<void> => void (readers = await startPageReaders({ folder, reads: () => onPage() }))
beforeAll(start)
afterAll(async () => {
  await readers.close()
  rmSync(root, { recursive: true, force: true })
})

const own = async (method: string, path: string, body?: unknown, type = 'application/json') => {
  const answer = await fetch(`${readers.url}${path}`, { method, ...(body !== undefined && { headers: { 'content-type': type }, body: JSON.stringify(body) }) })
  return { status: answer.status, body: (await answer.json()) as any }
}
/** As the network of the Runtime does it: the proxy by the name of the host, and the authorities that it trusts. */
const through = (proxyOf: (host: string) => string, authorities: string[]) => (url: string | URL | Request, init?: RequestInit) => fetch(url as string, { ...init, proxy: proxyOf(new URL(String(url)).hostname), tls: { ca: authorities } } as RequestInit)
const authority = (at: string): string => readFileSync(join(at, 'authority.pem'), 'utf8')

const JPEG = new Uint8Array(readFileSync(join(import.meta.dir, '../../../packages/text-recognition/src/__tests__/fixtures/delivery-note.jpg')))
const [PHOTO, EMPTY] = ['photo-24.jpg', 'empty.webp'].map((file) => new Uint8Array(readFileSync(join(import.meta.dir, '../../../packages/text-recognition/src/__tests__/fixtures', file)))) as [Uint8Array, Uint8Array]
const shower = createPageShower()
const rules = { forModel: async (_owner: unknown, texts: string[]) => texts, hides: async () => false }
const quick = { ...systemClock, waitUntil: async () => {} }

/** The service as an administrator connects it with what stands on the page of this program. */
async function readAt(name: Kind, { fetch = through(() => readers.url, [authority(folder)]), place: other = {}, bytes = JPEG }: { fetch?: ReturnType<typeof through>; place?: object; bytes?: Uint8Array } = {}) {
  const { services } = (await own('GET', '/_dev')).body
  const { title: _, key: shown, address, ...place } = services[name]
  const key = name === 'amazon-textract' ? Object.values(shown).join(':') : name === 'google-document-ai' ? await (await globalThis.fetch(`${readers.url}/_dev/google.json`)).text() : shown
  const kind = PAGE_SERVICES[name]
  const settings = pageServiceSchema(kind).parse({ ...(address !== undefined && { address }), ...(Object.keys(place).length > 0 && { place: { ...place, ...other } }), signIn: 'key', key: { named: 'page-key' }, priceOf1000: '10.00', pagesLeaveTheNetwork: true })
  const identities = new ServiceIdentities({ fetch, clock: systemClock, env: {} })
  const reader = readerByService({ kind, settings, key: async () => key, fetch, identities, clock: quick, here: null, send: (one, until) => pictureToSend(one, { rules, shower, sends: 'checked' }, until) })
  const page: PageToRead = { owner: { areaId: 'finance', caseId: 'case', runId: 'run' }, bytes, form: 'picture', page: 1, first: null }
  return reader.read(page)
}
const textsOf = (answer: Awaited<ReturnType<typeof readAt>>): string[] => (answer.kind === 'read' ? answer.found.pieces.map((one) => ('text' in one ? one.text : one.kind)) : [`${answer.why}: ${answer.message}`])

test('each one takes what its page says, and finds what truly stands on the page that comes', async () => {
  for (const name of PAGE_KINDS) expect([name, textsOf(await readAt(name))]).toEqual([name, expect.arrayContaining(['broken'])])
  expect(readers.refused).toEqual([])
  expect((await own('GET', '/_dev/requests')).body).toEqual({ pages: Object.fromEntries(PAGE_KINDS.map((name) => [name, 1])), refused: [] })
  // two pages at the same time are not mixed up, and one that nobody can open is empty
  const [began, slow] = [Promise.withResolvers<void>(), Promise.withResolvers<MadeUpPage>()]
  onPage = () => {
    began.resolve()
    return slow.promise
  }
  const first = readAt('google-document-ai', { bytes: PHOTO })
  await began.promise
  expect(textsOf(await readAt('google-document-ai'))).toContain('broken')
  slow.resolve({ lines: [[{ text: 'slow', at: [0.1, 0.5, 0.2, 0.05], sure: 0.9, isHand: true }]] })
  expect(textsOf(await first)).toEqual(['slow'])
  onPage = async () => null
  expect(textsOf(await readAt('amazon-textract', { bytes: EMPTY }))).toEqual([])
  onPage = async () => NOTE
})

test('no page leaves this machine: another region or another company is refused, and a service behaves otherwise when somebody says so', async () => {
  expect(textsOf(await readAt('amazon-textract', { place: { region: 'us-east-1' } }))[0]).toStartWith('later: Amazon Textract')
  expect(readers.refused).toEqual(expect.arrayContaining(['textract.us-east-1.amazonaws.com:443']))
  await own('POST', '/_dev/does', { service: 'azure-document-intelligence', isAway: true })
  expect(textsOf(await readAt('azure-document-intelligence'))[0]).toStartWith('later: Azure Document Intelligence')
  await own('POST', '/_dev/does', { service: 'azure-document-intelligence' })
  await own('POST', '/_dev/does', { service: 'azure-document-intelligence', looks: 3, next: [{ status: 429 }] })
  expect(textsOf(await readAt('azure-document-intelligence'))).toContain('broken')
  await own('POST', '/_dev/does', { service: 'azure-document-intelligence', fails: { code: 'InvalidRequest', inner: 'InvalidContent' } })
  expect(textsOf(await readAt('azure-document-intelligence'))[0]).toStartWith('broken: Azure Document Intelligence')
  await own('POST', '/_dev/does', { service: 'azure-document-intelligence' })
  for (const [given, says] of [[{ service: 'other' }, '"service" is one of'], [{ service: 'amazon-textract', isAway: 1 }, '"isAway" is not something'], [{ service: 'amazon-textract', sings: true }, '"sings" is not something']] as const) {
    expect(await own('POST', '/_dev/does', given)).toEqual({ status: 400, body: { error: expect.stringContaining(says) } })
  }
  expect((await own('POST', '/_dev/does', { service: 'amazon-textract', isAway: true }, 'text/plain')).status).toBe(415)
  expect((await own('GET', '/other')).status).toBe(404)
})

test('it is the same after a new start: the authority, and the key at Google', async () => {
  const [before, key] = [authority(folder), await (await fetch(`${readers.url}/_dev/google.json`)).text()]
  await readers.close()
  await start()
  expect([authority(folder), await (await fetch(`${readers.url}/_dev/google.json`)).text()]).toEqual([before, key])
  expect(textsOf(await readAt('google-document-ai'))).toContain('broken')
})

test('beside the made-up document systems and the memory services, which have the sign-in of Google too, a token for the pages comes from here', async () => {
  const isOwn = (host: string): boolean => (PAGE_READER_HOSTS as readonly string[]).includes(host)
  const [one, two] = [join(root, 'documents'), join(root, 'memories')]
  const company = await startDocumentCompany({ folder: one, pages: readers.url })
  const memories = await startMemories({ folder: two, pages: readers.url })
  try {
    for (const [other, at] of [[company, one], [memories, two]] as const) {
      const both = through((host) => (isOwn(host) ? readers.url : other.url), [authority(folder), authority(at)])
      expect(textsOf(await readAt('google-document-ai', { fetch: both }))).toContain('broken')
    }
  } finally {
    await Promise.all([company.close(), memories.close()])
  }
  // and what the settings of the local stack lead here has every name of it
  for (const host of PAGE_READER_HOSTS) expect(PAGE_READER_CLOUDS as readonly string[]).toContain(host)
  for (const rest of PAGE_READER_REST) expect(PAGE_READER_HOSTS.some((host) => host.endsWith(rest))).toBe(true)
})

test('what the programs of this machine have found becomes a page of the service: a place is its corner, writing replaces the guess of the print, and a signature that is missing is none', () => {
  const word = (text: string, x: number, y: number) => ({ text, x, y, w: 100, h: 40, certainty: 80, isSure: true })
  const read: Pick<KeptPage, 'width' | 'height' | 'lines'> = { width: 1000, height: 2000, lines: [[[word('Box', 150, 100)], [word('7', 450, 100)]], [[word('brcken', 200, 1000), word('', 500, 500)]]] }
  const found: KeptPieces = { width: 2000, height: 4000, angle: 0, pieces: [
    { kind: 'handwriting', text: 'is broken', place: { x: 500, y: 2000, w: 600, h: 200 }, certainty: 90 },
    { kind: 'table', rows: [['Part', 'Pieces']], place: { x: 1000, y: 3000, w: 1000, h: 400 }, certainty: 90 },
    { kind: 'tick', isOn: true, text: 'Express', place: { x: 200, y: 3600, w: 40, h: 40 }, certainty: 95 },
    { kind: 'formula', latex: 'a^2', place: { x: 200, y: 3800, w: 200, h: 80 }, certainty: 70 },
    { kind: 'signature', isThere: true, place: { x: 1600, y: 3800, w: 400, h: 100 }, certainty: 99 },
    { kind: 'signature', isThere: false, place: { x: 600, y: 3800, w: 400, h: 100 }, certainty: 99 },
  ] }
  const made = madeUpPageOf(read, found)
  expect(made.lines.map((line) => line.map(({ text, isHand }) => (isHand ? `${text}*` : text)))).toEqual([['Box', '7'], ['is*', 'broken*']])
  expect(made.lines[0]![0]).toMatchObject({ at: [0.1, 0.04, 0.1, 0.02], sure: 0.8 })
  // the words of a note stand beside each other over its whole width
  const [is, broken] = made.lines[1]!
  expect([is!.at[0], broken!.at[0] + broken!.at[2]].map((part) => part.toFixed(2))).toEqual(['0.10', '0.40'])
  expect(made).toMatchObject({ tables: [{ rows: [[{ text: 'Part' }, { text: 'Pieces' }]] }], ticks: [{ isOn: true, sure: 0.95 }], formulas: [{ latex: 'a^2' }], signatures: [{ sure: 0.99 }] })
  // without the small models it finds words alone
  expect(madeUpPageOf(read, null)).toMatchObject({ lines: [[{ text: 'Box' }, { text: '7' }], [{ text: 'brcken' }]], tables: [], ticks: [] })
})

test('it reads the page itself', async () => {
  const says = await readsHere(null)(JPEG)
  expect(says!.lines.map((line) => line.map(({ text }) => text).join(' ')).join('\n')).toContain('Delivery note 4711')
  expect(await readsHere(null)(new Uint8Array([1, 2, 3]))).toBeNull()
}, 60_000)

test('says what is wrong with its options', () => {
  expect(parseArgs(['--keep', '/tmp/x'], {})).toEqual({ port: 4176, keep: '/tmp/x', models: null })
  expect(parseArgs(['--keep', '/tmp/x', '--port', '4999', '--models', '/m'], { NEXGILE_DEV_PAGE_READERS_PORT: '4276' })).toEqual({ port: 4999, keep: '/tmp/x', models: '/m' })
  expect(() => parseArgs(['--port', '1'], {})).toThrow('--keep names the folder')
  expect(() => parseArgs(['--port', 'x', '--keep', 'y'], {})).toThrow('--port takes a number')
  expect(() => parseArgs(['--other', 'x'], {})).toThrow('"--other" is not an option')
})
