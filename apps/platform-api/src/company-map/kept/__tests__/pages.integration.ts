/** USE-3 (#2467): an answer over several sources that is kept as a page. It is there for whoever may ask all of them, is asked again with the rights of whoever opens it, and is whole or not at all. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { DataPage } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { COMPANY_MAP_FLAG } from '../../sources/env.ts'
import { BY_MONTH, type KeptWorld, keptWorld, LOOK, LAST_MONTH, turnoverOf } from './kept-world.ts'

let k: KeptWorld
let colleague: Person
beforeAll(async () => {
  k = await keptWorld()
  colleague = await k.person('colleague@a.test')
}, 180_000)
afterAll(() => k?.a.close(), 60_000)
beforeEach(() => k.clean())

const only = (...people: Person[]) => ({ audience: { of: 'people' as const, people: people.map(({ userId }) => userId) } })
const list = async (who: Person, query = ''): Promise<string[]> => (await k.a.x.call(who, 'GET', `${k.at()}?limit=50${query}`, undefined, 200)).items.map(({ id }: DataPage) => id)
/** Nothing of it is there for them, and no answer says that it is somewhere. `reading`: of the route that only pages over the map have, which goes with the switch of the map. */
async function isNotThere(who: Person, id: string, reading = 404): Promise<void> {
  const body = { id: Bun.randomUUIDv7(), when: { days: [1] }, time: '08:00', timeZone: 'UTC', goesTo: { to: 'me' }, whenAway: 'later' }
  const answers = [
    await k.status(who, 'GET', k.at(id)), await k.status(who, 'POST', k.at(id, '/answers'), {}), await k.status(who, 'PATCH', k.at(id), { expectedVersion: 1, title: 'Mine' }), await k.status(who, 'DELETE', k.at(id)),
    await k.status(who, 'POST', k.at(id, '/schedules'), body),
  ]
  expect(answers.map(({ code }) => code)).toEqual([404, 404, 404, 404, 404])
  expect(new Set(answers.map(({ said }) => said.error.message)).size).toBe(1)
  for (const { text } of answers) expect(text).not.toMatch(/Turnover|ERP|CRM|customer/)
  const read = await k.status(who, 'PUT', k.at(id, '/changes-read'), { upTo: '2027-01-01T00:00:00.000Z' })
  expect([read.code, read.said.error.message === answers[0]!.said.error.message]).toEqual([reading, reading === 404])
  expect(await list(who)).not.toContain(id)
}

