/** What goes down into a source, who is asked first, whose keys go to whom, and what is refused. That the answers are right is the matter of `run/__tests__/by-chance.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { type Askable, askableOf, checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { columnsIn } from '@nexgile/agent-spec/meanings'
import { askThree, pairedMap, THREE_ACROSS, THREE_MAP, THREE_MOVED_MAP, THREE_OBJECTS, THREE_TODAY } from '../../../bench/index.ts'
import { inList, listOf, type Plan, planList, planQuestion, type PlanResult, tellPlan, type ToPlan } from '../index.ts'

const askableFor = (roles: string[] | undefined): Askable => askableOf(THREE_MAP, THREE_OBJECTS, () => true, roles, THREE_ACROSS)
const BOSS = askableFor(['boss'])
const checked = (sql: string, askable = BOSS, limit = 200): CheckedQuestion => {
  const found = checkQuestion(sql, askable, { today: THREE_TODAY, limit })
  if (!found.ok) throw new Error(`${sql}: ${found.problems[0]!.message}`)
  return found.question
}
/** So many rows each object has. */
const ROWS: Record<string, number> = { account: 900, contact: 4_000, debtor: 1_000, invoice: 800_000, invoice_line: 6_200_000, client: 700, ticket: 30_000 }
const ask = (sql: string, more: Partial<ToPlan> = {}): PlanResult => planQuestion({ question: checked(sql), tables: BOSS.tables, rowsOf: (id) => ROWS[id]!, ...more })
const plan = (sql: string, more: Partial<ToPlan> = {}): Plan => {
  const made = ask(sql, more)
  if (!made.ok) throw new Error(made.message)
  return made.plan
}
/** A plan in few words: who gives what, whose conditions it looks at, and for whose keys it is asked. */
const short = ({ parts, steps }: Plan) => ({
  steps: steps.map((step) => step.join(' ')),
  parts: parts.map(({ id, connection, asks, keys, isFirstLines }) => [
    `${id} ${connection}.${asks.tables.map(({ id: table }) => table).join('+')}`, asks.isGrouped ? 'groups' : isFirstLines ? 'first lines' : 'rows', asks.columns.map(({ title }) => title).join(' '),
    ...(asks.where ? [`where ${columnsIn(asks.where).map((path) => path.split('.')[1]).join(' ')}`] : []), ...(keys ? [`for ${keys.part}.${keys.pairs.map(({ field }) => field).join('+')}`] : []),
  ].join(', ')),
})

