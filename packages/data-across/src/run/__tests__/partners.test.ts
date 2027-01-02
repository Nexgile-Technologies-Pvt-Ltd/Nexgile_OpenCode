/** How many rows find no partner in another source (#2461): worked out by hand, held against one database by chance, and what becomes of it when a source is away, or when somebody may see only a part. */
import { describe, expect, test } from 'bun:test'
import { type Askable, askableOf, checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { dice, inOneDatabase, pairedMap, THREE_ACROSS, THREE_MAP, THREE_MOVED_MAP, THREE_OBJECTS, THREE_TODAY, threeSources } from '../../../bench/index.ts'
import { putTogether, type Row } from '../../join/index.ts'
import { type Plan, type PlanPart, planQuestion, tellPlan, type ToPlan } from '../../plan/index.ts'
import { type AmongKeys, type PartnersFound, type RunResult, runPlan, type Source } from '../index.ts'
import { levelOf } from '../partners.ts'
import { MadeUpSources } from './made-up-sources.ts'

const askableAs = (role: string): Askable => askableOf(THREE_MAP, THREE_OBJECTS, () => true, [role], THREE_ACROSS)
const [BOSS, SALES] = [askableAs('boss'), askableAs('sales')]
const questionOf = (sql: string, askable = BOSS): CheckedQuestion => {
  const found = checkQuestion(sql, askable, { today: THREE_TODAY, limit: 100 })
  if (!found.ok) throw new Error(`${sql}\n${found.problems[0]!.message}`)
  return found.question
}
const planOf = (sql: string, more: Partial<ToPlan> = {}, askable = BOSS): Plan => {
  const made = planQuestion({ question: questionOf(sql, askable), tables: askable.tables, rowsOf: () => 100, partners: { extraParts: 6 }, ...more })
  if (!made.ok) throw new Error(made.message)
  return made.plan
}
const asker = { id: 'u-1', email: 'mia@acme.test' }
/** The CRM gives its customers another key, so a contact names a customer by a field that is none. Where it is the key, the contact itself is counted. */
const BY_NUMBER = ((): Askable => {
  const own = structuredClone(THREE_MAP) as { objects: Record<string, { key: unknown }> }
  own.objects.account!.key = ['number']
  return askableOf(own as unknown as typeof THREE_MAP, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
})()
type Given = Record<string, Array<Record<string, string>>>
const sourcesWith = (given: Given, askable = BOSS) => MadeUpSources.with(THREE_OBJECTS.map((id) => { const { fields } = askable.tables.find((table) => table.id === id)!; return { id, fields, rows: (given[id] ?? []).map((one): Row => Object.keys(fields).map((name) => one[name] ?? null)) } }))
const good = (result: RunResult): Extract<RunResult, { ok: true }> => { if (!result.ok) throw new Error(`${result.why}: ${result.message}`); return result }
/** Parts that are asked to count who has no partner, whatever comes. */
const extraOf = (plan: Plan): PlanPart[] => plan.parts.filter(({ isExtra, isIfNeeded }) => isExtra && !isIfNeeded)
/** `3 of 7 Ticket (crm …) without Customer: 2 keys` */
const said = (one: PartnersFound): string => `${one.kind} ${one.of.title} in ${one.of.connection} without ${one.partner.title} in ${one.partner.connection}: ${one.notCounted ?? `${one.without} of ${one.rows}, ${one.keys} keys, ${one.level}`}`

// of seven tickets two name a customer that the ERP does not know, one names none
const COMPANY: Given = {
  debtor: [{ kunnr: '0000000001', country: 'DE', name: 'One' }, { kunnr: '0000000002', country: 'AT', name: 'Two' }, { kunnr: '0000000003', country: 'AT', name: 'Three' }],
  account: [{ id: 'A1', number: 'C-0001', region: 'North' }, { id: 'A3', number: 'C-3', region: 'South' }],
  client: [{ id: '1', language: 'de' }],
  ticket: [
    { id: '1', client_no: '#1', state: 'open', minutes: '10', company: '10', invoice_no: '1' }, { id: '2', client_no: '1', state: 'open', minutes: '20', company: '10', invoice_no: '2' }, { id: '3', client_no: '2', state: 'closed', minutes: '5' },
    { id: '4', client_no: '8', state: 'open', minutes: '7' }, { id: '5', client_no: '#8', state: 'closed', minutes: '8', company: '10', invoice_no: '1' }, { id: '6', client_no: '3', state: 'open', minutes: '2' }, { id: '7', state: 'open', minutes: '1', company: '10', invoice_no: '9' },
  ],
  invoice: [{ company: '10', no: '1', kunnr: '0000000001', amount: '100' }, { company: '10', no: '2', kunnr: '0000000001', amount: '20' }],
}
const ask = async (sql: string, more: Partial<ToPlan> = {}, given = COMPANY, askable = BOSS) => {
  const plan = planOf(sql, more, askable)
  const sources = await sourcesWith(given, askable)
  const result = good(await runPlan(plan, sources.source(), { asker }))
  return { plan, lines: result.answer.rows, partners: result.partners.map(said), found: result.partners, sources }
}

describe('whose rows find no partner', () => {
  test('a ticket of a customer that the ERP does not know is in no line, and that is said', async () => {
    const { lines, partners, plan } = await ask('select c.country, count(*) from ticket t join customer c on c.kunnr = t.client_no group by 1 order by 1')
    expect(lines).toEqual([['AT', '2'], ['DE', '2']])
    // the two tickets of customer 8 are two rows and one key, and the one without a customer has no key
    expect(partners).toEqual(['lost Ticket in support without Customer in erp: 3 of 7, 1 keys, no_number'])
    expect(extraOf(plan)).toEqual([])
  })
  test('only among the rows that the question is about', async () => {
    expect((await ask("select c.country, count(*) from ticket t join customer c on c.kunnr = t.client_no where t.state = 'closed' group by 1")).partners).toEqual(['lost Ticket in support without Customer in erp: 1 of 2, 1 keys, no_number'])
    // those with an invoice: a ticket without one is not in the question
    const { lines, partners } = await ask('select c.country, count(*) from ticket t join customer c on c.kunnr = t.client_no join invoice i on i.company = t.company and i.no = t.invoice_no group by 1')
    expect(lines).toEqual([['DE', '2']])
    expect(partners.toSorted()).toEqual(['lost Ticket in support without Customer in erp: 1 of 3, 1 keys, no_number', 'lost Ticket in support without Invoice in erp: 2 of 4, 0 keys, no_number'])
  })
  test('customers were chosen, so the ERP is asked once more for the keys alone', async () => {
    const { lines, partners, plan, sources } = await ask("select c.kunnr, sum(t.minutes) from customer c join ticket t on t.client_no = c.kunnr where c.country = 'AT' group by 1 order by 1", { rowsOf: (id) => (id === 'ticket' ? 1_000 : 10) })
    expect(lines).toEqual([['0000000002', '5'], ['0000000003', '2']])
    expect(partners).toEqual(['lost Ticket in support without Customer in erp: 3 of 7, 1 keys, no_number'])
    const extra = extraOf(plan)
    expect(extra.map(({ connection, keys }) => [connection, keys?.part ?? null])).toEqual([['support', null], ['erp', extra[0]!.id]])
    // nothing but keys and how many rows have each of them
    expect(extra.map(({ fields }) => Object.keys(fields))).toEqual([['client_no', 'rows', 'client_no_key'], ['kunnr', 'kunnr_key']])
    expect(sources.asked.filter(({ part }) => extra.some(({ id }) => id === part)).map(({ sql }) => /country/.test(sql))).toEqual([false, false])
    expect(tellPlan(plan).filter((line) => line.startsWith('Beside it'))).toEqual(['Beside it support: Ticket, keys and counts alone, to see which rows have no partner.', 'Beside it erp: Debtor, keys and counts alone, to see which rows have no partner.'])
  })
  test('customers with an open ticket: a ticket of nobody is missing there too', async () => {
    const { lines, partners } = await ask("select c.country, count(*) from customer c where exists (select 1 from ticket t where t.client_no = c.kunnr and t.state = 'open') group by 1 order by 1")
    expect(lines).toEqual([['AT', '1'], ['DE', '1']])
    expect(partners).toEqual(['lost Ticket in support without Customer in erp: 2 of 5, 1 keys, no_number'])
    // and nobody knows whether a customer without one has one of them
    expect((await ask("select count(*) from customer c where not exists (select 1 from ticket t where t.client_no = c.kunnr and t.state = 'closed')")).partners).toEqual(['lost Ticket in support without Customer in erp: 1 of 2, 1 keys, no_number'])
  })
  describe('where the question chooses by what another source knows of a customer', () => {
    // three customers of the CRM have somebody to call, and the ERP does not know one of them. Customer 2 is in the ERP alone
    const people: Given = { ...COMPANY, account: [...COMPANY.account!, { id: 'A8', number: 'c-008', region: 'North' }], contact: [{ id: 'P1', account_id: 'A1', age: '40' }, { id: 'P2', account_id: 'A1', age: '20' }, { id: 'P3', account_id: 'A8', age: '50' }, { id: 'P4', account_id: 'A3', age: '30' }] }
    const withContact = (more = '') => `exists (select 1 from contact k where k.account_id = c.id${more})`
    test('whoever was chosen can be missing, and a customer without a record there never is', async () => {
      const { lines, partners, plan } = await ask(`select c.country, count(*) from customer c where ${withContact()} group by 1 order by 1`, { rowsOf: (id) => (id === 'contact' ? 5 : 1_000) }, people, BY_NUMBER)
      expect(lines).toEqual([['AT', '1'], ['DE', '1']])
      expect(partners).toEqual(['lost Customer in crm without Customer in erp: 1 of 3, 1 keys, no_number'])
      // the contacts were asked first, so everything is there
      expect(extraOf(plan)).toEqual([])
      // where a contact names the very record of a customer, the contacts are counted
      expect((await ask(`select count(*) from customer c where ${withContact()}`, {}, people)).partners).toEqual(['lost Contact in crm without Customer in erp: 1 of 4, 1 keys, no_number'])
      expect((await ask(`select count(*) from customer c where ${withContact(' and k.age < 50')}`, {}, people, BY_NUMBER)).partners).toEqual(['lost Customer in crm without Customer in erp: 0 of 2, 0 keys, none'])
      expect((await ask(`select count(*) from customer c where ${withContact()} and c.region = 'South'`, {}, people, BY_NUMBER)).partners).toEqual(['lost Customer in crm without Customer in erp: 0 of 1, 0 keys, none'])
    })
    test('also when what is added up lies in the other source, or in a third one that has a list of them', async () => {
      const turnover = await ask(`select sum(i.amount) from invoice i join customer c on c.kunnr = i.kunnr where ${withContact()}`, {}, people, BY_NUMBER)
      expect([turnover.lines, turnover.partners]).toEqual([[['120']], ['lost Customer in crm without Customer in erp: 1 of 3, 1 keys, no_number']])
      // of the customers with somebody to call the Support has the first one in its list, and it does not matter that nobody knows customer 8 of two tickets
      const tickets = await ask(`select count(*) from ticket t join customer c on c.kunnr = t.client_no where ${withContact()}`, { rowsOf: (id) => (id === 'ticket' ? 100_000 : id === 'contact' ? 5 : 1_000) }, people, BY_NUMBER)
      expect(tickets.lines).toEqual([['3']])
      expect(tickets.partners.toSorted()).toEqual(['lost Customer in crm without Customer in erp: 1 of 3, 1 keys, no_number', 'lost Customer in erp without Customer in support: 1 of 2, 1 keys, no_number'])
      expect(extraOf(tickets.plan).map(({ connection, tables, fields }) => [connection, tables.map(({ id }) => id), Object.keys(fields)])).toEqual([['support', ['client'], ['id', 'id_key']]])
    })
    test('customers without one: nobody knows whether one of them is the one of a contact that has no customer', async () => {
      const without = `select count(*) from customer c where not ${withContact()}`
      const { lines, partners } = await ask(without, {}, people, BY_NUMBER)
      expect([lines, partners]).toEqual([[['1']], ['lost Customer in crm without Customer in erp: 1 of 3, 1 keys, no_number']])
      // where its own source cannot say who has one, nobody asks it for all of them
      expect((await ask(without, { canChoose: () => false, rowsOf: (id) => (id === 'debtor' ? 1 : 1_000) }, people, BY_NUMBER)).partners).toEqual([])
    })
    test('a few customers were asked for: their own source says who of all was chosen, or that could not be counted', async () => {
      const one = `select count(*) from customer c where c.kunnr = '0000000001' and ${withContact()}`
      const rowsOf = (id: string) => (id === 'debtor' ? 1 : 1_000)
      const { lines, partners, plan, sources } = await ask(one, { rowsOf }, people, BY_NUMBER)
      // one of those with a contact is not in the ERP, and the customer who was asked for is in both
      expect([lines, partners]).toEqual([[['1']], ['lost Customer in crm without Customer in erp: 1 of 3, 1 keys, below']])
      const extra = extraOf(plan)
      expect(extra.map(({ connection, tables }) => [connection, tables.map(({ id }) => id)])).toEqual([['crm', ['account', 'contact']], ['erp', ['debtor']]])
      expect(sources.asked.filter(({ part }) => part === extra[0]!.id).map(({ sql }) => /contact/.test(sql))).toEqual([true])
      expect((await ask(one, { rowsOf, canChoose: () => false }, people, BY_NUMBER)).partners).toEqual(['lost Customer in crm without Customer in erp: not_possible'])
    })
  })
  describe('two lists that do not have the same customers', () => {
    // all ten customers have somebody to call, the Support knows two of them, and a few that the ERP does not know
    const no = (n: number): string => String(n).padStart(10, '0')
    const ten = Array.from({ length: 10 }, (_, at) => at + 1)
    const world = (strangers: number, nobodys = 0): Given => ({
      debtor: ten.map((n) => ({ kunnr: no(n), country: 'DE', name: `No. ${n}` })), account: ten.map((n) => ({ id: `A${n}`, number: `C-${n}`, region: 'North' })), contact: ten.map((n) => ({ id: `P${n}`, account_id: `A${n}`, age: '40' })),
      client: [1, 2, ...Array.from({ length: strangers }, (_, at) => 90 + at)].map((n) => ({ id: String(n), language: 'de' })),
      ticket: [1, 1, 2, ...Array.from({ length: strangers }, (_, at) => 90 + at), ...Array.from({ length: nobodys }, () => null)].map((n, at) => ({ id: String(at + 1), state: 'open', minutes: '5', ...(n !== null && { client_no: `#${n}` }) })),
    })
    const IN_THE_ERP = 'lost Customer in crm without Customer in erp: 0 of 10, 0 keys, none'
    const TICKETS = `select count(*) from ticket t join customer c on c.kunnr = t.client_no where exists (select 1 from contact k where k.account_id = c.id)`
    const rowsOf = (id: string) => (id === 'ticket' ? 100_000 : 1_000)
    const late = ({ plan, sources }: Awaited<ReturnType<typeof ask>>) => { const own = new Set(plan.parts.filter(({ isIfNeeded }) => isIfNeeded).map(({ id }) => id)); return sources.asked.filter(({ part }) => own.has(part)).length }

    test('most of them never had a ticket, so there is a number, and how many they are is said', async () => {
      const all = await ask(TICKETS, { rowsOf }, world(0), BY_NUMBER)
      expect([all.lines, all.partners, late(all)]).toEqual([[['3']], ['lost Customer in erp without Customer in support: 8 of 10, 8 keys, below', IN_THE_ERP], 2])
      const told = (isAsked: boolean) => tellPlan(all.plan, undefined, () => isAsked).filter((line) => line.startsWith('Many had none'))
      expect([told(false), told(true)[0]]).toEqual([[], 'Many had none, so then support: Ticket too, keys and counts alone: what is missing has no partner in either of the two.'])
    })
    test('no more is missing than has no partner in either of the two: of ten customers one can be the stranger of a ticket, and that stands beside the number', async () => {
      const [stranger, nobody] = [await ask(TICKETS, { rowsOf }, world(1), BY_NUMBER), await ask(TICKETS, { rowsOf }, world(0, 1), BY_NUMBER)]
      expect([stranger.lines, stranger.partners]).toEqual([[['3']], ['lost Customer in erp without Customer in support: 8 of 10, 8 keys, below', 'lost Ticket in support without Customer in erp: 1 of 4, 1 keys, beside', IN_THE_ERP]])
      // a ticket that names nobody can be the one of each of them
      expect([nobody.lines, nobody.partners]).toEqual([[['3']], ['lost Customer in erp without Customer in support: 8 of 10, 8 keys, below', 'lost Ticket in support without Customer in erp: 1 of 4, 0 keys, beside', IN_THE_ERP]])
    })
    test('when it can be too many, and when nobody can look, there is no number', async () => {
      const NONE = ['lost Customer in erp without Customer in support: 8 of 10, 8 keys, no_number', IN_THE_ERP]
      expect((await ask(TICKETS, { rowsOf }, world(3), BY_NUMBER)).partners).toEqual(NONE)
      const [plan, source] = [planOf(TICKETS, { rowsOf }, BY_NUMBER), (await sourcesWith(world(0), BY_NUMBER)).source()]
      const late = new Set(plan.parts.filter(({ isIfNeeded }) => isIfNeeded).map(({ id }) => id))
      const isAway = async (ask: Source['ask']) => { const result = good(await runPlan(plan, { ...source, ask }, { asker })); return [result.answer.rows, result.partners.map(said)] }
      expect(await isAway(async function* (part, among, signal) { if (late.has(part.id)) throw new Error('It is away.'); yield* source.ask(part, among, signal) })).toEqual([[['3']], NONE])
    })
    test('whoever sees only some rows there hears that nobody counted, and has a number: no source is asked for it', async () => {
      const inPart = async (given: Given) => {
        const [plan, sources] = [planOf(TICKETS, { rowsOf }, BY_NUMBER), await sourcesWith(given, BY_NUMBER)]
        const late = new Set(plan.parts.filter(({ isIfNeeded }) => isIfNeeded).map(({ id }) => id))
        const { answer, partners } = good(await runPlan(plan, { ...sources.source(), seesAll: (part) => !late.has(part.id) }, { asker }))
        return [answer.rows, partners.map(said), sources.asked.filter(({ part }) => late.has(part)).length]
      }
      expect(await inPart(world(0))).toEqual([[['3']], ['lost Customer in erp without Customer in support: 8 of 10, 8 keys, beside', 'lost Ticket in support without Customer in erp: rights', IN_THE_ERP], 0])
      // none of ten, and none of thirty: there the two lists do not find each other
      const none = (many: number): Given => { const all = Array.from({ length: many }, (_, at) => at + 1); return { ...world(3), debtor: all.map((n) => ({ kunnr: no(n), country: 'DE', name: `No. ${n}` })), account: all.map((n) => ({ id: `A${n}`, number: `C-${n}`, region: 'North' })), contact: all.map((n) => ({ id: `P${n}`, account_id: `A${n}`, age: '40' })), client: [{ id: '90', language: 'de' }] } }
      expect((await inPart(none(10)))[1]).toContain('lost Customer in erp without Customer in support: 10 of 10, 10 keys, beside')
      expect((await inPart(none(30)))[1]).toContain('lost Customer in erp without Customer in support: 30 of 30, 30 keys, no_number')
    })
    test('the same where the map gives somebody only some of the rows', async () => {
      const inTheNorth = "select count(*) from ticket t where exists (select 1 from customer c where c.kunnr = t.client_no and c.region = 'North')"
      const three: Given = { ...world(0), debtor: world(0).debtor!.slice(0, 3) }
      expect((await ask(inTheNorth, { rowsOf }, three, SALES)).partners).toEqual([
        'lost Customer in erp without Customer in support: rights', 'lost Customer in crm without Customer in erp: 7 of 10, 7 keys, beside', 'lost Customer in erp without Customer in crm: rights',
      ])
      // whoever sees all of them has it counted from both sides, and nobody of the ERP is a stranger to the CRM
      expect((await ask(inTheNorth, { rowsOf }, three)).partners).toEqual(['lost Customer in erp without Customer in support: 1 of 3, 1 keys, below', 'lost Customer in crm without Customer in erp: 7 of 10, 7 keys, below'])
    })
    test('a list shows who is there, so it is given in any case, and where nobody is missing no source is asked a second time', async () => {
      const list = await ask('select c.kunnr, c.name from customer c join ticket t on t.client_no = c.kunnr where exists (select 1 from contact k where k.account_id = c.id) order by 1', { rowsOf }, world(3), BY_NUMBER)
      expect([list.lines.length, list.partners.filter((one) => one.includes('no_number'))]).toEqual([3, []])
      const whole = await ask(TICKETS, { rowsOf }, { ...world(0), client: ten.map((n) => ({ id: String(n), language: 'de' })) }, BY_NUMBER)
      expect([whole.partners, late(whole)]).toEqual([['lost Customer in erp without Customer in support: 0 of 10, 0 keys, none', IN_THE_ERP], 0])
    })
    test('the same where the choice names the customer itself, and a customer without one is asked for', async () => {
      // ten have a contact in the CRM and one of them is not in the ERP, which has thirty more of whom the CRM knows nothing
      const ours = Array.from({ length: 40 }, (_, at) => at + 1).filter((n) => n !== 10)
      const sold: Given = { ...world(0), debtor: ours.map((n) => ({ kunnr: no(n), country: 'DE', name: `No. ${n}` })), invoice: ours.map((n) => ({ company: '10', no: String(n), kunnr: no(n), amount: '100' })) }
      const of = async (isNot: string, more = '') => { const { lines, partners } = await ask(`select sum(i.amount) from invoice i where ${isNot} exists (select 1 from customer c join contact k on k.account_id = c.id where c.kunnr = i.kunnr${more})`, { rowsOf }, sold, BY_NUMBER); return [lines, partners] }
      const ONE = 'lost Customer in crm without Customer in erp: 1 of 10, 1 keys, beside'
      expect(await of('')).toEqual([[['900']], [ONE]])
      expect(await of('not')).toEqual([[['3000']], [ONE]])
    })
    test('who was chosen is known only here where numbers changed: then these are counted, and not all customers that there are', async () => {
      // four of the North in the CRM, of whom two are not in the ERP, and thirty-six others. Of two accounts with one number the first one counts, and it is of the North
      const moved = askableOf(THREE_MOVED_MAP, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
      const account = (n: number, region: string, more: Record<string, string> = {}) => ({ id: `A${n}`, number: `C-${n}`, region, entered: '2026-01-01 08:00:00', ...more })
      const sold: Given = {
        debtor: ten.map((n) => ({ kunnr: no(n), country: 'DE', name: `No. ${n}` })), invoice: ten.map((n) => ({ company: '10', no: String(n), kunnr: no(n), amount: '100' })),
        account: [...Array.from({ length: 40 }, (_, at) => account(at + 1, [3, 4, 11, 12].includes(at + 1) ? 'North' : 'South')), { ...account(3, 'South'), id: 'A3b', entered: '2026-02-01 08:00:00' }],
      }
      const { lines, partners } = await ask("select sum(i.amount) from invoice i where exists (select 1 from customer c where c.kunnr = i.kunnr and c.region = 'North')", { rowsOf: (id) => (id === 'account' ? 100_000 : 10) }, sold, moved)
      expect(lines).toEqual([['200']])
      expect(partners).toContain('lost Customer in crm without Customer in erp: 2 of 4, 2 keys, below')
    })
    test('"not in the North, or nobody knows" shows the customers of whom nobody knows it, so they are counted', async () => {
      const { lines, partners } = await ask("select c.region, count(*) from customer c where c.region is null or c.region <> 'North' group by 1 order by 1", {}, COMPANY)
      expect([lines, partners]).toEqual([[['South', '1'], [null, '1']], ['empty Customer in erp without Customer in crm: 1 of 3, 1 keys, beside']])
    })
    test('whoever stops the question is not kept waiting by it', async () => {
      const [plan, source, stop] = [planOf(TICKETS, { rowsOf }, BY_NUMBER), (await sourcesWith(world(0), BY_NUMBER)).source(), new AbortController()]
      const late = new Set(plan.parts.filter(({ isIfNeeded }) => isIfNeeded).map(({ id }) => id))
      const result = await runPlan(plan, { ...source, async *ask(part, among, signal) { if (late.has(part.id)) { setTimeout(() => stop.abort(), 20); await new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }) }) } yield* source.ask(part, among, signal) } }, { asker, signal: stop.signal })
      expect(result).toMatchObject({ ok: false, why: 'stopped' })
    })
  })
  test('what a partner would say is empty: the line stays, and there is a number', async () => {
    const { lines, partners } = await ask('select c.region, count(*) from customer c group by 1 order by 1')
    expect(lines).toEqual([['North', '1'], ['South', '1'], [null, '1']])
    expect(partners).toEqual(['empty Customer in erp without Customer in crm: 1 of 3, 1 keys, beside'])
    // the same for a customer with a ticket only
    expect((await ask('select c.region, count(*) from ticket t join customer c on c.kunnr = t.client_no group by 1')).partners).toEqual(['lost Ticket in support without Customer in erp: 3 of 7, 1 keys, no_number', 'empty Customer in erp without Customer in crm: 1 of 3, 1 keys, beside'])
  })
  test('a number of what another system keeps of them leaves out whom the leading one does not know, and that is said', async () => {
    const given = { ...COMPANY, account: [...COMPANY.account!, { id: 'A9', number: 'C-9', region: 'West' }, { id: 'A10', number: 'C-10', region: 'East' }] }
    const lost = (level: string) => `lost Customer in crm without Customer in erp: 2 of 4, 2 keys, ${level}`
    const { lines, partners } = await ask('select count(distinct region) from customer', {}, given)
    expect(lines).toEqual([['2']])
    // the ERP says who is a customer, so there is a number also when many are missing
    expect(partners).toEqual([lost('beside'), 'empty Customer in erp without Customer in crm: 1 of 3, 1 keys, beside'])
    // only among the customers that are asked for: of whom the ERP does not know nobody knows the country
    expect((await ask("select count(distinct region) from customer where country = 'AT'", {}, given)).partners[0]).toBe(lost('beside'))
    // who is only shown, or stands at the line of another one, is missing nowhere
    expect((await ask('select region, count(*) from customer group by 1', {}, given)).partners).toEqual(['empty Customer in erp without Customer in crm: 1 of 3, 1 keys, beside'])
    expect((await ask('select count(distinct country) from customer', {}, given)).partners).toEqual([])
  })
  test('who asks for what is missing is told of nothing else', async () => {
    expect((await ask('select count(*) from ticket t left join customer c on c.kunnr = t.client_no where c.kunnr is null')).partners).toEqual([])
    const { lines, partners } = await ask('select count(*) from ticket t where not exists (select 1 from customer c where c.kunnr = t.client_no)')
    expect(lines).toEqual([['3']])
    expect(partners).toEqual([])
    // a customer without a ticket misses nothing
    expect((await ask('select count(*) from customer c left join ticket t on t.client_no = c.kunnr')).partners.filter((one) => one.includes('of Customer') || one.startsWith('empty'))).toEqual([])
  })
  test('each row has its partner, there are no rows, and only one of very many has none', async () => {
    const all = { ...COMPANY, ticket: COMPANY.ticket!.slice(0, 3) }
    const sql = 'select c.country, count(*) from ticket t join customer c on c.kunnr = t.client_no group by 1'
    expect((await ask(sql, {}, all)).partners).toEqual(['lost Ticket in support without Customer in erp: 0 of 3, 0 keys, none'])
    expect((await ask(sql, {}, { ...COMPANY, ticket: [] })).partners).toEqual(['lost Ticket in support without Customer in erp: 0 of 0, 0 keys, none'])
    const many = { ...COMPANY, ticket: [...Array.from({ length: 20_000 }, (_, at) => ({ id: String(at + 1), client_no: '1' })), { id: '30000', client_no: '8' }] }
    const { found } = await ask(sql, {}, many)
    expect(found.map(said)).toEqual(['lost Ticket in support without Customer in erp: 1 of 20001, 1 keys, below'])
  })
  test('the first lines of a list, and a question to one source, ask for nothing more', async () => {
    expect(planOf('select t.id, i.amount from ticket t left join invoice i on i.company = t.company and i.no = t.invoice_no order by t.id').partners).toBeUndefined()
    expect(planOf('select count(*) from ticket').partners).toBeUndefined()
    // without the option a plan is the one of before
    expect(planOf('select c.country, count(*) from ticket t join customer c on c.kunnr = t.client_no group by 1', { partners: undefined } as unknown as Partial<ToPlan>)).not.toHaveProperty('also')
  })
  test('a list shows each of its lines, so it is never taken away', async () => {
    expect((await ask('select t.id, c.country from ticket t join customer c on c.kunnr = t.client_no order by t.id')).partners).toEqual(['lost Ticket in support without Customer in erp: 3 of 7, 1 keys, beside'])
  })
})