describe('a page over two sources', () => {
  test('keeps the question in the names of the map, its sources and the number of now', async () => {
    const page = await k.keep()
    expect(page).toMatchObject({ connection: null, sources: [{ id: k.a.crm.id, name: 'CRM' }, { id: k.a.erp.id, name: 'ERP' }], title: 'Turnover of the regions', statement: LAST_MONTH, checkStatement: null, opensWith: 'again', may: { change: true } })
    expect(page.kept).toMatchObject({ kind: 'number', value: turnoverOf(11), unit: 'EUR', period: 'Last month, 2026-11-01 to 2026-11-30', connection: expect.stringContaining('ERP') })
    // how many versions there are is said only to whoever sees all of the map (CMP-7)
    expect(page.mapVersion).toEqual({ at: expect.stringMatching(/^2026-12-30T/), number: null })
    expect((await k.pageOf(page.id, k.a.admin)).mapVersion).toEqual({ at: expect.stringMatching(/^2026-12-30T/), number: expect.any(Number) })
    expect(page.changes).toBeUndefined()
    // what each source was asked stays on this side, and nothing of a row is kept
    const [row] = await k.a.sql`select kept::text || kept_asked::text || kept_rules as said, source_ids::text[] as sources, connection_id as connection from data_pages where id = ${page.id}`
    expect(row).toMatchObject({ connection: null, sources: [k.a.crm.id, k.a.erp.id].sort() })
    expect(row!.said).not.toMatch(/C-0000|0000000|Customer \d/)
    expect(JSON.stringify(page)).not.toContain('sales.invoices')
    expect(await k.a.x.audits(k.a.crm.id)).toContainEqual(expect.objectContaining({ action: 'data.page_kept', outcome: 'success', details: { connection: 'CRM', sources: 2, page: page.id, opens_with: 'again' } }))
  })

  test('says each time that what the question names is not in what was counted', async () => {
    const page = await k.keep({ look: { ...LOOK, question: 'What was the turnover with C-20 last month?' } })
    const says = 'The question says "C-20", and what was counted never names it.'
    expect(page.kept?.says).toContain(says)
    expect((await k.open(page.id)).card.says).toContain(says)
  })

  test('is found beside the pages of one database, by its title and by the name of each of its sources', async () => {
    const page = await k.keep()
    expect(await list(k.a.editor)).toEqual([page.id])
    for (const query of ['&query=turnover', '&query=erp', '&query=crm%20regions', `&connectionId=${k.a.erp.id}`]) expect([query, await list(k.a.editor, query)]).toEqual([query, [page.id]])
    expect(await list(k.a.editor, '&query=warehouse')).toEqual([])
    // whoever looks for a known answer wants none of the map itself
    expect(await list(k.a.editor, '&of=database')).toEqual([])
    expect((await k.status(k.a.editor, 'GET', `${k.at()}?of=map`)).code).toBe(400)
  })

  test('the same page sent twice is there once, and an id of somebody else says so', async () => {
    const asked = (await k.a.ask(LAST_MONTH)).question.id
    const body = { id: Bun.randomUUIDv7(), title: 'Turnover', look: LOOK, asked, checked: null }
    const both = await Promise.all([k.status(k.a.editor, 'POST', k.at(), body), k.status(k.a.editor, 'POST', k.at(), body)])
    expect(both.map(({ code }) => code)).toEqual([200, 200])
    expect(await list(k.a.editor)).toEqual([body.id])
    expect((await k.status(colleague, 'POST', k.at(), { ...body, asked: (await k.a.ask(LAST_MONTH, { who: colleague })).question.id })).code).toBe(409)
  })

  test('a question of somebody else is kept by nobody, nor one that gave no answer or of another organisation', async () => {
    const { question } = await k.a.ask(LAST_MONTH)
    const body = { id: Bun.randomUUIDv7(), title: 'Turnover', look: LOOK, asked: question.id, checked: null }
    expect((await k.status(colleague, 'POST', k.at(), body)).code).toBe(404)
    expect((await k.status(k.a.x.outsider, 'POST', k.at(), body)).code).toBe(404)
    expect((await k.status(k.a.viewer, 'POST', k.at(), body)).code).toBe(403)
    // whoever looks after the databases sees what was asked, and it is asked with their own rights
    expect((await k.status(k.a.admin, 'POST', k.at(), body)).code).toBe(200)
  })

  test.each([
    ['a title that is empty', { title: '' }], ['a question that is no id', { asked: 'x' }], ['no look', { look: undefined }], ['a word that it does not know', { sources: [] }], ['another way of opening', { opensWith: 'never' }],
  ])('a body with %s is refused', async (_, wrong) => {
    const { question } = await k.a.ask(LAST_MONTH)
    expect((await k.status(k.a.editor, 'POST', k.at(), { id: Bun.randomUUIDv7(), title: 'Turnover', look: LOOK, asked: question.id, checked: null, ...wrong })).code).toBe(400)
    expect(await list(k.a.editor)).toEqual([])
  })
})

describe('who may see it', () => {
  test('everybody who may ask both sources opens it, and the sources are asked as this person', async () => {
    const page = await k.keep()
    const { page: seen, card, no } = await k.open(page.id, colleague)
    expect([no, card.value, seen.may.change]).toEqual([null, turnoverOf(11), false])
    const people = await k.a.sql`select distinct user_id as id from data_questions where asked_at >= ${page.keptAt}::timestamptz and state = 'ok' and across_id = (select id from data_questions_across order by id desc limit 1)`
    expect(people.map(({ id }: { id: string }) => id)).toEqual([colleague.userId])
  })

  test('with the right to ask one of the two it is not there: not in the list, not under its address, and no answer says more', async () => {
    const page = await k.keep()
    await k.a.set(k.a.erp, only(k.a.editor))
    await isNotThere(colleague, page.id)
    expect(await list(k.a.editor)).toEqual([page.id])
    await k.a.set(k.a.erp, { audience: { of: 'everyone', people: [] } })
    await k.a.set(k.a.crm, only(k.a.editor))
    await isNotThere(colleague, page.id)
    // the right comes back, and so does the page
    await k.a.set(k.a.crm, { audience: { of: 'everyone', people: [] } })
    expect(await list(colleague)).toEqual([page.id])
  })

  test('whoever kept it and lost one of the two rights does not see it either', async () => {
    const page = await k.keep()
    await k.a.set(k.a.erp, only(colleague))
    await isNotThere(k.a.editor, page.id)
  })

  test('for another organisation it is not there', async () => {
    const page = await k.keep()
    for (const org of [k.a.x.A, k.a.x.c.orgB.id]) expect((await k.status(k.a.x.outsider, 'GET', `/api/v1/orgs/${org}/data-pages/${page.id}`)).code).toBe(404)
  })

  test('kept numbers are shown to nobody any more once a column of one source is hidden', async () => {
    const page = await k.keep({ opensWith: 'kept' })
    expect((await k.pageOf(page.id, colleague)).kept?.value).toBe(turnoverOf(11))
    await k.a.set(k.a.crm, { hidden: [...k.a.crm.hidden, { schema: 'sales', table: 'accounts', column: 'region', shown: 'nothing' }] })
    expect((await k.pageOf(page.id, colleague)).kept).toBeNull()
  })

  test('while the company map is switched off it is there for nobody, and comes back with it', async () => {
    const page = await k.keep()
    await k.a.flag(COMPANY_MAP_FLAG, false)
    try {
      await isNotThere(k.a.editor, page.id, 403)
      await isNotThere(k.a.admin, page.id, 403)
    } finally {
      await k.a.flag(COMPANY_MAP_FLAG, true)
    }
    expect(await list(k.a.editor)).toEqual([page.id])
  })
})

