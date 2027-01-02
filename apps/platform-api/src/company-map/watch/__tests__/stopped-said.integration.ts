/**
 * After a change in a source no part of the product gives a number that rests on it, and each one says why (CMP-8): a question over several sources, what an agent is told of the map before it asks, and
 * the words of a database. In two databases that answer.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { mapFor, meaningsOn } from '../../notes/meanings.ts'
import { askerNow } from '../../across/ask.ts'
import { type LooksFor, tellMap } from '../../across/told.ts'
import { type AcrossWorld, acrossWorld, BY_REGION, openTurnover, TURNOVER_OF_OPEN } from '../../across/__tests__/across-world.ts'
import { watchEnv } from '../env.ts'
import { lookAfterRead } from '../jobs.ts'

let w: AcrossWorld
const OPEN_COMPLAINTS = "select count(*) as n from complaint where state = 'open'"
const GONE = 'The column "amount" of the table "sales.invoices" is gone.'
const SAY_SO = 'So there is no number: say this, and do not work it out in another way.'
beforeAll(async () => {
  w = await acrossWorld()
  const env = watchEnv(w.x.w.deps)
  w.x.hooks.afterCheck = (orgId, connectionId) => lookAfterRead(env, orgId, connectionId)
  await w.write('word/sales', { title: 'Sales', description: 'What people in the sales team call our turnover.', also: ['Umsatz'], stands_for: { number: 'turnover' } })
  await w.approve('word/sales')
  await readAgain()
}, 120_000)
afterAll(() => w?.close(), 60_000)

async function readAgain(): Promise<void> {
  w.x.w.clock.now += 120_000
  await w.x.call(w.admin, 'POST', `${w.x.at(w.erp.id)}/check`, undefined, 202)
  await w.x.work()
}
const rename = (from: string, to: string) => w.erpShop.admin.query(`alter table sales.invoices rename column ${from} to ${to}`)
const told = (looksFor: LooksFor, who: Person = w.editor) => w.x.env.db.withOrg(w.x.A, async (tx) => tellMap(w.x.env, tx, (await askerNow(tx, { userId: who.userId }))!, looksFor))
const notes = (connectionId: string, who: Person = w.editor) => w.x.env.db.withOrg(w.x.A, async (tx) => meaningsOn(tx, await mapFor(tx, true, who.userId, w.x.env.now()), connectionId))
const nobody = async (...who: Person[]) => { await w.set(w.erp, { audience: { of: 'people', people: who.map(({ userId }) => userId) } }) }
const no = async (question: string, who: Person = w.editor) => {
  const { question: asked, answer } = await w.ask(question, { who })
  expect([asked.state, answer, await w.sent(asked.id)]).toEqual(['refused', null, []])
  return asked.message
}

describe('a column is gone', () => {
  test('a question that rests on it is not asked, and hears why. One that does not goes on', async () => {
    expect((await w.ask(TURNOVER_OF_OPEN)).answer?.rows).toEqual([[openTurnover()]])
    await rename('amount', 'gross')
    await readAgain()
    try {
      const why = `"Invoice" gives no answer now. ${GONE} ${SAY_SO}`
      for (const question of [TURNOVER_OF_OPEN, BY_REGION, 'select sum(amount) as n from invoice']) expect(await no(question)).toBe(why)
      expect(await no('select turnover from invoice')).toBe(`"Turnover" and "Invoice" give no answer now. ${GONE} ${SAY_SO}`)
      expect((await w.ask(OPEN_COMPLAINTS)).question.state).toBe('ok')
      // what was never there is a mistake in the question, as before
      expect(await no('select count(*) as n from invoices')).toContain('There is no table "invoices".')
    } finally {
      await rename('gross', 'amount')
    }
  }, 60_000)

  test('whoever looks the map up hears it with the names of the question, and nobody of whom the source is not', async () => {
    const all = (await told({ words: 'What is our turnover by region?' }))!
    expect(all.away).toEqual([{ tables: ['invoice', 'turnover'], why: expect.stringContaining(GONE) }])
    expect(all.text).not.toContain('invoice')
    expect(all.tables).toBe(4)
    expect(await told({ names: ['invoice', 'till'] })).toMatchObject({ unknown: ['till'], away: [{ tables: ['invoice'], why: expect.stringContaining(GONE) }] })
    expect((await told({ names: ['complaint'] }))!.away).toEqual([])

    await nobody(w.owner)
    try {
      // the rules are the same for everybody, with an example of their own
      const { rules: _, ...closed } = (await told({ words: 'What is our turnover by region?' }))!
      expect(JSON.stringify(closed)).not.toMatch(/invoice|turnover|amount|ERP/i)
      expect([...closed.formulas!]).toEqual([])
      expect(await no(TURNOVER_OF_OPEN)).toStartWith('There is no table "invoice".')
      expect(JSON.stringify(await notes(w.crm.id))).not.toMatch(/turnover|amount|Umsatz/i)
    } finally {
      await w.set(w.erp, { audience: { of: 'everyone', people: [] } })
    }
  }, 60_000)

  test('the words of the database: the number, and a word that stands for it', async () => {
    const said = (await notes(w.erp.id)).filter(({ stopped }) => stopped !== undefined)
    const text = `There is no answer for this now, and no number: ${GONE} Say this, and do not work it out in another way.`
    expect(said.map(({ term, also, note, entry }) => [entry, term, also, note])).toEqual([['number/turnover', 'Turnover', undefined, text], ['word/sales', 'Sales', ['Umsatz'], text]].sort() as never)
    // a number of another source is none of this one
    expect((await notes(w.crm.id)).filter(({ stopped }) => stopped !== undefined).map(({ entry }) => entry)).toEqual(['word/sales'])
  }, 60_000)

  test('the source is as it was, and somebody presses: nothing of it is said any more', async () => {
    await readAgain()
    const [source] = (await w.map(w.admin, 'GET', '/source-changes')).items
    expect(source.changes).toMatchObject([{ state: 'back' }])
    // until then it gives no answer
    expect(await no('select sum(amount) as n from invoice')).toContain(GONE)
    await w.map(w.admin, 'POST', `/source-changes/${source.source}`, { mark: source.mark, answers: [{ id: source.changes[0].id, is: 'again' }] })
    expect((await w.ask(TURNOVER_OF_OPEN)).answer?.rows).toEqual([[openTurnover()]])
    const back = (await told({ words: 'turnover' }))!
    expect(back.away).toEqual([])
    // for a program that holds an answer against its question, also of a number that nobody was told about
    expect([...back.formulas!]).toEqual([['turnover', 'sum(amount)']])
    expect([...(await told({ names: ['complaint'] }))!.formulas!]).toEqual([['turnover', 'sum(amount)']])
    expect((await notes(w.erp.id)).filter(({ stopped }) => stopped !== undefined)).toEqual([])
  }, 60_000)
})

test('a thing that somebody stopped: a question over it hears their words, and its tables go on by themselves', async () => {
  const { revision } = await w.map(w.admin, 'GET', '/entries/thing/customer')
  await w.map(w.admin, 'POST', '/entries/thing/customer', { decision: 'stop', revision, note: 'The keys of the ERP are new since Sunday.' })
  expect(await no(BY_REGION)).toBe(`"Customer" gives no answer now. The keys of the ERP are new since Sunday. ${SAY_SO}`)
  expect((await told({ words: 'customers by region' }))!.away).toEqual([{ tables: ['customer'], why: expect.stringContaining('new since Sunday') }])
  expect((await w.ask('select region, count(*) as n from account group by region')).question.state).toBe('ok')
}, 60_000)
