/** The files of a call, for its worker (FIL-5): who gets which one, what is written down before it goes, and what is not taken. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { ContentAnswer, RunEvent, SentFile } from '../../contracts/index.ts'
import type { RulesForFiles } from '../../content-checks/index.ts'
import { handedOverIn, type WorkerFilesDeps } from '../given-files.ts'
import { WorkerConnector, type WorkerExchange, WorkerFiles, type WorkerKey } from '../index.ts'
import { BOOK, output, TAX, WorkersWorld } from './world.ts'

const never = new AbortController().signal
const id = (n: number) => `file-00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [LETTER, OTHER, FOREIGN] = [id(1), id(2), id(3)]
const sent = (file: string): SentFile => ({ id: file, name: 'letter.txt', mediaType: 'text/plain', size: 8, digest: 'd'.repeat(64), async *read() { yield Buffer.from('Dear all') } })
const PASS = { verdict: 'pass', found: [], marks: [], gaps: [], raisesApproval: false } as unknown as ContentAnswer
const found = (rule: 'hide' | 'ask') => ({ found: [{ kind: 'words', by: 'own', count: 1, rule }] }) as unknown as Partial<ContentAnswer>

let world: WorkersWorld
let exchange: WorkerExchange
let key: WorkerKey
beforeAll(async () => {
  world = await WorkersWorld.open()
  exchange = world.exchange()
  exchange.start()
  key = await world.key()
})
afterAll(() => world.close())

interface Around {
  rules?: RulesForFiles
  answer?: Partial<ContentAnswer>
  /** Null: nobody can read the file. */
  texts?: string[] | null
  isOn?: boolean
  take?: WorkerFilesDeps['cameAlong']['take']
}
/** The files of the case are the first two. */
function filesWith({ rules = 'nothing', answer = {}, texts = ['Dear all'], isOn = true, take = async () => ({ name: null, mediaType: null, taken: 'file-x' }) }: Around = {}) {
  const written: Array<{ key?: string | undefined; event: RunEvent }> = []
  const checked: unknown[] = []
  const files = new WorkerFiles({
    exchange, isOn: () => isOn, cameAlong: { take, mostIn: () => 50 * 1024 * 1024 },
    filesToSend: { of: async (_, ids) => new Map(ids.filter((one) => one !== FOREIGN).map((one) => [one, sent(one)])), textsOf: async () => texts, rulesFor: async () => rules },
    content: { check: async ({ value }: { value: unknown }) => (checked.push(value), { ...PASS, ...answer }) } as unknown as WorkerFilesDeps['content'],
    record: { append: async ({ eventKey, event }: { eventKey?: string; event: RunEvent }) => void written.push({ key: eventKey, event }) } as unknown as WorkerFilesDeps['record'],
  })
  return { files, written, checked, sent: () => written.filter(({ event }) => event.type === 'file.sent') }
}
/** A call that a worker has begun with. */
async function begun({ files, input = { letter: LETTER }, fn = TAX }: { files?: string[]; input?: object; fn?: typeof TAX } = {}): Promise<{ id: string; ticket: string }> {
  const asked = await world.ask(exchange, fn, { input: input as never, ...(files && { files }) })
  const { ticket } = (await world.next(exchange, key, [fn]))!
  expect(await exchange.alive(key, ticket)).toBeNull()
  return { id: asked, ticket }
}