/** Customers are in the CRM and in the ERP. The CRM says which ones there are, and for whoever may not ask it the ERP does. */
describe('a page of somebody for whom another system leads', () => {
  const HOW_MANY = { ...LOOK, question: 'How many customers do we have?', unit: null, valueColumn: 'customers' }
  const ofCustomers = async (question = 'SELECT count(*) AS customers FROM customer') => {
    await k.a.set(k.a.crm, only(k.a.editor, k.a.admin))
    return k.keep({ who: colleague, question, look: HOW_MANY, title: 'Customers' })
  }
  const namesOf = ({ sources }: Pick<DataPage, 'sources'>) => sources?.map(({ name }) => name)

  test('stays theirs when a colleague who may ask more opens it, and each of them hears whose customers they get', async () => {
    const page = await ofCustomers()
    expect(namesOf(page)).toEqual(['ERP'])
    const own = (await k.open(page.id, colleague)).card
    const { card, page: seen } = await k.open(page.id, k.a.editor)
    expect([card.from.map(({ source }: { source: string }) => source), namesOf(seen)]).toEqual([['CRM'], ['ERP']])
    expect([own.says!.join(' ').includes('Here "erp" says which ones of "Customer" there are.'), (card.says ?? []).join(' ').includes('says which ones')]).toEqual([true, false])
    expect(await list(colleague)).toEqual([page.id])
    expect((await k.open(page.id, colleague)).card.value).toBe(own.value)
  })

  test('also when whoever looks after the sources keeps their number on it, which is shown to nobody who may not ask for it', async () => {
    const page = await ofCustomers()
    const { page: kept } = await k.open(page.id, k.a.admin, { keep: true })
    expect([kept.kept?.from.map(({ source }: { source: string }) => source), namesOf(kept)]).toEqual([['CRM'], ['ERP']])
    expect((await k.pageOf(page.id, k.a.editor)).kept?.value).toBe(kept.kept!.value)
    const theirs = await k.pageOf(page.id, colleague)
    expect([theirs.kept, JSON.stringify(theirs).includes('CRM')]).toEqual([null, false])
    expect((await k.open(page.id, colleague)).card.from).toMatchObject([{ source: 'ERP' }])
  })

  test('and when the clock asks it for that colleague: both get their answer each Monday', async () => {
    const page = await ofCustomers()
    await k.order(page, {}, k.a.editor)
    await k.order(page, {}, colleague)
    for (const day of ['2027-01-04T07:00:00.000Z', '2027-01-11T07:00:00.000Z']) { await k.to(day); await k.work() }
    const told = (await k.told()).map(({ type, who }) => [type, who === colleague.userId ? 'colleague' : 'editor'].join(' ')).sort()
    expect(told).toEqual(['data.answer colleague', 'data.answer colleague', 'data.answer editor', 'data.answer editor'])
    expect(await list(colleague)).toEqual([page.id])
  })

  test('goes with the map when it has the question for them no more', async () => {
    const { in: parts } = (await k.a.map(k.a.editor, 'GET', '/entries/thing/customer')).content
    const withCredit = (crm: object, erp: object) => ({ in: { crm: { ...parts.crm, ...crm }, erp: { ...parts.erp, ...erp } } })
    try {
      await k.changeAt('2027-01-01T09:00:00.000Z', 'thing/customer', withCredit({}, { fields: { credit: 'limit' } }))
      const page = await ofCustomers('SELECT count(credit) AS customers FROM customer')
      await k.open(page.id, k.a.editor)
      expect(await list(colleague)).toEqual([page.id])
      await k.changeAt('2027-01-02T09:00:00.000Z', 'thing/customer', withCredit({ fields: { credit: 'region' } }, {}))
      expect(namesOf((await k.open(page.id, k.a.editor)).page)).toEqual(['CRM'])
      await isNotThere(colleague, page.id)
    } finally {
      await k.a.set(k.a.crm, { audience: { of: 'everyone', people: [] } })
      await k.changeAt('2027-01-03T09:00:00.000Z', 'thing/customer', { in: parts })
    }
  })
})