describe('the borders', () => {
  test('say where it stands', () => {
    const missing = { beside: 2, no_number: 20 }
    const at = (share: number, kind: 'lost' | 'empty' = 'lost', isList = false) => levelOf({ kind, missing }, share, isList)
    expect([0, 0.00003, 2, 2.01, 20, 20.01, 100].map((share) => at(share))).toEqual(['none', 'below', 'below', 'beside', 'beside', 'no_number', 'no_number'])
    expect([at(100, 'empty'), at(100, 'lost', true)]).toEqual(['beside', 'beside'])
  })
  test('are those of the link', async () => {
    const own = structuredClone(THREE_MAP) as { links: Record<string, { missing?: object }> }
    own.links['ticket-customer']!.missing = { no_number: 50 }
    const askable = askableOf(own as unknown as typeof THREE_MAP, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
    const { found } = await ask('select c.country, count(*) from ticket t join customer c on c.kunnr = t.client_no group by 1', {}, COMPANY, askable)
    expect(found.map(({ link, missing }) => [link, missing])).toEqual([['ticket-customer', { beside: 2, no_number: 50 }]])
    expect(found.map(said)).toEqual(['lost Ticket in support without Customer in erp: 3 of 7, 1 keys, beside'])
  })
})

describe('whoever may not see all partners', () => {
  test('is told that nobody counted, and no source is asked for it', async () => {
    const { partners, sources, plan } = await ask('select c.region, count(*) from ticket t join customer c on c.kunnr = t.client_no group by 1', {}, COMPANY, SALES)
    // of the accounts in the CRM they see some, and of the customers in the ERP all
    expect(partners).toEqual(['lost Ticket in support without Customer in erp: 3 of 7, 1 keys, no_number', 'empty Customer in erp without Customer in crm: rights'])
    expect(sources.asked.length).toBe(plan.parts.filter(({ isExtra }) => !isExtra).length)
  })
  test('also where the connection decides it and not the map', async () => {
    const source = (await sourcesWith(COMPANY)).source()
    const seenBut = async (connection: string) => good(await runPlan(planOf('select c.country, count(*) from ticket t join customer c on c.kunnr = t.client_no group by 1'), { ...source, seesAll: (part) => part.connection !== connection }, { asker })).partners.map(said)
    expect(await seenBut('erp')).toEqual(['lost Ticket in support without Customer in erp: rights'])
    // of their own tickets somebody may know it
    expect(await seenBut('support')).toEqual(['lost Ticket in support without Customer in erp: 3 of 7, 1 keys, no_number'])
  })
})

describe('what is only good to know takes nothing away', () => {
  const sql = "select c.kunnr, sum(t.minutes) from customer c join ticket t on t.client_no = c.kunnr where c.country = 'AT' group by 1 order by 1"
  const more: Partial<ToPlan> = { rowsOf: (id) => (id === 'ticket' ? 1_000 : 10) }
  const withSource = async (change: (source: Source, part: PlanPart, among: AmongKeys | null, signal: AbortSignal) => AsyncIterable<readonly Row[]>, plan = planOf(sql, more)) => {
    const source = (await sourcesWith(COMPANY)).source()
    return runPlan(plan, { ...source, ask: (part, among, signal) => change(source, part, among, signal) }, { asker })
  }
  const RIGHT = [['0000000002', '5'], ['0000000003', '2']]
  test('when its source is away', async () => {
    for (const at of [0, 1]) {
      const plan = planOf(sql, more)
      const extra = extraOf(plan)[at]!
      const result = good(await withSource((source, part, among, signal) => { if (part.id === extra.id) throw new Error('away'); return source.ask(part, among, signal) }, plan))
      expect(result.answer.rows).toEqual(RIGHT)
      expect(result.partners.map(said)).toEqual(['lost Ticket in support without Customer in erp: failed'])
    }
  })
  test('when it is slow: the answer waits some seconds and no longer', async () => {
    const begun = performance.now()
    const result = good(await withSource(async function* (source, part, among, signal) {
      if (part.isExtra) await new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('ended')), { once: true }) })
      yield* source.ask(part, among, signal)
    }))
    expect(result.answer.rows).toEqual(RIGHT)
    expect(result.partners.map(said)).toEqual(['lost Ticket in support without Customer in erp: failed'])
    expect(performance.now() - begun).toBeLessThan(9_000)
  }, 20_000)
  test('a part of the answer that fails is no answer, whatever was counted', async () => {
    await expect(withSource((source, part, among, signal) => { if (!part.isExtra) throw new Error('the ERP is away'); return source.ask(part, among, signal) })).rejects.toThrow('the ERP is away')
  })
  test('a table that is too large is not read a second time, and at most so many parts come', () => {
    expect(planOf(sql, { rowsOf: (id) => (id === 'ticket' ? 3_000_000 : 10) }).partners!.map(({ notCounted }) => notCounted)).toEqual(['too_large'])
    const few = planOf(sql, { ...more, partners: { extraParts: 1 } })
    expect([few.partners!.map(({ notCounted }) => notCounted), few.parts.filter(({ isExtra }) => isExtra)]).toEqual([['too_large'], []])
  })
})

