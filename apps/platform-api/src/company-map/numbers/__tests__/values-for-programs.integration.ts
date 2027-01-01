/** The value of a number for a token and for a person, counted in two real databases (USE-9, `GET …/company-map/numbers/:numberId/value`). */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { COMPLAINTS, INVOICES, regionOf } from '../../across/__tests__/across-world.ts'
import { byHand, linesOf, monthOf, type NumbersWorld, numbersWorld, regionOfInvoice } from './numbers-world.ts'

let m: NumbersWorld
type Token = Awaited<ReturnType<NumbersWorld['token']>>
let token: Token
const day = (text: string): string => `2026-${text}`
beforeAll(async () => {
  m = await numbersWorld()
  await m.write('number/complaints', { title: 'Complaints', object: 'complaint', formula: 'count()' })
  await m.approve('number/complaints')
  await m.write('number/open-share', { title: 'Share of open ones', object: 'complaint', formula: "count(state == 'open') / count(state == 'lost')" })
  await m.approve('number/open-share')
  token = await m.token(m.editor, { numbers: [{ id: 'turnover', by: ['customer.region', 'invoice.sent_on'] }, { id: 'complaints', by: ['account.region', 'complaint.state'].slice(1) }, { id: 'open-share' }] })
}, 120_000)
afterAll(() => m?.close(), 60_000)
afterEach(() => m.reset())
const value = async (query = '', id = 'turnover', who: Token = token) => {
  const answer = await who.call('GET', m.value(id, query))
  expect([answer.status, answer.status === 200 ? '' : answer.text]).toEqual([200, ''])
  return answer
}

