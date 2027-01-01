/**
 * Two copies of the program hear notices of a made-up SharePoint and a made-up Google Drive and read what is new, while one of them after the other is killed 50 times at a random moment
 * (KNW-7, #2161). Nothing that was changed is lost or comes in twice, and each system has one subscription of ours at the end.
 */
import { expect, test } from 'bun:test'
import { AREA, BASE, HOUR, OLGA, thereWorld } from './there-world.ts'
import type { NewsProgram } from './news-program.ts'

const KILLS = 50
/** An hour is there in 30 seconds. */
const SPEED = 120
const guide = (name: string, version: number) => `# ${name}\n\nThe laptop of ${name}, version ${version}.\n`

test(`${KILLS} kills while notices come and get lost: every change is there once, and nothing is asked for twice`, async () => {
  const w = await thereWorld({ news: true })
  const [at, from] = [Date.now(), w.clock.now().getTime()]
  let ahead = 0
  // the systems and the test have the time of the programs
  const ticking = setInterval(() => {
    const more = (Date.now() - at) * (SPEED - 1) - ahead
    ahead += more
    w.later(more)
  }, 5)
  const start = async () => {
    const given: NewsProgram = { url: w.t.ownerUrl, folder: w.t.folder, systems: `http://127.0.0.1:${w.docs.server.port}`, connections: [...w.connections], time: { at, from, speed: SPEED } }
    const one = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/news-program.ts`], { env: { ...process.env, READER: JSON.stringify(given) }, stdout: 'pipe', stderr: 'inherit' })
    const { value } = await one.stdout.getReader().read()
    return { one, port: Number(new TextDecoder().decode(value).trim()) }
  }
  let programs: Array<Awaited<ReturnType<typeof start>>> = []
  const posts = [w.docs.graph.notices.post, w.docs.google.notices.post]
  try {
    const site = w.site()
    const library = site.library('Documents')
    site.siteGroup('IT Service Visitors', [w.people.sven, w.people.olga])
    const { drive, users } = w.drive()
    drive.member(users.olga!, 'reader')
    const versions = { there: new Map<string, number>(), drive: new Map<string, number>() }
    const places: Record<keyof typeof versions, { addFile(path: string, text: string): unknown; change(path: string, text: string): void; remove(path: string): void }> = { there: library, drive }
    const change = (place: keyof typeof versions, name: string) => {
      const [all, on] = [versions[place], places[place]]
      const version = (all.get(name) ?? 0) + 1
      if (version === 1) on.addFile(`${name}.md`, guide(name, 1))
      else on.change(`${name}.md`, guide(name, version))
      all.set(name, version)
    }
    for (let i = 0; i < 12; i++) for (const place of ['there', 'drive'] as const) change(place, `${place === 'there' ? 'Guide' : 'Paper'} ${i}`)
    await w.add('microsoft', ['IT Service', 'Documents'])
    await w.add('google', ['Laptops'])
    programs = await Promise.all([start(), start()])
    // a notice goes to one of the copies, as with a machine in front that shares the work, and gets lost when that one was killed a moment ago
    let turn = 0
    for (const post of posts)
      post.arrives = async ({ url, headers, body }) => {
        const { port } = programs[turn++ % programs.length] ?? {}
        if (port === undefined) return null
        const { pathname, search } = new URL(url)
        const answer = await fetch(`http://127.0.0.1:${port}${pathname}${search}`, { method: 'POST', headers, body, signal: AbortSignal.timeout(2_000) }).catch(() => null)
        return answer && { status: answer.status, type: answer.headers.get('content-type') ?? '', body: await answer.text() }
      }
    let isEnough = false
    let changes = 0
    const editing = (async () => {
      while (!isEnough) {
        await Bun.sleep(40 + Math.random() * 160)
        const place = Math.random() < 0.5 ? 'there' : 'drive'
        const [all, dice] = [versions[place], Math.random()]
        const name = [...all.keys()][Math.floor(Math.random() * all.size)]!
        if (dice < 0.2) change(place, `New ${changes}`)
        else if (dice < 0.35 && all.size > 6) {
          places[place].remove(`${name}.md`)
          all.delete(name)
        } else change(place, name)
        changes++
        // the systems send again what nobody has taken, and not at once
        if (dice > 0.8) for (const post of posts) post.again()
      }
    })()
    let kills = 0
    for (; kills < KILLS; kills++) {
      await Bun.sleep(Math.random() * 400)
      const killed = programs.shift()!
      killed.one.kill('SIGKILL')
      await killed.one.exited
      programs.push(await start())
    }
    isEnough = true
    await editing
    // what no notice has told is there after the next hour
    const isThere = async () => {
      const shown = (await w.sql`
        select d.title, d.id::text as id from search_documents d where d.area_id = ${AREA} and d.editions @> (select b.latest from knowledge_bases b where b.area_id = ${AREA} and b.id = ${BASE})::int`) as Array<{ title: string; id: string }>
      const [open] = (await w.sql`select (select count(*)::int from knowledge_readings where state = 'open') + (select count(*)::int from knowledge_changes where ended_at is null) as count`) as Array<{ count: number }>
      const expected = [...versions.there.keys(), ...versions.drive.keys()].toSorted()
      return open!.count === 0 && JSON.stringify(shown.map(({ title }) => title).toSorted()) === JSON.stringify(expected)
    }
    const textsAreRight = async () => {
      const wrong: string[] = []
      for (const all of Object.values(versions)) for (const [name, version] of all) {
        const found = (await w.ask(OLGA, `laptop "${name}"`)).parts.filter(({ document }) => document.title === name).map(({ text }) => text).join()
        if (!found.includes(`version ${version}.`)) wrong.push(`${name}: ${version}`)
      }
      return wrong
    }
    const until = Date.now() + (2 * HOUR) / SPEED + 5_000
    let wrong = ['nobody has looked']
    while (Date.now() < until && wrong.length > 0) {
      await Bun.sleep(500)
      if (await isThere()) wrong = await textsAreRight()
    }
    expect(wrong).toEqual([])
    // the hourly reading can be under way at any moment
    for (const end = Date.now() + 10_000; Date.now() < end && !(await isThere()); ) await Bun.sleep(20)
    expect(await isThere()).toBe(true)
    expect(changes).toBeGreaterThan(100)
    // no change has brought a text that was there already
    const [twice] = (await w.sql`select coalesce(sum(same), 0)::int as same, count(*)::int as changes from knowledge_changes`) as Array<{ same: number; changes: number }>
    expect(twice!.same).toBe(0)
    // every file belongs to a document of a version
    const [files] = (await w.sql`select (select count(*)::int from files where state <> 'gone' and base_id is not null) as own, (select count(distinct about->>'file')::int from search_documents) as documents`) as Array<{ own: number; documents: number }>
    expect(files!.own).toBe(files!.documents)
    // each reading and each change of a version stands once in the record
    const record = await w.record()
    const read = record.filter(({ type }) => type === 'base.source_read').map(({ details }) => `${(details as { source: string }).source} ${(details as { reading: number }).reading}`)
    expect(new Set(read).size).toBe(read.length)
    // some hours later there is one subscription at each system, and nothing that nobody ends
    for (const end = Date.now() + (3 * HOUR) / SPEED; Date.now() < end && w.docs.graph.notices.all().length + w.docs.google.notices.all().length !== 2; ) await Bun.sleep(250)
    expect(w.docs.graph.notices.all()).toHaveLength(1)
    expect(w.docs.google.notices.all()).toHaveLength(1)
    const [left] = (await w.sql`select count(*)::int as channels from knowledge_source_channels`) as Array<{ channels: number }>
    expect(left!.channels).toBe(2)
    console.log(`${kills} kills, ${changes} changes, ${twice!.changes} changes of the base, ${read.length} readings that found something`)
  } finally {
    clearInterval(ticking)
    for (const { one } of programs) one.kill('SIGKILL')
    await w.drop()
  }
}, 280_000)