/** Each count is asked of one database that holds all tables, as a question of its own with EXISTS and NOT EXISTS. */
test('by chance: as many as one database counts', async () => {
  const seed = 11
  const rows = threeSources(seed, 60)
  const sources = await MadeUpSources.with(BOSS.tables.filter(({ thing }) => !thing).map(({ id, fields }) => ({ id, fields, rows: rows[id]! })))
  const { one, chance } = dice(seed)
  const ofTicket = ["t.state = 'open'", "t.state <> 'closed'", 't.severity > 2', 't.minutes is not null', "t.opened >= date '2026-07-01'", "(t.state = 'open' or t.severity = 1)"]
  const ofCustomer = ["c.country = 'DE'", 'c.credit > 10000', "c.region <> 'North'", 'c.region is not null']
  const ofInvoice = ['i.is_paid', "i.state = 'open'", 'i.amount > 200', "i.booked >= date '2026-06-30'"]
  const wanted: CheckedQuestion[] = []
  const found: Array<{ sql: string; got: PartnersFound }> = []
  let extras = 0
  for (let at = 0; at < 80; at++) {
    const [mine, theirs, others] = [chance(0.6) ? [one(ofTicket)] : [], chance(0.4) ? [one(ofCustomer)] : [], chance(0.5) ? [one(ofInvoice)] : []]
    const [withInvoice, isBehind, isTurned] = [chance(0.6), chance(0.5), chance(0.5)]
    const inner = withInvoice ? [`join invoice i on i.company = t.company and i.no = t.invoice_no${isBehind && others.length > 0 ? ` and ${others[0]!}` : ''}`] : []
    const where = [...mine, ...theirs, ...(withInvoice && !isBehind ? others : [])]
    const sql = `select ${one(['c.country', 't.state', 'c.rating'])}, ${one(['count(*)', 'sum(t.minutes)', 'max(t.severity)', 'count(distinct t.state)'])} from ${isTurned ? 'customer c join ticket t on t.client_no = c.kunnr' : 'ticket t join customer c on c.kunnr = t.client_no'} ${inner.join(' ')}${where.length > 0 ? ` where ${where.join(' and ')}` : ''} group by 1`
    const plan = planOf(sql, { rowsOf: at % 3 === 0 ? () => null : (id) => rows[id]?.length ?? null, limits: at % 4 === 1 ? { keys: 20 } : {}, canChoose: () => at % 2 === 0 })
    const result = good(await runPlan(plan, sources.source(), { asker }))
    const place = result.partners.findIndex(({ of, partner }) => of.object === 'ticket' && partner.title === 'Customer')
    const own = result.partners[place]!
    const copied = plan.parts.some(({ id, keys }) => plan.partners![place]!.extra.includes(id) && keys === null)
    extras += Number(copied)
    const beside = [...mine, ...(withInvoice && !copied ? [`exists (select 1 from invoice i where i.company = t.company and i.no = t.invoice_no${others.length > 0 ? ` and ${others[0]!}` : ''})`] : [])]
    found.push({ sql, got: own })
    const count = (more: readonly string[]) => questionOf(`select count(*), count(distinct t.client_no) from ticket t${more.length > 0 ? ` where ${more.join(' and ')}` : ''}`)
    wanted.push(count(beside), count([...beside, 'not exists (select 1 from customer c where c.kunnr = t.client_no)']))
  }
  const right = await putTogether(inOneDatabase(wanted, BOSS.tables, rows, 'boss'))
  if (!right.ok) throw new Error(right.message)
  const wrong = found.flatMap(({ sql, got }, at) => {
    const [all, without] = [right.answers[2 * at]!.rows[0]![0], right.answers[2 * at + 1]!.rows[0]![0]]
    return got.notCounted === undefined && String(got.rows) === all && String(got.without) === without ? [] : [`${sql}\n  ${said(got)}, and it is ${without} of ${all}`]
  })
  for (const line of wrong.slice(0, 8)) console.log(line)
  expect(wrong).toEqual([])
  // the two ways of counting were both there, and rows were missing
  expect(extras).toBeGreaterThan(10)
  expect(found.length - extras).toBeGreaterThan(10)
  expect(found.filter(({ got }) => got.notCounted === undefined && got.without > 0).length).toBeGreaterThan(40)
}, 120_000)