describe('the value of a number', () => {
  test('is the one that somebody counts by hand, with its unit, its source, its moment and the version of the map', async () => {
    const all = byHand(() => 'all').all!
    expect((await value()).body).toEqual({
      number: { id: 'turnover', title: 'Turnover', unit: 'EUR' }, from: null, to: null, by: [], value: all, lines: null, sources: ['ERP'],
      cameFrom: [{ source: 'ERP', about: 'Invoice', rows: 1, at: expect.any(String), isAddedUp: true }], missing: [], notCounted: [], notes: [], version: { at: expect.any(String), number: null }, askedAt: new Date(m.x.w.clock.now).toISOString(),
    })
    const march = await value('from=2026-03-01&to=2026-03-31')
    expect([march.body.value, march.body.from, march.body.to]).toEqual([byHand(monthInYear)['2026-03'], '2026-03-01', '2026-03-31'])
    // the two ends belong to it
    expect((await value('from=2026-03-15&to=2026-04-15')).body.value).toBe(sum(byHand(monthInYear, (one) => [3, 4].includes(monthOf(one)))))
    expect((await value('from=2026-03-16&to=2026-04-14')).body.value).toBe('0')
  })

  test('split by days, weeks, months, quarters, years and by a field of another source: each line is right, and they add up', async () => {
    expect(linesOf(await value('by=month'))).toEqual(byHand(monthInYear))
    expect(linesOf(await value('by=quarter'))).toEqual(byHand((one) => `2026-Q${Math.ceil(monthOf(one) / 3)}`))
    expect(linesOf(await value('by=year'))).toEqual(byHand(() => '2026'))
    expect(linesOf(await value('by=day&from=2026-05-01&to=2026-06-30'))).toEqual(byHand((one) => `${monthInYear(one)}-15`, (one) => [5, 6].includes(monthOf(one))))
    expect(linesOf(await value('by=week&from=2026-01-01&to=2026-01-31'))).toEqual(byHand(() => '2026-W03', (one) => monthOf(one) === 1))
    const regions = await value('by=customer.region')
    expect([linesOf(regions), regions.body.sources.toSorted(), regions.body.value]).toEqual([byHand(regionOfInvoice), ['CRM', 'ERP'], null])
    expect(linesOf(await value('by=customer.region,month'))).toEqual(byHand((one) => `${regionOfInvoice(one)} | ${monthInYear(one)}`))
    expect(linesOf(await value('by=month,%20customer.region&from=2026-02-01&to=2026-02-28'))).toEqual(byHand((one) => `2026-02 | ${regionOfInvoice(one)}`, (one) => monthOf(one) === 2))
    expect(linesOf(await value('by=complaint.state', 'complaints'))).toEqual({ closed: String(COMPLAINTS.filter(({ state }) => state === 'closed').length), open: String(COMPLAINTS.filter(({ state }) => state === 'open').length) })
  })

  test('what has no partner in the other source is a line of its own, and the answer says so', async () => {
    const { admin: erp } = m.erpShop
    await erp.query(`insert into sales.invoices values (900001, '9999999999', 1000.5, '2026-03-15'), (900002, null, 200.25, '2026-03-15')`)
    try {
      const { body } = await value('by=customer.region')
      const lines = body.lines as Array<{ of: Array<string | null>; value: string }>
      expect(lines.find(({ of }) => of[0] === null)).toEqual({ of: [null], value: '1200.75' })
      expect(body.missing).toEqual([{ kind: 'empty', of: 'Invoice', in: 'ERP', partner: 'Customer', partnerIn: 'CRM', rows: INVOICES.length + 2, without: 2, keys: 1, level: 'below' }])
      expect(body.notes).toEqual(['2 of 1,202 rows of "Invoice" in "ERP" (0.2 %) have no "Customer" in "CRM", so what comes from there is empty for them.', 'Some of "Turnover" belongs to no "region (Customer)": it has no partner there, or nothing stands in that field. It is the line with null in the place of it.'])
      const whole = (await value()).body.value
      expect(Math.round(lines.reduce((all, one) => all + Number(one.value), 0) * 100)).toBe(Math.round(Number(whole) * 100))
    } finally {
      await erp.query('delete from sales.invoices where no > 900000')
    }
  })

  test('of nothing is a 0 for a sum and a count, and no value at all where nothing can be divided', async () => {
    expect((await value('from=2020-01-01&to=2020-12-31')).body.value).toBe('0')
    expect((await value('by=customer.region&from=2020-01-01&to=2020-12-31')).body.lines).toEqual([])
    expect((await value('', 'open-share')).body).toMatchObject({ value: null, lines: null })
  })

  test('one that somebody changed while it was asked is asked once more, with the new text and its version', async () => {
    const before = (await value()).body
    const release = await m.hold(m.erpShop)
    const asked = token.call('GET', m.value('turnover'))
    await waitsForSource()
    await m.change('number/turnover', { where: "customer_no != '0000000001'" })
    await release()
    const { status, body } = await asked
    expect([status, body.value, body.version.at > before.version.at]).toEqual([200, byHand(() => 'all', ({ customer }) => customer !== 1).all, true])
    await m.change('number/turnover', { where: undefined })
    expect((await value()).body.value).toBe(before.value)
  })

  test('a person has the same value with their own sign-in, and the values are in no table of ours', async () => {
    const mine = await m.x.api.call(m.editor, 'GET', m.value('turnover', 'by=customer.region'))
    expect([mine.status, linesOf(mine)]).toEqual([200, byHand(regionOfInvoice)])
    // of a token the record says which one it was
    await value('from=2026-03-01&to=2026-03-31')
    const rows = (await m.sql`select title, state, row_count as rows, user_id as who from data_questions_across where org_id = ${m.x.A} order by asked_at, id`).map((row: object) => ({ ...row }))
    expect(rows).toEqual([{ title: 'Turnover', state: 'ok', rows: 2, who: m.editor.userId }, { title: `Asked by the API token "${token.name}": Turnover`, state: 'ok', rows: 1, who: m.editor.userId }])
    const march = byHand(monthInYear)['2026-03']!
    for (const { name } of await m.sql<Array<{ name: string }>>`select tablename as name from pg_tables where schemaname = 'public' and (tablename like 'data_%' or tablename like 'company_%' or tablename in ('audit_events', 'jobs', 'api_token_numbers'))`) {
      const [{ n }] = await m.sql.unsafe(`select count(*)::int as n from "${name}" t where to_jsonb(t)::text ~ '(^|[^0-9.-])${march.replace('.', '\\.')}([^0-9.-]|$)'`) as [{ n: number }]
      expect([name, n]).toEqual([name, 0])
    }
  })
})

