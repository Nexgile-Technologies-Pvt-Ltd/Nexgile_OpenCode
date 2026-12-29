/**
 * A base of 200 documents gets shorter parts, while the program that reads them again is killed at a random moment 50 times (KBS-4): the new version
 * comes once, with every document in its new parts, and at every moment before that the old one answers whole.
 */
import { expect, test } from 'bun:test'
import { ADA, AREA, basesWorld, EDDIE, RULES } from './world.ts'

const DOCUMENTS = 200
const KILLS = 50

test('200 documents and 50 kills: the new index is whole, and the old one answers until then', async () => {
  const w = await basesWorld()
  const program = async () => {
    const one = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/keeper-program.ts`], { env: { ...process.env, KEEPER: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, heldMs: 400 }) }, stdout: 'pipe', stderr: 'inherit' })
    // so that it works already when it is killed
    await one.stdout.getReader().read()
    return one
  }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  try {
    await w.bases.make(AREA, ADA, { id: 'rules', ...RULES })
    /** A word that stands in one document alone, and that no other one begins like. */
    const word = (at: number) => `${'bcdfghjklmnpqrs'[Math.floor(at / 15)]}${'aeiouaeiouaeiou'[at % 15]}${'bcdfghjklmnpqrs'[at % 15]}elon`
    const text = (at: number) => `# Rule ${at}\n\n${Array.from({ length: 6 }, (_, part) => `Part ${part} of the rule ${word(at)} says something about a lantern that is long enough for a part of its own, and that nobody has to read twice.`).join('\n\n')}`
    await w.bases.change(AREA, EDDIE, 'rules', { put: Array.from({ length: DOCUMENTS }, (_, at) => ({ key: `doc-${at}`, text: text(at) })) })
    await w.read()
    expect(await w.bases.get(AREA, ADA, 'rules')).toMatchObject({ latest: 1, documents: DOCUMENTS })
    await w.searching.set(AREA, EDDIE, 'rules', { length: 200, shared: 40 })

    const read = async () => ((await w.sql`select count(*)::int as n from knowledge_rereads where document_id is not null`)[0] as { n: number }).n
    const isOpen = async () => (await w.searching.get(AREA, EDDIE, 'rules')).rebuild !== null
    /** What somebody finds in this moment: in one version, and all of the document that they ask for. */
    const look = async (at: number) => {
      const { version, parts } = await w.searching.search(AREA, EDDIE, 'rules', { question: word(at), by: 'words', limit: 50 })
      const { cut } = (await w.sql`select cut from search_documents where id = ${parts[0]?.document.id ?? null}`)[0] as { cut: string }
      expect({ version, names: [...new Set(parts.map(({ document }) => document.name))], cut }).toEqual({ version, names: [`doc-${at}`], cut: version === 1 ? '1600/0' : '200/40' })
    }
    programs = await Promise.all([program(), program()])
    let kills = 0
    for (; kills < KILLS; kills++) {
      // so that something is left for each kill
      for (const until = performance.now() + 5_000; (await isOpen()) && (await read()) < (kills * DOCUMENTS) / KILLS && performance.now() < until; ) await Bun.sleep(2)
      await Bun.sleep(Math.random() * 30)
      const killed = programs.shift()!
      killed.kill('SIGKILL')
      await killed.exited
      programs.push(await program())
      await look((kills * 37) % DOCUMENTS)
    }
    for (const until = performance.now() + 30_000; (await isOpen()) && performance.now() < until; ) await Bun.sleep(50)

    expect(await w.searching.get(AREA, EDDIE, 'rules')).toMatchObject({ rebuild: null, settings: { length: 200, shared: 40 } })
    expect((await w.bases.versions(AREA, EDDIE, 'rules')).map(({ number, what, documents }) => [number, what, documents])).toEqual([[2, 'settings', DOCUMENTS], [1, 'change', DOCUMENTS]])
    for (const at of [0, 99, DOCUMENTS - 1]) await look(at)
    // every document is there twice: as it was, for the version before, and in its new parts. Nothing lies outside of a version, and nobody waits for anything
    const [rest] = (await w.sql`
      select (select count(*)::int from search_documents where isempty(editions)) as outside, (select count(*)::int from search_documents where editions @> 1) as old, (select count(*)::int from search_documents where editions @> 2) as new,
        (select count(*)::int from search_documents where editions @> 2 and cut = '200/40') as cut, (select count(*)::int from search_documents) as documents, (select count(distinct name)::int from search_documents where editions @> 2) as names,
        (select count(*)::int from knowledge_rereads) + (select count(*)::int from knowledge_rebuilds) as waiting, (select count(*)::int from area_events where type = 'base.version') as events`) as unknown[]
    expect(rest).toEqual({ outside: 0, old: DOCUMENTS, new: DOCUMENTS, cut: DOCUMENTS, documents: 2 * DOCUMENTS, names: DOCUMENTS, waiting: 0, events: 2 })
  } finally {
    for (const one of programs) one.kill('SIGKILL')
    await w.drop()
  }
}, 110_000)

