/** What the program does by itself with sources from document systems (KBS-8, #2001): it asks for rights again beside the readings, several programs share the work, and a database that breaks off costs nothing. */
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { FROM_SYSTEM } from '../../store/index.ts'
import { SYSTEM_NAMES } from '../document-system.ts'
import { ADA, AREA, BASE, DAY, EDDIE, HOUR, type Library, OLGA, type Site, SVEN, type ThereWorld, thereWorld } from './there-world.ts'

setDefaultTimeout(60_000)
let w: ThereWorld
let site: Site
let docs: Library
beforeEach(async () => {
  w = await thereWorld()
  site = w.site()
  docs = site.library('Documents')
  site.siteGroup('IT Service Visitors', [w.people.sven, w.people.olga])
})
afterEach(() => w?.drop())

const signal = () => new AbortController().signal
const guide = (about: string) => `# ${about}\n\nHow somebody sets up a laptop: ${about}.\n`
const add = async (count: number, more: object = {}) => {
  for (let n = 0; n < count; n++) docs.addFile(`Guides/G${n}.md`, guide(`number ${n}`))
  const source = await w.add('microsoft', ['IT Service', 'Documents', 'Guides'], more)
  await w.round()
  return source
}
const downloads = () => w.docs.server.seen.filter(({ path }) => /download\.aspx/.test(path)).length

test('who may read a document is asked for again beside the readings, also of a source that nobody reads by itself', async () => {
  await add(3, { repeats: null })
  docs.permissions('Guides/G1.md', [{ person: w.people.olga, role: 'read' }])
  docs.permissions('Guides/G2.md', [{ person: w.people.eddie, role: 'read' }])
  // nothing is old yet
  expect(await w.reads.renewRights(AREA, signal())).toBe(0)
  w.later(17 * HOUR)
  expect(await w.reads.renewRights(AREA, signal())).toBe(0)
  w.later(1.1 * HOUR)
  expect(await w.reads.renewRights(AREA, signal())).toBe(3)
  // the source has its turn: nobody asks for it again right away, and not another program either
  expect(await Promise.all([w.reads.renewRights(AREA, signal()), w.reader().renewRights(AREA, signal())])).toEqual([null, null])
  w.docs.server.forget()
  // whoever got a right there finds it without a question to Microsoft, and whoever lost one finds nothing
  expect([await w.finds(EDDIE, 'laptop'), await w.finds(SVEN, 'laptop'), await w.finds(OLGA, 'laptop')]).toEqual([['G2'], ['G0'], ['G0', 'G1']])
  expect([w.docs.server.requests, downloads()]).toEqual([0, 0])
})

test('while the system does not answer, the rights stay old, and somebody asks again later', async () => {
  await add(3, { repeats: null })
  w.later(19 * HOUR)
  const stop = w.docs.server.fail({ times: Infinity }, { kind: 'status', status: 503, retryAfter: 7200 })
  expect(await w.reads.renewRights(AREA, signal()).catch(() => 'failed')).toBeOneOf([0, 'failed'])
  expect(await w.reads.renewRights(AREA, signal())).toBeNull()
  stop()
  // it is asked no earlier than it has said
  w.later(HOUR)
  const early = await w.reads.renewRights(AREA, signal())
  w.later(1.1 * HOUR)
  expect((early ?? 0) + ((await w.reads.renewRights(AREA, signal())) ?? 0)).toBe(3)
})

test('a paused source rests, and its documents close an hour after somebody has last asked', async () => {
  const { id } = await add(2)
  await w.sources.pause(AREA, EDDIE, BASE, id, true)
  w.later(19 * HOUR)
  w.docs.server.forget()
  expect(await w.reads.renewRights(AREA, signal())).toBeNull()
  await w.round()
  expect(w.docs.server.requests).toBe(0)
  // a question asks for it all the same: whoever may read it there gets it here
  expect(await w.finds(SVEN, 'laptop')).toEqual(['G0', 'G1'])
})

