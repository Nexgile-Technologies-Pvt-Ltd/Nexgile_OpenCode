/** A long scan in the real program (STP-7): the run waits while its pages are read, everybody who may see it sees how far that is, and then its agent has the whole text. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { countReadPages } from '@nexgile/agent-runtime/store'
import { addPerson, type TestCaller } from './callers.ts'
import { longScan } from './files-of-case.ts'
import { type LetterShop, openLetterShop } from './letter-shop.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(100_000)
const PAGES = 7
let shop: LetterShop
let ben: TestCaller
beforeAll(async () => {
  shop = await openLetterShop({ inSettings: (text) => text.replace(/^( {4}timeZone: Europe\/Berlin\n)/m, '$1    features: [files, settings]\n') })
  ben = await addPerson(shop.program, 'Ben', { finance: ['builder'] })
})
afterAll(() => shop?.close())

test('the run waits for the pages, says how far they are, and its agent reads them all', async () => {
  const { run, file, look } = await shop.withLetter('returns', 'S-1', 'plans-hall-2.pdf', await longScan(PAGES))
  const seen: Array<{ about: string; id: string; name: string | null; pages: { read: number; of: number } }> = []
  const asked = shop.heard.length
  let ofBen: unknown = null
  await until('the run is over', async () => {
    const { state, waitsFor } = await look()
    if (waitsFor[0]?.about === 'file') {
      seen.push(waitsFor[0])
      ofBen ??= (await shop.ask('GET', `/runs/${run}`, undefined, ben)).body.waitsFor[0]
      // no model is asked while the file is read
      if (shop.heard.length > asked) expect((await look()).waitsFor).toEqual([])
    }
    return state !== 'running' && state !== 'waiting'
  }, 90_000)
  expect((await look()).state).toBe('done')

  expect(seen.length).toBeGreaterThan(1)
  expect(new Set(seen.map(({ id, name, pages: { of } }) => JSON.stringify([id, name, of]))).size).toBe(1)
  expect(seen[0]).toMatchObject({ name: 'plans-hall-2.pdf', pages: { of: PAGES } })
  const far = seen.map(({ pages: { read } }) => read)
  expect(far).toEqual(far.toSorted((a, b) => a - b))
  expect(new Set(far).size).toBeGreaterThan(1)
  // whoever may not see what the run works with sees how far it is, without the name
  expect(ofBen).toMatchObject({ about: 'file', name: null, pages: { of: PAGES } })

  const text = JSON.stringify(shop.heard.at(-1))
  for (let page = 1; page <= PAGES; page++) expect(text).toContain(`Page ${page}`)
  expect((await shop.ask('GET', `/files/${file}`)).body.recognised).toMatchObject({ pages: PAGES, unread: 0 })
})

test('a run that somebody ends while its file is read leaves the rest of the pages', async () => {
  const { run, file, look } = await shop.withLetter('returns', 'S-2', 'long.pdf', await longScan(30))
  await until('some pages are read', async () => ((await look()).waitsFor[0]?.pages?.read ?? 0) > 0, 60_000)
  expect((await shop.ask('POST', '/stops', { covers: 'run', id: run, form: 'end', reason: 'These are the wrong plans.' })).body).toMatchObject({ stop: { covers: 'run' } })
  await until('it is over', async () => (await look()).state === 'canceled', 20_000)
  expect((await look()).waitsFor).toEqual([])
  // the few pages that somebody had taken up are done, and then nobody goes on
  const read = async () => (await shop.program.runtime.store.inArea('finance', (tx) => countReadPages(tx, [file]))).get(file)?.filter(({ state }) => state === 'read').length ?? 0
  let [before, now] = [-1, await read()]
  while (before !== now) {
    await Bun.sleep(5_000)
    ;[before, now] = [now, await read()]
  }
  expect(now).toBeLessThanOrEqual(16)
})
