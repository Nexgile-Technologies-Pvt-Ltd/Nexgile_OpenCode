/** A person whose computer has a wrong clock: the Runtime says the time with each answer, and the Console counts with that one (`@nexgile/ui/server-clock`). */
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { join, sep } from 'node:path'
import { noteServerDate, serverNow } from '@nexgile/ui/server-clock'
import { renderToStaticMarkup } from 'react-dom/server'
import { createClient, createFetchFile, createOpenStream } from '../api/client.ts'
import { Answers } from '../state/answers.ts'
import { useNow } from '../state/console.tsx'
import { isHeard, Lost } from '../state/lost.ts'

const RUNTIME = Date.parse('2026-12-26T10:00:00.000Z')
const DAY = 86_400_000
const headers = { date: new Date(RUNTIME).toUTCString() }
const BASE = 'https://tools.example.com/agents/'

/** The clock of the computer says `at` when that of the Runtime says RUNTIME. */
function computerAt(at: number): void {
  setSystemTime(new Date(at))
}
const isRight = (at: number | null): void => expect(Math.abs(at! - RUNTIME)).toBeLessThanOrEqual(1000)

afterEach(() => {
  setSystemTime()
  noteServerDate(new Date().toUTCString())
})

test('each answer says the time: one with data, a no, a file and a stream', async () => {
  const signal = new AbortController().signal
  const refusal = { error: { code: 'not_found', message: 'No.', requestId: 'r-1' } }
  const all: Array<[name: string, ask: () => Promise<unknown>]> = [
    ['data', () => createClient({ base: BASE, fetch: async () => Response.json({}, { headers }) })('me.get')],
    ['a no', () => createClient({ base: BASE, fetch: async () => Response.json(refusal, { status: 404, headers }) })('me.get')],
    ['a file', () => createFetchFile({ base: BASE, fetch: async () => new Response('a;b', { headers: { ...headers, 'content-disposition': 'attachment' } }) })('conversations.sheet_file', { params: { area: 'a', conversation: 'c', sheet: 1, version: 1 } } as never)],
    ['a stream', () => createOpenStream({ base: BASE, fetch: async () => new Response('data: 1\n\n', { headers: { ...headers, 'content-type': 'text/event-stream' } }) })('conversations.events', { params: { area: 'a', conversation: 'c' } } as never, { signal })],
  ]
  for (const [name, ask] of all) {
    for (const wrong of [2 * 3_600_000, -3 * DAY]) {
      computerAt(RUNTIME + wrong)
      noteServerDate(new Date().toUTCString())
      await ask().catch(() => null)
      expect([name, Math.abs(serverNow() - RUNTIME) <= 1000]).toEqual([name, true])
    }
  }
})

test('an age on a page is counted from the time of the Runtime, also when the page began to count before the first answer', () => {
  const Age = () => <>{useNow()}</>
  computerAt(RUNTIME - 3 * DAY)
  expect(Number(renderToStaticMarkup(<Age />))).toBe(RUNTIME - 3 * DAY)
  noteServerDate(headers.date)
  isRight(Number(renderToStaticMarkup(<Age />)))
})

test('somebody sets the clock right while a page waits to hear whether something was done: the next answer still counts as the later one', async () => {
  computerAt(RUNTIME + 2 * 3_600_000)
  noteServerDate(headers.date)
  const lost = new Lost()
  computerAt(RUNTIME + 5000)
  const answers = new Answers(async () => {
    noteServerDate(new Date(RUNTIME + 5000).toUTCString())
    return {} as never
  })
  await answers.ask('me.get', undefined)
  expect(isHeard(answers.get(Answers.key('me.get', undefined)).at, lost.since)).toBe(true)
})

test('no page asks the computer what time it is', async () => {
  // how far the person is from UTC; how long a page for visitors waits and keeps something; and how long nobody has touched the page: all of it begins and ends on the same computer
  const own = ['ui/time.ts', 'window/page.ts', 'window/visitor.ts', 'state/last-use.ts', 'state/console.tsx']
  const src = join(import.meta.dir, '..')
  const found: string[] = []
  for await (const name of new Bun.Glob('**/*.{ts,tsx}').scan(src)) {
    const file = name.split(sep).join('/')
    if (file.includes('__tests__/') || own.includes(file)) continue
    for (const line of (await Bun.file(join(src, name)).text()).split('\n')) if (/\bDate\.now\b|\bnew Date\(\)/.test(line)) found.push(`${file}: ${line.trim()}`)
  }
  expect(found).toEqual([])
})