describe('who is asked for what', () => {
  test('a question of two sources: the smaller one begins, and the other one is asked for its keys', () => {
    const made = plan("select t.id, i.amount from ticket t join invoice i on i.company = t.company and i.no = t.invoice_no where t.state = 'open' and i.booked >= date '2026-10-01'")
    expect(short(made)).toEqual({ steps: ['p0', 'p1'], parts: ['p0 support.ticket, rows, company invoice_no id, where state', 'p1 erp.invoice, rows, company no amount, where booked, for p0.company+invoice_no'] })
    expect(made.last!.tables).toEqual([{ as: 'p0', id: 'p0', isOptional: false, on: null }, { as: 'p1', id: 'p1', isOptional: false, on: { pairs: [['p1.company', 'p0.company'], ['p1.no', 'p0.invoice_no']], only: null } }])
    // nothing of the conditions is left for the end
    expect(made.last!.where).toBeNull()
    expect(tellPlan(made, (connection) => ({ support: 'Support', erp: 'the ERP' })[connection]!)).toEqual(['First Support: Ticket.', 'Then the ERP: Invoice, only what belongs to Ticket.', 'At the end the rows of Support and the ERP are put together, and nothing of them is kept.'])
  })
  test('a thing beside a table of its own source, or looked for there, is found by what the question found it by (#2558)', () => {
    const one = (sql: string): unknown[] => { const { parts } = plan(sql, { isOnce: () => true }); const { tables, chosen, where } = parts[0]!.asks; return [parts.length, tables, (chosen ?? []).map(({ isNot, tables, where }) => [isNot, tables, where && columnsIn(where)]), where && columnsIn(where)] }
    const at = (as: string, id: string, pairs: string[][] | null, isOptional = false) => ({ as, id, isOptional, on: pairs && { pairs, only: null } })
    expect(one("select sum(i.amount) from invoice i join customer c on c.kunnr = i.kunnr where c.country = 'DE'")).toEqual([1, [at('t0', 'invoice', null), at('t1', 'debtor', [['t1.kunnr', 't0.kunnr']])], [], ['t1.country']])
    expect(one('select i.no, c.country from invoice i left join customer c on c.kunnr = i.kunnr').slice(0, 2)).toEqual([1, [at('t0', 'invoice', null), at('t1', 'debtor', [['t1.kunnr', 't0.kunnr']], true)]])
    expect(one("select sum(i.amount) from invoice i where not exists (select 1 from customer c where c.kunnr = i.kunnr and c.country = 'DE')")).toEqual([1, [at('t0', 'invoice', null)], [[true, [at('t1', 'debtor', [['t1.kunnr', 't0.kunnr']])], ['t1.country']]], null])
    expect(one('select count(*) from customer c where exists (select 1 from invoice i where i.kunnr = c.kunnr and i.amount > 5) and exists (select 1 from invoice j where j.kunnr = c.kunnr)')).toEqual([1, [at('t0', 'debtor', null)], [[false, [at('t1', 'invoice', [['t1.kunnr', 't0.kunnr']])], ['t1.amount']], [false, [at('t2', 'invoice', [['t2.kunnr', 't0.kunnr']])], null]], null])
  })
  test('a thing becomes its parts: the one that leads, and those that the question needs', () => {
    expect(short(plan('select kunnr, country from customer'))).toEqual({ steps: ['p0'], parts: ['p0 erp.debtor, rows, kunnr country'] })
    expect(short(plan('select kunnr, region from customer'))).toEqual({ steps: ['p0', 'p1'], parts: ['p0 erp.debtor, rows, kunnr', 'p1 crm.account, rows, number region, for p0.kunnr_key'] })
    expect(short(plan('select kunnr, region, score from customer')).steps).toEqual(['p0', 'p1 p2'])
  })
  test('three sources in a row, and two that do not depend on each other at the same time', () => {
    expect(short(plan("select t.state, c.region, count(*) from ticket t join customer c on c.kunnr = t.client_no where t.severity = 4 group by 1, 2")).steps).toEqual(['p1', 'p0 p2'])
    expect(tellPlan(plan("select c.region, sum(i.amount) from invoice i join customer c on c.kunnr = i.kunnr group by 1"))).toEqual([
      'First erp: Debtor.', 'Then erp: Invoice, already added up, only what belongs to Debtor.', 'At the same time crm: Account, only what belongs to Debtor.', 'At the end the rows of erp and crm are put together, and nothing of them is kept.',
    ])
  })
  test('a large part that is asked for a few keys gives few itself, so the next one is asked for its keys too', () => {
    const made = plan("select t.minutes, i.amount, c.region from ticket t join invoice i on i.company = t.company and i.no = t.invoice_no left join customer c on c.kunnr = i.kunnr where t.state = 'open'")
    expect(short(made)).toEqual({ steps: ['p0', 'p1', 'p2', 'p3'], parts: [
      'p0 support.ticket, rows, company invoice_no minutes, where state', 'p1 erp.invoice, rows, company no kunnr amount, for p0.company+invoice_no', 'p2 erp.debtor, rows, kunnr, for p1.kunnr', 'p3 crm.account, rows, number region, for p2.kunnr_key',
    ] })
    // looking for a quarter of its rows is more work for a source than giving all of them
    expect(made.parts.map(({ keys }) => keys && [keys.atMost, keys.tooMany])).toEqual([null, [50_000, 'all'], [250, 'all'], [225, 'all']])
  })
  test('the number of one customer chooses one row of its table, and few of those that belong to it', () => {
    const made = plan("select c.kunnr, c.region, sum(i.amount) from invoice i join customer c on c.kunnr = i.kunnr where c.kunnr = '0000000012' group by 1, 2", { isOnce: () => true })
    expect(short(made)).toEqual({ steps: ['p0', 'p1'], parts: ['p0 erp.invoice+debtor, groups, kunnr sum_amount, where kunnr', 'p1 crm.account, rows, number region, for p0.kunnr_key'] })
    expect(made.parts.map(({ expected }) => expected)).toEqual([800, 900])
    // and with the numbers of three there are three
    for (const which of ["t.id in ('1', '2', '3')", "(t.id = '1' or t.id = '2' or t.id = '3')"]) expect(plan(`select t.id, i.amount from ticket t join invoice i on i.company = t.company and i.no = t.invoice_no where ${which}`).parts.map(({ expected }) => expected)).toEqual([3, 800_000])
  })
  test('a condition about a large table can be about one of its rows, so its keys are tried before all rows of the next one are asked for', () => {
    const waits = (where: string, debtors: number) => plan(`select c.region, count(*) from customer c where ${where} group by 1`, { rowsOf: () => debtors, isOnce: () => true }).parts.map(({ keys }) => keys && [keys.part, keys.atMost, keys.tooMany])
    const tried = [null, ['p0', 50_000, 'all']]
    for (const where of ["c.country = 'DE'", "c.country in ('DE', 'AT')", "c.country like 'D%'"]) expect({ where, of: waits(where, 5_000_000) }).toEqual({ where, of: tried })
    // what most of them fit, and where nothing chooses
    for (const where of ["c.country <> 'DE'", "c.credit > 5"]) expect({ where, of: waits(where, 2_000_000) }).toEqual({ where, of: [null, null] })
    // both come whole at the same time as long as they are not large
    expect([waits("c.country in ('DE', 'AT')", 500_000), waits("c.country = 'DE'", 500_001)]).toEqual([[null, null], tried])
  })
  test('tables of one source are put together there, as today', () => {
    expect(short(plan("select i.state, t.severity, l.value from invoice_line l join invoice i on i.company = l.company and i.no = l.no join ticket t on t.company = i.company and t.invoice_no = i.no")).parts[0]).toBe('p0 erp.invoice_line+invoice, rows, company no state value, for p1.company+invoice_no')
  })
  test('a customer that is found by the number of its account: this part comes first', () => {
    const made = plan("select k.surname, c.country from contact k join customer c on c.id = k.account_id where k.age > 60")
    expect(short(made)).toEqual({ steps: ['p1', 'p0'], parts: ['p0 crm.contact+account, rows, number surname, where age, for p1.kunnr_key', 'p1 erp.debtor, rows, kunnr country'] })
    expect([made.parts.map(({ once }) => once), made.needs]).toEqual([[null, 'kunnr_key'], []])
    // without JOIN it is there whole or not at all
    const left = plan('select k.surname, c.country, c.region from contact k left join customer c on c.id = k.account_id')
    expect([left.parts.map(({ once }) => once), left.needs]).toEqual([[null, null, 'kunnr_key'], [{ part: 'p1', field: 'number_key', other: { part: 'p2', field: 'kunnr_key' } }]])
  })
})

