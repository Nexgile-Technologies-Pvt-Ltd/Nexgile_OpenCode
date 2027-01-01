/** Everything on the pages of a file, while the programs that look for it are killed 50 times at a random moment: nothing is lost, nothing is kept twice, and the money is right. */
import { SQL } from 'bun'
import { expect, test } from 'bun:test'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTestStore } from '../../../store/testing/index.ts'
import { newOwner } from '../../__tests__/support.ts'

const KILLS = 50
const PAGES = 250

test(`${PAGES} pages and ${KILLS} kills of two programs that read the same file: each page is kept once and told once, and what a day has cost is what its pages have cost`, async () => {
  const t = await createTestStore({ connections: 5 })
  const sql = new SQL(t.ownerUrl, { max: 1 })
  try {
    const owner = await newOwner(t.store)
    const log = join(t.folder, 'finder.log')
    writeFileSync(log, '')
    const most = join(t.folder, 'most')
    const mayRead = (pages: number) => {
      writeFileSync(`${most}.new`, String(pages))
      renameSync(`${most}.new`, most)
    }
    const work = async () => {
      const program = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/killed-finder.ts`], { env: { ...process.env, READER: JSON.stringify({ url: t.ownerUrl, folder: t.folder, owner, file: 'file-1', pages: PAGES, log, most, leaseMs: 400 }) }, stdout: 'pipe', stderr: 'inherit' })
      await program.stdout.getReader().read()
      return program
    }
    // so that something is left for each kill
    const share = (PAGES * 0.9) / KILLS
    mayRead(20)
    const programs = await Promise.all([work(), work()])
    for (let kills = 0; kills < KILLS; kills++) {
      mayRead(kills * share + 20)
      while (readFileSync(log, 'utf8').split('read ').length < kills * share) await Bun.sleep(5)
      await Bun.sleep(Math.random() * 60)
      const at = kills % 2
      expect(programs[at]!.exitCode).toBeNull()
      programs[at]!.kill('SIGKILL')
      await programs[at]!.exited
      programs[at] = await work()
    }
    // the last ones may read a page again that was read when its program was killed
    mayRead(PAGES * 2)
    expect(await Promise.all(programs.map(({ exited }) => exited))).toEqual([0, 0])

    const rows = (await sql`select page, state, pieces, tries, held_usd::float8 as held, round(cost_usd * 100)::int as cents from page_pieces where file_id = 'file-1' order by page`) as Array<{ page: number; state: string; pieces: number; tries: number; held: number; cents: number }>
    expect(rows.map(({ page, state, pieces, held }) => [page, state, pieces, held])).toEqual(Array.from({ length: PAGES }, (_, index) => [index + 1, 'read', 1, 0]))
    // a cent for the reading that was kept, and three for each one of which nobody has heard the end. One that was killed before its money was set aside cost none
    for (const { cents, tries } of rows) expect([tries, cents <= 1 + 3 * (tries - 1), (cents - 1) % 3]).toEqual([tries, true, 0])
    const [day] = (await sql`select round(sum(usd) * 100)::int as cents from page_reading_costs`) as Array<{ cents: number }>
    expect(day!.cents).toBe(rows.reduce((sum, { cents }) => sum + cents, 0))
    const told = (await sql`select details->>'page' as page from run_events where type = 'file.page_read'`) as Array<{ page: string }>
    expect(told.map(({ page }) => Number(page)).toSorted((a, b) => a - b)).toEqual(rows.map(({ page }) => page))
    const lines = readFileSync(log, 'utf8').trimEnd().split('\n')
    const all = Array.from({ length: PAGES }, (_, index) => `gives ${index + 1}: Page number ${index + 1} / [written by hand] Note ${index + 1}`)
    expect(lines.filter((line) => line.startsWith('gives'))).toEqual([...all, ...all])
  } finally {
    await sql.close()
    await t.drop()
  }
}, 120_000)