test('two programs share the readings: nothing is read twice, and nothing is left', async () => {
  const names = ['One', 'Two', 'Three', 'Four']
  for (const name of names) for (let n = 0; n < 12; n++) docs.addFile(`${name}/${name}${n}.md`, guide(`${name} ${n}`))
  for (const name of names) await w.add('microsoft', ['IT Service', 'Documents', name])
  const programs = [w.reader(), w.reader(), w.reader()]
  await Promise.all(programs.map((one) => one.round(AREA, signal())))
  expect(downloads()).toBe(48)
  await w.read()
  expect(await w.sees(SVEN)).toHaveLength(48)
  const readings = (await w.sql`select state, count(*)::int as n from knowledge_readings group by state`) as Array<{ state: string; n: number }>
  expect(readings.map(({ state, n }) => [state, n])).toEqual([['done', 4]])
  // and the next ones too
  docs.change('Two/Two3.md', guide('anew'))
  w.later(HOUR + 1000)
  await Promise.all(programs.map((one) => one.round(AREA, signal())))
  expect(downloads()).toBe(49)
})

test('the database breaks off in the middle: the reading goes on where it was', async () => {
  for (let n = 0; n < 40; n++) docs.addFile(`Guides/G${n}.md`, guide(`number ${n}`))
  const source = await w.add('microsoft', ['IT Service', 'Documents', 'Guides'])
  const [{ login }] = (await w.sql`select usename as login from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() limit 1`) as [{ login: string }]
  const broken: string[] = []
  for (let round = 0; round < 12; round++) {
    let isOver = false
    const reading = w.reader().round(AREA, signal()).then(() => null, (error: unknown) => (error as Error).name).finally(() => (isOver = true))
    // again and again while it reads: a single break can fall between two questions, and nobody notices it
    if (round < 5) for (let wait = 40 + 60 * round; !isOver; wait = 150) {
      await Bun.sleep(wait)
      await w.sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and usename = ${login} and pid <> pg_backend_pid()`.catch(() => {})
    }
    broken.push((await reading) ?? '')
    // what the program had held is free after a minute
    w.later(61_000)
  }
  expect(broken).toContain('StoreError')
  // a line that was broken is found out with the next question over it, so the program asks once more, as it does by itself every few seconds
  for (let left = 20; left > 0; left--) if (await w.read().then(() => true, () => false)) break
  expect((await w.source(source.id)).last).toMatchObject({ state: 'done' })
  expect(await w.sees(SVEN)).toHaveLength(40)
  // each file that was kept was read once: only what was under way when the line broke was read again
  expect(downloads()).toBeLessThanOrEqual(40 + 5 * 8)
})

test('the connection leads to another system now: nothing is read, and nothing is taken for gone', async () => {
  const source = await add(2)
  w.drive()
  w.connections.set('microsoft', w.connections.get('google')!)
  w.docs.server.forget()
  await w.sources.read(AREA, EDDIE, BASE, source.id)
  await w.round()
  expect(await w.source(source.id)).toMatchObject({ documents: 2, last: { state: 'failed', why: 'connection' } })
  expect(downloads()).toBe(0)
  w.later(HOUR + 1000)
  expect(await w.ask(SVEN, 'laptop')).toMatchObject({ parts: [], notAsked: ['IT Service / Guides'] })
  // the places to choose from are those of the system to which it leads now
  expect((await w.sources.places(AREA, ADA, BASE, { connection: 'microsoft' })).places.map(({ kind }) => kind)).toEqual(['drive'])
  // it is taken away altogether
  w.connections.delete('microsoft')
  await w.sources.read(AREA, EDDIE, BASE, source.id)
  await w.round()
  expect(await w.source(source.id)).toMatchObject({ documents: 2, last: { state: 'failed' } })
})

test('a day later all of it is still true', async () => {
  const { id } = await add(3)
  for (let day = 0; day < 3; day++) {
    w.later(DAY)
    await w.round()
    while ((await w.reads.renewRights(AREA, signal())) !== null);
  }
  expect([await w.finds(SVEN, 'laptop'), await w.finds(EDDIE, 'laptop'), downloads()]).toEqual([['G0', 'G1', 'G2'], [], 3])
  expect((await w.source(id)).failures).toBe(0)
})

test('the name of a document says from which system it comes, for each system that there is', () => {
  expect(SYSTEM_NAMES.filter((name) => !FROM_SYSTEM.test(`${name}:a`))).toEqual([])
  expect(['https://acme.test/a', 'sharepoints:a', 'handbook/sharepoint:a'].filter((name) => FROM_SYSTEM.test(name))).toEqual([])
})