describe('what goes down into a source', () => {
  const last = (sql: string, more?: Partial<ToPlan>): Plan['last'] => plan(sql, more).last
  const parts = (sql: string, more?: Partial<ToPlan>): string[] => short(plan(sql, more)).parts
  const JOIN = 'from ticket t join invoice i on i.company = t.company and i.no = t.invoice_no'
  const LEFT = 'from ticket t left join invoice i on i.company = t.company and i.no = t.invoice_no'
  test('a condition about one source, and not one that compares two of them', () => {
    const made = plan(`select t.id ${JOIN} where i.is_paid and (t.state = 'open' or t.severity > 2) and (t.severity = 1 or i.amount > 5)`)
    expect(short(made).parts).toEqual(['p0 support.ticket, rows, company invoice_no id severity, where state severity', 'p1 erp.invoice, rows, company no amount, where is_paid, for p0.company+invoice_no'])
    expect(columnsIn(made.last!.where!)).toEqual(['p0.severity', 'p1.amount'])
  })
  test('of LEFT JOIN, a condition that an empty line fits stays at the end, and one that it cannot fit makes it a JOIN', () => {
    for (const fits of ['i.no is null', "i.state <> 'open'", 'not i.is_paid', "not (i.amount > 5)"]) {
      const made = last(`select t.id ${LEFT} where ${fits}`)
      expect([fits, made!.where !== null, made!.tables[1]!.isOptional]).toEqual([fits, true, true])
    }
    for (const not of ['i.no is not null', "i.state = 'open'", 'i.is_paid', 'i.amount between 1 and 5', "i.state in ('open')", "i.booked >= date '2026-01-01'", "i.state like 'o%'"]) {
      const made = last(`select t.id ${LEFT} where ${not}`)
      expect([not, made!.where, made!.tables[1]!.isOptional]).toEqual([not, null, false])
    }
  })
  test('behind ON, a condition about a third table of another source stays between the two', () => {
    const from = (join: string): string => `select d.name, i.amount, t.id from ticket t join invoice i on i.company = t.company and i.no = t.invoice_no ${join} debtor d on d.kunnr = i.kunnr and t.severity > 2`
    expect(short(plan(from('join'))).parts).toEqual(['p0 support.ticket, rows, company invoice_no id, where severity', 'p1 erp.invoice+debtor, rows, company no name amount, for p0.company+invoice_no'])
    const left = plan(from('left join'))
    expect(left.parts.map(({ connection }) => connection)).toEqual(['support', 'erp', 'erp'])
    expect(columnsIn(left.last!.tables[2]!.on!.only!)).toEqual(['p0.severity'])
  })
  test('behind ON, a condition about the other table chooses its rows, and one about this line stays at the link', () => {
    const made = plan(`select t.id, i.amount ${LEFT} and i.is_paid and t.severity > 2`)
    expect(short(made).parts[1]).toBe('p1 erp.invoice, rows, company no amount, where is_paid, for p0.company+invoice_no')
    expect(columnsIn(made.last!.tables[1]!.on!.only!)).toEqual(['p0.severity'])
    // with JOIN it is a condition like every other
    expect(short(plan(`select t.id ${JOIN} and t.severity > 2`)).parts[0]).toBe('p0 support.ticket, rows, company invoice_no id, where severity')
  })
  test('sums and counts of one source, by everything that the end still needs of it', () => {
    const made = plan(`select i.state, sum(t.minutes), avg(t.minutes), count(*), max(t.severity) ${JOIN} group by 1`)
    expect(short(made).parts[0]).toBe('p0 support.ticket, groups, company invoice_no sum_minutes count_minutes rows max_severity')
    // a second part would count the rows of the first one again
    expect(short(made).parts[1]).toBe('p1 erp.invoice, rows, company no state, for p0.company+invoice_no')
  })
  test('a sum with a condition about the other side stays a sum, and one with a condition about both needs the values', () => {
    expect(parts(`select t.state, sum(t.minutes), avg(t.minutes) filter (where i.is_paid), count(*) filter (where i.is_paid) ${LEFT} group by 1`)[0]).toBe('p0 support.ticket, groups, company invoice_no state sum_minutes count_minutes rows')
    expect(parts(`select t.state, sum(t.minutes) filter (where i.is_paid or t.severity > 2) ${LEFT} group by 1`)[0]).toBe('p0 support.ticket, rows, company invoice_no state minutes severity')
  })
  test('without a sum and a count each different row is enough, and where a key stands alone nothing is added up', () => {
    expect(parts(`select i.state, max(t.severity), count(distinct t.state) ${JOIN} group by 1`)).toEqual(['p0 support.ticket, groups, company invoice_no severity state', 'p1 erp.invoice, groups, company no state, for p0.company+invoice_no'])
    expect(parts(`select t.id, sum(t.minutes) ${JOIN} group by 1`)[0]).toBe('p0 support.ticket, rows, company invoice_no id minutes')
  })
  test('of a time its day, its month where the question groups by it, and the time itself only where it is shown', () => {
    const fields = (sql: string) => plan(sql).parts[0]!.fields
    expect(fields(`select date_trunc('month', t.opened), sum(t.minutes), i.state ${JOIN} group by 1, 3`)).toMatchObject({ opened_month: { type: 'string' } })
    expect(fields(`select t.id ${JOIN} and i.booked >= t.opened`).opened).toEqual({ type: 'string', format: 'date', title: 'opened' })
    expect(fields(`select t.opened, i.state ${JOIN}`).opened).toMatchObject({ format: 'date-time' })
  })
  test('the first lines of a list, when nothing can take one of them away', () => {
    const made = plan(`select t.id, t.opened, i.amount ${LEFT} order by t.opened desc, t.id limit 10`)
    expect(made.parts[0]).toMatchObject({ isFirstLines: true, expected: 11, asks: { limit: 11 } })
    expect(short(made)).toMatchObject({ steps: ['p0', 'p1'] })
    for (const sql of [
      `select t.id, i.amount ${JOIN} order by t.id limit 10`, `select t.id, i.amount ${LEFT} order by i.amount limit 10`, `select t.id, i.amount ${LEFT} where i.amount is null order by t.id limit 10`,
      `select t.state, i.amount ${LEFT} order by t.state limit 10`, `select i.state, sum(t.minutes) ${LEFT} group by 1 order by 2 desc limit 10`, 'select kunnr, region from customer order by 1 limit 10',
    ]) expect([sql, plan(sql).parts.map(({ isFirstLines }) => isFirstLines)]).toEqual([sql, plan(sql).parts.map(() => false)])
  })
  test('a top 10 by a sum that is only known at the end is not cut off before', () => {
    const made = plan(`select i.state, sum(t.minutes) ${JOIN} group by 1 order by 2 desc limit 10`)
    expect([made.last!.limit, made.last!.order.length, made.parts.map(({ asks }) => [asks.limit, asks.order.length])]).toEqual([10, 1, [[5_000_000, 0], [5_000_000, 0]]])
  })
})

