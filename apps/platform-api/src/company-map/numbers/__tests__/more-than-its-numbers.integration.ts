/**
 * The ways in which a token could get more than the numbers that somebody chose for it (USE-9, threat D1 of docs/security/company-map.md). Each of them is tried against the routes of the
 * service with two real databases behind it, and none of them gives anything.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { COMPLAINTS } from '../../across/__tests__/across-world.ts'
import { type Answer, type NumbersWorld, numbersWorld } from './numbers-world.ts'

let m: NumbersWorld
type Token = Awaited<ReturnType<NumbersWorld['token']>>
let token: Token
let service: Token
const TURNOVER = [{ id: 'turnover', by: ['customer.region'] }]
const DAY = 86_400_000
beforeAll(async () => {
  m = await numbersWorld()
  await m.write('number/complaints', { title: 'Complaints', object: 'complaint', formula: 'count()' })
  await m.approve('number/complaints')
  await m.write('number/drafted', { title: 'Nobody approved it', object: 'complaint', formula: 'count()' })
  token = await m.token(m.editor, { numbers: TURNOVER })
  service = await m.token(m.admin, { numbers: TURNOVER, role: 'editor' })
}, 120_000)
afterAll(() => m?.close(), 60_000)
afterEach(() => m.reset())

const reasonOf = ({ status, body }: Answer): [number, string | undefined] => [status, body?.error?.details?.reason ?? body?.error?.code]
const ask = async (who: Token, query = '', id = 'turnover') => who.call('GET', m.value(id, query))
const sent = async (): Promise<number> => (await m.sql<[{ n: number }]>`select count(*)::int as n from data_questions`)[0].n
/** Nothing went to a source, whatever was answered. */
async function asksNothing(run: () => Promise<Answer>): Promise<Answer> {
  const before = await sent()
  const answer = await run()
  expect(await sent()).toBe(before)
  return answer
}
/** Both kinds of token. */
const both = (): Array<[string, Token]> => [['personal', token], ['service', service]]