describe('what can be asked', () => {
  test('a token hears of its numbers alone, and a person of all that count for them, with what they can be split by', async () => {
    const mine = (await token.call('GET', `${m.mapPath}/numbers`)).body
    expect(mine.numbers.map(({ id, unit, noDays, noToken, splits }: any) => [id, unit, noDays === null, noToken, splits.map(({ by }: { by: string }) => by)])).toEqual([
      ['complaints', null, false, null, ['complaint.state']], ['open-share', null, false, null, []], ['turnover', 'EUR', true, null, ['customer.region', 'invoice.sent_on']],
    ])
    const all = (await m.x.api.call(m.editor, 'GET', `${m.mapPath}/numbers`)).body
    expect([all.total, all.next]).toEqual([3, null])
    expect(all.numbers.find(({ id }: { id: string }) => id === 'turnover').splits.map(({ by, isPrivate }: any) => `${by}${isPrivate ? ' private' : ''}`)).toEqual([
      'customer.account_no private', 'customer.customer_no private', 'customer.email', 'customer.name', 'customer.region', 'invoice.customer_no private', 'invoice.no private', 'invoice.sent_on',
    ])
    const pages = await m.x.api.call(m.editor, 'GET', `${m.mapPath}/numbers?limit=2`)
    expect([pages.body.numbers.length, pages.body.next, (await m.x.api.call(m.editor, 'GET', `${m.mapPath}/numbers?limit=2&after=open-share`)).body.numbers.map(({ id }: { id: string }) => id)]).toEqual([2, 'open-share', ['turnover']])
    expect((await m.x.api.call(m.editor, 'GET', `${m.mapPath}/numbers?search=SHARE%20open`)).body.numbers.map(({ id }: { id: string }) => id)).toEqual(['open-share'])
    // one by its id: also where its words are those of others, which would stand before it
    const one = async (id: string, call: (path: string) => Promise<{ body: any }> = (path) => m.x.api.call(m.editor, 'GET', path)) => { const { body } = await call(`${m.mapPath}/numbers?id=${id}&limit=1`); return [body.numbers.map(({ id }: { id: string }) => id), body.next, body.total] }
    expect([await one('turnover'), await one('turn'), await one('turnover', (path) => token.call('GET', path))]).toEqual([[['turnover'], null, 1], [[], null, 0], [['turnover'], null, 1]])
  })

  test('a number with the longest name is given as any other, also to a token with the longest one', async () => {
    // its 119th character is the first half of an emoji: whatever is cut stays a text
    const title = `${'Complaints of our customers '.repeat(5).slice(0, 118)}${'🚚'.repeat(41)}`
    await m.change('number/complaints', { title })
    try {
      const long = await m.token(m.editor, { name: 'x'.repeat(80), numbers: [{ id: 'complaints' }] })
      const mine = await m.x.api.call(m.editor, 'GET', m.value('complaints'))
      expect([mine.status, mine.body.number?.title, mine.body.value]).toEqual([200, title, String(COMPLAINTS.length)])
      expect((await value('', 'complaints', long)).body.value).toBe(String(COMPLAINTS.length))
      const titles = (await m.sql`select title from data_questions_across where org_id = ${m.x.A} order by asked_at desc, id desc limit 2`).map(({ title }: { title: string }) => title)
      expect(titles).toEqual([`Asked by the API token "${'x'.repeat(80)}": ${title}`.slice(0, 119) + '…', `${title.slice(0, 118)}…`])
      // and so does each question to a source
      expect((await m.sql`select title from data_questions where org_id = ${m.x.A} and char_length(title) > 120`)).toHaveLength(0)
    } finally { await m.change('number/complaints', { title: 'Complaints' }) }
  })

  test('a field that says something about a person is private', async () => {
    const { content } = await m.map(m.editor, 'GET', '/entries/object/account')
    await m.change('object/account', { fields: { ...content.fields, email: { ...content.fields.email, personal: true } } })
    const all = (await m.x.api.call(m.editor, 'GET', `${m.mapPath}/numbers?search=turnover`)).body
    expect(all.numbers[0].splits.find(({ by }: { by: string }) => by === 'customer.email').isPrivate).toBe(true)
    await m.change('object/account', { fields: content.fields })
  })
})

