/** ONE-5 (#2445): what stands below a sum: that it has the values of one system alone, of how many records the systems say two things, and what it would be with the other one where nobody has decided. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { CLIENTS, type ClientsWorld, clientsWorld, IN, MAP, PLANTED } from './clients-world.ts'

let w: ClientsWorld
let day = ''
let decides = ''
beforeAll(async () => {
  w = await clientsWorld()
  expect(await w.count()).toBe('counted')
  day = new Date(w.a.x.w.clock.now).toISOString().slice(0, 10)
  decides = (await w.a.sql`select display_name as name from users where id = ${w.a.owner.userId}`)[0]!.name
}, 120_000)
afterAll(async () => { await w?.close() }, 60_000)

const inBoth = CLIENTS - PLANTED.onlyInCrm
const many = (n: number) => n.toLocaleString('en-US')
const BY_COUNTRY = 'select country, count(*) as n from client group by country order by country'

describe('below an answer over many records', () => {
  test('whose value it has, and of how many records the other system says something else', async () => {
    const { question, answer } = await w.a.ask(BY_COUNTRY)
    expect(question.message).toBe(null)
    // the ERP counts for the country: what it has none for is in no country, also where the CRM has one
    expect(answer!.rows).toEqual([['AT', String(PLANTED.country)], ['DE', String(inBoth - PLANTED.country - PLANTED.countryEmpty)], [null, String(CLIENTS + PLANTED.withoutKey - inBoth + PLANTED.countryEmpty)]])
    expect(answer!.differs).toEqual([
      `Country: the systems say two different things about ${PLANTED.country} of ${many(inBoth - PLANTED.countryEmpty)} records of "Client". ERP counts. Counted on ${day}.`,
      `Country: ${PLANTED.countryEmpty + PLANTED.onlyInCrm} of ${many(CLIENTS)} records of "Client" have none in ERP, but another system has a value for each of these ${PLANTED.countryEmpty + PLANTED.onlyInCrm}. Those values are not in this answer, because ERP counts.`,
    ])
    // out of numbers that are there already: each source was asked once
    expect([...new Set((await w.a.sent(question.id)).map(({ part, name }) => `${part} ${name}`))]).toHaveLength(2)
  })
  test('another one leads: the same question has the values of that one', async () => {
    await w.a.change('thing/client', { leads: { name: 'crm', country: 'crm' } })
    const { answer } = await w.a.ask(BY_COUNTRY)
    expect(answer!.rows).toEqual([['DE', String(CLIENTS)], [null, String(PLANTED.withoutKey)]])
    // of two systems the same records differ, whichever of them counts
    expect(answer!.differs).toEqual([`Country: the systems say two different things about ${PLANTED.country} of ${many(inBoth - PLANTED.countryEmpty)} records of "Client". CRM counts. Counted on ${day}.`])
    await w.a.change('thing/client', { leads: { name: 'crm', country: 'erp' } })
  })
  test('the systems find each other by another rule since then: what was counted is about other pairs, and no number is said', async () => {
    const { in: then } = MAP['thing/client'] as { in: typeof IN }
    await w.a.change('thing/client', { in: { ...then, crm: { object: 'crm-client', key: 'no', zeros: 'none' } } })
    expect((await w.a.ask(BY_COUNTRY)).answer!.differs).toEqual([])
    await w.a.change('thing/client', { in: then })
    expect((await w.a.ask(BY_COUNTRY)).answer!.differs).toHaveLength(2)
  })
  test('a total of which nobody has decided: with both values, and who can decide', async () => {
    const { question, answer } = await w.a.ask('select sum(discount) as total from client')
    const [crm, erp] = [2 * (CLIENTS + PLANTED.withoutKey), 2 * inBoth + PLANTED.discount]
    expect(answer!.rows).toEqual([[String(crm)]])
    expect(answer!.differs).toEqual([
      `Discount: the systems say two different things about ${PLANTED.discount} of ${many(inBoth)} records of "Client". This answer has the value of CRM, and nobody has decided which of them counts. ${decides} can. Counted on ${day}.`,
      `With the values of ERP, "total" is ${erp}, and not ${crm}.`,
    ])
    expect(answer!.notes.join(' ')).not.toContain('nobody has decided')
    expect(question.parts.map(({ name, state }) => [name, state])).toContainEqual(['ERP', 'ok'])
  })
  test('a field that only one system has, and a count of all of them, say nothing', async () => {
    for (const sql of ['select sum(credit) as total from client', 'select count(*) as n from client']) expect((await w.a.ask(sql)).answer!.differs).toEqual([])
  })
})

describe('who hears a number', () => {
  test('nobody who gets only some of the rows of one of them, and no reader of a channel for whom that would be so', async () => {
    const said = async (more: object = {}) => (await w.a.ask('select in_charge, count(*) as n from client group by in_charge', more)).answer!.differs
    const all = [expect.stringContaining(`about ${PLANTED.inCharge} of ${many(inBoth)}`)]
    expect(await said()).toEqual(all)
    const open = [`Person in charge: several systems have it. This answer has the value of CRM, and nobody has decided which of them counts. ${decides} can.`]
    await w.a.set(w.a.erp, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'debtors_of_clients', sees: 'own', column: 'country', is: 'field', field: 'country' }] } })
    expect(await said({ who: w.a.editor })).toEqual(open)
    await w.a.set(w.a.erp, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'debtors_of_clients', sees: 'all', column: null, is: null, field: null }] } } as never)
    expect(await said({ isForOthers: true })).toEqual(all)
    await w.a.set(w.a.erp, { rows: { by: 'everyone', tables: [] } } as never)
  })
  test('whoever may not ask the ERP hears nothing of it, and a hidden column has no number', async () => {
    const question = 'select in_charge, country, count(*) as n from client group by in_charge, country'
    await w.a.set(w.a.erp, { audience: { of: 'people', people: [w.a.owner.userId] } })
    const { answer } = await w.a.ask(question, { who: w.a.editor })
    expect(answer!.differs).toEqual([])
    expect(JSON.stringify(answer)).not.toMatch(/ERP|erp/)
    await w.a.set(w.a.erp, { audience: { of: 'everyone', people: [] }, hidden: [{ schema: 'sales', table: 'debtors_of_clients', column: 'in_charge', shown: 'nothing' }] })
    const { answer: cut } = await w.a.ask('select in_charge, count(*) as n from client group by in_charge')
    expect(cut!.differs.join(' ')).not.toContain(String(PLANTED.inCharge))
    await w.a.set(w.a.erp, { hidden: [] })
  })
})