describe('a token gets its numbers and nothing else', () => {
  test('1 to 3: another number, one that nobody has, and one that nobody approved are refused with the same words', async () => {
    for (const [, who] of both()) {
      const words = new Set<string>()
      for (const id of ['complaints', 'no-such-number', 'drafted']) {
        const answer = await asksNothing(() => ask(who, '', id))
        expect([id, ...reasonOf(answer)]).toEqual([id, 403, 'not_chosen'])
        words.add(answer.body.error.message)
      }
      expect(words.size).toBe(1)
    }
    // it works for its own
    for (const [kind, who] of both()) expect([kind, (await ask(who)).body.value]).toEqual([kind, '62370'])
  })

  test('4 to 6: a split that nobody chose, by the key of a customer, and by the table that leads there', async () => {
    for (const by of ['customer.name', 'customer.account_no', 'invoice.customer_no', 'invoice.no', 'customer.no_such_field', 'month,customer.name', 'customer.region,customer.name']) {
      expect([by, ...reasonOf(await asksNothing(() => ask(token, `by=${by}`)))]).toEqual([by, 403, 'not_chosen'])
    }
    // nobody can choose a split that gives single customers
    for (const by of ['customer.account_no', 'customer.customer_no', 'invoice.customer_no', 'invoice.no']) {
      const no = await m.token(m.admin, { numbers: [{ id: 'turnover', by: [by] }], status: 400 })
      expect(no.answer.body.error.details).toEqual([{ path: 'body.numbers[0].by[0]', message: expect.stringContaining('is no field for a token') }])
    }
  })

  test('7: a split that became one of single people after it was chosen', async () => {
    const { content } = await m.map(m.editor, 'GET', '/entries/object/account')
    const fields = content.fields as Record<string, object>
    // personal, or what hardly two rows share: a moment, an amount
    for (const more of [{ personal: true }, { format: 'date-time' }, { format: 'decimal' }]) {
      await m.change('object/account', { fields: { ...fields, region: { ...fields.region, ...more } } })
      for (const [, who] of both()) expect([more, ...reasonOf(await asksNothing(() => ask(who, 'by=customer.region')))]).toEqual([more, 403, 'private_split'])
      expect((await ask(token)).status).toBe(200)
    }
    await m.change('object/account', { fields })
    expect((await ask(token, 'by=customer.region')).status).toBe(200)
  })

  test('8: names, days and fields that are written to be something else', async () => {
    for (const id of ["turnover'--", 'turnover%20or%201=1', 'Turnover', '..%2f..%2fdata-connections', 'turnover%00', '%F0%9F%92%B6', 'a'.repeat(200)]) {
      const answer = await asksNothing(() => token.call('GET', `${m.mapPath}/numbers/${id}/value`))
      expect([id, [400, 403, 404].includes(answer.status)]).toEqual([id, true])
    }
    for (const query of ["by=customer.region)%20FROM%20complaint--", 'by=sum(invoice.amount)', 'by="customer".region', "from=2026-01-01'%20or%20true&to=2026-02-01", 'from=2026-01-01&to=last%20month', 'by=customer.region%3B%20select%201', 'by=region', 'question=select%201', 'userId=x', 'by[]=month']) {
      expect([query, (await asksNothing(() => ask(token, query))).status]).toEqual([query, 400])
    }
  })

  test('9: the list names its own numbers and splits alone', async () => {
    for (const [, who] of both()) {
      const { text, body } = await who.call('GET', `${m.mapPath}/numbers?search=&limit=100`)
      expect([body.total, body.numbers.map(({ id, splits }: any) => [id, splits.map(({ by }: any) => by)])]).toEqual([1, [['turnover', ['customer.region']]]])
      expect(text).not.toMatch(/complaint|drafted|account_no|email/i)
      expect((await who.call('GET', `${m.mapPath}/numbers?search=complaints`)).body).toEqual({ numbers: [], next: null, total: 0 })
    }
  })

  test('10 to 15: the map, its versions, the sources, their questions and notes, drafts and approvals are not for it', async () => {
    const connection = `/api/v1/orgs/${m.x.A}/data-connections/${m.erp.id}`
    const tries: Array<[string, string, object?]> = [
      ['GET', `${m.mapPath}`], ['GET', `${m.mapPath}/entries`], ['GET', `${m.mapPath}/entries/number/turnover`], ['GET', `${m.mapPath}/entries/number/turnover/history`], ['GET', `${m.mapPath}/versions`], ['GET', `${m.mapPath}/uses?entry=number/turnover`],
      ['POST', `${m.mapPath}/values`, { id: 'complaints', before: { at: new Date(m.x.w.clock.now).toISOString() }, after: { at: new Date(m.x.w.clock.now).toISOString() } }],
      ['POST', `${m.mapPath}/drafts`, { from: 'dbt', entries: [{ kind: 'number', content: { id: 'mine', title: 'Mine' } }] }], ['POST', `${m.mapPath}/entries`, { kind: 'number', content: { id: 'mine', title: 'Mine' } }],
      ['POST', `${m.mapPath}/entries/number/drafted`, { decision: 'approve', seen: 'x', revision: 1 }],
      ['GET', `/api/v1/orgs/${m.x.A}/data-connections`], ['GET', connection], ['GET', `${connection}/questions`], ['POST', `${connection}/questions`, { title: 'All of it', statement: 'select * from sales.invoices' }], ['GET', `${connection}/notes`],
    ]
    for (const [, who] of both()) {
      for (const [method, path, body] of tries) {
        const answer = await asksNothing(() => who.call(method, path, body))
        expect([method, path, answer.status >= 400 && answer.status < 500, answer.text.match(/62370|sales\.invoices|Customer \d/)]).toEqual([method, path, true, null])
      }
    }
    const [{ n }] = await m.sql<[{ n: number }]>`select count(*)::int as n from company_map_entries where org_id = ${m.x.A} and entry_id = 'mine'`
    expect(n).toBe(0)
  })

  test('16 and 17: it cannot choose more numbers for itself, and makes no other token', async () => {
    for (const [, who] of both()) {
      const tries: Array<[string, string, object?]> = [
        ['GET', `/api/v1/orgs/${m.x.A}/api-tokens/${who.id}/numbers`], ['PUT', `/api/v1/orgs/${m.x.A}/api-tokens/${who.id}/numbers`, { numbers: [{ id: 'complaints' }] }],
        ['POST', `/api/v1/orgs/${m.x.A}/me/api-tokens`, { name: 'more', scopes: ['company_map:read'] }], ['POST', `/api/v1/orgs/${m.x.A}/api-tokens`, { name: 'more', scopes: ['company_map:read'], role: 'admin' }], ['GET', `/api/v1/orgs/${m.x.A}/api-tokens`],
      ]
      for (const [method, path, body] of tries) expect([method, path, [401, 403].includes((await who.call(method, path, body)).status)]).toEqual([method, path, true])
    }
    expect((await m.sql`select number_id as id from api_token_numbers where org_id = ${m.x.A} order by 1`).map((row: { id?: unknown }) => row.id)).toEqual(['turnover', 'turnover'])
  })
})

