/** The PDF of a file that somebody looks at (FIL-4): made once, kept for a while, and ended when nobody waits for it any more. */
import { describe, expect, test } from 'bun:test'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { type PrintedFilesOptions, PrintedFiles } from '../printed-files.ts'
import type { Printed } from '../printer.ts'

const BYTES = new Uint8Array([1])
const pdf = (size: number): Printed => ({ ok: true, pdf: new Uint8Array(size) })

/** Each print waits until the test ends it. */
function made(more: Partial<PrintedFilesOptions> = {}) {
  let now = 0
  const prints: Array<{ end(printed: Printed): void; fail(error: Error): void; signal: AbortSignal | undefined }> = []
  const files = new PrintedFiles({
    printer: { print: (_, __, signal) => new Promise((end, fail) => { prints.push({ end, fail, signal }); signal?.addEventListener('abort', () => fail(signal.reason as Error)) }) },
    hasOffice: true, clock: { now: () => new Date(now) }, ...more,
  })
  const loads: string[] = []
  const look = (key: string, signal?: AbortSignal) => files.of(key, TYPES.docx, async () => (loads.push(key), BYTES), signal)
  /** The next print has begun. */
  const begun = async (count: number) => { while (prints.length < count) await Bun.sleep(1) }
  return { files, prints, loads, look, begun, later: (ms: number) => void (now += ms) }
}

describe('what is printed', () => {
  test('files of Word and PowerPoint, by their type or, where a browser has said nothing, by their name. A workbook is a table and no page', () => {
    const { files } = made()
    const typeOf = (type: string, name = 'a') => files.typeOf({ type, name })
    expect([typeOf(TYPES.docx), typeOf(`${TYPES.pptx}; charset=binary`), typeOf(TYPES.unknown, 'a.docx')]).toEqual([TYPES.docx, TYPES.pptx, TYPES.docx])
    expect([typeOf(TYPES.xlsx), typeOf(TYPES.doc), typeOf(TYPES.docm), typeOf(TYPES.text, 'a.docx'), typeOf(TYPES.unknown, 'a.zip')]).toEqual([null, null, null, null, null])
  })

  test('nothing, where neither a service nor this machine does it', () => {
    let asked = 0
    const here = (is: boolean, hasOffice = false) => new PrintedFiles({ printer: { print: async () => pdf(1) }, hasOffice, clock: { now: () => new Date() }, isHere: () => (asked++, is) })
    const nowhere = here(false)
    expect([nowhere.typeOf({ type: TYPES.docx, name: '' }), nowhere.typeOf({ type: TYPES.docx, name: '' }), asked]).toEqual([null, null, 1])
    expect([here(true).typeOf({ type: TYPES.docx, name: '' }), here(false, true).typeOf({ type: TYPES.docx, name: '' })]).toEqual([TYPES.docx, TYPES.docx])
  })
})

describe('a print', () => {
  test('is one for all who look at the same time, and for all who come later', async () => {
    const { look, prints, loads, begun } = made()
    const both = [look('a'), look('a')]
    await begun(1)
    prints[0]!.end(pdf(3))
    expect(await Promise.all([...both, look('a')])).toEqual([pdf(3), pdf(3), pdf(3)])
    expect(await look('a')).toEqual(pdf(3))
    expect([prints.length, loads]).toEqual([1, ['a']])
  })

  test('goes on while one of them still waits, and ends when the last one has left. Whoever comes then has a new one', async () => {
    const { look, prints, begun } = made()
    const [first, second] = [new AbortController(), new AbortController()]
    const waiting = [look('a', first.signal), look('a', second.signal)].map((one) => one.catch((error: Error) => error.message))
    await begun(1)
    first.abort(new Error('gone'))
    expect(await waiting[0]!).toBe('gone')
    expect(prints[0]!.signal!.aborted).toBe(false)
    second.abort(new Error('gone too'))
    expect(await waiting[1]!).toBe('gone too')
    expect(prints[0]!.signal!.aborted).toBe(true)
    const again = look('a')
    await begun(2)
    prints[1]!.end(pdf(1))
    expect(await again).toEqual(pdf(1))
  })

  test('that fails is not tried again for ten minutes. While the service is away, each look asks again', async () => {
    const { look, prints, begun, later } = made()
    const broken = look('a')
    await begun(1)
    prints[0]!.end({ ok: false, why: 'too_much' })
    expect([await broken, await look('a')]).toEqual([{ ok: false, why: 'too_much' }, { ok: false, why: 'too_much' }])
    later(600_000)
    const again = look('a')
    await begun(2)
    prints[1]!.fail(new Error('away'))
    expect(await again.catch((error: Error) => error.message)).toBe('away')
    const third = look('a')
    await begun(3)
    prints[2]!.end(pdf(1))
    expect(await third).toEqual(pdf(1))
  })

  test('of a file whose bytes are lost is none', async () => {
    const { files, prints } = made()
    expect(await files.of('a', TYPES.docx, async () => null)).toEqual({ ok: false, why: 'lost' })
    expect(prints).toEqual([])
  })
})

test('the one at which nobody has looked for the longest time makes room, and one that is larger than all the room is not kept', async () => {
  const sizes: Record<string, number> = { a: 4, b: 4, c: 4, large: 11 }
  const printed: string[] = []
  let key = ''
  const files = new PrintedFiles({ printer: { print: async () => (printed.push(key), pdf(sizes[key]!)) }, hasOffice: true, clock: { now: () => new Date(0) }, mostBytes: 10 })
  const look = async (which: string) => ((key = which), files.of(which, TYPES.docx, async () => BYTES))
  for (const which of ['a', 'b', 'a', 'c', 'a', 'large', 'large', 'c', 'b']) expect(await look(which)).toEqual(pdf(sizes[which]!))
  expect(printed).toEqual(['a', 'b', 'c', 'large', 'large', 'b'])
})