test('documents of an older version of the program, and 30 kills: each is read again, and the next version has those that came out in another way, once', async () => {
  const [documents, kills] = [120, 30]
  const w = await basesWorld()
  const program = async () => {
    const one = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/keeper-program.ts`], { env: { ...process.env, KEEPER: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, heldMs: 400 }) }, stdout: 'pipe', stderr: 'inherit' })
    await one.stdout.getReader().read()
    return one
  }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  try {
    await w.bases.make(AREA, ADA, { id: 'rules', ...RULES })
    await w.bases.change(AREA, EDDIE, 'rules', { put: Array.from({ length: documents }, (_, at) => ({ key: `doc-${at}`, text: `# Rule ${at}\n\nRule number ${at} says something about a lantern.` })) })
    await w.read()
    // of every second one, the older version had made other parts
    await w.sql`update search_documents set reading = 1, digest = case when substr(name, 5)::int % 2 = 0 then 'older ' || name else digest end`
    expect((await w.searching.readAgain(AREA, EDDIE, 'rules')).rebuild).toMatchObject({ documents, read: 0 })

    const settings = () => w.searching.get(AREA, EDDIE, 'rules')
    programs = await Promise.all([program(), program()])
    for (let killed = 0; killed < kills; killed++) {
      for (const until = performance.now() + 5_000; performance.now() < until; await Bun.sleep(2)) {
        const { rebuild } = await settings()
        if (rebuild === null || rebuild.read >= (killed * documents) / kills) break
      }
      await Bun.sleep(Math.random() * 30)
      const one = programs.shift()!
      one.kill('SIGKILL')
      await one.exited
      programs.push(await program())
      const { version, parts } = await w.searching.search(AREA, EDDIE, 'rules', { question: `rule number ${killed * 3}`, by: 'words', limit: 50 })
      expect({ version: [1, 2].includes(version), once: parts.filter(({ document }) => document.name === `doc-${killed * 3}`).length }).toEqual({ version: true, once: 1 })
    }
    for (const until = performance.now() + 30_000; (await settings()).rebuild !== null && performance.now() < until; ) await Bun.sleep(50)

    expect(await settings()).toMatchObject({ version: 2, rebuild: null, readBefore: 0 })
    expect((await w.bases.versions(AREA, EDDIE, 'rules')).map(({ number, what, documents, changed }) => [number, what, documents, changed])).toEqual([[2, 'read_again', documents, documents / 2], [1, 'change', documents, 0]])
    const [rest] = (await w.sql`
      select (select count(*)::int from search_documents where isempty(editions)) as outside, (select count(*)::int from search_documents) as documents, (select count(*)::int from search_documents where editions @> 2) as new,
        (select count(*)::int from search_documents where editions @> 2 and editions @> 1) as stayed, (select count(*)::int from search_documents where editions @> 2 and reading = 1) as older,
        (select count(*)::int from knowledge_rereads) + (select count(*)::int from knowledge_rebuilds) as waiting`) as unknown[]
    expect(rest).toEqual({ outside: 0, documents: documents * 1.5, new: documents, stayed: documents / 2, older: 0, waiting: 0 })
  } finally {
    for (const one of programs) one.kill('SIGKILL')
    await w.drop()
  }
}, 110_000)