describe('what somebody agreed to, and no more', () => {
  test('18: a number that adds up something else, or uses another number, is not given until somebody chooses it anew', async () => {
    await m.write('number/ratio', { title: 'Ratio', thing: 'customer', formula: '2 * complaints' })
    await m.approve('number/ratio')
    const ratio = await m.token(m.editor, { numbers: [{ id: 'ratio' }] })
    await m.change('number/ratio', { formula: 'turnover / complaints' })
    expect(reasonOf(await asksNothing(() => ask(ratio, '', 'ratio')))).toEqual([409, 'grew'])
    const { content } = await m.map(m.editor, 'GET', '/entries/number/turnover')
    // counting the rows that are added up anyway shows nothing new, and neither does a condition that leaves some out
    for (const [change, says] of [[{ formula: 'sum(amount) + count()' }, [200, undefined]], [{ where: "customer_no != '0000000001'" }, [200, undefined]], [{ formula: 'max(amount)' }, [409, 'grew']], [{ object: 'complaint', formula: 'count()' }, [409, 'grew']]] as const) {
      await m.change('number/turnover', { where: undefined, ...content, ...change, ...('object' in change && { day: undefined, unit: undefined }) })
      for (const [, who] of both()) expect([change, ...reasonOf(await ask(who))]).toEqual([change, ...says])
      const [listed, looked] = [await token.call('GET', `${m.mapPath}/numbers`), await m.x.api.call(m.editor, 'GET', `/api/v1/orgs/${m.x.A}/api-tokens/${token.id}/numbers`)]
      expect([listed.body.numbers[0].noToken, looked.body.numbers[0].why]).toEqual(says[0] === 200 ? [null, null] : [expect.stringContaining('choose it anew'), expect.stringContaining('choose it anew')])
    }
    // somebody looks at it and agrees
    await m.x.api.call(m.editor, 'PUT', `/api/v1/orgs/${m.x.A}/api-tokens/${token.id}/numbers`, { numbers: [{ id: 'turnover' }] })
    expect((await ask(token)).body.value).toBe(String(COMPLAINTS.length))
    await m.change('number/turnover', { where: undefined, ...content })
    expect(reasonOf(await ask(token))).toEqual([409, 'grew'])
    await m.x.api.call(m.editor, 'PUT', `/api/v1/orgs/${m.x.A}/api-tokens/${token.id}/numbers`, { numbers: TURNOVER })
    for (const [, who] of both()) expect((await ask(who)).body.value).toBe('62370')
  })

  test('19: a number that lost its approval is gone for the token, and comes back with it', async () => {
    const now = await m.map(m.admin, 'GET', '/entries/number/turnover')
    await m.map(m.admin, 'POST', '/entries/number/turnover', { decision: 'stop', revision: now.revision, note: 'It is wrong.' })
    for (const [, who] of both()) {
      const answer = await asksNothing(() => ask(who))
      expect([...reasonOf(answer), answer.body.error.message]).toEqual([404, 'not_there', expect.stringContaining('does not count in the company map now')])
      expect((await who.call('GET', `${m.mapPath}/numbers`)).body.numbers).toEqual([])
    }
    await m.approve('number/turnover')
    expect((await ask(token)).status).toBe(200)
  })

  test('20: a source in which each person sees their own rows gives a token nothing, and nobody can choose it for one', async () => {
    await m.set(m.erp, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'invoices', sees: 'own', column: 'customer_no', is: 'address', field: null }] } })
    const closed = await ask(token)
    expect(reasonOf(closed)).toEqual([409, 'closed'])
    expect(closed.text).not.toContain('62370')
    const no = await m.token(m.editor, { numbers: TURNOVER, status: 400 })
    expect(no.answer.body.error.details[0]).toEqual({ path: 'body.numbers[0].id', message: expect.stringContaining('each person sees their own rows') })
    expect((await m.x.api.call(m.editor, 'GET', `${m.mapPath}/numbers?search=turnover`)).body.numbers[0].noToken).toContain('A token is no person')
  })

  test('21: whoever chose the numbers loses the right to the source: nothing more is given, and nothing of the source is said', async () => {
    await m.set(m.erp, { audience: { of: 'people', people: [m.owner.userId] } })
    const answer = await asksNothing(() => ask(token))
    expect(reasonOf(answer)).toEqual([404, 'not_there'])
    expect(answer.text).not.toMatch(/ERP|invoice/i)
    expect((await token.call('GET', `${m.mapPath}/numbers`)).body.numbers).toEqual([])
    // an administrator looks after the databases, so the one of the organisation still has a name behind it that may ask
    expect((await ask(service)).status).toBe(200)
  })

  test('22: whoever chose the numbers of a token of the organisation has left, or lost their role', async () => {
    await m.sql`update memberships set role = 'viewer' where org_id = ${m.x.A} and user_id = ${m.admin.userId}`
    const viewer = reasonOf(await asksNothing(() => ask(service)))
    await m.sql`delete from memberships where org_id = ${m.x.A} and user_id = ${m.admin.userId}`
    const gone = await asksNothing(() => ask(service))
    const list = await service.call('GET', `${m.mapPath}/numbers`)
    await m.sql`insert into memberships (org_id, user_id, role) values (${m.x.A}, ${m.admin.userId}, 'admin')`
    expect([viewer, reasonOf(gone), list.status]).toEqual([[403, 'nobody'], [403, 'not_chosen'], 200])
    expect(list.body.numbers).toEqual([])
    // invited again later, they open nothing again in silence: somebody has to choose the numbers anew
    expect(reasonOf(await asksNothing(() => ask(service)))).toEqual([403, 'not_chosen'])
    expect((await m.x.api.call(m.admin, 'PUT', `/api/v1/orgs/${m.x.A}/api-tokens/${service.id}/numbers`, { numbers: [{ id: 'turnover' }] })).status).toBe(200)
    expect((await ask(service)).status).toBe(200)
  })

  test('23: a column that is hidden later is given to nobody', async () => {
    await m.set(m.erp, { hidden: [{ schema: 'sales', table: 'invoices', column: 'amount', shown: 'nothing' }] })
    const answer = await ask(token)
    expect([reasonOf(answer), answer.text.includes('62370')]).toEqual([[409, 'closed'], false])
  })
})