test('a table of which somebody has counted how many rows fit begins, also when nobody knows how many there are, and gives its keys', () => {
  const sql = "select t.state, count(*) from ticket t join invoice i on i.company = t.company and i.no = t.invoice_no where t.severity = 4 and i.state != 'paid' group by 1"
  const steps = (more: Partial<ToPlan>) => short(plan(sql, more)).steps
  const nobodyKnows = { rowsOf: () => null }
  const fits = (rows: number) => ({ fits: new Map([['invoice', rows]]) })
  expect(steps(nobodyKnows)).toEqual(['p0', 'p1'])
  const counted = short(plan(sql, { ...nobodyKnows, ...fits(60) }))
  expect(counted.steps).toEqual(['p1', 'p0'])
  expect(counted.parts[0]).toEndWith('for p1.company+no')
  // few rows of a large table fit, and then too many for their keys
  const large = { rowsOf: (id: string) => ({ invoice: 20_000_000, ticket: 30_000 })[id]! }
  expect(steps(large)).toEqual(['p0', 'p1'])
  expect(steps({ ...large, ...fits(60) })).toEqual(['p1', 'p0'])
  expect(steps({ ...nobodyKnows, ...fits(10_000_000) })).toEqual(['p0 p1'])
  // what was counted of a table says nothing where it stands beside another one in its source
  const two = "select d.country, count(*) from ticket t join invoice i on i.company = t.company and i.no = t.invoice_no join debtor d on d.kunnr = i.kunnr group by 1"
  expect(JSON.stringify(plan(two, fits(1)))).toBe(JSON.stringify(plan(two)))
})

