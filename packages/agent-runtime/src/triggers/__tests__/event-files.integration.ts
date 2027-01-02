/** Events that bring a file (FIL-1): as base64 in their own body, or by its address. And files that come beside the input of a program. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../contracts/index.ts'
import { type FetchFile, MOST_AS_BASE64, MOST_WITH_A_START, USUAL_FILE_RULES } from '../../files/index.ts'
import { type FileGiver, type FileRow, sha256 } from '../../store/index.ts'
import type { EventResult, StartResult } from '../index.ts'
import { BY_SHOP, SHOP, StartsWorld, type TestArea, workflow } from './world.ts'

let world: StartsWorld
let area: TestArea
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())

const FIELDS = `    invoice: { type: string, format: file, types: [application/pdf], max_bytes: 3000 }
    papers: { type: array, maxItems: 60, items: { type: string, format: file } }
    scan: { type: string, format: file, max_bytes: 52428800 }
    sender: { type: object, properties: { name: { type: string }, letter: { type: string, format: file } } }
`
const PDF = (text = 'made up'): Uint8Array => new TextEncoder().encode(`%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Note (${text}) >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`)
const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')

/** The files of a made-up system, by their address. What is no file there says how it fails. */
let there: Map<string, Uint8Array | { code: string; mayPass: boolean } | null>
let asked: string[]
const served = (content: Uint8Array, size: number | null, pieces = 1): Parameters<Parameters<FetchFile>[1]>[0] => ({
  name: null, type: 'application/octet-stream', size,
  bytes: (async function* () {
    for (let at = 0, step = Math.ceil(content.length / pieces); at < content.length; at += step) yield content.subarray(at, at + step)
  })(),
})
beforeEach(async () => {
  area = await world.area()
  area.fileRules = USUAL_FILE_RULES
  there = new Map()
  asked = []
  area.fetchFile = async ({ address }, take) => {
    asked.push(address)
    const one = there.get(address)
    if (one === undefined) return null
    if (one === null) return { ok: false, code: 'not_found', mayPass: false }
    if ('code' in one) return { ok: false, ...one }
    await take(served(one, one.length))
    return { ok: true }
  }
  await area.activate(workflow({ more: FIELDS, triggers: BY_SHOP }))
})

const send = (input: JsonObject, id?: string): Promise<EventResult> => area.event(area.signed({ order: crypto.randomUUID(), ...input }, id === undefined ? {} : { id }))
const saidOf = (result: EventResult) => (result.kind === 'refused' ? [result.reason, ...(result.fields ?? []).map(({ field, code }) => `${field}: ${code}`)] : result.kind === 'started' ? [result.isNew ? 'new' : 'known'] : [result.kind])
const filesHere = async (): Promise<Array<Record<string, unknown>>> => (await world.sql`select id, name, field, digest, state, run_id, given_as, given_by from files where area_id = ${area.id} order by field, name`) as Array<Record<string, unknown>>
const inputOf = async (result: EventResult): Promise<JsonObject> => ((await area.run((result as { runId: string }).runId)).input as { inline: JsonObject }).inline

