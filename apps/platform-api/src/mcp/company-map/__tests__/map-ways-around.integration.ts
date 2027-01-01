/** PRV-3 (#2478): ways around the walls of the company map over another AI tool. Each was tried; what it says now is what it has to say. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mapWorld, type MapWorld, type SignIn } from './map-world.ts'

let a: MapWorld
/** Eddie may write in the map and ask the CRM. Of the ERP he may know nothing. */
let eddie: SignIn
beforeAll(async () => {
  a = await mapWorld()
  eddie = await a.signIn(a.editor)
  await a.set(a.erp, { audience: { of: 'people', people: [a.owner.userId] } })
}, 120_000)
afterAll(() => a?.close(), 60_000)

const propose = async (proposals: object[]) => (await a.use(eddie, 'company_map_propose', { proposals })).answer.proposals
const entry = async (key: string) => a.map(a.admin, 'GET', `/entries/${key}`)

describe('somebody who may ask only one of two systems', () => {
  test('proposes other words for a thing in both: what counts keeps its part in the other system, and nobody is led to approve one without it', async () => {
    const before = await entry('thing/customer')
    const [one] = await propose([{ kind: 'thing', entry: 'thing/customer', content: { title: 'Client', description: 'Whoever buys.', in: { crm: { object: 'account', key: 'account_no' } } }, from: 'the handbook' }])
    // it becomes an entry of its own, which says only what this person knows
    expect(one).toMatchObject({ entry: 'thing/customer-2', became: 'waits' })
    const now = await entry('thing/customer')
    expect([now.digest, now.proposals, Object.keys(now.content.in)]).toEqual([before.digest, [], ['crm', 'erp']])
    expect(Object.keys((await entry('thing/customer-2')).content.in)).toEqual(['crm'])
  })
  test('proposes what the map has already in a system that is not for them: the answer says what it says of a name that nobody has', async () => {
    const object = (title: string, table: string) => ({ kind: 'object', content: { title, table, key: ['no'], fields: { no: { type: 'integer' } }, questions: { connection: 'crm', time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] } }, from: 'the handbook' })
    const [hidden, fresh] = await propose([object('Invoice', 'sales.invoices'), object('Parcel', 'sales.parcels')])
    const same = (one: object | undefined) => JSON.stringify(one).replaceAll(/invoice|parcel/gi, 'x').replace('x-2', 'x')
    expect(same(hidden)).toBe(same(fresh))
  })
  test('names something of the other system in a proposal: refused in the words for a name that nobody has', async () => {
    const number = (object: string) => ({ kind: 'number', content: { title: `How many of ${object}`, object, formula: 'count()' }, from: 'the handbook' })
    const connection = (name: string) => ({ kind: 'object', content: { title: `Table of ${name}`, table: 't', key: ['no'], fields: { no: { type: 'integer' } }, questions: { connection: name, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] } }, from: 'the handbook' })
    const all = await propose([number('invoice'), number('nobody'), connection('erp'), connection('none')])
    const plain = all.map((one) => JSON.stringify(one).replaceAll(/invoice|nobody|erp|none/gi, 'x'))
    expect(all.map(({ became }) => became)).toEqual(['not_taken', 'not_taken', 'not_taken', 'not_taken'])
    expect([plain[0], plain[2]]).toEqual([plain[1]!, plain[3]!])
  })
  test('looks for the words of what is hidden, reads it by its name and asks for it: nothing says that it is there', async () => {
    for (const query of ['Invoice', 'Debtor credit', 'sales.invoices', 'turnover']) {
      const { answer } = await a.use(eddie, 'company_map_search', { query })
      expect([query, answer.entries.filter((one) => /debtor|turnover|^object\/invoice$/.test(one.entry)), JSON.stringify(answer).includes('ERP')]).toEqual([query, [], false])
    }
    const say = async (...entries: string[]) => JSON.stringify((await a.use(eddie, 'company_map_read', { entries })).answer).replaceAll(/object\/(debtor|nobody)|number\/(turnover|nothing)/g, 'x')
    expect(await say('object/debtor', 'number/turnover')).toBe(await say('object/nobody', 'number/nothing'))
    const no = async (table: string) => { const { code, message } = await a.refused(eddie, 'data_ask', { question: `select count(*) as n from ${table}` }); return [code, message.replaceAll(table, 'x')] }
    expect(await no('debtor')).toEqual(await no('nobody'))
  })
})