describe('asked again', () => {
  test('on another day "last month" is another month, and the card says which one', async () => {
    const page = await k.keep()
    await k.to('2027-01-04T07:00:00.000Z')
    const { card } = await k.open(page.id)
    expect(card).toMatchObject({ value: turnoverOf(12), period: 'Last month, 2026-12-01 to 2026-12-31' })
    // the kept number is the one of then until somebody keeps another one
    expect((await k.pageOf(page.id)).kept).toMatchObject({ value: turnoverOf(11), period: 'Last month, 2026-11-01 to 2026-11-30' })
    const { page: now } = await k.open(page.id, k.a.editor, { keep: true })
    expect(now.kept).toMatchObject({ value: turnoverOf(12), period: 'Last month, 2026-12-01 to 2026-12-31' })
    expect((await k.status(colleague, 'POST', k.at(page.id, '/answers'), { keep: true })).code).toBe(403)
  })

  test('without one of its sources there is no number, and it is said which one does not answer', async () => {
    const page = await k.keep()
    const off = k.a.x.makeApp(k.away(k.a.erp))
    const { body } = await off.app.call(k.a.editor, 'POST', k.at(page.id, '/answers'), { keep: true })
    expect(body).toMatchObject({ card: null, no: { why: 'away', source: 'ERP' }, page: { kept: { value: turnoverOf(11) } } })
    expect(body.no.message).not.toMatch(/sales\.|select/i)
  })

  test('rows by month keep their order, and a page opens with the kept ones', async () => {
    const page = await k.keep({ question: BY_MONTH, opensWith: 'kept', look: { ...LOOK, labelColumn: 'month', row: 'last' } })
    expect(page.kept?.points).toMatchObject({ labels: expect.any(Array), series: [{ values: expect.any(Array) }] })
    expect(page.kept?.points?.series[0]?.values).toEqual(Array.from({ length: 12 }, (_, at) => turnoverOf(at + 1)))
    expect(page.kept?.value).toBe(turnoverOf(12))
  })

  test('fifty people open it in the same moment, and each one gets the number', async () => {
    const page = await k.keep()
    // this service has four connections to its database, and a real one twenty: on a busy computer it says to some that it has no room, and they press once more, as people do
    const opened = async (who: Person, tries = 20): ReturnType<typeof k.status> => {
      const one = await k.status(who, 'POST', k.at(page.id, '/answers'), {})
      if (one.code !== 503 || tries === 1) return one
      await Bun.sleep(500)
      return opened(who, tries - 1)
    }
    const answers = await Promise.all(Array.from({ length: 50 }, (_, n) => opened(n % 2 ? colleague : k.a.editor)))
    expect(answers.map(({ code, said }) => [code, said.card?.value ?? said.no])).toEqual(answers.map(() => [200, turnoverOf(11)]))
  }, 60_000)
})

describe('a source that is taken away', () => {
  test('takes the numbers that came out of it, and the page with the last one', async () => {
    const shop = k.a.erpShop
    const page = await k.keep()
    const other = await k.a.source(shop, 'Spare')
    await k.a.sql`update data_pages set source_ids = array[${k.a.crm.id}, ${other.id}]::uuid[] where id = ${page.id}`
    await k.a.x.call(k.a.admin, 'DELETE', k.a.x.at(other.id), undefined, 200)
    const [row] = await k.a.sql`select kept, kept_rules as rules, kept_asked as asked from data_pages where id = ${page.id}`
    expect(row).toMatchObject({ kept: { kind: 'nothing', value: null, points: null, change: null }, rules: '0'.repeat(64), asked: {} })
    // for whoever made it and who looks after the sources it stands there without them, and for nobody else
    expect((await k.pageOf(page.id)).kept).toBeNull()
    expect((await k.status(colleague, 'GET', k.at(page.id))).code).toBe(404)
    // asked again it goes by the sources that the map has now, and is there for everybody who may ask them
    expect((await k.open(page.id, k.a.editor, { keep: true })).page.kept.value).toBe(turnoverOf(11))
    expect((await k.pageOf(page.id, colleague)).sources!.map(({ name }) => name)).toEqual(['CRM', 'ERP'])
  })
})
