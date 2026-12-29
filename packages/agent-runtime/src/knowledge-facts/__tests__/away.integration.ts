/**
 * PostgreSQL goes away in the middle of a reading and comes back (KBS-9): the program that reads goes on by itself, no fact is lost and none is there twice. `AWAY_MS` makes it
 * longer than the three seconds of every day.
 */
import { SQL } from 'bun'
import { expect, test } from 'bun:test'
import { KINDS } from './company.ts'
import { ADA, AREA, EDDIE, factsWorld, OLGA, RULES } from './world.ts'

const DOCUMENTS = 200
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)

test(`PostgreSQL is away for ${AWAY_MS / 1000} seconds while ${DOCUMENTS} documents are read`, async () => {
  const w = await factsWorld()
  const url = new URL(w.t.ownerUrl)
  const name = url.pathname.slice(1)
  const program = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/facts-program.ts`], { env: { ...process.env, FACTS_PROGRAM: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, heldMs: 2_000 }) }, stdout: 'pipe', stderr: 'pipe' })
  const outside = new SQL(Object.assign(new URL(url), { pathname: '/postgres' }).href, { max: 1 })
  try {
    await w.bases.make(AREA, ADA, { id: 'big', ...RULES })
    await w.bases.change(AREA, EDDIE, 'big', { put: Array.from({ length: DOCUMENTS }, (_, at) => ({ key: `doc-${at}`, text: `# Unit U-${at}\n\nPart P-${at} is built into unit U-${at}.\n\nSupplier Nordwerk delivers part P-${at}.` })) })
    await w.read()
    await w.facts.setMap(AREA, OLGA, 'big', { kinds: KINDS.kinds, links: KINDS.links, trusted: ['hand'], version: 0 })
    await w.facts.begin(AREA, EDDIE, 'big', { sources: null, names: null, again: false }, 50)
    const reading = async () => (await w.facts.view(AREA, EDDIE, 'big')).readings[0]!
    while ((await reading()).partsRead < 20) await Bun.sleep(5)

    await outside.unsafe(`alter database "${name}" allow_connections false`)
    await outside`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${name}`
    await Bun.sleep(AWAY_MS)
    expect(program.exitCode).toBeNull()
    await outside.unsafe(`alter database "${name}" allow_connections true`)

    const begun = performance.now()
    // the first question over a connection that is gone may still fail
    const now = async () => reading().catch(() => null)
    while ((await now())?.state !== 'done' && performance.now() - begun < 30_000) await Bun.sleep(50)
    expect(await reading()).toMatchObject({ state: 'done', documentsRead: DOCUMENTS, partsRead: DOCUMENTS, found: 2 * DOCUMENTS, approved: 2 * DOCUMENTS, known: 0, unread: 0 })
    expect((await w.facts.view(AREA, EDDIE, 'big')).counts).toMatchObject({ approved: 2 * DOCUMENTS, draft: 0, gone: 0 })
    console.log(`PostgreSQL away for ${AWAY_MS} ms: the reading was over ${Math.round(performance.now() - begun)} ms after it came back`)
  } finally {
    await outside.unsafe(`alter database "${name}" allow_connections true`).catch(() => undefined)
    await outside.end()
    program.kill('SIGKILL')
    await program.exited
    await w.drop()
  }
}, AWAY_MS + 60_000)