test('by chance, of those who were chosen in another source: as many as a loop over the rows counts', async () => {
  const seed = 12
  const rows = threeSources(seed, 90)
  const sources = await MadeUpSources.with(BOSS.tables.filter(({ thing }) => !thing).map(({ id, fields }) => ({ id, fields, rows: rows[id]! })))
  const { one, chance } = dice(seed)
  const fieldsOf = (id: string): Array<Record<string, string | null>> => { const names = Object.keys(BOSS.tables.find((table) => table.id === id)!.fields); return rows[id]!.map((row) => Object.fromEntries(names.map((name, at) => [name, row[at] ?? null]))) }
  const [accounts, contacts] = [fieldsOf('account'), fieldsOf('contact')]
  const known = new Set(fieldsOf('debtor').map(({ kunnr }) => String(Number(kunnr))))
  const keyOf = (number: string | null): string | null => number && number.toUpperCase().replace(/^C-/, '').replace(/^0+/, '')
  const OF_CONTACT: Array<[string, (of: Record<string, string | null>) => boolean]> = [['', () => true], [' and k.age > 40', ({ age }) => age !== null && Number(age) > 40], [' and k.age < 30', ({ age }) => age !== null && Number(age) < 30], [' and k.surname is not null', ({ surname }) => surname !== null]]
  const OF_ACCOUNT: Array<[string, (of: Record<string, string | null>) => boolean]> = [['', () => true], ['', () => true], [" and c.region <> 'North'", ({ region }) => region !== 'North'], [' and c.region is not null', ({ region }) => region !== null]]
  const wrong: string[] = []
  let [extras, missing] = [0, 0]
  for (let at = 0; at < 60; at++) {
    const isNot = chance(0.3)
    const [[ofContact, isContact], [ofAccount, isAccount]] = [one(OF_CONTACT), isNot ? OF_ACCOUNT[0]! : one(OF_ACCOUNT)]
    const [by, withInvoice] = [one(['c.country', 'c.credit', 'c.kunnr']), chance(0.3)]
    // one row for each number, and EXISTS: there count(*) is refused
    const sql = `select ${by}, count(${by === 'c.kunnr' && !withInvoice ? 'c.credit' : '*'}) from customer c ${withInvoice ? 'join invoice i on i.kunnr = c.kunnr ' : ''}where ${isNot ? 'not ' : ''}exists (select 1 from contact k where k.account_id = c.id${ofContact})${ofAccount}${chance(0.4) ? one([" and c.country = 'DE'", ' and c.credit > 10000']) : ''} group by 1`
    const plan = planOf(sql, { rowsOf: at % 3 === 0 ? () => null : (id) => rows[id]?.length ?? null, limits: at % 4 === 1 ? { keys: 30 } : {} }, BY_NUMBER)
    const result = good(await runPlan(plan, sources.source(), { asker }))
    const chosen = accounts.filter((account) => isAccount(account) && contacts.some((contact) => contact.account_id === account.id && account.id !== null && isContact(contact)))
    const without = chosen.filter(({ number }) => !known.has(keyOf(number ?? null) ?? ''))
    const [got, ...others] = result.partners.filter(({ of }) => of.object === 'account')
    extras += Number(plan.parts.some(({ isExtra }) => isExtra))
    missing += Number(without.length > 0)
    if (!got || others.length > 0 || got.notCounted !== undefined || got.rows !== chosen.length || got.without !== without.length) wrong.push(`${sql}\n  ${got ? said(got) : 'nothing'}, and it is ${without.length} of ${chosen.length}`)
  }
  for (const line of wrong.slice(0, 8)) console.log(line)
  expect(wrong).toEqual([])
  expect([extras > 5, missing > 30]).toEqual([true, true])
}, 120_000)

