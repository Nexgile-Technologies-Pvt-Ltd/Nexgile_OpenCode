/** Runs wait for the pages of their files while the two programs that read them are killed 50 times: each run hears of it, no page is lost, and none is read more often than somebody was killed over it. */
import { SQL } from 'bun'
import { expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { systemClock } from '../../clock/index.ts'
import { putPageWait } from '../../store/index.ts'
import { createTestStore } from '../../store/testing/index.ts'
import { newOwner } from './support.ts'

const [KILLS, FILES, PAGES] = [50, 6, 60]

test(`${KILLS} kills of two programs while runs wait for ${FILES} files of ${PAGES} pages`, async () => {
  const t = await createTestStore({ connections: 5 })
  const sql = new SQL(t.ownerUrl, { max: 2 })
  const programs: Bun.Subprocess[] = []
  try {
    await sql`create table heard (run_id text not null, signal_id text primary key, at timestamptz not null, times int not null default 1)`
    const log = join(t.folder, 'reader.log')
    writeFileSync(log, '')
    const waiting: string[] = []
    /** A run with a file, and two of its steps that wait for it. */
    const ask = async (): Promise<void> => {
      const { runId, caseId } = await newOwner(t.store)
      const file = `file-${randomUUID()}`
      await sql`insert into files ${sql({ area_id: 'finance', id: file, state: 'ready', name: 'plans.pdf', type: 'application/pdf', size: 9, received: 9, given_as: 'person', given_by: 'ada', added_at: new Date(), run_id: runId, case_id: caseId })}`
      for (const step of ['a', 'b']) waiting.push(`pages:${await t.store.inArea('finance', (tx) => putPageWait(tx, { id: randomUUID(), fileId: file, runId, pages: Array.from({ length: PAGES }, (_, index) => index + 1), askedAt: systemClock.now() }, step))}`)
    }
    const work = (): Bun.Subprocess => Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/killed-waits.ts`], {
      env: { ...process.env, READER: JSON.stringify({ url: t.ownerUrl, folder: t.folder, log, leaseMs: 6_000 }) }, stdout: 'ignore', stderr: 'inherit',
    })
    const read = async (): Promise<number> => (await sql`select count(*)::int as count from read_pages where state = 'read'`)[0].count
    programs.push(work(), work())
    for (let kills = 0; kills < KILLS; kills++) {
      // a file comes again and again, so that each kill meets one that is read or told
      if (kills % Math.ceil(KILLS / FILES) === 0) await ask()
      const before = await read()
      const until = Date.now() + 3_000
      while ((await read()) < before + 3 && Date.now() < until) await Bun.sleep(5)
      await Bun.sleep(Math.random() * 40)
      const at = kills % 2
      expect(programs[at]!.exitCode).toBeNull()
      programs[at]!.kill('SIGKILL')
      await programs[at]!.exited
      programs[at] = work()
    }
    const heard = async (): Promise<string[]> => (await sql`select signal_id from heard order by signal_id`).map(({ signal_id }: { signal_id: string }) => signal_id)
    const until = Date.now() + 40_000
    while ((await sql`select 1 from page_waits`).length > 0 && Date.now() < until) await Bun.sleep(50)

    expect(await heard()).toEqual(waiting.toSorted())
    expect([...(await sql`select state, count(*)::int as pages, count(distinct file_id)::int as files from read_pages group by state`)]).toEqual([{ state: 'read', pages: FILES * PAGES, files: FILES }])
    const lines = readFileSync(log, 'utf8').trimEnd().split('\n')
    expect(lines.filter((line) => line.startsWith('wrong'))).toEqual([])
    // two pages of two files at the same time, in the program that was killed
    expect(lines.length - FILES * PAGES).toBeLessThanOrEqual(4 * KILLS)
  } finally {
    for (const program of programs) program.kill('SIGKILL')
    await sql.close()
    await t.drop()
  }
}, 110_000)