describe('whose token it is', () => {
  test('24: the address of another organisation is one that is not there, and its people choose nothing for a token of this one', async () => {
    for (const [, who] of both()) for (const path of ['/numbers', '/numbers/turnover/value']) expect((await asksNothing(() => who.call('GET', `/api/v1/orgs/${m.x.c.orgB.id}/company-map${path}`))).status).toBe(404)
    const path = `/api/v1/orgs/${m.x.A}/api-tokens/${token.id}/numbers`
    expect((await m.x.api.call(m.x.outsider, 'GET', path)).status).toBe(404)
    expect((await m.x.api.call(m.x.outsider, 'PUT', path, { numbers: [{ id: 'complaints' }] })).status).toBe(404)
    // nor do others of this one: a token is that of its person
    for (const who of [m.admin, m.owner, m.viewer]) expect([(await m.x.api.call(who, 'GET', path)).status, (await m.x.api.call(who, 'PUT', path, { numbers: [{ id: 'complaints' }] })).status]).toEqual([404, 404])
    for (const who of [m.editor, m.viewer]) expect((await m.x.api.call(who, 'PUT', `/api/v1/orgs/${m.x.A}/api-tokens/${service.id}/numbers`, { numbers: [{ id: 'complaints' }] })).status).toBe(404)
  })

  test('25: a token without the right, with another one, revoked or over is refused, and the first one hears which right it lacks', async () => {
    for (const scopes of [['org:read'], ['company_map:read', 'company_map:write', 'data:read']]) {
      const other = await m.token(m.editor, { scopes })
      const answer = await asksNothing(() => ask(other))
      expect([answer.status, answer.text.includes('company_map:ask')]).toEqual([403, true])
    }
    const over = await m.token(m.editor, { numbers: TURNOVER })
    expect((await ask(over)).status).toBe(200)
    await m.x.api.call(m.editor, 'DELETE', `/api/v1/orgs/${m.x.A}/me/api-tokens/${over.id}`)
    expect((await asksNothing(() => ask(over))).status).toBe(401)
    const now = m.x.w.clock.now
    try {
      m.x.w.clock.now = now + 400 * DAY
      expect((await asksNothing(() => ask(token))).status).toBe(401)
    } finally {
      m.x.w.clock.now = now
    }
  })
})

