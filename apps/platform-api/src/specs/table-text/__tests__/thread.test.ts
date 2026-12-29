/** A large workbook is read beside the event loop, with the same answer as in place. */
import { afterAll, describe, expect, test } from 'bun:test'
import { tableAsText, type TableAsText } from '@nexgile/file-readers/table-as-text'
import { TableFileFault } from '@nexgile/file-readers/table-file'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { ApiError } from '../../../http/errors.ts'
import type { RunnerWorker } from '../../checks/runner.ts'
import { createTableTexts, IN_PLACE_BYTES } from '../thread.ts'

const WANTED: TableAsText = { columns: [['case', 'result']], rows: 100_000, partBytes: 128 * 1024 * 1024 }
const book = (rows: number) => excelFile({ sheets: [{ name: 'S', rows: [['case', 'result', 'comment'], ...Array.from({ length: rows }, (_, i) => [`TC-${i}`, 'pass', `Käufer ${i}: ${i / 8}`])] }] })
const LARGE = book(20_000)
const texts = createTableTexts()
afterAll(() => texts.close())
const refusal = (reading: Promise<string>) => reading.then(() => 'read', (err: unknown) => (err instanceof TableFileFault ? err.fault : err instanceof ApiError ? err.code : String(err)))
/** A thread that never answers, and how often one was started. */
const silent = () => {
  const started: RunnerWorker[] = []
  return { started, createWorker: () => (started.push({ postMessage: () => undefined, terminate: () => undefined, onmessage: null, onerror: null }), started.at(-1)!) }
}

describe('the text of a table', () => {
  test('of a large workbook is the same as in place, and others have their turn meanwhile', async () => {
    expect(LARGE.length).toBeGreaterThan(IN_PLACE_BYTES)
    let turns = 0
    const others = setInterval(() => (turns += 1), 1)
    const text = await texts.read(LARGE, WANTED)
    clearInterval(others)
    expect(text).toBe(tableAsText(LARGE, WANTED))
    expect(turns).toBeGreaterThan(20)
  })
  test('a small workbook and every text need no thread', async () => {
    const { started, createWorker } = silent()
    const own = createTableTexts({ createWorker })
    expect(await own.read(book(3), WANTED)).toContain('Käufer 2: 0.25')
    expect((await own.read(new TextEncoder().encode(`case,result\n${'TC-1,pass\n'.repeat(20_000)}`), WANTED)).length).toBeGreaterThan(IN_PLACE_BYTES)
    expect(started).toEqual([])
    own.close()
  })
  test('what is wrong with a file comes back as its reason, never as an error of the program', async () => {
    const damaged = LARGE.slice(0, LARGE.length - 2000)
    expect(await refusal(texts.read(damaged, WANTED))).toBe('unreadable')
    expect(await refusal(texts.read(LARGE, { ...WANTED, partBytes: 1000 }))).toBe('too_large')
    // and the thread goes on after it
    expect(await refusal(texts.read(LARGE, WANTED))).toBe('read')
  })
  test('one that takes too long is too large, and too many at once are asked to come again', async () => {
    const { started, createWorker } = silent()
    const own = createTableTexts({ timeoutMs: 30, maxQueued: 1, createWorker })
    const answers = Promise.all([refusal(own.read(LARGE, WANTED)), refusal(own.read(LARGE, WANTED)), refusal(own.read(LARGE, WANTED))])
    expect(await answers).toEqual(['too_large', 'too_large', 'unavailable'])
    expect(started).toHaveLength(2)
    own.close()
    expect(await refusal(own.read(LARGE, WANTED))).toBe('unavailable')
  })
})
