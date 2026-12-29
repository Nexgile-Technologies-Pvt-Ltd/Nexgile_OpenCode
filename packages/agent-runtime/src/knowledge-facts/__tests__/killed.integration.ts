/**
 * Documents are read for facts, and compared with their newer texts, while the programs that do it are killed at a random moment 50 times (KBS-9): each
 * fact is there once, none is missing, the numbers of the reading are right, and what a changed document does not say any more is gone.
 */
import { expect, test } from 'bun:test'
import { ADA, AREA, EDDIE, factsWorld, OLGA, RULES } from './world.ts'
import { KINDS } from './company.ts'

const DOCUMENTS = 300
const KILLS = 50
/** Two facts in each document, and in every tenth one the same supplier under another name. */
const text = (at: number, unit: string) => `# Unit ${unit}\n\nPart P-${at} is built into unit ${unit}.\n\nSupplier ${at % 10 === 0 ? 'Nordwerk GmbH' : 'Nordwerk'} delivers part P-${at}.`

test(`${DOCUMENTS} documents and ${KILLS} kills: no fact twice, and none lost`, async () => {
  const w = await factsWorld()
  const program = async () => {
    const one = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/facts-program.ts`], { env: { ...process.env, FACTS_PROGRAM: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, heldMs: 400 }) }, stdout: 'pipe', stderr: 'inherit' })
    await one.stdout.getReader().read()
    return one
  }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  try {
    const put = (from: number, to: number, unitOf: (at: number) => string) => w.bases.change(AREA, EDDIE, 'big', { put: Array.from({ length: to - from }, (_, at) => ({ key: `doc-${from + at}`, text: text(from + at, unitOf(from + at)) })) })
    await w.bases.make(AREA, ADA, { id: 'big', ...RULES })
    await put(0, DOCUMENTS, (at) => `U-${at}`)
    await w.read()
    await w.facts.setMap(AREA, OLGA, 'big', { kinds: KINDS.kinds, links: KINDS.links, trusted: ['hand'], version: 0 })
    const begin = () => w.facts.begin(AREA, EDDIE, 'big', { sources: null, names: null, again: false }, 50)
    await begin()

    const one = async <T>(rows: PromiseLike<unknown>) => ((await rows) as T[])[0]!
    /** Everything that is written down while it goes on. */
    const count = async () => (await one<{ n: number }>(w.sql`select (select coalesce(sum(parts_read), 0) from knowledge_fact_readings)::int + (select count(*)::int from knowledge_facts where state = 'gone') + (select count(*)::int from knowledge_fact_compared) as n`)).n
    /** So many documents have a newer text that has to be compared with the one before. */
    let newer = 0
    const isOver = async () => (await one<{ over: boolean }>(w.sql`select not exists (select 1 from knowledge_fact_readings where state = 'open') and (select count(*)::int from knowledge_fact_compared) = ${newer}::int as over`)).over
    const over = async () => {
      for (const until = performance.now() + 30_000; !(await isOver()) && performance.now() < until; ) await Bun.sleep(20)
      expect(await isOver()).toBe(true)
    }
    programs = await Promise.all([program(), program()])
    let all = await count()
    for (let kills = 0; kills < KILLS; kills++) {
      // in the middle of the way 100 documents say something else, and somebody has them read
      if (kills === KILLS / 2) {
        await over()
        await put(0, 100, (at) => `U-${at + 1000}`)
        await w.read()
        newer = 100
        all = await count()
        await begin()
      }
      // something is done before each kill, unless nothing is left: after four programs that die on the same text the next one goes on behind it, and that is
      // no loss (`MOST_TRIES`). Whoever takes over begins up to 0.8 seconds after the kill
      for (const until = performance.now() + 10_000; (await count()) < all + 3 && !(await isOver()) && performance.now() < until; ) await Bun.sleep(1)
      await Bun.sleep(Math.random() * 20)
      const killed = programs.shift()!
      killed.kill('SIGKILL')
      await killed.exited
      all = await count()
      programs.push(await program())
    }
    await over()

    const { counts, readings } = await w.facts.view(AREA, EDDIE, 'big')
    // first what was read: it says why facts are missing
    expect(readings.map(({ number, state, why, documents, documentsRead, parts, partsRead, found, approved, known, dropped, unread }) => ({ number, state, why, documents, documentsRead, parts, partsRead, found, approved, known, dropped, unread }))).toEqual([
      { number: 2, state: 'done', why: null, documents: 100, documentsRead: 100, parts: 100, partsRead: 100, found: 100, approved: 100, known: 100, dropped: 0, unread: 0 },
      { number: 1, state: 'done', why: null, documents: DOCUMENTS, documentsRead: DOCUMENTS, parts: DOCUMENTS, partsRead: DOCUMENTS, found: 2 * DOCUMENTS, approved: 2 * DOCUMENTS, known: 0, dropped: 0, unread: 0 },
    ])
    // of the new texts only the first of the two facts is new: who delivers the part is the same as before
    expect(counts).toMatchObject({ approved: 2 * DOCUMENTS, draft: 0, gone: 100, pairs: 1 })
    const rest = await one<object>(w.sql`
      select (select count(*)::int from (select f.from_id, f.link, f.to_id from knowledge_facts f join search_documents d on d.id = f.document_id and d.editions @> 2 group by 1, 2, 3 having count(*) > 1) x) as twice,
        (select count(*)::int from (select kind, md5(key) from knowledge_things group by 1, 2 having count(*) > 1) x) as names_twice,
        (select count(*)::int from knowledge_fact_readings where held_by is not null) as held,
        (select count(*)::int from area_events where type = 'base.facts_read') as events,
        (select bool_and(usd between 0 and most_usd) from knowledge_fact_readings) as within`)
    expect(rest).toEqual({ twice: 0, names_twice: 0, held: 0, events: 2, within: true })
  } finally {
    for (const one of programs) one.kill('SIGKILL')
    await w.drop()
  }
}, 110_000)
