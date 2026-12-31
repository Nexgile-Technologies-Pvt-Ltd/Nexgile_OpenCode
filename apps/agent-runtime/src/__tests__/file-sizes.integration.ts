/** How large the files of an area can be (STP-7), in the running program: what holds without a word, what an administrator says on a page, and that nothing gets around it. */
import { MB, noise } from '@nexgile/agent-runtime/files/testing'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { ALL_ON } from './all-parts.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const FIELDS = `    invoice: { type: string, format: file, title: Invoice, max_bytes: 104857600 }
    papers: { type: array, maxItems: 30, items: { type: string, format: file } }
    boxes: { type: array, maxItems: 40, items: { type: string, format: file } }
`
const START = '- { id: by-hand, kind: manual, open_to: [role:clerk] }\n  - { id: from-shop, kind: api }\n  - { id: archived, kind: event, proof: access_key }'

let t: TestInstallation
let program: Program
let archive: ReturnType<typeof Bun.serve>
let [ada, olga, shop] = [NOBODY, NOBODY, NOBODY] as TestCaller[]
beforeAll(async () => {
  archive = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => new Response(paper(Number(new URL(request.url).searchParams.get('size')))) })
  const inArea = `    features: [files, settings]\n    files: { from: [archive] }\n    connections:\n      archive: { kind: http, settings: { url: "http://127.0.0.1:${archive.port}", sign_in: none } }\n`
  t = await createInstallation((text) => text.replace('    timeZone: Europe/Berlin\n', `    timeZone: Europe/Berlin\n${inArea}`).replace('    timeZone: America/New_York\n', '    timeZone: America/New_York\n    features: [files, settings]\n    fileSizes: { file: 20 }\n'))
  program = await t.start()
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'], sales: ['operator'] })
  shop = await addKey(program, 'finance', 'builder')
  await activate(program, workflow({ more: FIELDS, triggers: START }))
}, 30_000)
afterAll(async () => {
  await t?.drop()
  await archive?.stop(true)
})

/** So many bytes that nobody can pack, and that are text for whoever looks at the beginning. */
const paper = (size: number): Blob => new Blob([new TextEncoder().encode('%PDF-1.7\n'), noise(Math.max(0, size - 9), 7) as Uint8Array<ArrayBuffer>].map((one) => one as Uint8Array<ArrayBuffer>), { type: 'application/octet-stream' })
const handIn = (size: number, sent = paper(size), area = AREA, who = shop) => call(program, who, 'POST', `${area}/files?name=scan.pdf&size=${size}`, sent)
const given = async (size: number): Promise<string> => {
  const { status, body } = await handIn(size)
  expect(status).toBe(201)
  return body.id
}
const start = (input: object) => call(program, shop, 'POST', `${AREA}/workflows/returns/runs`, { input: { order: crypto.randomUUID(), ...input } })
const saidOf = ({ status, body }: { status: number; body: any }) => [status, ...(body.error ? [body.error.reason ?? body.error.code, ...(body.error.fields ?? []).map(({ field, code }: any) => `${field}: ${code}`)] : [])]
const form = async (...sizes: number[]) => {
  const body = new FormData()
  body.append('input', JSON.stringify({ order: crypto.randomUUID() }))
  for (const size of sizes) body.append('papers', new File([paper(size)], 'scan.pdf'))
  const response = await fetch(`${program.url}${AREA}/workflows/returns/runs/with-files`, { method: 'POST', headers: shop.headers, body })
  return { status: response.status, body: (await response.json()) as any }
}
/** What the sender of an event hears that begins no run: with the part for addresses of events, 422 says that the others are not to come again either (docs/agents/event-addresses.md). */
const REFUSED = ALL_ON ? 422 : 400
const event = (...sizes: number[]) => call(program, shop, 'POST', '/api/v1/events/finance.orders.returns.archived', { order: crypto.randomUUID(), papers: sizes.map((size, at) => `http://127.0.0.1:${archive.port}/${at}.pdf?size=${size}`) })
const change = async (value: object, who = ada, area = AREA) => {
  const { body } = await call(program, ada, 'GET', `${area}/settings`)
  const now = body.settings.find(({ name }: any) => name === 'fileSizes')
  return call(program, who, 'PUT', `${area}/settings/fileSizes`, { value, replaces: now?.change?.number ?? null, reason: 'Scans of whole binders come in.' })
}
const howTaken = async () => (await call(program, olga, 'GET', `${AREA}/starts/orders.returns.by-hand/form`)).body.files

describe('an area that has said nothing', () => {
  test('takes 50 MB for a file as before, and 25 MB where a field names no limit', async () => {
    expect(await howTaken()).toEqual({ most: 25 * MB, ofArea: 50 * MB, together: null, lookedBy: null, links: [] })
    expect((await call(program, olga, 'GET', `${AREA}/files-space`)).body.sizes).toEqual({ file: 50 * MB, start: null })
    expect(saidOf(await handIn(51 * MB, new Blob([])))).toEqual([413, 'file_too_large'])
    expect(saidOf(await handIn(50 * MB + 1, new Blob([])))).toEqual([413, 'file_too_large'])
    // the field of the package takes 100 MB, and the area has the last word
    expect(saidOf(await start({ invoice: await given(50 * MB) }))).toEqual([201])
    expect(saidOf(await start({ papers: [await given(25 * MB + 1)] }))).toEqual([400, 'input_wrong', 'papers.0: file_too_large'])
    expect(saidOf(await form(51 * MB))).toEqual([413, 'file_too_large', 'papers: file_too_large'])
    expect(saidOf(await event(26 * MB))).toEqual([REFUSED, 'input_wrong', 'papers.0: file_too_large'])
  }, 60_000)
})