describe('an event brings a file', () => {
  test('in its own body, and by its address: the run begins with their numbers', async () => {
    there.set('https://files.example.test/2026/A%2017.pdf?key=secret', PDF('by address'))
    there.set('https://files.example.test/b', PDF('plain address'))
    const result = await send({
      invoice: { url: 'https://files.example.test/2026/A%2017.pdf?key=secret', somethingElse: 1 },
      papers: ['https://files.example.test/b', { base64: base64(PDF('in the body')), name: 'letter.pdf' }],
      sender: { name: 'Shop', letter: { base64: base64(new TextEncoder().encode('Hello')), name: 'hello.txt', digest: sha256('Hello').toUpperCase() } },
    })
    expect(saidOf(result)).toEqual(['new'])
    const files = await filesHere()
    expect(files.map(({ field, name, digest, state }) => [field, name, digest, state])).toEqual([
      ['invoice', 'A 17.pdf', sha256(PDF('by address')), 'ready'],
      ['papers.1', 'b', sha256(PDF('plain address')), 'ready'],
      ['papers.2', 'letter.pdf', sha256(PDF('in the body')), 'ready'],
      ['sender.letter', 'hello.txt', sha256('Hello'), 'ready'],
    ])
    for (const file of files) expect(file).toMatchObject({ given_as: 'event', given_by: SHOP, run_id: (result as { runId: string }).runId })
    expect(await inputOf(result)).toMatchObject({ invoice: files[0]!.id, papers: [files[1]!.id, files[2]!.id], sender: { name: 'Shop', letter: files[3]!.id } })
  })

  test('the same event again, one after the other and at the same moment, is one run with one file', async () => {
    there.set('https://files.example.test/a.pdf', PDF())
    const event = { order: 'A-1', invoice: 'https://files.example.test/a.pdf' }
    const all = await Promise.all(Array.from({ length: 5 }, () => send(event, 'evt-1')))
    expect(all.map((one) => saidOf(one)[0]).toSorted()).toEqual(['known', 'known', 'known', 'known', 'new'])
    const before = asked.length
    expect(saidOf(await send(event, 'evt-1'))).toEqual(['known'])
    // nothing was fetched for it
    expect(asked).toHaveLength(before)
    expect(await filesHere()).toHaveLength(1)
    expect(await area.runs()).toBe(1)
  })

  test('the same content is the same case, when the file is its key', async () => {
    await area.activate(workflow({ more: FIELDS, triggers: BY_SHOP, key: '${input.invoice}' }))
    const one = await send({ order: 'A-1', invoice: { base64: base64(PDF()), name: 'one.pdf' } })
    expect(await send({ order: 'A-1', invoice: { base64: base64(PDF()), name: 'two.pdf' } })).toEqual({ ...one, isNew: false } as EventResult)
    // with something else beside it, it is a second letter about it
    expect(await send({ order: 'A-2', invoice: { base64: base64(PDF()), name: 'three.pdf' } })).toEqual({ ...one, isNew: false, cameAs: 1 } as EventResult)
    expect((await filesHere()).map(({ name }) => name).toSorted()).toEqual(['one.pdf', 'three.pdf'])
  })

  test('the same address in two fields is fetched once', async () => {
    there.set('https://files.example.test/a.pdf', PDF())
    const result = await send({ invoice: 'https://files.example.test/a.pdf', papers: ['https://files.example.test/a.pdf'] })
    const { invoice, papers } = await inputOf(result)
    expect(papers).toEqual([invoice!])
    expect(asked).toHaveLength(1)
  })

  test('says what is wrong with it, nothing begins, and nothing of it stays', async () => {
    there.set('https://files.example.test/a.pdf', PDF()).set('https://files.example.test/gone.pdf', null).set('https://files.example.test/moved', { code: 'redirected', mayPass: false })
    const cases: Array<[JsonObject, string]> = [
      [{ invoice: 7 }, 'invoice: file_wrong'],
      [{ invoice: {} }, 'invoice: file_wrong'],
      [{ invoice: { base64: 'no base64!', name: 'a.pdf' } }, 'invoice: file_wrong'],
      // a file without a name is one that no person can tell from another
      [{ invoice: { base64: base64(PDF()) } }, 'invoice: file_wrong'],
      [{ invoice: { base64: '', name: 'a.pdf' } }, 'invoice: file_empty'],
      [{ invoice: { base64: base64(PDF()), name: '..' } }, 'invoice: file_wrong'],
      [{ invoice: { base64: base64(new Uint8Array(3001)), name: 'a.pdf' } }, 'invoice: file_too_large'],
      [{ scan: { base64: base64(new Uint8Array(MOST_AS_BASE64 + 1)), name: 'a.pdf' } }, 'scan: file_too_large'],
      [{ invoice: { base64: base64(new TextEncoder().encode('Hello')), name: 'a.pdf' } }, 'invoice: file_kind'],
      [{ invoice: { base64: base64(PDF()), name: 'a.pdf', digest: sha256('another') } }, 'invoice: file_refused'],
      [{ invoice: 'https://files.example.test/gone.pdf' }, 'invoice: file_not_fetched'],
      [{ invoice: 'https://files.example.test/moved' }, 'invoice: file_not_fetched'],
      [{ papers: ['https://files.example.test/a.pdf', 'file:///etc/passwd'] }, 'papers.1: file_not_allowed'],
      [{ invoice: 'http://169.254.169.254/latest/meta-data' }, 'invoice: file_not_allowed'],
      [{ invoice: 'http://127.0.0.1:5432/' }, 'invoice: file_not_allowed'],
      [{ invoice: '' }, 'invoice: file_not_allowed'],
      // a number that this sender was not given
      [{ invoice: `file-${crypto.randomUUID()}` }, 'invoice: file_unknown'],
    ]
    for (const [input, says] of cases) expect([JSON.stringify(input).slice(0, 80), ...saidOf(await send(input))]).toEqual([JSON.stringify(input).slice(0, 80), 'input_wrong', says])
    expect(await area.runs()).toBe(0)
    expect(await filesHere()).toEqual([])
    const [trouble] = await area.troubles()
    expect(trouble).toMatchObject({ code: 'start.refused', times: cases.length, message: expect.stringContaining('"invoice": You gave no such file here') })
  })

  test('exactly as many files as an event may bring, and one more', async () => {
    const papers = (count: number) => Array.from({ length: count }, (_, n) => ({ base64: base64(PDF(String(n))), name: `${n}.pdf` }))
    expect(saidOf(await send({ papers: papers(MOST_WITH_A_START + 1) }))).toEqual(['input_wrong', `papers.${MOST_WITH_A_START}: too_many_files`])
    expect(await filesHere()).toEqual([])
    expect(saidOf(await send({ papers: papers(MOST_WITH_A_START) }))).toEqual(['new'])
    expect(await filesHere()).toHaveLength(MOST_WITH_A_START)
  })

  test('more than the area takes with one start: the others are not fetched any more, and nothing stays', async () => {
    area.fileRules = { ...USUAL_FILE_RULES, sizes: { file: 6_000, start: 10_000 } }
    let fetched = 0
    area.fetchFile = async (_, take) => (fetched++, await take(served(new Uint8Array([...PDF(), ...new Uint8Array(4_500)]), null)), { ok: true })
    const papers = Array.from({ length: 40 }, (_, n) => `https://x.test/${n}.pdf`)
    expect(saidOf(await send({ papers }))).toEqual(['input_wrong', expect.stringMatching(/^papers\.\d+: files_too_large$/)])
    expect(fetched).toBeLessThan(10)
    expect(await filesHere()).toEqual([])
    expect(saidOf(await send({ papers: papers.slice(0, 2) }))).toEqual(['new'])
  })

  test('the other system is away: the sender hears that it can come again, and then the run begins', async () => {
    there.set('https://files.example.test/a.pdf', { code: 'not_reachable', mayPass: true })
    const event = { order: 'A-1', invoice: 'https://files.example.test/a.pdf' }
    expect(saidOf(await send(event, 'evt-1'))).toEqual(['files_wait', 'invoice: file_not_fetched'])
    expect((await area.troubles())[0]!.message).toContain('A file of this event could not be fetched now. Send the event again in a moment. "invoice": The system that has this file does not give it now. (not_reachable).')
    there.set('https://files.example.test/a.pdf', PDF())
    expect(saidOf(await send(event, 'evt-1'))).toEqual(['new'])
  })

  test('the size is not said, or the line breaks and the file comes a second time', async () => {
    area.fetchFile = async (_, take) => (await take(served(PDF(), null, 3)), { ok: true })
    expect(saidOf(await send({ invoice: 'https://x.test/a.pdf' }))).toEqual(['new'])
    area.fetchFile = async (_, take) => (await take(served(new Uint8Array(3001), null, 5)), { ok: true })
    expect(saidOf(await send({ invoice: 'https://x.test/a.pdf' }))).toEqual(['input_wrong', 'invoice: file_too_large'])
    area.fetchFile = async (_, take) => (await take(served(new Uint8Array(0), null)), { ok: true })
    expect(saidOf(await send({ invoice: 'https://x.test/a.pdf' }))).toEqual(['input_wrong', 'invoice: file_empty'])

    area.fetchFile = async (_, take) => {
      const broken = { ...served(PDF(), PDF().length), bytes: (async function* () { yield PDF().subarray(0, 40); throw new Error('The line broke') })() }
      await expect(take(broken)).rejects.toThrow('The line broke')
      await take(served(PDF(), PDF().length))
      return { ok: true }
    }
    const result = await send({ order: 'A-9', invoice: 'https://x.test/a.pdf' })
    expect(saidOf(result)).toEqual(['new'])
    const files = await filesHere()
    expect(files.filter(({ run_id }) => run_id === null)).toEqual([])
    expect(files).toHaveLength(2)
  })

  test('a mistake of our own is not told as one of the other system, and the file is not fetched again for it', async () => {
    area.fetchFile = async (_, take) => {
      asked.push('once')
      await take({ ...served(PDF(), PDF().length), get type(): string { throw new Error('A mistake here') } })
      return { ok: true }
    }
    await expect(send({ invoice: 'https://x.test/a.pdf' })).rejects.toThrow('A mistake here')
    expect(asked).toEqual(['once'])
  })

  test('without the switch, what stands there is a text as before, and nothing is fetched', async () => {
    area.fileRules = null
    expect(saidOf(await send({ invoice: 'https://files.example.test/a.pdf' }))).toEqual(['new'])
    expect(saidOf(await send({ invoice: { url: 'https://files.example.test/a.pdf' } }))).toEqual(['input_wrong', 'invoice: wrong_kind'])
    expect(asked).toEqual([])
  })

  test('with an access key, it can name what the same key has handed in, and nothing that another one did', async () => {
    await area.activate(workflow({ more: FIELDS, triggers: '- { id: shop, kind: event, proof: access_key }' }))
    await area.addKey('key-1', 'olga')
    const handIn = async (by: FileGiver): Promise<FileRow> => {
      const begun = await area.files.begin({ areaId: area.id, by, name: 'a.pdf', size: PDF().length })
      if (begun.kind === 'refused') throw new Error(begun.message)
      await area.files.receive({ areaId: area.id, id: begun.file.id, by, from: 0, bytes: (async function* () { yield PDF() })() })
      return begun.file
    }
    const event = async (invoice: string) => area.event({ areaId: area.id, trigger: SHOP, body: new TextEncoder().encode(JSON.stringify({ order: crypto.randomUUID(), invoice })), proof: { kind: 'access_key', keyId: 'key-1', eventId: null } })
    expect(saidOf(await event((await handIn({ kind: 'api', id: 'key-2' })).id))).toEqual(['input_wrong', 'invoice: file_unknown'])
    expect(saidOf(await event((await handIn({ kind: 'api', id: 'key-1' })).id))).toEqual(['new'])
  })
})