describe('no value, and why', () => {
  const refused = async (query: string, id = 'turnover') => { const { status, body } = await token.call('GET', m.value(id, query)); return [status, body.error.details.reason ?? body.error.details.map(({ path, message }: any) => `${path} ${message}`).join('; '), body.error.message] as const }

  test('40 years by day, more lines than the source gives at once, and days that are none', async () => {
    const sent = await m.x.w.t.admin`select count(*)::int as n from data_questions`
    expect(await refused('from=1986-01-01&to=2026-12-31&by=day')).toEqual([422, 'too_many_lines', 'From 1986-01-01 to 2026-12-31 there are more than 10000 lines by day, and one answer has no more. Ask for fewer days, or by month.'])
    expect(await m.x.w.t.admin`select count(*)::int as n from data_questions`).toEqual(sent)
    // 40 years by month fit
    expect(linesOf(await value('from=1986-01-01&to=2026-12-31&by=month'))).toEqual(byHand(monthInYear))
    await m.limits(m.erp, { rows: 10 })
    const [status, reason, message] = await refused('by=month')
    expect([status, reason]).toEqual([422, 'too_many_lines'])
    expect(message).toContain('more than 9 lines')
    for (const [query, says] of [
      ['from=2026-02-30&to=2026-03-01', /^query\.from /], ['from=2026-03-01', /^query\.to is missing/], ['to=2026-03-01', /^query\.from is missing/], ['from=2026-03-02&to=2026-03-01', /^query\.to is before/], ['by=hour', /^query\.by\.0 is none of day/],
      ['by=month,month', /^query\.by names one of them twice/], ['by=month,year', /^query\.by names two units of time/], ['by=', /^query\.by/], ['by=a.b,c.d,e.f,g.h', /^query\.by/], ['from=2026-03-01&to=2026-03-02&who=me', /who/], ['by=month&by=year', /by/],
    ] as const) {
      const [code, why] = await refused(query)
      expect([query, code]).toEqual([query, 400])
      expect(why).toMatch(says)
    }
  }, 30_000)

  test('a number without a day has no months, and the sentence says what is missing in the map', async () => {
    for (const query of ['by=month', 'from=2026-01-01&to=2026-12-31']) {
      const [status, why] = await refused(query, 'complaints')
      expect([status, why]).toEqual([400, expect.stringContaining('Nobody has said on which day a row of "Complaints" counts')])
    }
  })

  test('a source that is away is 503, one over its limit is 422, and nothing of the other part is given', async () => {
    await m.set(m.crm, { limits: { ...m.crm.limits, seconds: 5 } })
    const release = await m.hold(m.crmShop)
    const [status, reason, message] = await refused('by=customer.region')
    await release()
    expect([status, reason]).toEqual([503, 'away'])
    expect(message).toContain('"CRM" gave no answer')
    expect((await m.x.w.t.admin`select details from audit_events where action = 'company_map.number_asked' order by occurred_at desc, id desc limit 1`)[0].details).toMatchObject({ entry: 'number/turnover', by: ['customer.region'], reason: 'away' })
  }, 30_000)
})