describe('an area for large files', () => {
  test('is made by an administrator, without a second person, and holds from the next file on', async () => {
    expect(saidOf(await change({ file: 100, start: 160 }, olga))).toEqual([403, 'forbidden'])
    for (const wrong of [{ file: 101 }, { file: 0 }, { file: 60.5 }, { file: 60, start: 501 }, { file: 60, start: 50 }, { file: 60, other: 1 }, { start: '1' }]) expect([wrong, (await change(wrong)).status]).toEqual([wrong, 400])
    expect(await change({ file: 100, start: 160 })).toMatchObject({ status: 200, body: { state: 'changed', proposal: null } })
    expect(await howTaken()).toEqual({ most: 100 * MB, ofArea: 100 * MB, together: 160 * MB, lookedBy: null, links: [] })
    expect((await call(program, olga, 'GET', `${AREA}/files-space`)).body.sizes).toEqual({ file: 100 * MB, start: 160 * MB })
  })

  test('takes exactly 100 MB in all three ways, and not a byte more', async () => {
    expect(saidOf(await handIn(100 * MB + 1, new Blob([])))).toEqual([413, 'file_too_large'])
    expect(saidOf(await start({ papers: [await given(100 * MB)] }))).toEqual([201])
    expect(saidOf(await form(100 * MB))).toEqual([201])
    expect(saidOf(await event(100 * MB))).toEqual([202])
    expect(saidOf(await form(100 * MB + 1))).toEqual([413, 'file_too_large', 'papers: file_too_large'])
    expect(saidOf(await event(100 * MB + 1))).toEqual([REFUSED, 'input_wrong', 'papers.0: file_too_large'])
  }, 90_000)

  test('takes no more for one start than it says, in all three ways', async () => {
    const [one, two] = [await given(100 * MB), await given(61 * MB)]
    expect(saidOf(await start({ invoice: one, papers: [two] }))).toEqual([400, 'input_wrong', 'papers.0: files_too_large'])
    expect(saidOf(await form(100 * MB, 61 * MB))).toEqual([413, 'files_too_large', 'papers: files_too_large'])
    expect(saidOf(await event(100 * MB, 61 * MB))).toEqual([REFUSED, 'input_wrong', expect.stringMatching(/^papers\.[01]: files_too_large$/)])
    expect(saidOf(await start({ invoice: one, papers: [one] }))).toEqual([201])
  }, 90_000)

  test('takes 40 files of 12 MB for one start, and with one more they are too many bytes', async () => {
    expect((await change({ file: 100, start: 500 })).status).toBe(200)
    const boxes: string[] = []
    // three at a time, as the Console does it
    await Promise.all([0, 1, 2].map(async (first) => {
      for (let at = first; at < 40; at += 3) boxes[at] = await given(12 * MB)
    }))
    expect(saidOf(await start({ boxes, invoice: await given(21 * MB) }))).toEqual([400, 'input_wrong', expect.stringContaining('files_too_large')])
    const { status, body: begun } = await start({ boxes, invoice: await given(20 * MB) })
    expect(status).toBe(201)
    // a worker takes it in a moment
    const inRecord = async (): Promise<number> => {
      const { events } = (await call(program, olga, 'GET', `${AREA}/runs/${begun.runId}/events`)).body
      return new Set(events.filter(({ event }: any) => event.type === 'file.given').map(({ event }: any) => event.file)).size
    }
    await until('each file stands in the record', async () => (await inRecord()) === 41)
    expect((await change({ file: 100, start: 160 })).status).toBe(200)
  }, 120_000)

  test('takes 50 MB again when the change is taken back, also of a file that lies here already', async () => {
    const large = await given(60 * MB)
    const { body } = await call(program, ada, 'GET', `${AREA}/settings`)
    const { number } = body.settings.find(({ name }: any) => name === 'fileSizes').change
    expect((await call(program, ada, 'POST', `${AREA}/settings/fileSizes/back`, { to: 0, replaces: number, reason: 'The scans are done.' })).status).toBe(200)
    expect(saidOf(await start({ invoice: large }))).toEqual([400, 'input_wrong', 'invoice: file_too_large'])
    expect(await howTaken()).toMatchObject({ most: 25 * MB, ofArea: 50 * MB, together: null })
  })
})

test('what the settings file says is the most that a page can set', async () => {
  const sales = '/api/v1/areas/sales'
  expect((await call(program, olga, 'GET', `${sales}/files-space`)).body.sizes).toEqual({ file: 20 * MB, start: null })
  expect((await change({ file: 10, start: 30 }, ada, sales)).status).toBe(200)
  expect((await call(program, olga, 'GET', `${sales}/files-space`)).body.sizes).toEqual({ file: 10 * MB, start: 30 * MB })
  await change({ file: 100, start: 500 }, ada, sales)
  expect((await call(program, olga, 'GET', `${sales}/files-space`)).body.sizes.file).toBeLessThanOrEqual(20 * MB)
})
