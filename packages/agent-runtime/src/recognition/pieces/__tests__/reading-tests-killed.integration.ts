/** The measurement of how well pages are read, while the programs that are at it are killed again and again: every page counts once, and the money of the day has all of them. */
import { SQL } from 'bun'
import { expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { systemClock } from '../../../clock/index.ts'
import { createTestStore } from '../../../store/testing/index.ts'
import { newOwner } from '../../__tests__/support.ts'
import { ReadingTests } from '../../index.ts'

const KILLS = 25
const PAGES = 200

test(`${PAGES} made-up pages and ${KILLS} kills of two programs: each page is in the numbers once, and what the day has cost is what was read and what was set aside for pages of which nobody heard`, async () => {
  const t = await createTestStore({ connections: 4 })
  const sql = new SQL(t.ownerUrl, { max: 1 })
  try {
    await newOwner(t.store)
    const log = join(t.folder, 'tester.log')
    writeFileSync(log, '')
    const nobody = async () => Promise.reject(new Error('This program only begins it.'))
    const begins = new ReadingTests({
      store: t.store, clock: systemClock, isStopped: async () => false, languagesOf: () => ({ codes: ['eng'], folder: null }), words: { read: nobody }, draw: nobody,
      planOf: async () => ({ name: 'main', model: 'eu-model sees-2', atOnce: 2, money: { ofPage: '0.03', aDay: '1000', aFile: '1000' }, reader: { read: nobody } }),
    })
    await begins.begin('finance', { pages: PAGES, by: 'person-max' })
    const work = async () => {
      const program = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/killed-tester.ts`], {
        env: { ...process.env, TESTER: JSON.stringify({ url: t.ownerUrl, folder: t.folder, log, leaseMs: 300 }) }, stdout: 'pipe', stderr: 'inherit',
      })
      await program.stdout.getReader().read()
      return program
    }
    const programs = await Promise.all([work(), work()])
    for (let kills = 0; kills < KILLS; kills++) {
      // so that something is left for each kill
      while (readFileSync(log, 'utf8').split('read ').length < (kills * PAGES * 0.8) / KILLS) await Bun.sleep(5)
      await Bun.sleep(Math.random() * 40)
      const at = kills % 2
      programs[at]!.kill('SIGKILL')
      await programs[at]!.exited
      programs[at] = await work()
    }
    expect(await Promise.all(programs.map(({ exited }) => exited))).toEqual([0, 0])

    const [over] = await begins.list('finance')
    expect(over).toMatchObject({ state: 'done', done: PAGES, costUsd: '2', score: { right: { handwriting: PAGES * 2 }, all: { handwriting: PAGES * 2 }, madeUp: 0 } })
    const read = readFileSync(log, 'utf8').trimEnd().split('\n')
    expect(new Set(read).size).toBe(PAGES)
    const [day] = (await sql`select round(sum(usd) * 100)::int as cents, sum(pages)::int as pages from page_reading_costs`) as [{ cents: number; pages: number }]
    // every page that was begun counts: a cent when somebody heard the end of it, and three when not. One that was read twice has cost a cent more
    const again = day.pages - PAGES
    expect([again >= read.length - PAGES, day.cents >= PAGES + again, day.cents <= PAGES + again * 3]).toEqual([true, true, true])
  } finally {
    await sql.close()
    await t.drop()
  }
}, 120_000)