test('a condition of a link that hangs on a third source is none of these parts, so nobody counts there, and the answer stays', async () => {
  const { lines, partners } = await ask("select c.kunnr, t.id from customer c left join ticket t on t.client_no = c.kunnr and c.region = 'North' left join invoice i on i.company = t.company and i.no = t.invoice_no order by 1, 2")
  expect(lines).toEqual([['0000000001', '1'], ['0000000001', '2'], ['0000000002', null], ['0000000003', null]])
  expect(partners).toContain('empty Ticket in support without Invoice in erp: not_possible')
})

describe('where a match of the map knows the partners', () => {
  const GIVEN: Given = {
    debtor: [{ kunnr: '1', country: 'DE' }, { kunnr: '2', country: 'AT' }, { kunnr: '3', country: 'FR' }],
    client: [{ id: '1', score: '10' }, { id: '2', score: '20' }, { id: '77', score: '70' }, { id: '88', score: '80' }, { id: '99', score: '90' }],
  }
  const PAIRS = [{ from: '77', to: '1' }, { from: '88', to: '3' }]
  const askPaired = async (sql: string, { isOnly = false, role = 'boss', pairs = async () => ({ pairs: PAIRS }), ...more }: Partial<ToPlan> & { isOnly?: boolean; role?: string; pairs?: NonNullable<Parameters<typeof runPlan>[2]['pairs']> } = {}) => {
    const askable = askableOf(pairedMap('erp', isOnly).map, THREE_OBJECTS, () => true, [role], THREE_ACROSS)
    const plan = planOf(sql, more, askable)
    const result = good(await runPlan(plan, (await sourcesWith(GIVEN, askable)).source(), { asker, pairs }))
    return { plan, lines: result.answer.rows, partners: result.partners.map(said), notes: result.notes }
  }
  const BY_COUNTRY = 'select c.country, count(*) from client x join customer c on c.kunnr = x.id group by 1 order by 1'

  test('whom it finds is not missing, and without it he is', async () => {
    const found = await askPaired(BY_COUNTRY)
    expect([found.lines, found.partners]).toEqual([[['AT', '1'], ['DE', '2'], ['FR', '1']], ['lost Client in support without Customer in erp: 1 of 5, 1 keys, beside']])
    const away = await askPaired(BY_COUNTRY, { pairs: async () => ({ why: 'There was no room.' }) })
    expect([away.partners, away.notes.some((note) => note.includes('gives no pairs now'))]).toEqual([['lost Client in support without Customer in erp: 3 of 5, 3 keys, no_number'], true])
    // no number of its own counts here, so 1 and 2 have nobody either
    expect((await askPaired(BY_COUNTRY, { isOnly: true })).partners).toEqual(['lost Client in support without Customer in erp: 3 of 5, 0 keys, no_number'])
  })
  test('a source that is asked once more for this alone has its partners by the match too', async () => {
    const { lines, partners, plan } = await askPaired("select c.country, count(*) from client x join customer c on c.kunnr = x.id where c.country = 'FR' group by 1", { rowsOf: (id) => (id === 'client' ? 1_000 : 10) })
    expect(lines).toEqual([['FR', '1']])
    expect(partners).toEqual(['lost Client in support without Customer in erp: 1 of 5, 1 keys, beside'])
    expect(extraOf(plan).map(({ connection }) => connection)).toEqual(['support'])
    expect(new Set(plan.parts.map(({ id }) => id)).size).toBe(plan.parts.length)
  })
})
