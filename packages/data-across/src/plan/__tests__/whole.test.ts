/** Of which fields a question needs the whole value. Of a column that a connection shows in part, such as its last four letters, a list can show that part, and nothing else can be done with it. */
import { describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion, type MapEntries } from '@nexgile/agent-spec/asked'
import { askThree, pairedMap, THREE_ACROSS, THREE_MAP, THREE_MOVED_MAP, THREE_OBJECTS, THREE_TODAY } from '../../../bench/index.ts'
import { neededWhole, planQuestion } from '../index.ts'

function whole(sql: string, map: MapEntries = THREE_MAP): string[] {
  const askable = askableOf(map, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
  const checked = checkQuestion(sql, askable, { today: THREE_TODAY, limit: 200 })
  if (!checked.ok) throw new Error(`${sql}: ${checked.problems[0]!.message}`)
  const planned = planQuestion({ question: checked.question, tables: askable.tables, partners: { extraParts: 2 } })
  if (!planned.ok) throw new Error(planned.message)
  return neededWhole(planned.plan).map(({ object, column }) => `${object}.${column}`).sort()
}

describe('of one source', () => {
  test('what stands in a list alone is not among them', () => {
    expect(whole('select number, name, region from account')).toEqual([])
    // a part of a number or of a day is none
    expect(whole('select name, rating, goal, is_active, since, changed from account')).toEqual(['account.changed', 'account.goal', 'account.is_active', 'account.rating', 'account.since'])
    expect(whole('select i.state, l.material from invoice i join invoice_line l on l.company = i.company and l.no = i.no')).toEqual(['invoice.company', 'invoice.no', 'invoice_line.company', 'invoice_line.no'])
  })
  test.each([
    ['a condition', "select name from account where region = 'North'", ['account.region']], ['a condition that only looks whether there is a value', 'select name from account where region is not null', ['account.region']],
    ['an order, by the column that is shown', 'select name from account order by name', ['account.name']], ['an order by another one', 'select name from account order by rating', ['account.rating']],
    ['groups', 'select region, count(*) as n from account group by region', ['account.region']], ['each different one', 'select distinct region from account', ['account.region']],
    ['a number', 'select sum(goal) as s from account', ['account.goal']], ['how many there are', 'select count(region) as n from account', ['account.region']], ['how many different ones', 'select count(distinct region) as n from account', ['account.region']],
    ['a condition of a number', "select count(*) filter (where region = 'North') as n from account", ['account.region']], ['a comparison of groups', 'select rating, count(*) as n from account group by rating having sum(goal) > 5', ['account.goal', 'account.rating']],
    ['a choice', "select case when region = 'North' then 'yes' else 'no' end as n from account", ['account.region']], ['something worked out', 'select goal * 2 as g from account', ['account.goal']], ['the month of a day', "select date_trunc('month', since) as m from account", ['account.since']],
    ['rows of another table', "select name from account a where exists (select 1 from contact c where c.account_id = a.id and c.surname = 'Kern')", ['account.id', 'contact.account_id', 'contact.surname']],
  ])('%s', (_, sql, all) => {
    expect(whole(sql)).toEqual(all)
  })
})

describe('of several sources', () => {
  test('the keys by which the rows are brought together, whatever is shown of them', () => {
    expect(whole('select c.kunnr, c.name, c.country, i.amount from invoice i join customer c on c.kunnr = i.kunnr')).toEqual(['account.number', 'debtor.kunnr', 'invoice.amount', 'invoice.kunnr'])
  })
  test('what is added up and grouped at the end', () => {
    expect(whole('select c.region, sum(i.amount) as s from invoice i join customer c on c.kunnr = i.kunnr group by c.region')).toEqual(['account.number', 'account.region', 'debtor.kunnr', 'invoice.amount', 'invoice.kunnr'])
  })
  test('what says which of several rows of a customer counts, and their new numbers', () => {
    const all = whole('select c.kunnr, c.name from customer c', THREE_MOVED_MAP)
    for (const one of ['account.number', 'account.merged_into', 'account.entered', 'debtor.kunnr', 'debtor.new_no']) expect(all).toContain(one)
  })
  test('the record by which a match names a customer', () => {
    expect(whole('select c.kunnr, c.language from customer c', pairedMap('erp', false).map)).toContain('client.id')
  })
  test('of 400 questions by chance, each field of a condition, a group or a number of the question is among them', () => {
    const askable = askableOf(THREE_MAP, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
    let seen = 0
    for (let at = 0; at < 400; at++) {
      const checked = checkQuestion(askThree(at), askable, { today: THREE_TODAY, limit: 200 })
      if (!checked.ok) continue
      const { question } = checked
      const planned = planQuestion({ question, tables: askable.tables, partners: { extraParts: 2 } })
      if (!planned.ok) continue
      const places = new Map([...question.tables, ...(question.chosen ?? []).flatMap(({ tables }) => tables)].map(({ as, id }) => [as, askable.tables.find((table) => table.id === id)!]))
      const { where, chosen, columns, having, isGrouped, keys } = question
      const paths = [...JSON.stringify([where, chosen?.map((one) => one.where), columns, having, isGrouped ? keys : []]).matchAll(/"(t\d+)\.(\w+)"/g)]
      const all = new Set(neededWhole(planned.plan).map(({ object, column }) => `${object}.${column}`))
      for (const [, as, field] of paths) {
        const table = places.get(as!)!
        const from = table.thing?.from[field!]
        const wanted = from ? `${table.thing!.parts.find(({ name }) => name === from.part)!.table.id}.${from.field}` : `${table.id}.${field}`
        expect([askThree(at), all.has(wanted) ? wanted : [...all]]).toEqual([askThree(at), wanted])
        seen++
      }
    }
    expect(seen).toBeGreaterThan(400)
  })
})