describe('a file for a worker', () => {
  test('goes to the worker that has begun with the call, and to no other key', async () => {
    const { ticket } = await begun()
    const { files } = filesWith()
    expect(await files.give(key, ticket, LETTER, never)).toEqual({ file: expect.objectContaining({ id: LETTER, name: 'letter.txt' }) })
    expect(await files.give(await world.key(), ticket, LETTER, never)).toEqual({ why: 'too_late' })
    expect(await files.give(await world.key('sales'), ticket, LETTER, never)).toEqual({ why: 'unknown' })
    for (const strange of ['', 'wkt_1', `${ticket}x`]) expect(await files.give(key, strange, LETTER, never)).toEqual({ why: 'unknown' })
  })

  test('is one whose number stands in the input, and that the case has', async () => {
    const { files, written } = filesWith()
    const { ticket } = await begun({ input: { letter: LETTER, more: [{ paper: FOREIGN }] } })
    for (const no of [OTHER, FOREIGN, 'letter', '', `${LETTER} `]) expect(await files.give(key, ticket, no, never)).toEqual({ why: 'not_there', message: expect.any(String) })
    expect(written).toEqual([])
    expect(await filesWith({ isOn: false }).files.give(key, ticket, LETTER, never)).toMatchObject({ why: 'not_there' })
  })

  test('waits for the word of the worker that it begins, and goes to nobody after the end', async () => {
    const { files } = filesWith()
    await world.ask(exchange, TAX, { input: { letter: LETTER } })
    const { ticket } = (await world.next(exchange, key))!
    expect(await files.give(key, ticket, LETTER, never)).toEqual({ why: 'not_begun' })
    await exchange.alive(key, ticket)
    expect(await files.give(key, ticket, LETTER, never)).toHaveProperty('file')
    await exchange.result(key, ticket, output({ tax: '1.00' }))
    expect(await files.give(key, ticket, LETTER, never)).toEqual({ why: 'too_late' })
    expect(await files.take(key, ticket, { name: 'a', mediaType: null }, sent(LETTER).read())).toEqual({ why: 'too_late' })
    const ended = await begun()
    await world.endRun((await world.row(ended.id)).run_id as string)
    expect(await files.give(key, ended.ticket, LETTER, never)).toEqual({ why: 'canceled' })
  })

  test('to ask for one is a sign of life, and any copy of the program can answer', async () => {
    const other = world.exchange()
    const { id: call, ticket } = await begun()
    const before = (await world.row(call)).heard_at as Date
    world.forward(20_000)
    expect(await other.atWork(key, ticket)).toMatchObject({ step: 'step', connection: 'prices', input: { letter: LETTER }, files: null, workflow: 'refund', scope: { areaId: 'finance', caseId: expect.any(String), releaseDigest: expect.any(String) } })
    expect(((await world.row(call)).heard_at as Date).getTime()).toBeGreaterThan(before.getTime() + 19_000)
  })

  test('one that the gateway has looked into goes as it is, and the gateway has written it down', async () => {
    const { ticket } = await begun({ files: [LETTER], input: { letter: LETTER, other: OTHER } })
    const at = filesWith({ rules: 'holds_back', answer: { verdict: 'refuse' } })
    expect(await at.files.give(key, ticket, LETTER, never)).toHaveProperty('file')
    expect([at.checked, at.written]).toEqual([[], []])
    // of the other one it did not know
    expect(await at.files.give(key, ticket, OTHER, never)).toMatchObject({ why: 'held' })
  })

  test('for a step it is written down before the first byte goes, once for each file', async () => {
    const { ticket } = await begun()
    const at = filesWith()
    await at.files.give(key, ticket, LETTER, never)
    await at.files.give(key, ticket, LETTER, never)
    expect(at.checked).toEqual([])
    expect(at.sent().map(({ key, event }) => [key, event])).toEqual(Array.from({ length: 2 }, () => [`file.sent:step:${LETTER}`, { type: 'file.sent', v: 1, requestKey: 'step', connection: 'prices', file: LETTER, name: 'letter.txt', mediaType: 'text/plain', size: 8, digest: 'd'.repeat(64) }]))
  })

  test.each<[string, Around, string | null]>([
    ['a rule finds nothing in it', { rules: 'hides' }, null],
    ['a rule refuses it', { rules: 'holds_back', answer: { verdict: 'refuse' } }, 'must not leave'],
    ['a rule hides something', { rules: 'hides', answer: found('hide') }, 'nothing can be hidden'],
    ['a rule wants a person', { rules: 'holds_back', answer: found('ask') }, 'nobody is asked while a function runs'],
    ['nobody can read it, and a rule holds things back', { rules: 'holds_back', texts: null }, 'nobody can read it'],
    ['nobody can read it, and rules only hide', { rules: 'hides', texts: null }, null],
  ])('of a step, when %s', async (_, around, says) => {
    const { ticket } = await begun()
    const at = filesWith(around)
    const given = await at.files.give(key, ticket, LETTER, never)
    expect(at.checked).toEqual([{ letter: ['letter.txt', ...(around.texts === null ? [] : ['Dear all'])] }])
    if (says === null) expect([given, at.sent().length]).toEqual([{ file: expect.anything() }, 1])
    else expect([given, at.sent().length]).toEqual([{ why: 'held', message: expect.stringContaining(says) }, 0])
  })
})

