/** "How many customers do we have?" as the number of the company without those who ever revoked a contract (#2481). */
import { expect, test } from 'bun:test'
import { link, object } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { type Askable, askableOf, checkQuestion, surelyOut, wordsChosen } from '../index.ts'

type Field = Record<string, unknown>
const text = (title: string, more: Field = {}): Field => ({ type: 'string', title, agents_may: ['show', 'group'], ...more })
const key = (title: string): Field => text(title, { agents_may: ['show', 'group', 'join'] })
const world = (state: Field = {}): Askable => {
  const objects = {
    contract: object('contract', 'erp', ['id'], { id: key('Number'), customer_no: key('Customer'), state: text('Contract state', state), kind: text('Kind') }, { title: 'Contract' }),
    customer: object('customer', 'erp', ['no'], { no: key('Number'), city: text('City') }, { title: 'Customer' }),
  }
  return askableOf({ objects, links: { a: link('a', 'contract', 'customer_no', 'customer', 'no') }, numbers: {}, things: {}, matches: {}, examples: {} } as never as MapForNumbers & { examples: {} }, Object.keys(objects), () => true, ['sales'], { things: [], connections: ['erp'] })
}
const chosen = (asking: string, query: string, askable = world()): string[] => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 100 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return wordsChosen(asking, query, found.question, askable).map(({ of, title, values, isOut }) => `${isOut ? 'without' : 'only'} ${title} of ${of}: ${values.join(', ')}`)
}
const behind = (where: string): string => `select count(*) as n from customer c where ${where}`
const contracts = (where: string): string => `select count(*) as n from contract where ${where}`
const WITH = "exists (select 1 from contract k where k.customer_no = c.no and k.state = 'revoked')"

test('a word by which a query chooses, or that it leaves out, and the question does not say', () => {
  const asking = 'How many customers do we have?'
  expect(chosen(asking, behind(`not ${WITH}`))).toEqual(['without Contract state of Contract: revoked'])
  expect(chosen(asking, behind(WITH))).toEqual(['only Contract state of Contract: revoked'])
  for (const where of ["state <> 'revoked'", "state != 'revoked'", "state not in ('revoked')", "not (state = 'revoked')", "not (kind is null or state in ('revoked'))"]) expect([where, chosen(asking, contracts(where))]).toEqual([where, ['without Contract state of Contract: revoked']])
  for (const where of ["state = 'revoked'", "state in ('revoked')", "not (state <> 'revoked')", "kind is not null and (state = 'revoked')"]) expect([where, chosen(asking, contracts(where))]).toEqual([where, ['only Contract state of Contract: revoked']])
  expect(chosen(asking, contracts("state not in ('revoked', 'ended') and kind = 'it''s old'"))).toEqual(['without Contract state of Contract: revoked, ended', "only Kind of Contract: it's old"])
})
test('no row of it counts only when the condition holds for certain', () => {
  const out = (query: string): string[] => {
    const found = checkQuestion(query, world(), { today: '2026-12-31', limit: 100, overLines: 1, isCounted: true })
    if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
    return surelyOut(wordsChosen('How many contracts do we have?', query, found.question, world()).filter(({ isOut }) => isOut), found.question, world()).map(({ of, title, values }) => `${title} of ${of}: ${values.join(', ')}`)
  }
  for (const where of ["state <> 'revoked'", "kind is not null and state != 'revoked'", "not (state = 'revoked')", "not (kind is null or state in ('revoked'))", "not (state = 'revoked' or kind = 'gas') and id is not null"]) expect([where, out(contracts(where))[0]]).toEqual([where, 'Contract state of Contract: revoked'])
  expect(out(contracts("state not in ('revoked', 'ended') and kind <> 'gas'"))).toEqual(['Contract state of Contract: revoked, ended', 'Kind of Contract: gas'])
  for (const query of [contracts("state <> 'revoked' or kind = 'gas'"), contracts("not (state = 'revoked' and kind = 'gas')"), contracts("(state <> 'revoked' or kind is null) and id is not null"), "select case when state <> 'revoked' then 'other' else 'revoked' end as part, count(*) as n from contract group by 1"]) expect([query, out(query)]).toEqual([query, []])
})
test('and not in a number that stands beside others and has a name of its own', () => {
  expect(chosen('Contracts that run, and the other ones', "select count(*) filter (where state = 'sleeping') as asleep, count(*) filter (where not (state in ('sleeping'))) as others from contract")).toEqual([])
  expect(chosen('Contracts by kind', "select count(*) filter (where kind = 'gas') as gas from contract where state <> 'revoked'")).toEqual(['without Contract state of Contract: revoked'])
})

test('and not when the question says it in any form, when the map has its word for it, or when it is a code, a day or a number', () => {
  for (const asking of ['How many contracts were not revoked?', 'Contracts without the ones that somebody revoked']) expect([asking, chosen(asking, contracts("state <> 'revoked'"))]).toEqual([asking, []])
  expect(chosen('How many customers live in Nordhafen?', behind("c.city = 'Nordhafen'"))).toEqual([])
  expect(chosen('How many withdrawn contracts?', contracts("state = 'revoked'"), world({ enum: ['active', 'revoked'], value_words: [{ word: 'withdrawn', values: ['revoked'] }] }))).toEqual([])
  expect(chosen('How many contracts has the customer withdrawn?', contracts("state = 'revoked'"), world({ description: 'revoked: withdrawn by the customer.' }))).toEqual([])
  // that the words of its table stand in the description says nothing
  expect(chosen('How many contracts do we have?', contracts("state = 'active'"), world({ description: 'The state of the contract.' }))).toEqual(['only Contract state of Contract: active'])
  for (const where of ["kind = 'B'", "kind <> 'STORNO'", "kind = '2026-12-01'", "kind in ('10', '20')", "kind is not null"]) expect([where, chosen('How many contracts do we have?', contracts(where))]).toEqual([where, []])
})