function monthInYear(one: { no: number }): string { return day(String(monthOf(one)).padStart(2, '0')) }
const sum = (groups: Record<string, string>): string => String(Math.round(Object.values(groups).reduce((all, one) => all + Number(one), 0) * 100) / 100)
async function waitsForSource(): Promise<void> {
  for (let time = 0; time < 300; time += 1) { if ((await m.sql`select 1 from data_questions where state = 'running'`).length > 0) return; await Bun.sleep(20) }
  throw new Error('no source was asked')
}

describe('a number over several sources', () => {
  test('made of a sum in each of two sources is right as a whole and for each group, rounded as money is', async () => {
    await m.write('number/per-complaint', { title: 'Euros for each complaint', thing: 'customer', formula: 'turnover / complaints', unit: 'EUR' })
    await m.approve('number/per-complaint')
    const both = await m.token(m.editor, { numbers: [{ id: 'per-complaint', by: ['customer.region'] }] })
    const shown = (cents: number, count: number): string => String(Number((cents / 100 / count).toFixed(2)))
    const inRegion = (region: string) => [INVOICES.reduce((all, { customer, cents }) => all + (regionOf(customer) === region ? cents : 0), 0), COMPLAINTS.filter(({ customer }) => regionOf(customer) === region).length] as const
    const whole = await value('', 'per-complaint', both)
    expect([whole.body.value, whole.body.sources.toSorted()]).toEqual([shown(INVOICES.reduce((all, { cents }) => all + cents, 0), COMPLAINTS.length), ['CRM', 'ERP']])
    const lines = linesOf(await value('by=customer.region', 'per-complaint', both))
    for (const region of ['North', "South's"]) expect([region, lines[region]]).toEqual([region, shown(...inRegion(region))])
  })
})

test('where the map has two ways to a field, the list says over which tables it goes, and the value that there is another one', async () => {
  const text = { type: 'string', description: 'A text.', agents_may: ['show', 'group', 'join'] }
  const joins = async (key: string, field: string) => { const { content } = await m.map(m.editor, 'GET', `/entries/${key}`); await m.change(key, { fields: { ...content.fields, [field]: { ...content.fields[field], agents_may: ['show', 'group', 'join'] } } }) }
  await joins('object/complaint', 'id')
  await joins('object/invoice', 'no')
  const entries = {
    'object/area': { title: 'Area', table: 'sales.debtors', key: ['customer_no'], questions: { connection: 'erp', time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] }, fields: { customer_no: text, code: { ...text, column: 'customer_no' } } },
    'link/account-area': { title: 'lies in', from: { object: 'account', fields: ['name'] }, to: { object: 'area', fields: ['customer_no'] }, many: 'from' },
    'link/complaint-invoice': { title: 'is about', from: { object: 'complaint', fields: ['id'] }, to: { object: 'invoice', fields: ['no'] }, many: 'from' },
  }
  for (const [key, content] of Object.entries(entries)) { await m.write(key, content); await m.approve(key) }
  const { numbers } = (await m.x.api.call(m.editor, 'GET', `${m.mapPath}/numbers`)).body
  const wayOf = (id: string, by: string) => numbers.find((one: any) => one.id === id).splits.find((one: any) => one.by === by).way
  expect([wayOf('complaints', 'area.code'), wayOf('complaints', 'customer.region'), wayOf('turnover', 'area.code')]).toEqual([['Account'], [], ['Customer']])
  const notes = async (id: string, by: string) => (await m.x.api.call(m.editor, 'GET', m.value(id, `by=${by}`))).body.notes.filter((one: string) => one.includes('way of the map'))
  expect([await notes('complaints', 'area.code'), await notes('turnover', 'area.code')]).toEqual([['"code (Area)" is found over "Account". Another way of the map leads there over "Invoice" and "Customer", and can give other lines.'], []])
  const program = await m.token(m.editor, { numbers: [{ id: 'complaints', by: ['area.code'] }] })
  expect((await program.call('GET', m.value('complaints', 'by=area.code'))).body.notes).toContain('"code (Area)" is found over "Account". Another way of the map leads there as well, and can give other lines.')
})