describe('rows of another table that only say which lines count (EXISTS)', () => {
  const BOUGHT = "select c.name, sum(i.amount) from customer c join invoice i on i.kunnr = c.kunnr where during(i.booked, 'this quarter')"
  const OPEN = "exists (select 1 from ticket t where t.client_no = c.kunnr and t.state = 'open')"
  test('what did customers with an open complaint buy this quarter', () => {
    const made = plan(`${BOUGHT} and ${OPEN} group by 1`, { rowsOf: (id) => ({ ...ROWS, ticket: 3_000 })[id]! })
    expect(short(made)).toEqual({ steps: ['p3', 'p0', 'p1 p2'], parts: [
      'p0 erp.debtor, rows, kunnr, for p3.client_no_key', 'p1 crm.account, rows, number name, for p0.kunnr_key', 'p2 erp.invoice, groups, kunnr sum_amount, where booked, for p0.kunnr', 'p3 support.ticket, groups, client_no, where state',
    ] })
    expect(made.last!.chosen).toEqual([{ isNot: false, where: null, tables: [{ as: 'p3', id: 'p3', isOptional: false, on: { pairs: [['p3.client_no_key', 'p0.kunnr_key']], only: null } }] }])
    expect(tellPlan(made, (connection) => ({ support: 'Support', erp: 'ERP', crm: 'CRM' })[connection]!).slice(0, 2)).toEqual(['First Support: Ticket, already added up.', 'Then ERP: Debtor, only what belongs to Ticket.'])
  })
  test('rows that must not be there give no keys, and are asked only for what could be one', () => {
    const made = plan(`${BOUGHT} and not ${OPEN} group by 1`, { rowsOf: (id) => ({ ...ROWS, ticket: 3 })[id]! })
    expect(short(made).steps[0]).toBe('p0')
    expect(short(made).parts[3]).toBe('p3 support.ticket, groups, client_no, where state, for p0.kunnr_key')
    expect(made.last!.chosen![0]!.isNot).toBe(true)
  })
  test('goes down with its table when one source has both, and not when its database cannot do it', () => {
    const sql = "select t.severity, c.state from ticket t join invoice c on c.company = t.company and c.no = t.invoice_no where exists (select 1 from invoice_line l where l.company = c.company and l.no = c.no and l.material = 'Lamp')"
    const made = plan(sql)
    expect(short(made).parts).toEqual(['p0 support.ticket, rows, company invoice_no severity', 'p1 erp.invoice, rows, company no state, for p0.company+invoice_no'])
    expect(made.parts[1]!.asks.chosen).toMatchObject([{ isNot: false, tables: [{ id: 'invoice_line', on: { pairs: [['t2.company', 't1.company'], ['t2.no', 't1.no']], only: null } }], where: { kind: 'compare' } }])
    // whoever asks this source has to know what else it touches
    expect(made.parts[1]!.tables.map(({ id }) => id)).toEqual(['invoice', 'invoice_line'])
    expect(made.last!.chosen).toBeUndefined()
    expect(short(plan(sql, { canChoose: () => false })).parts).toHaveLength(3)
    // and when nobody else is asked, it is the question as it was
    const one = "select state, count(*) from invoice i where not exists (select 1 from invoice_line l where l.company = i.company and l.no = i.no) group by 1"
    const alone = planQuestion({ question: checked(one), tables: BOSS.tables })
    expect(alone.ok && [alone.plan.last, alone.plan.parts[0]!.asks.chosen?.length, alone.plan.parts[0]!.tables.map(({ id }) => id)]).toEqual([null, 1, ['invoice', 'invoice_line']])
  })
  test('of a line that could be without the table, EXISTS makes a JOIN, and NOT EXISTS does not', () => {
    const from = 'select t.id, i.amount from ticket t left join invoice i on i.company = t.company and i.no = t.invoice_no where'
    const isOptional = (sql: string) => plan(sql).last!.tables[1]!.isOptional
    expect(isOptional(`${from} exists (select 1 from debtor d where d.kunnr = i.kunnr)`)).toBe(false)
    expect(isOptional(`${from} not exists (select 1 from debtor d where d.kunnr = i.kunnr)`)).toBe(true)
  })
  test('a list with one is never cut off in its source', () => {
    expect(plan(`select c.kunnr, c.country from customer c where ${OPEN} limit 5`).parts.map(({ isFirstLines, asks }) => [isFirstLines, asks.limit])).toEqual([[false, 5_000_000], [false, 5_000_000]])
  })
})

describe('a thing of which its source may have two rows', () => {
  test('is made one here, also when nobody else is asked; its source does it alone when somebody knows that there is one', () => {
    const made = plan('select country, count(*) from customer group by 1')
    expect([made.parts.map(({ once }) => once), made.last === null]).toEqual([['kunnr_key'], false])
    const known = plan('select country, count(*) from customer group by 1', { isOnce: (id) => id === 'debtor' })
    expect([known.last, known.parts[0]!.asks.isGrouped, known.parts[0]!.once]).toEqual([null, true, null])
    // and then it can add up for the others too
    expect(short(plan('select region, sum(credit) from customer group by 1', { isOnce: () => true })).parts[0]).toBe('p0 erp.debtor, rows, kunnr credit')
  })
})