describe('files beside the input', () => {
  const KEY: FileGiver = { kind: 'api', id: 'key-1' }
  const handIn = async (bytes = PDF()): Promise<string> => {
    const begun = await area.files.begin({ areaId: area.id, by: KEY, name: 'a.pdf', size: bytes.length })
    if (begun.kind === 'refused') throw new Error(begun.message)
    await area.files.receive({ areaId: area.id, id: begun.file.id, by: KEY, from: 0, bytes: (async function* () { yield bytes })() })
    return begun.file.id
  }
  beforeEach(() => area.activate(workflow({ more: FIELDS })))

  test('go to their fields: one, several for a list, and one in an object that is not there yet', async () => {
    const [invoice, one, two, letter] = [await handIn(), await handIn(), await handIn(), await handIn()]
    const result = await area.start({ order: 'A-1' }, { filesBeside: [{ field: 'papers', id: one }, { field: 'invoice', id: invoice }, { field: 'papers', id: two }, { field: 'sender.letter', id: letter }] })
    expect(await inputOf(result)).toEqual({ order: 'A-1', invoice, papers: [one, two], sender: { letter } })
  })

  test('are refused where no file belongs', async () => {
    const id = await handIn()
    const said = async (field: string, input: JsonObject = {}, more: string[] = []) => saidOf(await area.start({ order: 'A-1', ...input }, { filesBeside: [field, ...more].map((one) => ({ field: one, id })) }))
    for (const field of ['order', 'nothing', '', 'sender', 'sender.name', 'sender.letter.x', 'papers.0', '__proto__', 'constructor.prototype', 'sender.__proto__.x']) expect([field, ...(await said(field))]).toEqual([field, 'input_wrong', `${field || 'input'}: file_wrong`])
    expect(await said('invoice', {}, ['invoice'])).toEqual(['input_wrong', 'invoice: file_twice'])
    expect(await said('sender.letter', { sender: 'x' })).toEqual(['input_wrong', 'sender.letter: file_wrong'])
    expect(await said('papers', { papers: 'x' })).toEqual(['input_wrong', 'papers: file_wrong'])
    expect(({} as Record<string, unknown>).x).toBeUndefined()
    expect(await area.runs()).toBe(0)
  })

  test('an Idempotency-Key holds them too: the same files sent anew are the same request, and another one is not', async () => {
    const start = (id: string, field = 'invoice') => area.start({ order: 'A-1' }, { idempotencyKey: 'one', filesBeside: [{ field, id }] })
    const first = await start(await handIn())
    expect(saidOf(first)).toEqual(['new'])
    expect(await start(await handIn())).toEqual({ ...first, isNew: false } as StartResult)
    expect(saidOf(await start(await handIn(PDF('another'))))).toEqual(['other_input'])
    expect(saidOf(await start(await handIn(), 'scan'))).toEqual(['other_input'])
  })
})
