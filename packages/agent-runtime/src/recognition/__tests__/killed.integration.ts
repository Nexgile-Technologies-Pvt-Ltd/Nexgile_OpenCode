/** The pages of a file, while the program that reads them is killed 50 times at a random moment: each is kept once, and none is lost. */
import { SQL } from 'bun'
import { expect, test } from 'bun:test'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTestStore } from '../../store/testing/index.ts'
import { newOwner } from './support.ts'

const KILLS = 50
const PAGES = 400

test(`${PAGES} pages and ${KILLS} kills of two programs that read the same file: each page is kept once, and both give all of them`, async () => {
  const t = await createTestStore({ connections: 5 })
  const sql = new SQL(t.ownerUrl, { max: 1 })
  try {
    const owner = await newOwner(t.store)
    const log = join(t.folder, 'reader.log')
    writeFileSync(log, '')
    const most = join(t.folder, 'most')
    const mayRead = (pages: number) => {
      writeFileSync(`${most}.new`, String(pages))
      renameSync(`${most}.new`, most)
    }
    const work = async () => {
      const program = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/killed-reader.ts`], { env: { ...process.env, READER: JSON.stringify({ url: t.ownerUrl, folder: t.folder, owner, file: 'file-1', pages: PAGES, log, most, leaseMs: 400 }) }, stdout: 'pipe', stderr: 'inherit' })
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
    mayRead(PAGES + 1)
    expect(await Promise.all(programs.map(({ exited }) => exited))).toEqual([0, 0])

    const rows = (await sql`select page, state, words, tries from read_pages where file_id = 'file-1' order by page`) as Array<{ page: number; state: string; words: number; tries: number }>
    expect(rows.map(({ page, state, words }) => [page, state, words])).toEqual(Array.from({ length: PAGES }, (_, index) => [index + 1, 'read', 3]))
    const lines = readFileSync(log, 'utf8').trimEnd().split('\n')
    const all = Array.from({ length: PAGES }, (_, index) => `gives ${index + 1}: Page number ${index + 1}`)
    expect(lines.filter((line) => line.startsWith('gives'))).toEqual([...all, ...all])
    // a page is read again only when its program was killed over it: before it was done, or before the row said so
    const begun = lines.filter((line) => line.startsWith('begun')).length
    expect(begun).toBeLessThanOrEqual(rows.reduce((sum, { tries }) => sum + tries, 0))
    expect(begun - PAGES).toBeLessThanOrEqual(2 * KILLS)
  } finally {
    await sql.close()
    await t.drop()
  }
}, 120_000)
