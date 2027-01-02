/** The log of a hosted Runtime (RDY-8): what leaves the machine, and what stays on its volume. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StoreError } from '@nexgile/agent-runtime/store'
import { errorWords } from '../../log.ts'
import { hostedLog, OUTSIDE, outsideOf } from '../logs.ts'

let folder: string
let lines: string[]
const now = () => new Date(Date.UTC(2026, 11, 30, 12))
const open = (more: Partial<Parameters<typeof hostedLog>[0]> = {}) => hostedLog({ folder, write: (line) => void lines.push(line), now, ...more })
beforeEach(() => {
  folder = join(mkdtempSync(join(tmpdir(), 'nexgile-log-')), 'logs')
  lines = []
})
afterEach(() => rmSync(join(folder, '..'), { recursive: true, force: true }))

test('what leaves the machine says which event it was, and nothing that the customer has named', () => {
  const log = open()
  log.warn('request', { request: '0198b3c2-8c01-7d10-b6a3-0a4d9e1c7f55', route: 'runs.get', method: 'GET', status: 500, ms: 12, caller: 'person', callerId: 'person-mia', area: 'service', run: 'R-7001', package: 'refunds' })
  expect(JSON.parse(lines[0]!)).toEqual({ time: '2026-12-30T12:00:00.000Z', level: 'warn', event: 'request', status: 500, ms: 12 })
  // the whole line is on the volume, for a door of the support alone
  expect(log.read(null, 10_000)!.text).toContain('"callerId":"person-mia"')
  log.close()
})

test.each([
  ['an error of ours', errorWords(new StoreError('unreachable', 'the database at db.acme.test is away')), ['error', 'code']],
  ['one of the system', errorWords(Object.assign(new Error('connect to erp.acme.test'), { code: 'ECONNREFUSED' })), ['error', 'code']],
  ['where in our code it came from', { error: 'TypeError', at: 'apps/agent-runtime/src/program.ts:12' }, ['error', 'at']],
  ['one of PostgreSQL', { error: 'PostgresError', code: '23505' }, ['error', 'code']],
  ['a kind of error that the customer has named', { error: 'AcmeMergerError', code: 'ACME_MERGER' }, []],
  ['a text in a place for a number', { status: 'Mia', ms: 'x', generation: Number.NaN }, []],
  ['a place that is not in our code', { at: '/data/acme/merger.ts:12', version: 'the merger' }, []],
  ['what PostgreSQL ended with', { code: '57P01', says: 'FATAL' }, ['code', 'says']],
  ['what PostgreSQL said', { says: 'password authentication failed for user "mia"' }, []],
  ['fields that every object has', JSON.parse('{"constructor":1,"__proto__":2,"toString":3}'), []],
])('%s', (_, fields, stays) => {
  expect(Object.keys(outsideOf('request_failed', fields).fields).sort()).toEqual([...stays].sort())
})

test('an event that has no name of ours leaves as "other"', () => {
  expect(outsideOf('Mia said: hello', { status: 1 })).toEqual({ event: 'other', fields: { status: 1 } })
})

test('the guide names exactly these fields', () => {
  const guide = readFileSync(join(import.meta.dir, '../../../../../docs/agents/hosted-runtime.md'), 'utf8')
  const row = guide.split('\n').find((line) => line.startsWith('| The log of the machine |'))!
  expect([...row.matchAll(/`([a-z]+)`/g)].map(([, name]) => name).sort()).toEqual(['event', 'level', 'time', ...Object.keys(OUTSIDE)].sort())
})

test('it is read back from the newest line on, piece by piece, over several files, and no line comes twice or is cut', () => {
  const log = open({ fileBytes: 2_000, files: 4 })
  for (let n = 0; n < 60; n++) log.info('tick', { n, text: 'ä'.repeat(n % 7) })
  const seen: number[] = []
  let after: string | null = null
  for (let pieces = 0; pieces < 100; pieces++) {
    const piece: { text: string; next: string | null } = log.read(after, 300)!
    if (piece.text !== '') seen.push(...piece.text.split('\n').map((line) => (JSON.parse(line) as { n: number }).n))
    if ((after = piece.next) === null) break
  }
  expect(seen).toEqual(Array.from({ length: 60 }, (_, n) => 59 - n))
  log.close()
})

test('the oldest file goes, so the log never fills the volume, and a new start goes on in the last one', () => {
  let log = open({ fileBytes: 1_000, files: 3 })
  for (let n = 0; n < 100; n++) log.info('tick', { n })
  const files = readdirSync(folder)
  expect(files).toHaveLength(3)
  // Windows has no such rights
  for (const file of files) if (process.platform !== 'win32') expect(statSync(join(folder, file)).mode & 0o777).toBe(0o600)
  expect(files.reduce((sum, file) => sum + statSync(join(folder, file)).size, 0)).toBeLessThan(3_300)
  log.close()
  log = open({ fileBytes: 1_000_000, files: 3 })
  log.info('again')
  expect(readdirSync(folder)).toEqual(files)
  expect(log.read(null, 10_000)!.text.split('\n')[0]).toContain('"event":"again"')
  log.close()
})

test('a place that no piece named is not there, and a volume that takes nothing stops no work', () => {
  const log = open()
  log.info('tick')
  for (const after of ['x', '1', '../../etc/passwd', '-1-5']) expect(log.read(after, 100)).toBeNull()
  expect(log.read('1-5', 100)).toEqual({ text: '', next: null })
  log.close()
  rmSync(folder, { recursive: true })
  writeFileSync(folder, 'a file where the folder was')
  const full = open()
  full.error('still_says', { code: 'ENOSPC' })
  expect(JSON.parse(lines.at(-1)!)).toMatchObject({ event: 'still_says', code: 'ENOSPC' })
  expect(full.read(null, 100)).toEqual({ text: '', next: null })
})