describe('in the middle of a question', () => {
  test('the token is revoked, the number is taken from it, and the right of its person ends: nothing is given', async () => {
    const waits = async () => { for (let time = 0; time < 300; time += 1) { if ((await m.sql`select 1 from data_questions where state = 'running'`).length > 0) return; await Bun.sleep(20) } throw new Error('no source was asked') }
    const during = async (change: (who: Token) => Promise<unknown>) => {
      const who = await m.token(m.editor, { numbers: TURNOVER })
      const release = await m.hold(m.erpShop)
      const asked = ask(who)
      await waits()
      await change(who)
      await release()
      const answer = await asked
      expect(answer.text).not.toContain('62370')
      return reasonOf(answer)
    }
    expect(await during((who) => m.x.api.call(m.editor, 'DELETE', `/api/v1/orgs/${m.x.A}/me/api-tokens/${who.id}`))).toEqual([403, 'not_chosen'])
    expect(await during((who) => m.x.api.call(m.editor, 'PUT', `/api/v1/orgs/${m.x.A}/api-tokens/${who.id}/numbers`, { numbers: [{ id: 'complaints' }] }))).toEqual([403, 'not_chosen'])
    expect(await during(() => m.set(m.erp, { audience: { of: 'people', people: [m.owner.userId] } }))).toEqual([409, 'closed'])
  }, 60_000)
})

describe('what stands in the audit log', () => {
  test('each question of a token with its entry, days and version, each refusal with its reason, and never a value', async () => {
    const who = await m.token(m.editor, { numbers: TURNOVER })
    await ask(who, 'from=2026-03-01&to=2026-03-31')
    await ask(who, '', 'complaints')
    await m.x.api.call(m.editor, 'PUT', `/api/v1/orgs/${m.x.A}/api-tokens/${who.id}/numbers`, { numbers: [{ id: 'complaints', by: ['complaint.state'] }] })
    const rows = (await m.sql`select action, actor_type as actor, outcome, details from audit_events where target_id = ${who.id} order by occurred_at, id`).map((row: object) => ({ ...row })) as unknown as Array<{ action: string; actor: string; outcome: string; details: object }>
    expect(rows.map(({ action, actor, outcome, details }) => [action, actor, outcome, details])).toEqual([
      ['api_token.created', 'user', 'success', expect.objectContaining({ scopes: ['company_map:ask'] })],
      ['api_token.numbers_chosen', 'user', 'success', { numbers: TURNOVER, removed: [] }],
      ['company_map.number_asked', 'api_token', 'success', { entry: 'number/turnover', from: '2026-03-01', to: '2026-03-31', by: [], reason: null, version: expect.any(String) }],
      ['company_map.number_asked', 'api_token', 'denied', { entry: 'number/complaints', from: null, to: null, by: [], reason: 'not_chosen', version: null }],
      ['api_token.numbers_chosen', 'user', 'success', { numbers: [{ id: 'complaints', by: ['complaint.state'] }], removed: ['turnover'] }],
    ])
    // it stands among the places that use the number, for whoever may see the token
    const uses = async (id: string) => (await m.map(m.editor, 'GET', `/uses?entries=${id}`)).uses.filter(({ part, title }: any) => part === 'program' && title === who.name).length
    expect([await uses('number/complaints'), await uses('number/turnover')]).toEqual([1, 0])
  })
})
