/** A site with documents is read again and again while the programs that read it are killed 50 times at a random moment (KBS-8, #2001): each reading brings what is new with one version, nothing twice, and nobody reads what they may not. */
import { expect, test } from 'bun:test'
import { AREA, BASE, EDDIE, OLGA, SVEN, thereWorld } from './there-world.ts'

const KILLS = 50
const READINGS = 12
const HELD_MS = 300
const guide = (name: string, reading: number) => `# ${name}\n\nThe laptop of ${name}, as reading ${reading} has it.\n`

test(`${READINGS} readings and ${KILLS} kills: every change is there once, none is lost, and the rights are those of there`, async () => {
  const w = await thereWorld()
  const program = async () => {
    const one = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/there-program.ts`], {
      env: { ...process.env, READER: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, heldMs: HELD_MS, systems: `http://127.0.0.1:${w.docs.server.port}`, connections: [...w.connections] }) }, stdout: 'pipe', stderr: 'inherit',
    })
    await one.stdout.getReader().read()
    return one
  }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  try {
    const { sven, eddie, olga } = w.people
    const library = w.site().library('Documents')
    const expected = new Set<string>()
    const add = (name: string, reading: number) => (library.addFile(`Guides/${name}.md`, guide(name, reading)), expected.add(name))
    for (let n = 0; n < 40; n++) add(`Guide ${n}`, 1)
    library.permissions('Guides', [olga, eddie, sven].map((person) => ({ person, role: 'read' as const })))
    const { id } = await w.add('microsoft', ['IT Service', 'Documents'], { repeats: null })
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
    expect(await w.sees(SVEN)).toEqual([...expected].toSorted())
    const hidden = new Set<string>()
    for (let number = 2; number <= READINGS; number++) {
      library.change(`Guides/Guide ${number}.md`, guide(`Guide ${number}`, number))
      add(`New ${number}`, number)
      library.remove(`Guides/Guide ${number + 20}.md`)
      expected.delete(`Guide ${number + 20}`)
      // from now on only Olga reads this one
      library.permissions(`Guides/New ${number}.md`, [{ person: olga, role: 'read' }])
      hidden.add(`New ${number}`)
      await w.sources.read(AREA, EDDIE, BASE, id)
      await untilRead(number, number === READINGS ? KILLS - kills : 4)
      expect(await w.sees(OLGA)).toEqual([...expected].toSorted())
      expect(await w.sees(SVEN)).toEqual([...expected].filter((name) => !hidden.has(name)).toSorted())
    }
    expect(kills).toBe(KILLS)
    const versions = (await w.bases.versions(AREA, OLGA, BASE, { limit: 100 })).toReversed()
    expect(versions.map(({ number, added, changed, removed }) => [number, added, changed, removed])).toEqual([[1, 40, 0, 0], ...Array.from({ length: READINGS - 1 }, (_, at) => [at + 2, 1, 1, 1])])
    for (let number = 2; number <= READINGS; number++) expect((await w.ask(OLGA, `laptop "Guide ${number}"`)).parts.map(({ text }) => text).join()).toContain(`reading ${number}`)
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