describe('a part of a thing of which the map says which row counts', () => {
  const MOVED = askableOf(THREE_MOVED_MAP, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
  const moved = (sql: string): Plan => plan(sql, { question: checked(sql, MOVED), tables: MOVED.tables })
  test('gives all its rows, and a condition about it is looked at when it is known which one counts', () => {
    const made = moved("select kunnr, country from customer where country = 'DE'")
    expect(short(made).parts).toEqual(['p0 erp.debtor, rows, kunnr new_no country'])
    expect(made.parts[0]).toMatchObject({ once: 'kunnr_key', first: { then: ['kunnr'] }, made: [{ field: 'kunnr_key', of: ['kunnr'], moved: 'new_no' }] })
    expect(columnsIn(made.last!.where!)).toEqual(['p0.country'])
    // the same condition goes down where no row can stand for another one
    expect(short(plan("select i.no, c.country from invoice i join customer c on c.kunnr = i.kunnr where c.country = 'DE'")).parts.join()).toContain('where country')
  })
  test('is asked for keys by the number under which its rows count, and an order finds the row that it names first', () => {
    const made = moved("select c.region, sum(i.amount) from invoice i join customer c on c.kunnr = i.kunnr where c.country = 'DE' group by 1")
    const [invoices, debtors, accounts] = made.parts as [Plan['parts'][number], Plan['parts'][number], Plan['parts'][number]]
    // the old debtor is put to the invoice in the ERP, by its own number
    expect(invoices.asks.tables.map(({ id }) => id)).toEqual(['invoice', 'debtor'])
    expect(invoices.keys!.pairs).toEqual([{ field: 'kunnr_key', columns: ['t3.kunnr'], rule: { zeros: 'none' }, moved: 't3.new_no' }])
    expect([debtors.keys, debtors.once]).toEqual([null, 'kunnr_key'])
    expect(accounts.keys!.pairs).toMatchObject([{ field: 'kunnr_key', columns: ['t2.number'], moved: 't2.merged_into' }])
    // the time decides, and not only its day
    expect(accounts).toMatchObject({ once: 'number_key', first: { by: 'entered_time', then: ['id'] } })
    expect(accounts.fields.entered_time).toMatchObject({ format: 'date-time' })
    expect(made.last!.tables.map(({ on }) => on?.pairs)).toEqual([undefined, [['p1.kunnr_key', 'p0.kunnr_key']], [['p2.number_key', 'p1.kunnr_key']]])
  })
  describe('and that has many rows', () => {
    const of = (debtors: number | null) => (sql: string, more: Partial<ToPlan> = {}) => ask(sql, { question: checked(sql, MOVED), tables: MOVED.tables, rowsOf: (id) => (id === 'debtor' ? debtors : ROWS[id]!), ...more })
    const planOf = (made: PlanResult): Plan => { if (!made.ok) throw new Error(made.message); return made.plan }
    const one = "select kunnr, country from customer where country = 'DE'"
    test('says first which things have a row that fits, and then gives every row of these', () => {
      const made = planOf(of(5_200_000)(one))
      expect(short(made)).toEqual({ steps: ['p1', 'p0'], parts: ['p0 erp.debtor, rows, kunnr new_no country, for p1.kunnr_key', 'p1 erp.debtor, rows, kunnr new_no, where country'] })
      const [whole, first] = made.parts as [Plan['parts'][number], Plan['parts'][number]]
      expect(first).toMatchObject({ isForKeys: true, keys: null, once: null, asks: { limit: 50_000 } })
      // the table is too large to come as a whole, whatever the first question says
      expect(whole.keys).toEqual({ part: 'p1', atMost: 50_000, tooMany: 'refuse', pairs: [{ field: 'kunnr_key', columns: ['t0.kunnr'], rule: { zeros: 'none' }, moved: 't0.new_no' }] })
      expect([whole.once, columnsIn(made.last!.where!)]).toEqual(['kunnr_key', ['p0.country']])
      expect(tellPlan(made)).toEqual(['First erp: Debtor, for the keys of those that fit.', 'Then erp: Debtor, every row of these and no other one.', 'At the end the rows of erp are put together, and nothing of them is kept.'])
    })
    test('all of its rows may come where they are not too many, or where nobody knows how many there are', () => {
      for (const rows of [2_000_000, null]) expect(planOf(of(rows)(one)).parts[0]!.keys).toMatchObject({ part: 'p1', tooMany: 'all' })
    })
    test('is asked at once where it is small, and where a condition takes only a few rows away', () => {
      expect(planOf(of(100_000)(one)).parts).toHaveLength(1)
      expect(planOf(of(2_000_000)(one.replace('=', '<>'))).parts).toHaveLength(1)
      // the other way would be no answer at all
      expect(planOf(of(5_200_000)(one.replace('=', '<>'))).parts).toHaveLength(2)
      expect(of(5_200_000)('select kunnr, country from customer')).toMatchObject({ ok: false, why: 'too_many_rows' })
    })
    test('who waits for its keys waits one step longer, and who has keys of another part is not asked for its own', () => {
      const long = planOf(of(5_200_000)("select c.country, count(*) from customer c join ticket t on t.client_no = c.kunnr where c.kunnr = '10002' group by 1"))
      expect(long.steps.length).toBe(3)
      const [first] = long.parts.filter(({ isForKeys }) => isForKeys)
      expect(long.steps[0]).toEqual([first!.id])
      const short = planOf(of(5_200_000)("select c.country from ticket t join customer c on c.kunnr = t.client_no where t.id = 4711 and c.country = 'DE'"))
      expect(short.parts.some(({ isForKeys }) => isForKeys)).toBe(false)
    })
  })
  test('is asked once, also when it is only the way to the part that leads', () => {
    const askable = askableOf(pairedMap('crm', false).map, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
    const found = checkQuestion("select sum(i.amount) from invoice i join customer c on c.kunnr = i.kunnr where c.region = 'North'", askable, { today: THREE_TODAY, limit: 100 })
    const made = planQuestion({ question: (found as Extract<typeof found, { ok: true }>).question, tables: askable.tables })
    expect(made.ok && made.plan.parts.filter(({ isForPairs }) => !isForPairs).map(({ title }) => title).sort()).toEqual(['Account', 'Invoice and Debtor'])
  })
  test('is asked also when somebody knows that its source has each number once: the new ones are not among them', () => {
    const sql = 'select count(*) from customer'
    expect(plan(sql, { isOnce: () => true }).last).toBeNull()
    expect(plan(sql, { question: checked(sql, MOVED), tables: MOVED.tables, isOnce: () => true }).parts[0]!.once).toBe('kunnr_key')
  })
})

describe('a part whose partners a match knows', () => {
  const planWith = (sql: string, leading: 'erp' | 'crm' = 'crm', isOnly = false): Plan => {
    const askable = askableOf(pairedMap(leading, isOnly).map, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
    return plan(sql, { question: checked(sql, askable), tables: askable.tables })
  }
  test('gives the number of its record too, and the numbers of the partners are asked once for all matches, before anybody else', () => {
    const made = planWith('select kunnr, score from customer')
    expect(short(made)).toEqual({ steps: ['p3', 'p0', 'p1 p2'], parts: [
      'p0 crm.account, rows, number merged_into entered_time id', 'p1 erp.debtor, rows, kunnr new_no, for p0.number_key', 'p2 support.client, rows, id now_id score, for p0.number_key', 'p3 crm.account, rows, id number merged_into',
    ] })
    expect(made.pairs!.map(({ id, side, partner }) => [id, side, partner.record, partner.of, partner.moved, partner.part])).toEqual([['to first-other', 'to', 'id', ['number'], 'merged_into', 'p3'], ['from client-first', 'from', 'id', ['number'], 'merged_into', 'p3']])
    expect(made.parts.map(({ made: keys, isForPairs }) => [keys.map(({ field, paired }) => [field, paired?.by, paired?.own]), isForPairs === true])).toEqual([
      [[['number_key', undefined, undefined]], false], [[['kunnr_key', 'to first-other', 'kunnr']], false], [[['id_key', 'from client-first', 'id']], false], [[], true],
    ])
    // whoever looks for the keys of the first part looks for the partners with these keys too
    expect(made.parts[2]!.keys!.pairs).toMatchObject([{ field: 'number_key', columns: ['t2.id'], paired: { by: 'from client-first', column: 't2.id' } }])
    expect(tellPlan(made, (connection) => connection).slice(0, 3)).toEqual([
      'The match "The others" says which records are the same where a number is missing or wrong.', 'The match "Clients" says which records are the same where a number is missing or wrong.', 'First crm: Account, for the numbers that the others know.',
    ])
  })
  test('of partners whose number is that of their record, only those who got another one are asked', () => {
    const made = planWith('select kunnr, score from customer', 'erp')
    expect(short(made).parts).toEqual(['p0 erp.debtor, rows, kunnr new_no', 'p1 support.client, rows, id now_id score, for p0.kunnr_key', 'p2 erp.debtor, rows, kunnr new_no, where new_no'])
    expect(made.pairs).toMatchObject([{ partner: { isMovedOnly: true, part: 'p2' } }])
    expect(tellPlan(made, (connection) => connection)[1]).toBe('First erp: Debtor, for who has another number by now.')
  })
  test('has no key of its own when the map names the match in place of a rule', () => {
    const made = planWith('select kunnr, score from customer', 'erp', true)
    expect(short(made).parts[1]).toBe('p1 support.client, rows, id score, for p0.kunnr_key')
    expect(made.parts[1]!.made).toEqual([{ field: 'id_key', of: [], rule: {}, paired: { by: 'from client-first', own: 'id', with: 'id_key_paired' } }])
    expect(made.parts[1]!.keys!.pairs).toEqual([{ field: 'kunnr_key', columns: [], rule: {}, paired: { by: 'from client-first', column: 't1.id' } }])
  })
  test('is of no matter to a question that does not need it', () => {
    const made = planWith('select kunnr, country from customer', 'erp')
    expect([made.pairs, short(made).steps]).toEqual([undefined, ['p0']])
  })
  test('the same question gives the same plan, and it is plain data', () => {
    const once = planWith('select region, avg(score) from customer group by 1')
    expect(planWith('select region, avg(score) from customer group by 1')).toEqual(once)
    expect(JSON.parse(JSON.stringify(once))).toEqual(once)
  })
})

describe('what is refused before anybody is asked', () => {
  const no = (made: PlanResult) => (made.ok ? 'a plan' : [made.why, made.message])
  test('two large sides and nothing that chooses: with what to ask in its place', () => {
    const rowsOf = (id: string): number => ({ ticket: 4_100_000, invoice: 6_200_000 })[id]!
    expect(no(ask('select t.id, i.amount from ticket t join invoice i on i.company = t.company and i.no = t.invoice_no', { rowsOf }))).toEqual(['too_many_rows', '"Ticket" has about 4.1 million rows and "Invoice" has about 6.2 million rows, and nothing in this question chooses among them. A question over several sources puts at most 5 million rows together. Ask for a part of "Invoice", such as the last month by "booked", or for totals.'])
    // a total is no matter of rows, and a condition chooses
    expect(ask('select i.state, count(*) from ticket t join invoice i on i.company = t.company and i.no = t.invoice_no group by 1', { rowsOf: (id) => ({ ticket: 4_100_000, invoice: 100 })[id]! }).ok).toBe(true)
    expect(ask("select t.id, i.amount from ticket t join invoice i on i.company = t.company and i.no = t.invoice_no where t.severity = 4 and i.booked = date '2026-01-01'", { rowsOf }).ok).toBe(true)
  })
  test('the limits are those of whoever asks the planner', () => {
    expect(ask('select kunnr, region from customer', { limits: { rows: 999 } }).ok).toBe(false)
    expect(plan('select kunnr, region from customer', { limits: { rows: 999_999, keys: 7 } }).limits).toEqual({ rows: 999_999, keys: 7 })
    // with more keys than that, both are asked at once
    expect(short(plan('select kunnr, region from customer', { limits: { keys: 7 } }))).toEqual({ steps: ['p0 p1'], parts: ['p0 erp.debtor, rows, kunnr', 'p1 crm.account, rows, number region'] })
  })
  test('nobody said which rows of a source this person may see', () => {
    const tables = askableFor(undefined).tables
    expect(no(planQuestion({ question: checked('select kunnr, region from customer'), tables }))).toEqual(['no_rights', 'Nobody knows which rows of "Debtor" the one who asks may see, so the question has no answer. Ask whoever looks after the map to check this source.'])
    // a part that is closed for this person is no part, and nobody hears of it; without the one that leads there is nothing
    const closed = (ids: string[]) => BOSS.tables.map((table) => ({ ...table, ...(ids.includes(table.id) && { seen: null }), ...(table.thing && { thing: { ...table.thing, parts: table.thing.parts.map((part) => (ids.includes(part.table.id) ? { ...part, table: { ...part.table, seen: null } } : part)) } }) }))
    expect(no(planQuestion({ question: checked('select kunnr, region from customer'), tables: closed(['account']) }))).toEqual(['no_rights', 'The person who asks may see no row of "Account".'])
  })
  test('a condition behind ON that needs two sources before the line is there', () => {
    expect(no(ask("select t.id, c.region from ticket t left join customer c on c.kunnr = t.client_no and (c.country = 'DE' or c.region = 'South')"))).toEqual(['not_possible', 'A condition behind ON compares what two sources say about "Customer", or takes the ones of which a source knows nothing. Put this condition behind WHERE, or begin the question with this table.'])
    // about one source it is no matter
    const made = plan("select t.id, c.region from ticket t left join customer c on c.kunnr = t.client_no and c.region = 'South'")
    expect(made.needs).toEqual([{ part: 'p1', field: 'kunnr_key', other: { part: 'p2', field: 'number_key' } }])
  })
})

describe('the plan itself', () => {
  test('what the person may see goes into each part', () => {
    const SALES = askableFor(['sales'])
    const made = planQuestion({ question: checked('select kunnr, region, language from customer', SALES), tables: SALES.tables })
    if (!made.ok) throw new Error(made.message)
    expect(made.plan.parts.map(({ tables }) => tables.map(({ id, seen }) => [id, seen.where ? columnsIn(seen.where) : 'all']))).toEqual([[['debtor', 'all']], [['account', ['region', 'number']]], [['client', ['language']]]])
    expect(made.plan.notes).toEqual(['What "crm" says about Customer stands here only for the rows that the person who asks may see there. For the others it is empty. Say so.', 'What "support" says about Customer stands here only for the rows that the person who asks may see there. For the others it is empty. Say so.'])
  })
  test('a field that several parts have, and nobody decided, says whose value it is', () => {
    expect(plan('select id from customer').notes).toEqual(['"id" of Customer stands in "crm" and "support", and nobody has decided which of them counts. This answer has the value of "crm". Say so.'])
  })
  test('the same question gives the same plan, byte for byte, and it is plain data', () => {
    for (let seed = 0; seed < 200; seed++) {
      const question = checkQuestion(askThree(seed), BOSS, { today: THREE_TODAY, limit: 200 })
      if (!question.ok) continue
      const before = JSON.stringify(question.question)
      const [one, other] = [0, 1].map(() => JSON.stringify(planQuestion({ question: question.question, tables: BOSS.tables, rowsOf: (id) => ROWS[id]! })))
      expect(one).toBe(other!)
      expect(JSON.stringify(question.question)).toBe(before)
      expect(JSON.parse(one!)).toEqual(planQuestion({ question: question.question, tables: [...BOSS.tables].reverse(), rowsOf: (id) => ROWS[id]! }))
    }
  })
  test('a question to one source is the same question, and its source is asked as it always was', () => {
    for (const sql of ["select state, sum(amount) from invoice where booked >= date '2026-01-01' group by 1", 'select l.material, sum(l.value) from invoice_line l join invoice i on i.company = l.company and i.no = l.no group by 1']) {
      const question = checked(sql)
      const made = planQuestion({ question, tables: BOSS.tables })
      if (!made.ok) throw new Error(made.message)
      expect(made.plan.parts).toHaveLength(1)
      expect(made.plan.parts[0]!.asks).toBe(question)
      expect([made.plan.last, made.plan.steps]).toEqual([null, [['p0']]])
      expect(tellPlan(made.plan)[0]).toEndWith('This source answers alone.')
    }
  })
  test('is there in less than 20 ms', () => {
    const questions = Array.from({ length: 3_000 }, (_, seed) => checkQuestion(askThree(seed), BOSS, { today: THREE_TODAY, limit: 200 })).flatMap((found) => (found.ok ? [found.question] : []))
    const times = questions.map((question) => { const from = performance.now(); planQuestion({ question, tables: BOSS.tables, rowsOf: (id) => ROWS[id]! }); return performance.now() - from }).sort((a, b) => a - b)
    expect(times[Math.floor(times.length * 0.95)]!).toBeLessThan(20)
    // to check 3,000 questions first takes more than 5 seconds on a busy machine
  }, 30_000)
})

describe('a list for a program that compares it with texts', () => {
  const account = BOSS.tables.find(({ id }) => id === 'account')!
  test('has the columns in the order in which they are named, each once, as rows and with no order of its own', () => {
    const asks = listOf(account, ['number', 'region', 'number'], { limit: 50, today: THREE_TODAY })
    expect(short({ steps: [], parts: [{ id: 'list', connection: 'crm', asks, keys: null, isFirstLines: false }] } as unknown as Plan).parts).toEqual(['list crm.account, rows, number region'])
    expect([asks.order, asks.isGrouped, asks.where, asks.limit, asks.today]).toEqual([[], false, null, 50, THREE_TODAY])
  })
  test('takes a condition over its own names', () => {
    const { where } = checked("select t0.number from account t0 where contains(t0.region, 'north')")
    const asks = listOf(account, ['number'], { where, limit: 5, today: THREE_TODAY })
    expect(columnsIn(asks.where!)).toEqual([inList('region')])
  })
})

test('a list of a match is every row of its table, each column once in the order of the names, as rows and never with keys', () => {
  const client = BOSS.tables.find(({ id }) => id === 'client')!
  const part = planList('m4', client, ['id', 'language', 'id'], { today: THREE_TODAY, limit: 50_000 })
  expect(short({ steps: [], parts: [part] } as unknown as Plan).parts).toEqual(['m4 support.client, rows, id language'])
  expect([part.keys, part.isFirstLines, part.asks.where, part.asks.order, part.asks.isGrouped, part.asks.limit]).toEqual([null, false, null, [], false, 50_000])
  expect(part.tables.map(({ id }) => id)).toEqual(['client'])
})
