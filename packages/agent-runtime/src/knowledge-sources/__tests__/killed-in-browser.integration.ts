/**
 * The same as `killed.integration.ts` for a site that needs its scripts (KNW-3, #2157): the programs that read it in browsers are killed at a random moment, each
 * with its browsers. `KILLS=50` is the number of the evaluation; every kill costs a new program and a new browser, so the usual run has fewer of them.
 */
import { expect, test } from 'bun:test'
import { drawnArticle, drawnSite, wordsOfArticle } from '../../../../../infra/dev/fake-drawn-site.ts'
import { serveBoxes } from '../../box/index.ts'
import { ownBrowser, ownReaders } from '../../box/testing/index.ts'
import type { BoxState } from '../../contracts/index.ts'
import { AREA, BASE, EDDIE, OLGA, sourcesWorld } from './world.ts'

const KILLS = Number(process.env.KILLS ?? 10)
const READINGS = 5
const KEY = 'made-up-key-of-a-test-0123456789abcdef'
const LIMITS = { seconds: 60, memory: 5e8, processes: 64, disk: 1e8, output: 1e6, files: 20 }
const STATE: BoxState = { way: 'gvisor', why: null, limits: LIMITS, atWork: 0, most: 2, waiting: 0, startMs: 1, trials: [], triedAt: null }
const nothing = { state: STATE, run: async () => ({ kind: 'refused' as const, code: 'no_box' as const, message: 'Only pages.' }), stop: async () => {} }

test.skipIf(ownBrowser() === null)(`${READINGS} readings in browsers and ${KILLS} kills: every change of the site is there once, and none is lost`, async () => {
  const w = await sourcesWorld({ site: { pages: drawnSite(), robots: null }, browsers: { readers: { open: async () => ({ kind: 'refused', code: 'no_box', message: 'Only the programs read here.' }), ask: async () => ({ kind: 'gone', why: '' }), close: async () => {} }, missing: async () => null } })
  /** With a service of its own, so that nothing of it is left when it is killed. */
  const program = async () => {
    const service = serveBoxes({ keeper: nothing, readers: { keeper: ownReaders().keeper, boxes: nothing }, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => console.error(error) })
    const one = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/reader-program.ts`], { env: { ...process.env, READER: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, heldMs: 500, boxes: { address: service.url, key: KEY } }) }, stdout: 'pipe', stderr: 'inherit' })
    await one.stdout.getReader().read()
    return { async kill() {
      one.kill('SIGKILL')
      await one.exited
      await service.stop()
    } }
  }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  try {
    const articles = [3, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]
    const { id } = await w.add({ start: [`${w.origin}/app/faq`, `${w.origin}/app/faq/3`], take: ['/app/faq', '/app/faq/3', '/app/faq/1*'], leave: ['/app/faq/1'], read: 'auto', repeats: null })
    programs = await Promise.all([program(), program()])
    let kills = 0
    const isOver = async (number: number) => {
      const [row] = (await w.sql`select (select count(*)::int from knowledge_readings where number = ${number} and state = 'done') as read, (select count(*)::int from knowledge_changes where ended_at is null) as open`) as Array<{ read: number; open: number }>
      return row!.read === 1 && row!.open === 0
    }
    const untilRead = async (number: number, share: number) => {
      for (let own = 0; own < share && !(await isOver(number)); own++) {
        // a page takes about a second, so now and then one is read between two of them
        await Bun.sleep(Math.random() * 2_500)
        await programs.shift()!.kill()
        kills++
        programs.push(await program())
      }
      for (const until = performance.now() + 60_000; !(await isOver(number)) && performance.now() < until; ) await Bun.sleep(20)
      expect(await isOver(number)).toBe(true)
    }
    const share = Math.ceil(KILLS / READINGS)
    await untilRead(1, share)
    expect(await w.documents()).toEqual(['/app/faq', ...articles.map((n) => `/app/faq/${n}`)].toSorted())
    for (let number = 2; number <= READINGS; number++) {
      w.site.pages.set(`/api/faq/1${number}`, { type: 'application/json', raw: JSON.stringify({ ...drawnArticle(10 + number), text: `The text of the reading ${number} says that this lamp is sold no more, and which one comes after it.` }), hasTag: false })
      await w.sources.read(AREA, EDDIE, BASE, id)
      await untilRead(number, number === READINGS ? Math.max(0, KILLS - kills) : share)
    }
    console.log(`${kills} kills`)
    const versions = (await w.bases.versions(AREA, OLGA, BASE, { limit: 100 })).toReversed()
    expect(versions.map(({ number, added, changed, removed }) => [number, added, changed, removed])).toEqual([[1, 12, 0, 0], ...Array.from({ length: READINGS - 1 }, (_, at) => [at + 2, 0, 1, 0])])
    const textOf = async (n: number) => (await w.bases.document(AREA, OLGA, BASE, `${w.origin}/app/faq/${n}`)).texts!.map(({ place, text }) => `${place} ${text}`).join('\n')
    for (let number = 2; number <= READINGS; number++) expect(await textOf(10 + number)).toContain(`reading ${number}`)
    for (const word of wordsOfArticle(drawnArticle(18)).match(/[\p{L}\p{N}]+/gu)!) expect(await textOf(18)).toContain(word)
    expect((await w.sources.readings(AREA, OLGA, BASE, id)).map(({ number, state, change }) => [number, state, change])).toEqual(Array.from({ length: READINGS }, (_, at) => [READINGS - at, 'done', READINGS - at]))
    expect((await w.record()).filter(({ type }) => type === 'base.source_read')).toHaveLength(READINGS)
  } finally {
    await Promise.all(programs.map((one) => one.kill()))
    await w.drop()
  }
}, 600_000)
