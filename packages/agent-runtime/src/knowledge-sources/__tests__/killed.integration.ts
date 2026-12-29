/** A site is read again and again while the programs that read it are killed 50 times at a random moment (KBS-6): each reading brings what is new with one version, and nothing twice. */
import { expect, test } from 'bun:test'
import { helpSite } from '../../../../../infra/dev/fake-website.ts'
import { AREA, BASE, EDDIE, OLGA, sourcesWorld } from './world.ts'

const KILLS = 50
const READINGS = 12
const HELD_MS = 300

test(`${READINGS} readings and ${KILLS} kills: every change of the site is there once, and none is lost`, async () => {
  const w = await sourcesWorld({ site: { pages: helpSite({ guides: 40, isOdd: false }) } })
  const program = async () => {
    const one = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/reader-program.ts`], { env: { ...process.env, READER: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, heldMs: HELD_MS }) }, stdout: 'pipe', stderr: 'inherit' })
    await one.stdout.getReader().read()
    return one
  }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  try {
    w.site.slowMs = 5
    const { id } = await w.add({ repeats: null })
    programs = await Promise.all([program(), program()])
    let kills = 0
    /** Kills one program after the other while the reading goes on, and lets it end after its share of them. */
    const untilRead = async (number: number, share: number) => {
      const isOver = async () => {
        const [row] = (await w.sql`select (select count(*)::int from knowledge_readings where number = ${number} and state = 'done') as read, (select count(*)::int from knowledge_changes where ended_at is null) as open`) as Array<{ read: number; open: number }>
        return row!.read === 1 && row!.open === 0
      }
      for (let own = 0; own < share; own++) {
        await Bun.sleep(Math.random() * 250)
        const killed = programs.shift()!
        killed.kill('SIGKILL')
        await killed.exited
        kills++
        programs.push(await program())
      }
      for (const until = performance.now() + 30_000; !(await isOver()) && performance.now() < until; ) await Bun.sleep(10)
      expect(await isOver()).toBe(true)
    }
    await untilRead(1, 6)
    const asked = Map.groupBy(w.site.log.filter(({ path }) => path !== '/robots.txt'), ({ path }) => path)
    // a page that was on its way when its program was killed comes once more, and no other one: a program has four of a site in its hands, two of them at the site
    expect([...asked.values()].reduce((sum, all) => sum + all.length - 1, 0)).toBeLessThanOrEqual(6 * 4)
    const count = (await w.documents()).length
    expect(count).toBe(47)
    for (let number = 2; number <= READINGS; number++) {
      w.site.pages.set(`/guides/${number}/`, { title: `Guide ${number}`, main: `<h1>Guide ${number}</h1><p>This is the text of the reading ${number}.</p>` })
      w.site.pages.set(`/new-${number}`, { title: `New ${number}`, main: `<h1>New ${number}</h1><p>It came with the reading ${number}.</p>` })
      w.site.pages.get('/')!.main += `<a href="/new-${number}">New ${number}</a>`
      await w.sources.read(AREA, EDDIE, BASE, id)
      await untilRead(number, number === READINGS ? KILLS - kills : 4)
    }
    expect(kills).toBe(KILLS)
    const versions = (await w.bases.versions(AREA, OLGA, BASE, { limit: 100 })).toReversed()
    expect(versions.map(({ number, added, changed, removed }) => [number, added, changed, removed])).toEqual([[1, count, 0, 0], ...Array.from({ length: READINGS - 1 }, (_, at) => [at + 2, 1, 2, 0])])
    for (let number = 2; number <= READINGS; number++) expect((await w.bases.document(AREA, OLGA, BASE, `${w.origin}/guides/${number}/`)).texts!.map(({ text }) => text).join()).toContain(`reading ${number}`)
    expect((await w.sources.readings(AREA, OLGA, BASE, id)).map(({ number, state, change }) => [number, state, change])).toEqual(Array.from({ length: READINGS }, (_, at) => [READINGS - at, 'done', READINGS - at]))
    expect((await w.record()).filter(({ type }) => type === 'base.source_read')).toHaveLength(READINGS)
    // every file that is there belongs to a document of a version
    const [files] = (await w.sql`select (select count(*)::int from files where state <> 'gone' and base_id is not null) as own, (select count(distinct about->>'file')::int from search_documents) as documents`) as Array<{ own: number; documents: number }>
    expect(files!.own).toBe(files!.documents)
  } finally {
    for (const one of programs) one.kill('SIGKILL')
    await w.drop()
  }
}, 110_000)
