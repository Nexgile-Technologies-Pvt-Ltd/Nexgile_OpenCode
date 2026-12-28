/** Files on the page of the documents: three at once, a wait when the service asks for one, another try, and nothing after the page is gone. */
import { describe, expect, test } from 'bun:test'
import type { DocumentTypes } from '../../assistant/attached'
import { EVERY_TYPE, ReadingStore } from '../reading-store'

const IDS = { orgId: 'o', projectId: 'p' }
const file = (name: string, text = 'A lamp.', type = '') => new File([text], name, { type })
type Answer = (name: string, signal: AbortSignal) => Promise<unknown>
const refused = (status: number, code: string, more: object = {}) => Object.assign(new Error(code), { status, code, ...more })
const wasRead = (name: string, title: string | null = null) => ({ name, title, text: 'A lamp.', pages: null, scanned: 0, unseen: 0 })
function begin(answer: Answer, types?: DocumentTypes) {
  const waits: number[] = []
  const calls: string[] = []
  const store = new ReadingStore({ call: (async (_: string, { query }: { query: { name: string } }, { signal }: { signal: AbortSignal }) => { calls.push(query.name); return await answer(query.name, signal) }) as never }, IDS, { wait: async (seconds) => void waits.push(seconds), ...(types && { types }) })
  const states = () => store.getSnapshot().map(({ name, state }) => `${name} ${state}`)
  const settled = async () => { for (let i = 0; i < 400 && store.getSnapshot().some(({ state }) => state === 'reading'); i++) await Bun.sleep(2) }
  return { store, waits, calls, states, settled }
}

describe('the files that a person gives', () => {
  test('are read three at a time, and each has a title', async () => {
    let now = 0, most = 0
    const { store, states, settled } = begin(async (name) => { most = Math.max(most, ++now); await Bun.sleep(3); now--; return wasRead(name, name === 'a.md' ? 'Returns' : null) })
    store.add(['a.md', 'b_c.pdf', 'd.txt', 'e.md', 'f.md', 'g.html', 'h.docx'].map((name) => file(name)))
    expect(states().every((said) => said.endsWith('reading'))).toBe(true)
    await settled()
    expect([most, store.getSnapshot().map(({ title }) => title)]).toEqual([3, ['Returns', 'b c', 'd', 'e', 'f', 'g', 'h']])
  })
  test('of a kind that nobody can read never leave the page', async () => {
    const { store, calls, states } = begin(async (name) => wasRead(name))
    store.add([file('photo.png', 'x', 'image/png'), file('old.doc'), file('empty.md', '')])
    expect(calls).toEqual([])
    expect(states().every((said) => said.endsWith('failed'))).toBe(true)
    for (const { problem, canRetry } of store.getSnapshot()) expect([problem!.key.startsWith('studio.documents.errors.'), canRetry]).toEqual([true, false])
  })
  test('wait by themselves when there are too many in a minute, and say it when it is longer', async () => {
    let refusals = 2
    const { store, waits, states, settled } = begin(async (name) => { if (refusals-- > 0) throw refused(429, 'rate_limited', { retryAfterSeconds: 7 }); return wasRead(name) })
    store.add([file('a.md')])
    await settled()
    expect([waits, states()]).toEqual([[7, 7], ['a.md ready']])
    const long = begin(async () => { throw refused(429, 'rate_limited', { retryAfterSeconds: 3_000 }) })
    long.store.add([file('a.md')])
    await long.settled()
    expect([long.waits, long.states(), long.store.getSnapshot()[0]!.canRetry]).toEqual([[], ['a.md failed'], true])
  })
  test('can be tried again when the service was the reason, and not when the file is', async () => {
    let isDown = true
    const { store, calls, states, settled } = begin(async (name) => { if (name === 'locked.pdf') throw refused(422, 'document_unreadable', { details: { reason: 'needs_password' } }); if (isDown) throw refused(503, 'internal'); return wasRead(name) })
    store.add([file('a.md'), file('locked.pdf')])
    await settled()
    const [one, other] = store.getSnapshot()
    expect(one!.canRetry).toBe(true)
    isDown = false
    store.again(one!.key)
    expect([other!.canRetry, other!.problem!.key]).toEqual([false, 'studio.documents.errors.needs_password'])
    store.again('unknown')
    await settled()
    expect([states()[0], calls.filter((name) => name === 'a.md').length]).toEqual(['a.md ready', 2])
  })
  test('are gone with the page: what is under way stops, and nothing comes later', async () => {
    const stopped: string[] = []
    const { store, calls, states } = begin((name, signal) => new Promise((_, stop) => signal.addEventListener('abort', () => { stopped.push(name); stop(signal.reason as Error) })))
    store.add(['a.md', 'b.md', 'c.md', 'd.md'].map((name) => file(name)))
    await Bun.sleep(5)
    store.remove(store.getSnapshot()[0]!.key)
    await Bun.sleep(5)
    expect([stopped, calls]).toEqual([['a.md'], ['a.md', 'b.md', 'c.md', 'd.md']])
    store.leave()
    await Bun.sleep(5)
    expect([stopped, states()]).toEqual([['a.md', 'b.md', 'c.md', 'd.md'], ['b.md reading', 'c.md reading', 'd.md reading']])
  })
})

test('files of an office and emails are read where the flag is on, and named with what is read where not (FIL-3)', async () => {
  const files = ['Fees.XLSX', 'slides.pptx', 'old.doc', 'mail.eml', 'prices.csv'].map((name) => file(name))
  const off = begin(async (name) => wasRead(name))
  off.store.add(files)
  expect([off.calls, new Set(off.store.getSnapshot().map(({ problem }) => problem?.key))]).toEqual([[], new Set(['studio.documents.errors.type'])])
  const on = begin(async (name) => wasRead(name), EVERY_TYPE)
  on.store.add([...files, file('film.mp4')])
  await on.settled()
  expect(on.calls.toSorted()).toEqual(['Fees.XLSX', 'mail.eml', 'old.doc', 'prices.csv', 'slides.pptx'])
  expect(on.store.getSnapshot().find(({ name }) => name === 'film.mp4')).toMatchObject({ state: 'failed', problem: { key: 'studio.documents.errors.typeOffice' } })
})
