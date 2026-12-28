/** 500 documents in 25 changes, while the program that reads them is killed again and again at a random moment: each is there once, and no version has half of a change (KBS-2). */
import { expect, test } from 'bun:test'
import { ADA, AREA, basesWorld, EDDIE, RULES } from './world.ts'

const CHANGES = 25
const EACH = 20
const KILLS = 50
const HELD_MS = 400

test('500 documents and 50 kills: none is lost, none comes twice, and every version is whole', async () => {
  const w = await basesWorld()
  const program = async () => {
    const one = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/keeper-program.ts`], { env: { ...process.env, KEEPER: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, heldMs: HELD_MS }) }, stdout: 'pipe', stderr: 'inherit' })
    // so that it works already when it is killed
    await one.stdout.getReader().read()
    return one
  }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  try {
    await w.bases.make(AREA, ADA, { id: 'rules', ...RULES })
    const name = (change: number, at: number) => `doc-${String(change).padStart(2, '0')}-${String(at).padStart(2, '0')}`
    for (let change = 0; change < CHANGES; change++) {
      // each brings its own ones, and one that all of them change
      const put = Array.from({ length: EACH - 1 }, (_, at) => ({ key: name(change, at), text: `# Rule\n\nNumber ${change} ${at} of the rules.` }))
      await w.bases.change(AREA, EDDIE, 'rules', { put: [...put, { key: 'shared', text: `The change ${change} was here.` }] })
    }
    const read = async () => ((await w.sql`select count(*)::int as n from search_documents where area_id = ${AREA}`)[0] as { n: number }).n
    programs = await Promise.all([program(), program()])
    for (let kills = 0; kills < KILLS; kills++) {
      // so that something is left for each kill
      for (const until = performance.now() + 5_000; (await read()) < (kills * CHANGES * EACH) / KILLS && performance.now() < until; ) await Bun.sleep(2)
      await Bun.sleep(Math.random() * 30)
      const killed = programs.shift()!
      killed.kill('SIGKILL')
      await killed.exited
      programs.push(await program())
    }
    for (const until = performance.now() + 30_000; (await w.bases.get(AREA, ADA, 'rules')).openChanges > 0 && performance.now() < until; ) await Bun.sleep(50)
    expect(await w.bases.get(AREA, ADA, 'rules')).toMatchObject({ state: 'ready', latest: CHANGES, inUse: CHANGES, documents: CHANGES * (EACH - 1) + 1, openChanges: 0, waiting: 0, unreadable: 0 })
    const versions = (await w.bases.versions(AREA, EDDIE, 'rules', { limit: 100 })).toReversed()
    expect(versions.map(({ number, added, changed, removed, documents }) => [number, added, changed, removed, documents])).toEqual(
      Array.from({ length: CHANGES }, (_, at) => [at + 1, at === 0 ? EACH : EACH - 1, at === 0 ? 0 : 1, 0, (at + 1) * (EACH - 1) + 1]),
    )
    for (const number of [1, 7, CHANGES]) {
      const shared = await w.bases.document(AREA, EDDIE, 'rules', 'shared', number)
      expect(shared.texts?.map(({ text }) => text)).toEqual([`The change ${number - 1} was here.`])
    }
    // nothing lies about: no document outside of a version, no file that belongs to nobody, one event for each version
    const [rest] = (await w.sql`
      select (select count(*)::int from search_documents where isempty(editions)) as outside, (select count(*)::int from search_documents) as documents, (select count(*)::int from knowledge_items) as items,
        (select count(*)::int from files where state = 'ready') as files, (select count(*)::int from area_events where type = 'base.version') as events`) as unknown[]
    expect(rest).toEqual({ outside: 0, documents: CHANGES * EACH, items: 0, files: CHANGES * EACH, events: CHANGES })
  } finally {
    for (const one of programs) one.kill('SIGKILL')
    await w.drop()
  }
}, 110_000)