describe('a file of a worker', () => {
  test('is taken for its call alone, with the name of its connection', async () => {
    const taken: unknown[] = []
    const { files } = filesWith({ take: async (area, connection, about, bytes, most) => (taken.push([area, connection, about, most, Buffer.concat(await Array.fromAsync(bytes)).toString()]), { ...about, taken: LETTER }) })
    const { ticket } = await begun()
    expect(await files.take(key, ticket, { name: 'a.txt', mediaType: 'text/plain' }, sent(LETTER).read())).toEqual({ file: `came:${LETTER}` })
    expect(taken).toEqual([['finance', 'prices', { name: 'a.txt', mediaType: 'text/plain' }, 50 * 1024 * 1024, 'Dear all']])
    expect(await files.take(await world.key(), ticket, { name: 'a.txt', mediaType: null }, sent(LETTER).read())).toEqual({ why: 'too_late' })
    expect(taken).toHaveLength(1)
  })

  test('is not taken in an area without files, nor when the bytes are refused', async () => {
    const { ticket } = await begun()
    expect(await filesWith({ isOn: false }).files.take(key, ticket, { name: 'a', mediaType: null }, sent(LETTER).read())).toEqual({ why: 'not_taken', message: 'Files are switched off in this area.' })
    expect(await filesWith({ take: async () => ({ why: 'It has more than 50 MB.' }) }).files.take(key, ticket, { name: 'a', mediaType: null }, sent(LETTER).read())).toEqual({ why: 'not_taken', message: 'It has more than 50 MB.' })
  })

  test('an answer names it at the places that are files, and a text that looks like it stays a text', () => {
    const schema: DataSchema = { type: 'object', properties: { letter: { type: 'string', format: 'file' }, more: { type: 'array', items: { type: 'string', format: 'file' } }, note: { type: 'string' } } }
    const given = { letter: `came:${LETTER}`, more: [OTHER, `came:${FOREIGN}`, `came:${LETTER}`], note: `came:${LETTER}` }
    const { output, files } = handedOverIn(schema, given)
    expect(files).toEqual([LETTER, FOREIGN].map((taken) => ({ name: null, mediaType: null, taken })))
    const { letter, more, note } = output as { letter: string; more: string[]; note: string }
    expect([more[0], more[2], note]).toEqual([OTHER, letter, `came:${LETTER}`])
    expect(new Set([letter, more[1]]).size).toBe(2)
    expect(handedOverIn(null, given)).toEqual({ output: given })
    expect(handedOverIn(schema, { letter: LETTER })).toEqual({ output: { letter: LETTER } })
  })
})

test('the gateway hears of the files of a call only in an area with files, and those that it has let through stand with the call', async () => {
  const [on, off] = [new WorkerConnector(exchange, 2_000, (area) => area === 'finance'), new WorkerConnector(exchange, 2_000)]
  const asked = { areaId: 'finance', input: { letter: LETTER, all: [{ more: OTHER }], note: 'file it' } }
  expect([on.opens(asked), on.opens({ ...asked, areaId: 'sales' }), off.opens(asked)]).toEqual([[LETTER, OTHER], [], []])
  const schema = { type: 'object', properties: { receipt: { type: 'string', format: 'file' } }, required: ['receipt'] }
  const runId = await world.run()
  const call = { areaId: 'finance', connection: 'prices', operation: { function: BOOK.name, version: BOOK.version }, input: asked.input, outputSchema: schema, timeoutMs: 20_000, key: 'k', attemptId: crypto.randomUUID(), from: { runId, requestKey: 'book' }, files: new Map([[LETTER, sent(LETTER)]]) } as unknown as Parameters<WorkerConnector['write']>[0]
  const worker = world.worker(exchange, key, [BOOK], async ({ ticket }) => {
    expect(await exchange.atWork(key, ticket)).toMatchObject({ files: [LETTER] })
    return output({ receipt: `came:${OTHER}` })
  })
  const done = await on.write(call)
  await worker.stop()
  expect(done).toMatchObject({ kind: 'done', files: [{ taken: OTHER }] })
  // whoever asks again what became of it hears of the same file
  expect(await on.findWrite(call)).toMatchObject({ kind: 'answered', output: (done as { output: unknown }).output, files: [{ taken: OTHER }] } as never)
})
