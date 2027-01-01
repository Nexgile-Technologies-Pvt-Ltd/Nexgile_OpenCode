/**
 * PRV-3 (#2478): one customer with values that stand nowhere else, in two systems. After questions over both, good ones and ones that fail in every step, and after a proposal of what is the same in
 * them, no value of hers and neither of her keys is in a table, a log, a trace or a file of ours, in any shape. They are in the answer, and nowhere else.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { plant, plantedIn, plantedInDatabase, plantedInFolder } from '../../../../test/helpers/planted.ts'
import { type AcrossWorld, acrossWorld, BY_REGION } from './across-world.ts'

/** Where a program of ours could leave a file: the folder for what lives for a moment, which the closed process has too, and the data of this copy of the product. */
const FOLDERS = [tmpdir(), resolve(import.meta.dir, '../../../../../../infra/.data')]
const since = Date.now()
const [name, region, mail, key, amount, credit] = [plant('Nordwerk'), plant('Lumburg'), plant('wanda'), `9${Date.now()}`, '48151623.42', '108642097531.75'] as const
const planted = [name, region, mail, key, amount, credit]

let m: AcrossWorld
beforeAll(async () => {
  m = await acrossWorld(async ({ crmShop, erpShop }) => {
    await crmShop.admin.query('insert into sales.accounts values ($1, $2, $3, $4)', [`C-${key}`, name, region, mail])
    await crmShop.admin.query(`insert into sales.complaints values (900001, $1, 'open')`, [`C-${key}`])
    await erpShop.admin.query('insert into sales.debtors values ($1, $2)', [key, credit])
    await erpShop.admin.query(`insert into sales.invoices values (900001, $1, $2, '2026-05-05')`, [key, amount])
  })
}, 120_000)
afterAll(async () => { await m?.close() }, 60_000)

test('a value of a customer in two systems is in the answer and nowhere else, whatever became of the question', async () => {
  // as a group of the answer, and as the key that goes from one source to the other
  const good = await m.ask(BY_REGION)
  expect(JSON.stringify(good)).toContain(region)
  expect(JSON.stringify(good)).toContain(amount)
  const hers = await m.ask('select c.name, c.email, sum(i.amount) as turnover from invoice i join customer c on c.customer_no = i.customer_no where i.amount > 40000000 group by c.name, c.email')
  for (const value of [name, mail, amount]) expect(JSON.stringify(hers)).toContain(value)
  const alone = await m.ask('select customer_no, "limit" from debtor where "limit" > 5000')
  for (const value of [key, credit]) expect(JSON.stringify(alone)).toContain(value)
  // a step that goes wrong: a column of the second source, a key that stands there twice, and somebody who leaves in the middle
  await m.erpShop.admin.query('alter table sales.invoices rename column amount to amount_gone')
  expect((await m.ask(BY_REGION)).question.state).not.toBe('ok')
  await m.erpShop.admin.query('alter table sales.invoices rename column amount_gone to amount')
  await m.crmShop.admin.query('alter table sales.accounts drop constraint accounts_pkey')
  await m.crmShop.admin.query('insert into sales.accounts values ($1, $2, $3, $4)', [`C-0${key}`, name, region, mail])
  const twice = await m.ask(BY_REGION)
  // two accounts with one key: what she paid counts once, and the sentence about it names neither of them
  expect(twice.answer?.rows.filter(([where]) => where === region)).toEqual([[region, amount]])
  expect(twice.answer?.notes.join(' ')).toContain('only one row of each key counts')
  expect(plantedIn('the record', JSON.stringify([twice.question, twice.answer?.notes]), planted)).toEqual([])
  const free = await m.hold(m.erpShop)
  const leaves = new AbortController()
  const id = Bun.randomUUIDv7()
  const left = m.ask(BY_REGION, { id, signal: leaves.signal }).catch(() => null)
  await m.runsIn(id, 'ERP')
  leaves.abort()
  await free()
  expect((await left)?.answer ?? null).toBeNull()

  expect(await plantedInDatabase(m.sql, planted)).toEqual([])
  expect(plantedIn('logs', [...m.x.w.logs(), ...m.x.api.logs()].map((line) => JSON.stringify(line)).join('\n'), planted)).toEqual([])
  for (const folder of FOLDERS) expect(plantedInFolder(folder, planted, since)).toEqual([])
  for (const file of [process.env.NEXGILE_TRACE_CAPTURE_FILE, process.env.NEXGILE_LOG_CAPTURE_FILE]) if (file) expect(plantedIn(file, readFileSync(file, 'utf8'), planted)).toEqual([])
}, 120_000)
