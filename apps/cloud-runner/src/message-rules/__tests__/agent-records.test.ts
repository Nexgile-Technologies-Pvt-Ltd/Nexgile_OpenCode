/**
 * CTL-13 (#2393): the files that an agent writes for itself, with a hand-made checker, so that what happens while somebody looks can be said to the letter.
 */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentRecords } from '../agent-records.ts'
import type { BodyText } from '../body.ts'
import type { MessageBook } from '../book.ts'

const line = (value: unknown) => `${JSON.stringify(value)}\n`
const says = (text: string) => line({ type: 'user', message: { role: 'user', content: text } })
const hidden = (texts: readonly BodyText[]) => texts.map(({ text }) => text.replaceAll('SECRET', '[sign]'))

let dir: string
let file: string
let places: Set<string>
let busy: boolean
let logged: Array<Record<string, unknown>>
let looked: string[][]
let clean: (texts: readonly BodyText[]) => string[] | null
let records: AgentRecords
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nx-agent-records-'))
  file = join(dir, 'talk.jsonl')
  places = new Set(); busy = false; logged = []; looked = []; clean = hidden
  const book = { placesOf: () => [...places], chatsWithPlaces: () => [], writesTo: (_: string, place: string) => { places.add(place) }, cleaned: (_: string, place: string) => { places.delete(place) } } as unknown as MessageBook
  records = new AgentRecords({ book, isBusy: () => busy, log: (fields) => { logged.push(fields) }, restMs: 1, againMs: 20, clean: async (texts) => { looked.push(texts.map(({ text }) => text)); return clean(texts) } })
})
afterEach(() => {
  records.close()
  rmSync(dir, { recursive: true, force: true })
})
const until = async (isSo: () => boolean) => { for (const end = Date.now() + 10_000; !isSo() && Date.now() < end;) await Bun.sleep(5); expect(isSo()).toBe(true) }
const rests = () => { records.writesTo('chat-1', file); records.rests('chat-1') }
const isDone = () => places.size === 0

test('what the agent adds while somebody looks is not lost, and it is looked at next', async () => {
  writeFileSync(file, says('one SECRET'))
  clean = (texts) => {
    if (looked.length === 1) appendFileSync(file, says('two SECRET'))
    return hidden(texts)
  }
  rests()
  await until(isDone)
  expect(readFileSync(file, 'utf8')).toBe(says('one [sign]') + says('two [sign]'))
  expect(looked).toEqual([['one SECRET'], ['one SECRET', 'two SECRET']])
})

test('a line that is half written waits for its end', async () => {
  const [half, rest] = [says('two SECRET').slice(0, 20), says('two SECRET').slice(20)]
  writeFileSync(file, says('one SECRET') + half)
  clean = (texts) => {
    if (looked.length === 2) appendFileSync(file, rest)
    return hidden(texts)
  }
  rests()
  await until(isDone)
  expect(readFileSync(file, 'utf8')).toBe(says('one [sign]') + says('two [sign]'))
})

test('while nobody can say it the file stays as it is, and it is looked at again', async () => {
  writeFileSync(file, says('one SECRET'))
  let stood = ''
  clean = (texts) => {
    if (looked.length < 3) return null
    stood = readFileSync(file, 'utf8')
    return hidden(texts)
  }
  rests()
  await until(isDone)
  expect(stood).toBe(says('one SECRET'))
  expect(readFileSync(file, 'utf8')).toBe(says('one [sign]'))
  expect(logged).toEqual([])
  expect(readdirSync(dir)).toEqual(['talk.jsonl'])
})

test('an agent that began to work again in the meantime is left alone until it rests', async () => {
  writeFileSync(file, says('one SECRET'))
  rests()
  busy = true
  await Bun.sleep(60)
  expect(looked).toEqual([])
  busy = false
  records.rests('chat-1')
  await until(isDone)
  expect(readFileSync(file, 'utf8')).toBe(says('one [sign]'))
})

test('a file that is gone is done', async () => {
  rests()
  await until(isDone)
  expect([looked, logged]).toEqual([[], []])
})

test('what the engine reads itself, signed thoughts and pictures are given to nobody', async () => {
  const engine = line({ type: 'mode', cwd: '/w/SECRET', gitBranch: 'SECRET', sessionId: 'SECRET' })
  const thought = line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', text: 'SECRET', signature: 'abc' }] } })
  const picture = line({ type: 'user', toolUseResult: { file: { data: 'SECRET', mimeType: 'image/png' } } })
  writeFileSync(file, engine + thought + picture + line({ type: 'user', toolUseResult: { cwd: 'SECRET', data: 'SECRET' } }))
  rests()
  await until(isDone)
  expect(looked).toEqual([['image/png', 'SECRET', 'SECRET']])
  expect(readFileSync(file, 'utf8')).toBe(engine + thought + picture + line({ type: 'user', toolUseResult: { cwd: '[sign]', data: '[sign]' } }))
})
