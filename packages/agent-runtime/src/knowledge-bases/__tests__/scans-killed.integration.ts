/** Two scans of 50 pages and a text in one change, while the program that reads them is killed 40 times at a random moment: nothing is lost, and nothing is there twice (KBS-10). */
import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pdfFile } from '../../testing/made-up-documents.ts'
import { ADA, AREA, basesWorld, EDDIE, RULES } from './world.ts'

const PAGES = 50
const KILLS = 40
const HELD_MS = 400
const by = { kind: 'person', id: 'eddie' } as const

test(`${2 * PAGES} pages and ${KILLS} kills: each page is kept once, and the change comes as a whole`, async () => {
  const w = await basesWorld()
  const pages = join(w.t.folder, 'pages.log')
  const done = () => (existsSync(pages) ? readFileSync(pages, 'utf8').split('\n').length - 1 : 0)
  const program = async () => {
    const one = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/keeper-program.ts`], { env: { ...process.env, KEEPER: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, heldMs: HELD_MS, pages }) }, stdout: 'pipe', stderr: 'inherit' })
    await one.stdout.getReader().read()
    return one
  }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  try {
    await w.bases.make(AREA, ADA, { id: 'rules', ...RULES })
    const files = await Promise.all(['one', 'two'].map(async (key) => {
      const bytes = pdfFile(Array.from({ length: PAGES }, () => ({ isScan: true })))
      const begun = await w.files.begin({ areaId: AREA, by, name: `${key}.pdf`, size: bytes.length })
      if (begun.kind !== 'begun') throw new Error(begun.kind)
      await w.files.receive({ areaId: AREA, id: begun.file.id, by, from: 0, bytes: (async function* () { yield bytes })() })
      return { key, file: begun.file.id }
    }))
    await w.bases.change(AREA, EDDIE, 'rules', { put: [...files, { key: 'text', text: 'A balloon needs a basket.' }] })
    programs = await Promise.all([program(), program()])
    for (let kills = 0; kills < KILLS; kills++) {
      // so that something is left for each kill
      for (const until = performance.now() + 5_000; done() < (kills * 2 * PAGES * 0.9) / KILLS && performance.now() < until;) await Bun.sleep(2)
      await Bun.sleep(Math.random() * 30)
      const killed = programs.shift()!
      killed.kill('SIGKILL')
      await killed.exited
      programs.push(await program())
    }
    for (const until = performance.now() + 30_000; (await w.bases.get(AREA, ADA, 'rules')).openChanges > 0 && performance.now() < until;) await Bun.sleep(50)
    expect(await w.bases.get(AREA, ADA, 'rules')).toMatchObject({ state: 'ready', latest: 1, documents: 3, openChanges: 0, waiting: 0, unreadable: 0 })
    for (const { key } of files) {
      const { texts, about } = await w.bases.document(AREA, EDDIE, 'rules', key)
      expect(texts!.map(({ place, text }) => [place, text])).toEqual(Array.from({ length: PAGES }, (_, at) => [`Page ${at + 1}`, `Page ${at + 1} speaks of the zeppelin${at + 1}`]))
      expect(about.recognised).toMatchObject({ pages: PAGES, unsure: 0 })
    }
    const [rest] = (await w.sql`
      select (select count(*)::int from search_documents) as documents, (select count(*)::int from knowledge_items) as items, (select count(*)::int from read_pages where state = 'read') as pages,
        (select count(*)::int from read_pages) as rows, (select count(*)::int from area_events where type = 'base.version') as events`) as unknown[]
    expect(rest).toEqual({ documents: 3, items: 0, pages: 2 * PAGES, rows: 2 * PAGES, events: 1 })
    // a page is read again only when its program was killed over it, and one reads two at a time
    expect(done()).toBeLessThanOrEqual(2 * PAGES + 2 * KILLS)
  } finally {
    for (const one of programs) one.kill('SIGKILL')
    await w.drop()
  }
  // 40 programs begin one after the other: about a minute here, and more than 110 seconds on GitHub's machines
}, 300_000)
